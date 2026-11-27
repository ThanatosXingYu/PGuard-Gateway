from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import StreamingResponse

from app.errors import GatewayError
from app.auth import api_client_or_session, security
from app.gateway import (
    GatewayEvent,
    GenerationResult,
    consume_backend,
    new_request_id,
    normalize_chat,
    normalize_responses,
    stream_backend,
)
from app.models import ChatCompletionRequest, ResponsesRequest
from app.runtime import GatewayRuntime
from app.responses import (
    chat_chunk,
    policy_summary,
    chat_completion_payload as chat_payload,
    responses_event,
    responses_payload,
)
from streaming.sse_parser import encode_sse
from policy.compiler import compile_policy
from policy.schema import CompiledPolicy, PolicyDocument, PolicyDefaults, StageDefaults


router = APIRouter(prefix="/v1", tags=["openai-compatible"], dependencies=[Depends(api_client_or_session)])
UNPROTECTED = compile_policy(PolicyDocument(
    id="playground-unprotected", name="No protection", enabled=False,
    defaults=PolicyDefaults(response=StageDefaults(holdback_tokens=0)),
))


def _runtime(request: Request) -> GatewayRuntime:
    return request.app.state.runtime


async def choose_context(
    request: Request,
    pguard: Any | None,
    backend_header: str | None,
    policy_header: str | None,
) -> tuple[str, CompiledPolicy]:
    runtime = _runtime(request)
    backend_id = backend_header or (pguard.backend if pguard else None) or runtime.settings.defaults.backend_id
    policy_id = (
        policy_header
        or (pguard.policy if pguard else None)
        or runtime.policies.active_id
        or runtime.settings.defaults.policy_id
    )
    if backend_id not in runtime.backends:
        raise GatewayError(f"unknown backend: {backend_id}", 404, "backend_not_found")
    if policy_id == UNPROTECTED.id:
        credentials = await security(request)
        if policy_header or not credentials or request.app.state.auth.verify(credentials.credentials) is None:
            raise GatewayError("Unprotected comparison requires a console session", 403, "console_only")
        return backend_id, UNPROTECTED
    try:
        return backend_id, runtime.policy(policy_id)
    except KeyError as exc:
        raise GatewayError(f"unknown policy: {policy_id}", 404, "policy_not_found") from exc


@router.get("/models")
async def list_models(request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    models = []
    for backend_id in runtime.backends:
        model = await runtime.backends[backend_id].model_info()
        payload = model.model_dump()
        payload["backend_id"] = backend_id
        models.append(payload)
    return {"object": "list", "data": models}


@router.post("/chat/completions")
async def chat_completions(
    payload: ChatCompletionRequest,
    request: Request,
    x_pguard_backend: str | None = Header(default=None),
    x_pguard_policy: str | None = Header(default=None),
):
    runtime = _runtime(request)
    backend_id, policy = await choose_context(request, payload.pguard, x_pguard_backend, x_pguard_policy)
    request_id = new_request_id()
    normalized = normalize_chat(payload, backend_id, policy.id, request_id)
    backend = runtime.backend(backend_id)

    async def persist(result: GenerationResult) -> None:
        await asyncio.to_thread(runtime.audit.save, result.record)

    if not payload.stream:
        try:
            result = await consume_backend(backend, normalized, policy)
        except Exception as exc:
            raise GatewayError(f"backend request failed: {type(exc).__name__}", 502, "backend_error") from exc
        await persist(result)
        return chat_payload(result)

    async def event_stream():
        try:
            result: GenerationResult | None = None
            async for event, final_result in stream_backend(backend, normalized, policy):
                if final_result is not None:
                    result = final_result
                    continue
                if event.type == "text":
                    yield encode_sse(chat_chunk(request_id, normalized.model, text=event.payload.get("text", "")))
                elif event.type == "risk" and payload.pguard and payload.pguard.debug_events:
                    yield encode_sse(event.payload, event="pguard.risk", event_id=request_id)
                elif event.type == "tool_call":
                    yield encode_sse(chat_chunk(request_id, normalized.model, tool_calls=event.payload.get("tool_calls", [])))
            if result is None:
                raise RuntimeError("generation result missing")
            await persist(result)
            final = chat_chunk(request_id, normalized.model, finish_reason="safety" if result.blocked else "stop")
            final.update(pguard=policy_summary(result), usage=result.usage.model_dump())
            yield encode_sse(final)
            yield encode_sse("[DONE]")
        except Exception as exc:
            yield encode_sse({"error": {"message": type(exc).__name__, "type": "server_error"}}, event="error")

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/responses")
async def responses(
    payload: ResponsesRequest,
    request: Request,
    x_pguard_backend: str | None = Header(default=None),
    x_pguard_policy: str | None = Header(default=None),
):
    runtime = _runtime(request)
    backend_id, policy = await choose_context(request, payload.pguard, x_pguard_backend, x_pguard_policy)
    request_id = new_request_id()
    normalized = normalize_responses(payload, backend_id, policy.id, request_id)
    backend = runtime.backend(backend_id)

    if not payload.stream:
        try:
            result = await consume_backend(backend, normalized, policy)
        except Exception as exc:
            raise GatewayError(f"backend request failed: {type(exc).__name__}", 502, "backend_error") from exc
        await asyncio.to_thread(runtime.audit.save, result.record)
        return responses_payload(result)

    async def event_stream():
        response_id = f"resp_{request_id.removeprefix('req_')}"
        yield responses_event("response.created", {"response": {"id": response_id, "status": "in_progress"}})
        result: GenerationResult | None = None
        async for event, final_result in stream_backend(backend, normalized, policy):
            if final_result is not None:
                result = final_result
                continue
            if event.type == "text":
                yield responses_event(
                    "response.output_text.delta",
                    {"response_id": response_id, "delta": event.payload.get("text", "")},
                )
            elif event.type == "risk" and payload.pguard and payload.pguard.debug_events:
                yield responses_event("pguard.risk", {"response_id": response_id, **event.payload})
        if result is None:
            raise RuntimeError("generation result missing")
        await asyncio.to_thread(runtime.audit.save, result.record)
        yield responses_event("response.completed", {"response": responses_payload(result)})

    return StreamingResponse(event_stream(), media_type="text/event-stream")

