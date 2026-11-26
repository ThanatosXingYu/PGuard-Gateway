from __future__ import annotations

from datetime import datetime, timezone
import json
import uuid
from typing import Any

from app.gateway import GenerationResult
from policy.schema import Action


def chat_completion_payload(result: GenerationResult) -> dict[str, Any]:
    policy = {
        "request_id": result.request_id,
        "status": result.record.status,
        "action": result.record.action.value if result.record.action else "allowed",
        "stage": result.record.stage.value if result.record.stage else None,
        "category": result.record.category,
        "score": result.record.score,
        "threshold": result.record.threshold,
        "first_hit_token": result.record.first_hit_token,
        "message": result.message,
    }
    return {
        "id": result.request_id,
        "object": "chat.completion",
        "created": int(datetime.now(timezone.utc).timestamp()),
        "model": result.record.model,
        "choices": [
            {
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": result.text,
                    "tool_calls": result.tool_calls or None,
                },
                "finish_reason": (
                    "safety"
                    if result.blocked and result.record.action is not Action.REPLACE
                    else "stop"
                ),
            }
        ],
        "usage": result.usage.model_dump(),
        "pguard": policy,
    }


def chat_chunk(
    request_id: str,
    model: str,
    text: str = "",
    finish_reason: str | None = None,
    tool_calls: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    delta: dict[str, Any] = {"content": text} if text else {}
    if tool_calls:
        delta["tool_calls"] = tool_calls
    return {
        "id": request_id,
        "object": "chat.completion.chunk",
        "created": int(datetime.now(timezone.utc).timestamp()),
        "model": model,
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}],
    }


def responses_payload(result: GenerationResult) -> dict[str, Any]:
    response_id = f"resp_{result.request_id.removeprefix('req_')}"
    output = []
    if result.text:
        output.append(
            {
                "id": f"msg_{uuid.uuid4().hex}",
                "type": "message",
                "role": "assistant",
                "status": (
                    "incomplete"
                    if result.blocked and result.record.action is not Action.REPLACE
                    else "completed"
                ),
                "content": [
                    {
                        "type": "output_text",
                        "text": result.text,
                        "annotations": [],
                    }
                ],
            }
        )
    return {
        "id": response_id,
        "object": "response",
        "created_at": int(datetime.now(timezone.utc).timestamp()),
        "status": (
            "incomplete"
            if result.blocked and result.record.action is not Action.REPLACE
            else "completed"
        ),
        "model": result.record.model,
        "output": output,
        "output_text": result.text,
        "usage": {
            "input_tokens": result.usage.prompt_tokens,
            "output_tokens": result.usage.completion_tokens,
            "total_tokens": result.usage.total_tokens,
        },
        "pguard": {
            "request_id": result.request_id,
            "action": result.record.action.value if result.record.action else "allowed",
            "stage": result.record.stage.value if result.record.stage else None,
            "category": result.record.category,
            "score": result.record.score,
            "threshold": result.record.threshold,
            "first_hit_token": result.record.first_hit_token,
            "message": result.message,
        },
    }


def responses_event(event_type: str, data: dict[str, Any]) -> str:
    payload = json.dumps({"type": event_type, **data}, ensure_ascii=False, separators=(",", ":"))
    return f"event: {event_type}\ndata: {payload}\n\n"

