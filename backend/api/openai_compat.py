from __future__ import annotations

import asyncio
from contextlib import aclosing
import logging
from typing import Any

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import Response, StreamingResponse
import anyio
import httpx

from app.errors import GatewayError
from app.auth import InferencePrincipal, api_client_or_session, security
from app.gateway import (
    GatewayEvent,
    GenerationResult,
    GenerationSession,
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
logger = logging.getLogger(__name__)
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
    principal: InferencePrincipal,
) -> tuple[str, CompiledPolicy]:
    runtime = _runtime(request)
    if principal.binding:
        binding = principal.binding
        if (backend_header or policy_header or (pguard and (pguard.backend or pguard.policy))):
            raise GatewayError("Routing is fixed by application credentials", 403, "application_routing_fixed")
        try:
            policy = runtime.policy(binding.policy_id)
            backend = runtime.backend(binding.backend_id)
        except KeyError as exc:
            raise GatewayError("Application binding is unavailable", 503, "application_binding_unavailable") from exc
        if binding.model_id is not None and binding.model_id != backend.model:
            raise GatewayError("The application model changed. Issue a new key.", 503, "application_model_changed")
        if not policy.enabled or not policy.rules or (runtime.production and backend.mode == "mock_native"):
            raise GatewayError("Application protection is unavailable", 503, "application_binding_unavailable")
        return binding.backend_id, policy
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
        if runtime.production or policy_header or not credentials or request.app.state.auth.verify(credentials.credentials) is None:
            raise GatewayError("Unprotected comparison requires a console session", 403, "console_only")
        return backend_id, UNPROTECTED
    try:
        return backend_id, runtime.policy(policy_id)
    except KeyError as exc:
        raise GatewayError(f"unknown policy: {policy_id}", 404, "policy_not_found") from exc


@router.get("/models")
async def list_models(request: Request, principal: InferencePrincipal = Depends(api_client_or_session)) -> dict[str, Any]:
    runtime = _runtime(request)
    models = []
    for backend_id in ([principal.binding.backend_id] if principal.binding else runtime.backends):
        if backend_id not in runtime.backends:
            continue
        model = await runtime.backends[backend_id].model_info()
        payload = model.model_dump()
        payload["backend_id"] = backend_id
        models.append(payload)
    return {"object": "list", "data": models}


@router.get("/requests/{request_id}")
async def get_request_result(request_id: str, request: Request,
                             principal: InferencePrincipal = Depends(api_client_or_session)):
    record = await asyncio.to_thread(_runtime(request).audit.get, request_id)
    if not record or (record.get("protection") or {}).get("application_id") != principal.application_id:
        raise GatewayError("Request not found", 404, "request_not_found")
    return {key: record[key] for key in ("request_id", "status", "protection", "action", "stage", "sent_tokens")}


@router.post("/chat/completions")
async def chat_completions(
    payload: ChatCompletionRequest,
    request: Request,
    x_pguard_backend: str | None = Header(default=None),
    x_pguard_policy: str | None = Header(default=None),
    principal: InferencePrincipal = Depends(api_client_or_session),
):
    backend_id, policy = await choose_context(request, payload.pguard, x_pguard_backend, x_pguard_policy, principal)
    normalized = normalize_chat(payload, backend_id, policy.id, request.state.request_id)
    return await serve(request, normalized, policy, principal)


@router.post("/responses")
async def responses(
    payload: ResponsesRequest,
    request: Request,
    x_pguard_backend: str | None = Header(default=None),
    x_pguard_policy: str | None = Header(default=None),
    principal: InferencePrincipal = Depends(api_client_or_session),
):
    backend_id, policy = await choose_context(request, payload.pguard, x_pguard_backend, x_pguard_policy, principal)
    normalized = normalize_responses(payload, backend_id, policy.id, request.state.request_id)
    return await serve(request, normalized, policy, principal)


async def serve(request, normalized, policy, principal):
    runtime = _runtime(request)
    limits = runtime.settings.limits
    request_id = normalized.request_id
    backend = runtime.backend(normalized.backend_id)
    chat = normalized.protocol == "chat_completions"
    required = principal.binding is not None or runtime.production
    if required:
        if normalized.model != backend.model:
            raise GatewayError("Model does not match the bound connection", 403, "model_not_allowed")
        if not policy.enabled or not policy.rules or (runtime.production and backend.mode == "mock_native"):
            raise GatewayError("Production protection is unavailable", 503, "protection_unavailable")
    normalized.require_scoring = required
    normalized.application_id = principal.application_id
    normalized.max_output_tokens = min(normalized.max_output_tokens or limits.max_output_tokens, limits.max_output_tokens)
    normalized.max_output_bytes = limits.max_output_bytes
    session = GenerationSession(normalized, policy)
    response_id = f"resp_{request_id.removeprefix('req_')}"
    finished = False

    async def persist(record):
        nonlocal finished
        with anyio.CancelScope(shield=True):
            try:
                await asyncio.to_thread(runtime.audit.save, record)
            except Exception as exc:
                finished = True
                logger.error("Audit write failed for %s", request_id)
                try:
                    await asyncio.to_thread(runtime.audit.save_failure, record)
                except Exception:
                    logger.exception("Audit fallback failed for %s", request_id)
                raise GatewayError("Audit write failed", 503, "audit_write_failed") from exc
            if record.status != "in_progress":
                finished = True

    async def status(code):
        session.failure = code
        await persist(session.finish_record(normalized.backend_id, backend.mode))

    async def record_disconnect():
        if finished:
            return
        try:
            await status("client_cancelled")
        except GatewayError:
            pass

    if policy.enabled and (normalized.tools or normalized.tool_choice not in (None, "none")
                           or any(item.role == "tool" or getattr(item, "tool_calls", None)
                                  for item in normalized.input_items)):
        await status("tool_calls_disabled")
        raise GatewayError("Protected routes do not allow tools", 400, "tool_calls_disabled")

    async def run():
        acquired = runtime.inference_slots.acquire(blocking=False)
        try:
            if not acquired:
                raise GatewayError("Inference capacity is busy", 429, "inference_busy")
            end_time = request.state.deadline
            async with aclosing(stream_backend(backend, normalized, policy, session)) as events:
                while True:
                    try:
                        async with asyncio.timeout_at(end_time):
                            event, result = await anext(events)
                    except StopAsyncIteration:
                        break
                    if result is not None:
                        await persist(result.record)
                        yield result
                    else:
                        yield event
        except (asyncio.CancelledError, GeneratorExit):
            await record_disconnect()
            raise
        except Exception as exc:
            if isinstance(exc, GatewayError) and exc.code == "audit_write_failed":
                raise
            if isinstance(exc, GatewayError):
                error = exc
            elif isinstance(exc, (TimeoutError, httpx.TimeoutException)):
                error = GatewayError("Model exceeded its time limit", 504, "upstream_timeout")
            elif isinstance(exc, (httpx.RemoteProtocolError, httpx.ReadError)):
                error = GatewayError("Model connection was interrupted", 502, "upstream_disconnected")
            else:
                error = GatewayError("Model response failed", 502, "upstream_failed")
            await status(error.code)
            raise error from (None if error is exc else exc)
        finally:
            if acquired:
                runtime.inference_slots.release()

    await status("in_progress")
    session.failure = None
    if not normalized.stream:
        async def consume():
            async with aclosing(run()) as events:
                async for item in events:
                    if isinstance(item, GenerationResult):
                        return chat_payload(item) if chat else responses_payload(item)
            raise GatewayError("Model returned no result", 502, "upstream_failed")

        generation = asyncio.create_task(consume())
        disconnect = asyncio.create_task(_wait_for_disconnect(request))
        try:
            done, _ = await asyncio.wait({generation, disconnect}, return_when=asyncio.FIRST_COMPLETED)
            if generation in done:
                return generation.result()
            return Response(status_code=499)
        finally:
            for task in (generation, disconnect):
                if not task.done():
                    task.cancel()
            with anyio.CancelScope(shield=True):
                await asyncio.gather(generation, disconnect, return_exceptions=True)
                await record_disconnect()

    async def event_stream():
        try:
            if not chat:
                yield responses_event("response.created", {
                    "response": {"id": response_id, "status": "in_progress"}, "request_id": request_id,
                })
            async with aclosing(run()) as events:
                async for item in events:
                    if isinstance(item, GenerationResult):
                        if chat:
                            reason = chat_payload(item)["choices"][0]["finish_reason"]
                            final = chat_chunk(request_id, normalized.model, finish_reason=reason)
                            final.update(pguard=policy_summary(item), usage=item.usage.model_dump())
                            yield encode_sse(final)
                            yield encode_sse("[DONE]")
                        else:
                            yield responses_event("response.completed", {"response": responses_payload(item)})
                    elif item.type == "text":
                        text = item.payload["text"]
                        if chat:
                            yield encode_sse(chat_chunk(request_id, normalized.model, text=text))
                        else:
                            yield responses_event("response.output_text.delta", {"response_id": response_id, "delta": text})
                    elif item.type == "risk" and normalized.pguard.debug_events:
                        yield encode_sse(item.payload, event="pguard.risk", event_id=request_id)
                    elif item.type == "tool_call" and chat:
                        yield encode_sse(chat_chunk(request_id, normalized.model, tool_calls=item.payload["tool_calls"]))
        except GatewayError as exc:
            yield encode_sse({"error": {"code": exc.code, "message": exc.message, "request_id": request_id}}, event="error")

    return ClosingStreamingResponse(event_stream(), record_disconnect, media_type="text/event-stream")


async def _wait_for_disconnect(request: Request):
    while (await request.receive())["type"] != "http.disconnect":
        pass


class ClosingStreamingResponse(StreamingResponse):
    def __init__(self, content, on_close, **kwargs):
        super().__init__(content, **kwargs)
        self.on_close = on_close

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            with anyio.CancelScope(shield=True):
                try:
                    await self.body_iterator.aclose()
                finally:
                    await self.on_close()

