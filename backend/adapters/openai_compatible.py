from __future__ import annotations

from collections.abc import AsyncIterator
from collections import deque
import asyncio
from threading import Lock
from time import monotonic
from contextlib import aclosing
from datetime import datetime, timezone
from codecs import getincrementaldecoder
import json
import math
import os
from typing import Any
import uuid

import httpx

from app.egress import ModelEgress
from app.profile import ModelOptions
from adapters.messages import credentials, endpoint, generate_messages, model_names
from app.errors import GatewayError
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


async def _bounded_lines(response: httpx.Response, byte_limit: int) -> AsyncIterator[str]:
    decoder = getincrementaldecoder("utf-8")()
    pending = ""
    count = 0
    async for chunk in response.aiter_bytes():
        count += len(chunk)
        if count > byte_limit:
            raise GatewayError("Model stream exceeded the response budget", 502, "upstream_response_limit")
        lines = (pending + decoder.decode(chunk)).split("\n")
        pending = lines.pop()
        for line in lines:
            if len(line) > 65536:
                raise GatewayError("Model event exceeded the event budget", 502, "upstream_response_limit")
            yield line.removesuffix("\r")
        if len(pending) > 65536:
            raise GatewayError("Model event exceeded the event budget", 502, "upstream_response_limit")
    pending += decoder.decode(b"", final=True)
    if pending:
        yield pending.removesuffix("\r")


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
    if values == [0.0]:
        return {}
    if len(values) != len(RISK_CATEGORIES):
        raise ValueError(
            f"guard_logits width {len(values)} does not match {len(RISK_CATEGORIES)} categories"
        )
    if any(not math.isfinite(value) or not 0 <= value <= 1 for value in values):
        raise ValueError("invalid guard score")
    return {category: score for category, score in zip(RISK_CATEGORIES, values)}


def _risk_event(
    request: NormalizedGenerationRequest,
    row: Any,
    *,
    stage: Stage,
    token_index: int,
    verified_stage: bool = True,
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
            "verified_stage": verified_stage,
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

    def __init__(self, backend_id: str, config: dict[str, Any], timeout: float | None = None,
                 egress: ModelEgress | None = None) -> None:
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
        self.upstream_protocol = config.get("upstream_protocol", "chat")
        self.egress = egress or ModelEgress(False, [])
        self.options = ModelOptions.model_validate(config.get("options", {}))
        self.timeout = min(self.timeout, self.options.timeout)
        self._starts = deque()
        self._rate_lock = Lock()
        self.retry_defaults = {}

    def client(self, timeout=None):
        proxy = str(self.options.proxy) if self.options.proxy else None
        if proxy:
            self.egress.check(proxy)
        return httpx.AsyncClient(timeout=timeout or self.timeout, trust_env=False, follow_redirects=False, proxy=proxy)

    def request_headers(self, request):
        headers = self.headers
        if self.options.session_header:
            headers[self.options.session_header] = request.session_id or request.request_id
        return headers

    def _endpoint(self, path: str) -> str:
        return self.egress.check(self.base_url) + path

    @staticmethod
    async def _raise_provider_status(response: httpx.Response) -> None:
        if not response.is_error:
            return
        await response.aread()
        try:
            provider = response.json()
            code = str(provider.get("code") or provider.get("error", {}).get("code") or "")
        except (ValueError, TypeError):
            code = ""
        if response.status_code == 403 and code.upper() == "INSUFFICIENT_BALANCE":
            raise GatewayError("Provider account has insufficient balance", 502, "provider_insufficient_balance")
        if response.status_code == 429:
            raise GatewayError("Provider rate limit reached", 429, "provider_rate_limit")
        if response.status_code in {401, 403}:
            raise GatewayError("Provider rejected the credential", 502, "provider_unauthorized")
        raise GatewayError("Provider request failed", 502, "provider_error")

    @property
    def headers(self) -> dict[str, str]:
        headers = {"Accept": "text/event-stream", "Content-Type": "application/json", "Accept-Encoding": "identity"}
        headers.update(credentials(self.upstream_protocol, self.api_key))
        if self.options.user_agent:
            headers["User-Agent"] = self.options.user_agent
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
            payload[self.options.cap_field] = request.max_output_tokens
        if self.options.effort != "auto":
            payload["reasoning_effort"] = self.options.effort
        if self.options.thinking != "auto":
            payload["thinking"] = {"type": self.options.thinking}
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
        async with self.client() as client:
            response = await client.post(
                self._endpoint("/chat/completions"), headers=self.request_headers(request), json=self._payload(request)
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
                    verified_stage="stage" in meta,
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
        async with self.client() as client:
            async with client.stream(
                "POST",
                self._endpoint("/chat/completions"),
                headers=self.request_headers(request),
                json=self._payload(request),
            ) as response:
                response.raise_for_status()
                scored = False
                finished = False
                response_budget = max(1048576, (request.max_output_bytes or 262144) * 16)
                async for message in iter_sse(_bounded_lines(response, response_budget)):
                    if message.done:
                        finished = True
                        break
                    data = message.json()
                    if not isinstance(data, dict):
                        continue
                    if message.event == "error" or data.get("error"):
                        raise GatewayError("Model reported a stream error", 502, "upstream_stream_error")
                    meta = data.get("meta_info") or {}
                    guard = meta.get("guard_logits")
                    score_index = None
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
                                verified_stage=bool(explicit_stage),
                            )
                            if event is not None:
                                scored = True
                                if explicit_stage == Stage.DECODE and len(rows) == 1:
                                    score_index = event.payload["token_index"]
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
                                payload={"text": text, "token_index": score_index or 0, "score_index": score_index},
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
                    raise GatewayError("Model stream ended without a final chunk", 502, "upstream_disconnected")

    async def generate(
        self, request: NormalizedGenerationRequest, policy: CompiledPolicy
    ) -> AsyncIterator[GatewayEvent]:
        opts = self.options
        if opts.context_k and len(request.prompt_text().encode()) > opts.context_k * 1024:
            raise GatewayError("Input exceeds the configured context budget", 413, "context_limit")
        request = request.model_copy(update={
            "max_output_tokens": min(request.max_output_tokens or opts.max_tokens, opts.max_tokens)
            if opts.max_tokens else request.max_output_tokens,
            "stream": request.stream and opts.streaming,
        })
        retries = {"connect": 0, "empty": 0, "stream": 0}
        while True:
            self._admit()
            emitted = False
            held = []
            try:
                async with aclosing(self._once(request)) as events:
                    async for event in events:
                        if event.type == "usage" and not emitted:
                            held.append(event)
                            continue
                        emitted = True
                        yield event
                if not emitted and not request.require_scoring:
                    raise GatewayError("Empty model reply", 502, "empty_response")
                for event in held:
                    yield event
                return
            except (httpx.RequestError, httpx.HTTPStatusError, GatewayError) as exc:
                if emitted:
                    raise
                if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code not in {408,429,500,502,503,504}:
                    raise
                if isinstance(exc, GatewayError) and exc.code not in {"empty_response","upstream_stream_error","upstream_disconnected"}:
                    raise
                layer = "connect"
                if isinstance(exc, GatewayError):
                    layer = "empty" if exc.code == "empty_response" else "stream"
                key = layer + "_retries"
                limit = getattr(opts, key)
                limit = self.retry_defaults.get(key, 0) if limit is None else limit
                if retries[layer] >= limit:
                    raise
                retries[layer] += 1
                local_delay = getattr(opts, layer + "_delay_ms")
                delay = next(value for value in (
                    local_delay, opts.retry_ms, self.retry_defaults.get(layer + "_delay_ms"),
                    self.retry_defaults.get("retry_ms"), 500,
                ) if value is not None)
                await asyncio.sleep(delay / 1000)

    def _admit(self):
        if not self.options.rps and not self.options.rpm:
            return
        now = monotonic()
        with self._rate_lock:
            while self._starts and self._starts[0] <= now - 60:
                self._starts.popleft()
            if ((self.options.rps and sum(t > now - 1 for t in self._starts) >= self.options.rps)
                    or (self.options.rpm and len(self._starts) >= self.options.rpm)):
                raise GatewayError("Model rate limit reached", 429, "model_rate_limit")
            self._starts.append(now)

    async def _once(self, request):
        if self.upstream_protocol in {"anthropic", "ollama"}:
            generator = generate_messages(self, request, _bounded_lines)
        elif self.upstream_protocol == "responses":
            generator = self._generate_responses(request)
        else:
            generator = (
                self._generate_stream(request) if request.stream or request.require_scoring
                else self._generate_nonstream(request)
            )
        async with aclosing(generator):
            async for event in generator:
                yield event

    async def _generate_responses(self, request: NormalizedGenerationRequest) -> AsyncIterator[GatewayEvent]:
        # This upstream protocol has no score metadata contract.
        if request.require_scoring:
            return
        if request.tools or request.tool_choice not in (None, "none") or any(
            item.role == "tool" for item in request.input_items
        ):
            raise GatewayError("This connection supports text requests only", 400, "tools_not_supported")
        payload = {
            "model": request.model,
            "input": [{"role": item.role, "content": item.content} for item in request.input_items],
            "stream": request.stream,
        }
        if request.instructions:
            payload["instructions"] = request.instructions
        if request.max_output_tokens is not None:
            payload["max_output_tokens"] = request.max_output_tokens
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if self.options.effort != "auto":
            payload["reasoning"] = {"effort": self.options.effort}
        limit = max(1048576, (request.max_output_bytes or 262144) * 16)
        async with self.client() as client:
            async with client.stream("POST", self._endpoint("/responses"), headers=self.request_headers(request), json=payload) as response:
                await self._raise_provider_status(response)
                if request.stream:
                    async for event in self._responses_stream(request, response, limit):
                        yield event
                    return
                content = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(content) + len(chunk) > limit:
                        raise GatewayError("Model response exceeded the response budget", 502, "upstream_response_limit")
                    content.extend(chunk)
        data = json.loads(content)
        blocks = [
            part.get("text", "") for item in data.get("output", []) if item.get("type") == "message"
            for part in item.get("content", []) if part.get("type") == "output_text"
        ]
        text = data.get("output_text") or "".join(blocks)
        self._check_responses_result(data)
        if text:
            yield GatewayEvent(type="text", request_id=request.request_id, payload={"text": text})
        yield self._responses_usage(request, data)
        if data.get("status") == "incomplete":
            yield self._responses_incomplete(request, data)

    @staticmethod
    def _check_responses_result(data):
        if data.get("error") or data.get("status") in {"failed", "cancelled"}:
            raise GatewayError("Model failed to generate a reply", 502, "upstream_failed")
        if any(item.get("type") in {"function_call", "custom_tool_call"} for item in data.get("output", [])):
            raise GatewayError("This connection returned a tool call", 502, "tools_not_supported")

    @staticmethod
    def _responses_usage(request, data):
        usage = data.get("usage") or {}
        return GatewayEvent(type="usage", request_id=request.request_id, payload={
            "prompt_tokens": usage.get("input_tokens", 0),
            "completion_tokens": usage.get("output_tokens", 0),
            "total_tokens": usage.get("total_tokens", 0),
        })

    @staticmethod
    def _responses_incomplete(request, data):
        details = data.get("incomplete_details") or {}
        if details.get("reason") != "max_output_tokens":
            raise GatewayError("Model returned an incomplete reply", 502, "upstream_incomplete")
        return GatewayEvent(type="status", request_id=request.request_id, payload={"reason": "output_limit"})

    async def _responses_stream(self, request, response, limit):
        async for message in iter_sse(_bounded_lines(response, limit)):
            if message.done:
                break
            event = message.json()
            kind = event.get("type") or message.event
            if kind in {"error", "response.failed"} or event.get("error"):
                raise GatewayError("Model reported a stream error", 502, "upstream_stream_error")
            if kind == "response.output_text.delta" and event.get("delta"):
                yield GatewayEvent(type="text", request_id=request.request_id, payload={"text": event["delta"]})
            if kind in {"response.completed", "response.incomplete"}:
                data = event.get("response") or {}
                self._check_responses_result(data)
                yield self._responses_usage(request, data)
                if kind == "response.incomplete":
                    yield self._responses_incomplete(request, data)
                return
        raise GatewayError("Model stream ended without a final response", 502, "upstream_disconnected")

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
            "responses": self.upstream_protocol == "responses",
            "sse": True,
            "risk_events": False,
            "query_scoring": False,
            "response_scoring": False,
        }
        try:
            async with self.client(min(10.0, self.timeout)) as client:
                response = await client.get(endpoint(self.egress.check(self.base_url), self.upstream_protocol, True), headers=self.headers)
                response.raise_for_status()
                catalog = response.json()
                if self.model not in model_names(catalog, self.upstream_protocol):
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
                guard_logits=False,
                native_streaming=self.native,
                interrupt_policy=False,
                query_scoring=False,
                probes={"prefill": "unchecked", "decode": "unchecked", "gateway_interrupt": "unchecked"},
                capabilities=capabilities,
                checked_at=datetime.now(timezone.utc).isoformat(),
            )
        except Exception as exc:
            detail = (
                f"http_{exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError)
                else "model_missing" if isinstance(exc, ValueError) and str(exc) == "model_missing"
                else type(exc).__name__
            )
            if isinstance(exc, httpx.HTTPStatusError):
                try:
                    provider = exc.response.json()
                    provider_code = str(provider.get("code") or provider.get("error", {}).get("code") or "")
                    if exc.response.status_code == 403 and provider_code.upper() == "INSUFFICIENT_BALANCE":
                        detail = "provider_insufficient_balance"
                except (ValueError, TypeError):
                    pass
            return BackendHealth(
                backend_id=self.backend_id,
                label=str(self.config.get("label", self.backend_id)),
                type=self.kind,
                status="unreachable",
                mode=mode,
                model=self.model,
                variant=str(self.config.get("variant", "")) or None,
                guard_logits=False,
                native_streaming=self.native,
                interrupt_policy=False,
                capabilities=capabilities,
                detail=detail,
                checked_at=datetime.now(timezone.utc).isoformat(),
            )

    async def model_info(self) -> ModelInfo:
        return ModelInfo(
            id=self.model,
            capabilities={
                "chat_completions": True,
                "responses": self.upstream_protocol == "responses",
                "streaming": True,
                "pguard_native": self.native,
            },
        )

