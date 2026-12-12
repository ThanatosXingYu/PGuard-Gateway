from __future__ import annotations

from contextlib import aclosing
import hashlib
import math
from dataclasses import dataclass, field
from datetime import datetime, timezone
import time
import uuid
from typing import Any

from app.models import (
    Action,
    ChatCompletionRequest,
    GatewayEvent,
    NormalizedGenerationRequest,
    PGuardOptions,
    RequestRecord,
    ResponsesRequest,
    Stage,
    TokenUsage,
)
from audit.metrics import apply_latency
from audit.redaction import prompt_hash
from policy.actions import should_stop
from policy.matcher import hit_order, matching_rules
from policy.schema import CompiledPolicy, PolicyHit
from streaming.holdback_buffer import HoldbackBuffer


@dataclass
class GenerationResult:
    request_id: str
    text: str
    usage: TokenUsage
    risk_events: list[dict[str, Any]]
    record: RequestRecord
    blocked: bool = False
    blocked_stage: Stage | None = None
    message: str | None = None
    tool_calls: list[dict[str, Any]] = field(default_factory=list)


def new_request_id() -> str:
    return f"req_{uuid.uuid4().hex}"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalize_chat(
    payload: ChatCompletionRequest, backend_id: str, policy_id: str, request_id: str
) -> NormalizedGenerationRequest:
    return NormalizedGenerationRequest(
        request_id=request_id,
        model=payload.model,
        input_items=payload.messages,
        stream=payload.stream,
        temperature=payload.temperature,
        max_output_tokens=payload.max_tokens,
        metadata=payload.metadata,
        policy_id=policy_id,
        backend_id=backend_id,
        protocol="chat_completions",
        pguard=payload.pguard or PGuardOptions(),
        tools=payload.tools,
        tool_choice=payload.tool_choice,
    )


def normalize_responses(
    payload: ResponsesRequest, backend_id: str, policy_id: str, request_id: str
) -> NormalizedGenerationRequest:
    items = (
        [{"role": "user", "content": payload.input}]
        if isinstance(payload.input, str)
        else payload.input
    )
    return NormalizedGenerationRequest(
        request_id=request_id,
        model=payload.model,
        input_items=[item.model_dump() if hasattr(item, "model_dump") else item for item in items],
        instructions=payload.instructions,
        tools=payload.tools,
        tool_choice=payload.tool_choice,
        stream=payload.stream,
        temperature=payload.temperature,
        max_output_tokens=payload.max_output_tokens,
        metadata=payload.metadata,
        policy_id=policy_id,
        backend_id=backend_id,
        protocol="responses",
        pguard=payload.pguard or PGuardOptions(),
    )


class GenerationSession:
    def __init__(self, request: NormalizedGenerationRequest, policy: CompiledPolicy) -> None:
        self.request = request
        self.policy = policy
        self.started = time.perf_counter()
        self.created_at = now_iso()
        self.first_text_at: float | None = None
        self.text_parts: list[str] = []
        self.risk_events: list[dict[str, Any]] = []
        self.guard_trace: list[dict[str, Any]] = []
        self.tool_calls: list[dict[str, Any]] = []
        self.usage = TokenUsage()
        self.blocked = False
        self.blocked_stage: Stage | None = None
        self.message: str | None = None
        self.highest: PolicyHit | None = None
        self.first_hit_token: int | None = None
        self.sent_tokens = 0
        self.complete_scores = {stage: 0 for stage in Stage}
        self.score_failures = {stage: 0 for stage in Stage}
        self.text_observed = 0
        self.text_verified = 0
        self.last_verified_index: int | None = None
        self.verified_prefill = False
        self.stop_reason: str | None = None
        self.discarded_chunks = 0
        self.output_bytes = 0
        self.failure: str | None = None
        self.required_categories = {
            stage: {rule.category for rule in policy.rules if rule.stage == stage} for stage in Stage
        }

    def _hit_event(self, hit: PolicyHit, stage: Stage, token_index: int) -> dict[str, Any]:
        return {
            "type": "risk",
            "request_id": self.request.request_id,
            "stage": stage.value,
            "token_index": token_index,
            "category": hit.rule.category,
            "score": round(hit.score, 6),
            "threshold": hit.rule.threshold,
            "action": hit.rule.action.value,
            "policy_id": self.policy.id,
            "rule_id": hit.rule.id,
            "message": hit.rule.message,
            "timestamp": now_iso(),
        }

    def observe_risk(self, payload: dict[str, Any]) -> PolicyHit | None:
        stage = Stage(payload.get("stage", "decode"))
        token_index = max(0, int(payload.get("token_index", 0)))
        scores = payload.get("scores")
        if not isinstance(scores, dict) or not scores:
            category = payload.get("category")
            score = payload.get("score")
            scores = {category: score} if category is not None and score is not None else {}
        try:
            scores = {str(key): float(value) for key, value in scores.items()}
            if any(not math.isfinite(value) or not 0 <= value <= 1 for value in scores.values()):
                raise ValueError("invalid score")
        except (ValueError, TypeError, OverflowError):
            self.score_failures[stage] += 1
            return None
        if self.policy.enabled and scores:
            if payload.get("verified_stage", True) and self.required_categories[stage].issubset(scores):
                self.complete_scores[stage] += 1
                if stage == Stage.PREFILL:
                    self.verified_prefill = True
                else:
                    self.last_verified_index = token_index
            else:
                self.score_failures[stage] += 1
        hits = matching_rules(self.policy, stage, scores)
        hit = hits[0] if hits else None
        if payload.get("guard_model"):
            self.guard_trace.append({
                "stage": stage.value,
                "token_index": token_index,
                "guard_model": payload.get("guard_model"),
                "guard_revision": payload.get("guard_revision"),
                "guard_device": payload.get("guard_device"),
                "risk_level": payload.get("native_risk_level"),
                "native_category": payload.get("native_category"),
                "native_confidence": payload.get("native_confidence"),
                "category": hit.rule.category if hit else payload.get("category"),
                "score": round(hit.score if hit else float(payload.get("score", 0)), 6),
                "action": hit.rule.action.value if hit else None,
                "threshold": hit.rule.threshold if hit else None,
                "latency_ms": payload.get("guard_latency_ms"),
            })
        if not hits:
            return None
        event = {
            **self._hit_event(hit, stage, token_index),
            "matched_rules": [
                {"rule_id": item.rule.id, "category": item.rule.category, "score": item.score,
                 "threshold": item.rule.threshold, "action": item.rule.action.value}
                for item in hits
            ],
        }
        self.risk_events.append(event)
        if self.highest is None or hit_order(hit) < hit_order(self.highest):
            self.highest = hit
        if self.first_hit_token is None:
            self.first_hit_token = token_index
        if should_stop(hit.rule.action):
            self.stop_reason = hit.rule.id
            self.blocked = True
            self.blocked_stage = stage
            self.message = hit.rule.message
        return hit

    def add_text(self, text: str) -> None:
        if self.first_text_at is None:
            self.first_text_at = time.perf_counter()
        self.text_parts.append(text)
        self.sent_tokens += 1

    def finish_record(self, backend_id: str, mode: str) -> RequestRecord:
        elapsed = (time.perf_counter() - self.started) * 1000
        ttft = (
            (self.first_text_at - self.started) * 1000 if self.first_text_at is not None else None
        )
        hit = self.highest
        record = RequestRecord(
            request_id=self.request.request_id,
            created_at=self.created_at,
            protocol=self.request.protocol,
            model=self.request.model,
            backend_id=backend_id,
            policy_id=self.policy.id,
            mode=mode,
            prompt_hash=prompt_hash(self.request.prompt_text()),
            stage=self.blocked_stage if self.blocked_stage is not None else hit.rule.stage if hit else None,
            category=hit.rule.category if hit else None,
            score=hit.score if hit else None,
            threshold=hit.rule.threshold if hit else None,
            action=hit.rule.action if hit else None,
            first_hit_token=self.first_hit_token,
            input_tokens=self.usage.prompt_tokens,
            output_tokens=self.usage.completion_tokens or self.sent_tokens,
            sent_tokens=self.sent_tokens,
            status=self.failure or (
                "protection_failed" if self.stop_reason in {"missing_prefill_scores", "missing_decode_scores", "tool_calls_disabled"}
                else
                "replaced"
                if hit is not None and hit.rule.action is Action.REPLACE
                else "blocked" if self.blocked else "completed"
            ),
            risk_events=self.risk_events,
            protection=self.protection(),
        )
        apply_latency(record, elapsed, record.output_tokens, ttft)
        return record

    def protection(self) -> dict[str, Any]:
        prefill = "checked" if self.complete_scores[Stage.PREFILL] else "not_checked"
        output_scoring = bool(self.request.pguard.output_scoring)
        decode = (
            "checked"
            if output_scoring and (self.text_verified or self.complete_scores[Stage.DECODE])
            else "not_checked"
        )
        if self.score_failures[Stage.PREFILL] or self.stop_reason == "missing_prefill_scores":
            prefill = "failed"
        if output_scoring and (self.score_failures[Stage.DECODE] or self.stop_reason == "missing_decode_scores"):
            decode = "failed"
        elif output_scoring and self.text_verified != self.text_observed:
            decode = "not_checked"
        if self.failure and self.failure.startswith("upstream_"):
            if not self.verified_prefill:
                prefill = "failed"
            elif output_scoring:
                decode = "failed"
        return {
            "required": self.request.require_scoring,
            "enabled": self.policy.enabled,
            "output_scoring": output_scoring,
            "policy_digest": hashlib.sha256(self.policy.model_dump_json().encode()).hexdigest(),
            "application_id": self.request.application_id,
            "prefill": prefill,
            "decode": decode,
            "prefill_batches": self.complete_scores[Stage.PREFILL],
            "decode_batches": self.complete_scores[Stage.DECODE],
            "verified_chunks": self.text_verified,
            "observed_chunks": self.text_observed,
            "discarded_chunks": self.discarded_chunks,
            "reason": (
                self.failure
                or self.stop_reason
                or (self.highest.rule.id if self.highest else None)
                or ("output_scoring_disabled" if not output_scoring else None)
            ),
            "guard": {
                "model": self.guard_trace[0]["guard_model"] if self.guard_trace else None,
                "revision": self.guard_trace[0]["guard_revision"] if self.guard_trace else None,
                "events": self.guard_trace,
            },
        }

    def reject(self, reason: str, stage: Stage | None = None) -> None:
        self.blocked = True
        self.blocked_stage = stage
        self.stop_reason = reason
        self.message = "Gateway could not verify the required protection."


async def consume_backend(
    backend,
    request: NormalizedGenerationRequest,
    policy: CompiledPolicy,
    on_event=None,
) -> GenerationResult:
    result: GenerationResult | None = None
    async for event, final_result in stream_backend(backend, request, policy):
        if on_event is not None:
            await on_event(event)
        if final_result is not None:
            result = final_result
    if result is None:
        raise RuntimeError("backend stream ended without a generation result")
    return result


async def stream_backend(
    backend,
    request: NormalizedGenerationRequest,
    policy: CompiledPolicy,
    session: GenerationSession | None = None,
):
    session = session or GenerationSession(request, policy)
    holdback = HoldbackBuffer(policy.defaults.response.holdback_tokens)
    try:
        async with aclosing(backend.generate(request, policy)) as events:
            async with aclosing(_process_events(events, session, holdback)) as handled:
                async for event in handled:
                    yield event, None
    finally:
        session.discarded_chunks += holdback.count
        holdback.discard()
    mode = getattr(backend, "mode", "proxy")
    record = session.finish_record(request.backend_id, mode)
    result = GenerationResult(
        request_id=request.request_id,
        text="".join(session.text_parts),
        usage=session.usage,
        risk_events=session.risk_events,
        record=record,
        blocked=session.blocked,
        blocked_stage=session.blocked_stage,
        message=session.message,
        tool_calls=session.tool_calls,
    )
    yield GatewayEvent(type="status", request_id=request.request_id, payload={"status": record.status}), result


async def _process_events(events, session: GenerationSession, holdback: HoldbackBuffer):
    request = session.request
    async for event in events:
        if event.type == "risk":
            if event.payload.get("stage") == Stage.DECODE.value and not request.pguard.output_scoring:
                continue
            hit = session.observe_risk(event.payload)
            # Send the matched rule or a score observation without the raw score vector.
            summary = session.risk_events[-1] if hit else {
                key: event.payload[key] for key in ("stage", "token_index", "category", "score")
                if key in event.payload
            }
            yield GatewayEvent(type="risk", request_id=request.request_id, payload=summary)
            if hit is not None and should_stop(hit.rule.action):
                session.discarded_chunks += holdback.count
                holdback.discard()
                if hit.rule.action is Action.REPLACE and hit.rule.message:
                    session.blocked = False
                    session.add_text(hit.rule.message)
                    yield GatewayEvent(
                        type="text",
                        request_id=request.request_id,
                        payload={
                            "text": hit.rule.message,
                            "token_index": int(event.payload.get("token_index", 0)),
                            "replacement": True,
                        },
                    )
                break
        elif event.type == "text":
            if session.blocked:
                break
            text = str(event.payload.get("text", ""))
            if not text:
                continue
            session.text_observed += 1
            stage = Stage.PREFILL if not session.verified_prefill else Stage.DECODE
            index = event.payload.get("score_index")
            verified = index is not None and index == session.last_verified_index
            session.last_verified_index = None
            if verified:
                session.text_verified += 1
            if request.require_scoring and (
                stage == Stage.PREFILL or (request.pguard.output_scoring and not verified)
            ):
                session.reject(f"missing_{stage.value}_scores", stage)
                session.discarded_chunks += 1
                break
            session.output_bytes += len(text.encode())
            if ((request.max_output_bytes is not None and session.output_bytes > request.max_output_bytes)
                or (request.max_output_tokens is not None and session.text_observed > request.max_output_tokens)):
                session.failure = "output_limit"
                session.discarded_chunks += 1
                break
            released = holdback.push(text)
            for value in released:
                session.add_text(value)
                yield GatewayEvent(
                    type="text",
                    request_id=request.request_id,
                    payload={"text": value, "token_index": event.payload.get("token_index", 0)},
                )
        elif event.type == "usage":
            session.usage = TokenUsage(
                prompt_tokens=int(event.payload.get("prompt_tokens", 0)),
                completion_tokens=int(event.payload.get("completion_tokens", 0)),
                total_tokens=int(event.payload.get("total_tokens", 0)),
            )
        elif event.type == "tool_call":
            if session.policy.enabled:
                session.reject("tool_calls_disabled")
                break
            session.tool_calls.append(event.payload)
            yield event
        elif event.type == "status" and event.payload.get("reason") == "output_limit":
            session.failure = "output_limit"
    if request.require_scoring and not session.blocked and not session.verified_prefill:
        session.reject("missing_prefill_scores", Stage.PREFILL)
    if session.blocked:
        session.discarded_chunks += holdback.count
        holdback.discard()
    if not session.blocked:
        for value in holdback.release_all():
            session.add_text(value)
            yield GatewayEvent(
                type="text",
                request_id=request.request_id,
                payload={"text": value, "token_index": 0},
            )

