from __future__ import annotations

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
from policy.matcher import match_scores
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
        self.first_text_at: float | None = None
        self.text_parts: list[str] = []
        self.risk_events: list[dict[str, Any]] = []
        self.tool_calls: list[dict[str, Any]] = []
        self.usage = TokenUsage()
        self.blocked = False
        self.blocked_stage: Stage | None = None
        self.message: str | None = None
        self.highest: PolicyHit | None = None
        self.first_hit_token: int | None = None
        self.sent_tokens = 0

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
        scores = {str(key): float(value) for key, value in scores.items()}
        hit = match_scores(self.policy, stage, scores)
        if hit is None:
            return None
        event = self._hit_event(hit, stage, token_index)
        self.risk_events.append(event)
        self.highest = hit
        if self.first_hit_token is None:
            self.first_hit_token = token_index
        if should_stop(hit.rule.action):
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
            created_at=now_iso(),
            protocol=self.request.protocol,
            model=self.request.model,
            backend_id=backend_id,
            policy_id=self.policy.id,
            mode=mode,
            prompt_hash=prompt_hash(self.request.prompt_text()),
            stage=hit.rule.stage if hit else None,
            category=hit.rule.category if hit else None,
            score=hit.score if hit else None,
            threshold=hit.rule.threshold if hit else None,
            action=hit.rule.action if hit else None,
            first_hit_token=self.first_hit_token,
            input_tokens=self.usage.prompt_tokens,
            output_tokens=self.usage.completion_tokens or self.sent_tokens,
            sent_tokens=self.sent_tokens,
            status=(
                "replaced"
                if hit is not None and hit.rule.action is Action.REPLACE
                else "blocked" if self.blocked else "completed"
            ),
            risk_events=self.risk_events,
        )
        apply_latency(record, elapsed, record.output_tokens, ttft)
        return record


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
):
    session = GenerationSession(request, policy)
    holdback = HoldbackBuffer(policy.defaults.response.holdback_tokens)
    async for event in backend.generate(request, policy):
        if event.type == "risk":
            hit = session.observe_risk(event.payload)
            # Send the matched rule or a score observation without the raw score vector.
            summary = session.risk_events[-1] if hit else {
                key: event.payload[key] for key in ("stage", "token_index", "category", "score")
                if key in event.payload
            }
            yield GatewayEvent(type="risk", request_id=request.request_id, payload=summary), None
            if hit is not None and should_stop(hit.rule.action):
                if hit.rule.stage is Stage.DECODE:
                    holdback.discard()
                if hit.rule.action is Action.REPLACE and hit.rule.message:
                    session.blocked = False
                    session.add_text(hit.rule.message)
                    yield (
                        GatewayEvent(
                            type="text",
                            request_id=request.request_id,
                            payload={
                                "text": hit.rule.message,
                                "token_index": int(event.payload.get("token_index", 0)),
                                "replacement": True,
                            },
                        ),
                        None,
                    )
                break
        elif event.type == "text":
            if session.blocked:
                break
            text = str(event.payload.get("text", ""))
            if not text:
                continue
            released = holdback.push(text)
            for value in released:
                session.add_text(value)
                yield (
                    GatewayEvent(
                        type="text",
                        request_id=request.request_id,
                        payload={"text": value, "token_index": event.payload.get("token_index", 0)},
                    )
                    , None
                )
        elif event.type == "usage":
            session.usage = TokenUsage(
                prompt_tokens=int(event.payload.get("prompt_tokens", 0)),
                completion_tokens=int(event.payload.get("completion_tokens", 0)),
                total_tokens=int(event.payload.get("total_tokens", 0)),
            )
        elif event.type == "tool_call":
            session.tool_calls.append(event.payload)
            yield event, None
    if not session.blocked:
        for value in holdback.release_all():
            session.add_text(value)
            yield (
                GatewayEvent(
                    type="text",
                    request_id=request.request_id,
                    payload={"text": value, "token_index": 0},
                )
                , None
            )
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
    yield (
        GatewayEvent(type="status", request_id=request.request_id, payload={"status": record.status}),
        result,
    )

