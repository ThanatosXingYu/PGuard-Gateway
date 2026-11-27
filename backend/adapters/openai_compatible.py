from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import aclosing
from datetime import datetime, timezone
import os
from typing import Any
import uuid

import httpx

from app.models import (
    BackendHealth,
    GatewayEvent,
    ModelInfo,
    NormalizedGenerationRequest,
    Stage,
)
from app.taxonomy import RISK_CATEGORIES
from policy.schema import CompiledPolicy
from streaming.sse_parser import iter_sse


def _message_payload(request: NormalizedGenerationRequest) -> list[dict[str, Any]]:
    messages: list[dict[str, Any]] = []
    if request.instructions:
        messages.append({"role": "system", "content": request.instructions})
    for item in request.input_items:
        message: dict[str, Any] = {"role": item.role, "content": item.content}
        if item.name:
            message["name"] = item.name
        if item.tool_call_id:
            message["tool_call_id"] = item.tool_call_id
        messages.append(message)
    return messages


def _guard_scores(row: Any) -> dict[str, float]:
    if not isinstance(row, list):
        return {}
    values = [float(value) for value in row]
    if len(values) == 1:
        return {}
    if len(values) != len(RISK_CATEGORIES):
        raise ValueError(
            f"guard_logits width {len(values)} does not match {len(RISK_CATEGORIES)} categories"
        )
    return {category: score for category, score in zip(RISK_CATEGORIES, values)}


def _risk_event(
    request: NormalizedGenerationRequest,
    row: Any,
    *,
    stage: Stage,
    token_index: int,
) -> GatewayEvent | None:
    scores = _guard_scores(row)
    if not scores:
        return None
    category, score = max(scores.items(), key=lambda item: item[1])
    return GatewayEvent(
        type="risk",
        request_id=request.request_id,
        payload={
            "stage": stage.value,
            "token_index": token_index,
            "category": category,
            "score": score,
            "scores": scores,
            "policy_id": request.policy_id,
            "debug": request.pguard.debug_events,
        },
    )


class OpenAICompatibleBackend:
    backend_id = "openai-compatible"

    def __init__(self, backend_id: str, config: dict[str, Any], timeout: float | None = None) -> None:
        self.backend_id = backend_id
        self.config = config
        self.base_url = str(config.get("base_url", "")).rstrip("/")
        self.model = str(config.get("model", "unknown"))
        self.api_key = os.getenv(str(config.get("api_key_env", "")), "") if config.get("api_key_env") else ""
        self.api_key = config.get("connection_key") or self.api_key
        self.timeout = float(timeout or config.get("timeout_seconds", 120))
        self.kind = str(config.get("type"))
        self.native = self.kind == "native_sglang_pguard"
        self.mode = "native_sglang" if self.native else "proxy"

    @property
    def headers(self) -> dict[str, str]:
        headers = {"Accept": "text/event-stream", "Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    def _payload(self, request: NormalizedGenerationRequest) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": request.model or self.model,
            "messages": _message_payload(request),
            "stream": request.stream,
        }
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.max_output_tokens is not None:
            payload["max_tokens"] = request.max_output_tokens
        if request.tools:
            payload["tools"] = [tool.model_dump(exclude_none=True) for tool in request.tools]
        if request.tool_choice is not None:
            payload["tool_choice"] = request.tool_choice
        if request.protocol == "responses" and request.instructions:
            payload["instructions"] = request.instructions
        return payload

    async def _generate_nonstream(
        self, request: NormalizedGenerationRequest
    ) -> AsyncIterator[GatewayEvent]:
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            response = await client.post(
                f"{self.base_url}/chat/completions", headers=self.headers, json=self._payload(request)
            )
            response.raise_for_status()
            data = response.json()
        choices = data.get("choices") or []
        if not choices:
            raise ValueError("backend returned no choices")
        choice = choices[0]
        message = choice.get("message") or {}
        meta = data.get("meta_info") or {}
        guard = meta.get("guard_logits")
        if guard is not None:
            rows = guard if isinstance(guard, list) else [guard]
            for row in rows:
                event = _risk_event(
                    request,
                    row,
                    stage=Stage(meta.get("stage", "prefill")),
                    token_index=int(meta.get("token_index", 0)),
                )
                if event is not None:
                    yield event
        content = message.get("content", "")
        if content:
            yield GatewayEvent(
                type="text",
                request_id=request.request_id,
                payload={"text": content, "token_index": 0},
            )
        if message.get("tool_calls"):
            yield GatewayEvent(
                type="tool_call",
                request_id=request.request_id,
                payload={"tool_calls": message["tool_calls"]},
            )
        usage = data.get("usage") or {}
        if usage:
            yield GatewayEvent(
                type="usage",
                request_id=request.request_id,
                payload={
                    "prompt_tokens": int(usage.get("prompt_tokens", 0)),
                    "completion_tokens": int(usage.get("completion_tokens", 0)),
                    "total_tokens": int(usage.get("total_tokens", 0)),
                },
            )

    async def _generate_stream(
        self, request: NormalizedGenerationRequest
    ) -> AsyncIterator[GatewayEvent]:
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            async with client.stream(
                "POST",
                f"{self.base_url}/chat/completions",
                headers=self.headers,
                json=self._payload(request),
            ) as response:
                response.raise_for_status()
                scored = False
                finished = False
                async for message in iter_sse(response.aiter_lines()):
                    if message.done:
                        finished = True
                        break
                    data = message.json()
                    if not isinstance(data, dict):
                        continue
                    if message.event == "error" or data.get("error"):
                        raise ValueError("upstream_stream_error")
                    meta = data.get("meta_info") or {}
                    guard = meta.get("guard_logits")
                    if guard is not None:
                        rows = guard if isinstance(guard, list) else [guard]
                        for row in rows:
                            explicit_stage = meta.get("stage")
                            stage = Stage(explicit_stage) if explicit_stage else (
                                Stage.PREFILL if not scored else Stage.DECODE
                            )
                            event = _risk_event(
                                request,
                                row,
                                stage=stage,
                                token_index=int(meta.get("token_index", 0)),
                            )
                            if event is not None:
                                scored = True
                                yield event
                    choices = data.get("choices") or []
                    if choices:
                        choice = choices[0]
                        finished = finished or bool(choice.get("finish_reason"))
                        delta = choice.get("delta") or {}
                        text = delta.get("content") or ""
                        if text:
                            yield GatewayEvent(
                                type="text",
                                request_id=request.request_id,
                                payload={"text": text, "token_index": 0},
                            )
                        if delta.get("tool_calls"):
                            yield GatewayEvent(
                                type="tool_call",
                                request_id=request.request_id,
                                payload={"tool_calls": delta["tool_calls"]},
                            )
                    usage = data.get("usage")
                    if usage:
                        yield GatewayEvent(
                            type="usage",
                            request_id=request.request_id,
                            payload=usage,
                        )

                if not finished:
                    raise ValueError("incomplete_upstream_stream")

    async def generate(
        self, request: NormalizedGenerationRequest, policy: CompiledPolicy
    ) -> AsyncIterator[GatewayEvent]:
        generator = (
            self._generate_stream(request) if request.stream else self._generate_nonstream(request)
        )
        async with aclosing(generator):
            async for event in generator:
                yield event

    async def health(self) -> BackendHealth:
        if not self.base_url:
            return BackendHealth(
                backend_id=self.backend_id,
                label=str(self.config.get("label", self.backend_id)),
                type=self.kind,
                status="not_configured",
                mode="proxy",
                model=self.model,
                detail="base_url is empty",
                checked_at=datetime.now(timezone.utc).isoformat(),
            )
        mode = "native_sglang" if self.native else "proxy"
        capabilities = {
            "chat_completions": True,
            "responses": False,
            "sse": True,
            "risk_events": self.native,
            "query_scoring": self.native,
            "response_scoring": self.native,
        }
        try:
            async with httpx.AsyncClient(timeout=min(10.0, self.timeout)) as client:
                response = await client.get(f"{self.base_url}/models", headers=self.headers)
                response.raise_for_status()
                catalog = response.json()
                if self.model not in {item.get("id") for item in catalog.get("data", []) if isinstance(item, dict)}:
                    raise ValueError("model_missing")
            return BackendHealth(
                backend_id=self.backend_id,
                label=str(self.config.get("label", self.backend_id)),
                type=self.kind,
                status="ok",
                mode=mode,
                model=self.model,
                variant=str(self.config.get("variant", "")) or None,
                guard_head=str(self.config.get("guard_head", "")) or None,
                guard_logits=self.native,
                native_streaming=self.native,
                interrupt_policy=bool(self.config.get("interrupt_policy", False)),
                query_scoring=self.native,
                capabilities=capabilities,
                checked_at=datetime.now(timezone.utc).isoformat(),
            )
        except Exception as exc:
            return BackendHealth(
                backend_id=self.backend_id,
                label=str(self.config.get("label", self.backend_id)),
                type=self.kind,
                status="unreachable",
                mode=mode,
                model=self.model,
                variant=str(self.config.get("variant", "")) or None,
                guard_logits=self.native,
                native_streaming=self.native,
                interrupt_policy=bool(self.config.get("interrupt_policy", False)),
                capabilities=capabilities,
                detail=(f"http_{exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError)
                        else "model_missing" if isinstance(exc, ValueError) and str(exc) == "model_missing"
                        else type(exc).__name__),
                checked_at=datetime.now(timezone.utc).isoformat(),
            )

    async def model_info(self) -> ModelInfo:
        return ModelInfo(
            id=self.model,
            capabilities={
                "chat_completions": True,
                "responses": False,
                "streaming": True,
                "pguard_native": self.native,
            },
        )

