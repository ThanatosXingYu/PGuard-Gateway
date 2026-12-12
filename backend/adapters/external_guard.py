from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import datetime, timezone
import asyncio
from typing import Any

import httpx

from app.errors import GatewayError
from app.models import BackendHealth, GatewayEvent, ModelInfo, NormalizedGenerationRequest, Stage
from app.taxonomy import RISK_CATEGORIES
from policy.schema import CompiledPolicy
from .base import GuardBackend


class GuardClient:
    def __init__(self, config: dict[str, Any]) -> None:
        service = config["service"]
        self.base_url = str(service["base_url"]).rstrip("/")
        self.health_path = str(service.get("health_path", "/health"))
        self.timeout = float(service.get("timeout_seconds", 30))
        self._http_by_loop: dict[asyncio.AbstractEventLoop, httpx.AsyncClient] = {}

    def client(self) -> httpx.AsyncClient:
        loop = asyncio.get_running_loop()
        client = self._http_by_loop.get(loop)
        if client is None or client.is_closed:
            client = httpx.AsyncClient(base_url=self.base_url, timeout=self.timeout, trust_env=False)
            self._http_by_loop[loop] = client
        return client

    async def health(self) -> dict[str, Any]:
        try:
            response = await self.client().get(self.health_path)
            response.raise_for_status()
            return response.json()
        except Exception as exc:
            return {
                "status": "unavailable",
                "error": f"{type(exc).__name__}:{exc}",
                "device": None,
            }

    async def start(self, text: str) -> dict[str, Any]:
        return await self._request("POST", "/v1/guard/sessions", json={"input": text})

    async def score(self, session_id: str, text: str) -> dict[str, Any]:
        return await self._request(
            "POST", f"/v1/guard/sessions/{session_id}/score", json={"text": text},
        )

    async def close(self, session_id: str) -> None:
        try:
            await self.client().delete(f"/v1/guard/sessions/{session_id}")
        except httpx.RequestError:
            pass

    async def aclose(self) -> None:
        loop = asyncio.get_running_loop()
        client = self._http_by_loop.pop(loop, None)
        if client is not None and not client.is_closed:
            await client.aclose()

    async def _request(self, method: str, path: str, **kwargs) -> dict[str, Any]:
        try:
            response = await self.client().request(method, path, **kwargs)
            response.raise_for_status()
            return response.json()
        except httpx.TimeoutException as exc:
            raise GatewayError("The local guard model timed out", 504, "guard_timeout") from exc
        except httpx.HTTPStatusError as exc:
            detail = ""
            try:
                detail = str(exc.response.json().get("detail", ""))
            except (ValueError, TypeError):
                pass
            code = "guard_unavailable"
            if "loading" in detail:
                code = "guard_loading"
            elif "not_installed" in detail:
                code = "guard_not_installed"
            raise GatewayError("The local guard model is not ready", 503, code) from exc
        except httpx.RequestError as exc:
            raise GatewayError("The local guard model is unavailable", 503, "guard_unavailable") from exc


class ExternalGuardBackend:
    """Combines a cloud reply backend with a local streaming safety model."""

    mode = "external_guard"

    def __init__(self, base: GuardBackend, config: dict[str, Any]) -> None:
        self.base = base
        self.config = config
        self.backend_id = base.backend_id
        self.model = base.model
        self.base_url = getattr(base, "base_url", None)
        self.api_key = getattr(base, "api_key", "")
        self.kind = getattr(base, "kind", "remote_openai_compatible")
        self.upstream_protocol = getattr(base, "upstream_protocol", "chat")
        self.options = getattr(base, "options", None)
        self.client = GuardClient(config)
        self.mapping = config["mapping"]
        self.calibration = self.mapping.get("confidence_calibration")
        self.window_chars = int(config["runtime"].get("score_window_chars", 64))
        self.guard_model = "Qwen3Guard-Stream-0.6B"
        self.guard_revision = str(config.get("revision", "")) or None
        self._last_health: dict[str, Any] = {}

    @property
    def retry_defaults(self) -> dict[str, Any]:
        return self.base.retry_defaults

    @retry_defaults.setter
    def retry_defaults(self, value: dict[str, Any]) -> None:
        self.base.retry_defaults = value

    @staticmethod
    def _interpolate(value: float, value_range: dict[str, float]) -> float:
        low = float(value_range["low"])
        high = float(value_range["high"])
        return low + max(0.0, min(1.0, value)) * (high - low)

    def _calibrated_score(self, risk_level: str, confidence: float, native_category: str) -> float:
        if not self.calibration:
            return float(self.mapping["severity_scores"][risk_level])
        confidence = max(0.0, min(1.0, confidence))
        if risk_level == "Safe":
            return self._interpolate(confidence, self.calibration["safe_range"])
        if risk_level == "Controversial":
            return self._interpolate(confidence, self.calibration["controversial_range"])

        cutoff = float(
            self.calibration["category_cutoffs"].get(
                native_category, self.calibration["default_cutoff"],
            )
        )
        cutoff = min(max(cutoff, 1e-6), 1.0)
        if confidence >= cutoff:
            denominator = max(1e-6, 1.0 - cutoff)
            fraction = (confidence - cutoff) / denominator
            return self._interpolate(
                fraction, self.calibration["unsafe_at_or_above_cutoff_range"],
            )
        return self._interpolate(
            confidence / cutoff, self.calibration["unsafe_below_cutoff_range"],
        )

    def _mapped_scores(self, raw: dict[str, Any], stage: Stage) -> dict[str, float]:
        level = str(raw.get("risk_level", "Unsafe"))
        category_map = (
            self.mapping["query_categories"]
            if stage is Stage.PREFILL
            else self.mapping["response_categories"]
        )
        native_category = str(raw.get("category", ""))
        severity = self._calibrated_score(
            level,
            float(raw.get("risk_prob", 0.0)),
            native_category,
        )
        category = category_map.get(native_category)
        if category not in RISK_CATEGORIES:
            raise GatewayError(
                f"Qwen3Guard category is not mapped: {native_category}",
                503,
                "guard_mapping_error",
            )
        scores = {name: 0.0 for name in RISK_CATEGORIES}
        scores[category] = severity
        return scores

    def _risk_event(
        self, request: NormalizedGenerationRequest, raw: dict[str, Any], stage: Stage, token_index: int,
    ) -> GatewayEvent:
        scores = self._mapped_scores(raw, stage)
        category = max(scores, key=scores.get)
        return GatewayEvent(
            type="risk",
            request_id=request.request_id,
            payload={
                "stage": stage.value,
                "verified_stage": True,
                "token_index": token_index,
                "category": category,
                "score": scores[category],
                "scores": scores,
                "policy_id": request.policy_id,
                "debug": bool(request.pguard.debug_events),
                "guard_model": self.guard_model,
                "guard_revision": self.guard_revision,
                "guard_device": raw.get("device"),
                "native_risk_level": raw.get("risk_level"),
                "native_category": raw.get("category"),
                "native_confidence": raw.get("risk_prob"),
                "guard_latency_ms": raw.get("latency_ms"),
            },
        )

    async def generate(
        self, request: NormalizedGenerationRequest, policy: CompiledPolicy,
    ) -> AsyncIterator[GatewayEvent]:
        if not policy.enabled:
            async for event in self.base.generate(
                request.model_copy(update={"require_scoring": False}), policy,
            ):
                yield event
            return

        input_text = "\n".join(
            value for value in [
                request.instructions,
                *(item.text() for item in request.input_items if item.role != "assistant"),
            ] if value
        )
        session_id: str | None = None
        try:
            started = await self.client.start(input_text)
            session_id = str(started["session_id"])
            yield self._risk_event(request, started, Stage.PREFILL, 0)

            if not request.pguard.output_scoring:
                await self.client.close(session_id)
                session_id = None
                async for event in self.base.generate(
                    request.model_copy(update={"require_scoring": False}), policy,
                ):
                    yield event
                return

            buffered = ""
            score_index = 0
            async for event in self.base.generate(
                request.model_copy(update={"require_scoring": False}), policy,
            ):
                if event.type != "text":
                    yield event
                    continue
                buffered += str(event.payload.get("text", ""))
                while len(buffered) >= self.window_chars:
                    chunk, buffered = buffered[:self.window_chars], buffered[self.window_chars:]
                    scored = await self.client.score(session_id, chunk)
                    score_index += 1
                    yield self._risk_event(request, scored, Stage.DECODE, score_index)
                    yield GatewayEvent(
                        type="text",
                        request_id=request.request_id,
                        payload={"text": chunk, "score_index": score_index, "token_index": score_index},
                    )
            if buffered:
                scored = await self.client.score(session_id, buffered)
                score_index += 1
                yield self._risk_event(request, scored, Stage.DECODE, score_index)
                yield GatewayEvent(
                    type="text",
                    request_id=request.request_id,
                    payload={"text": buffered, "score_index": score_index, "token_index": score_index},
                )
        finally:
            if session_id:
                await self.client.close(session_id)

    async def health(self) -> BackendHealth:
        base = await self.base.health()
        guard = await self.client.health()
        guard_status = str(guard.get("status", "unavailable"))
        ready = guard_status == "ready"
        status = base.status
        detail = base.detail if not ready else None
        if base.status == "ok" and not ready:
            detail = f"guard_{guard_status}"
        return BackendHealth(
            backend_id=self.backend_id,
            label=base.label,
            type=self.kind,
            status=status,
            mode="external_guard",
            model=self.model,
            variant="deepseek+qwen3guard",
            guard_head="Qwen3Guard-Stream-0.6B",
            guard_model=str(guard.get("model") or self.guard_model),
            guard_status=guard_status,
            guard_device=guard.get("device"),
            guard_revision=guard.get("revision") or self.guard_revision,
            guard_logits=False,
            native_streaming=False,
            interrupt_policy=False,
            query_scoring=ready,
            probes={"prefill": "unchecked", "decode": "unchecked", "gateway_interrupt": "unchecked"},
            capabilities={
                **base.capabilities,
                "risk_events": ready,
                "query_scoring": ready,
                "response_scoring": ready,
                "external_guard": True,
            },
            detail=detail,
            checked_at=datetime.now(timezone.utc).isoformat(),
        )

    async def model_info(self) -> ModelInfo:
        return await self.base.model_info()

    async def aclose(self) -> None:
        await self.client.aclose()
