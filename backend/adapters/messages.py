"""Text generation for Anthropic Messages and Ollama Chat upstreams."""
from __future__ import annotations

import json

from app.errors import GatewayError
from app.models import GatewayEvent
from streaming.sse_parser import iter_sse


def endpoint(base: str, format: str, models: bool = False) -> str:
    if format == "anthropic":
        return base.removesuffix("/v1") + ("/v1/models" if models else "/v1/messages")
    if format == "ollama":
        return base.removesuffix("/api") + ("/api/tags" if models else "/api/chat")
    return base + ("/models" if models else "/chat/completions")


def credentials(format: str, key: str) -> dict[str, str]:
    if format == "anthropic":
        return {"anthropic-version": "2023-06-01", **({"x-api-key": key} if key else {})}
    return {"Authorization": "Bearer " + key} if key else {}


def model_names(data: dict, format: str) -> list[str]:
    rows = data["models"] if format == "ollama" else data["data"]
    if not isinstance(rows, list):
        raise ValueError("Expected a model list")
    field = "name" if format == "ollama" else "id"
    return list(dict.fromkeys(row[field] for row in rows if isinstance(row, dict)
                              and isinstance(row.get(field), str) and row[field].strip()))


async def generate_messages(adapter, request, bounded_lines):
    if request.require_scoring:
        return
    if request.tools or any(item.role == "tool" for item in request.input_items):
        raise GatewayError("This connection accepts text messages only", 400, "unsupported_tools")
    system = [request.instructions] if request.instructions else []
    messages = []
    for item in request.input_items:
        if isinstance(item.content, list) and any(
                not isinstance(block, dict) or block.get("type") not in {"text", "input_text", "output_text"}
                for block in item.content):
            raise GatewayError("Unsupported content block", 400, "unsupported_content")
        if item.role in {"system", "developer"}:
            system.append(item.text())
        else:
            messages.append({"role": item.role, "content": item.text()})
    anthropic = adapter.upstream_protocol == "anthropic"
    cap = request.max_output_tokens or 1024
    payload = {"model": request.model, "messages": messages, "stream": request.stream}
    if anthropic:
        payload["max_tokens"] = cap
        if system:
            payload["system"] = "\n\n".join(system)
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if adapter.options.thinking == "adaptive":
            payload["thinking"] = {"type": "adaptive"}
        elif adapter.options.thinking == "enabled":
            if cap <= 1024:
                raise GatewayError("Thinking needs more than 1024 output tokens", 400, "thinking_budget")
            payload["thinking"] = {"type": "enabled", "budget_tokens": min(4096, cap - 1)}
        elif adapter.options.thinking == "disabled":
            payload["thinking"] = {"type": "disabled"}
        if adapter.options.effort != "auto":
            payload["output_config"] = {"effort": adapter.options.effort}
    else:
        if system:
            messages.insert(0, {"role": "system", "content": "\n\n".join(system)})
        payload["options"] = {"num_predict": cap}
        if adapter.options.context_k:
            payload["options"]["num_ctx"] = adapter.options.context_k * 1024
        if request.temperature is not None:
            payload["options"]["temperature"] = request.temperature
        if adapter.options.thinking != "auto":
            payload["think"] = adapter.options.thinking != "disabled"
    def event(kind, **fields):
        return GatewayEvent(type=kind, request_id=request.request_id, payload=fields)

    budget = max(1048576, (request.max_output_bytes or 262144) * 16)
    url = endpoint(adapter.egress.check(adapter.base_url), adapter.upstream_protocol)
    async with adapter.client() as client:
        async with client.stream("POST", url, headers=adapter.request_headers(request), json=payload) as response:
            response.raise_for_status()
            if request.stream and anthropic:
                input_tokens = output_tokens = 0
                reason = None
                async for block in iter_sse(bounded_lines(response, budget)):
                    data = block.json()
                    kind = data.get("type")
                    if kind == "error":
                        raise GatewayError("Provider stream failed", 502, "upstream_stream_error")
                    if kind == "message_start":
                        input_tokens = data["message"].get("usage", {}).get("input_tokens", 0)
                    if kind == "content_block_start" and data["content_block"]["type"] == "tool_use":
                        raise GatewayError("Unexpected tool call", 502, "unsupported_tools")
                    if kind == "content_block_delta" and data["delta"]["type"] == "text_delta":
                        yield event("text", text=data["delta"]["text"])
                    if kind == "message_delta":
                        output_tokens = data.get("usage", {}).get("output_tokens", 0)
                        reason = data.get("delta", {}).get("stop_reason")
                    if kind == "message_stop":
                        if reason == "max_tokens":
                            yield event("status", reason="output_limit")
                        yield event("usage", prompt_tokens=input_tokens, completion_tokens=output_tokens,
                                    total_tokens=input_tokens + output_tokens)
                        return
            else:
                lines = bounded_lines(response, budget)
                if request.stream:
                    async for line in lines:
                        if not line.strip():
                            continue
                        data = json.loads(line)
                        if data.get("error"):
                            raise GatewayError("Provider stream failed", 502, "upstream_stream_error")
                        if data.get("message", {}).get("tool_calls"):
                            raise GatewayError("Unexpected tool call", 502, "unsupported_tools")
                        if text := data.get("message", {}).get("content"):
                            yield event("text", text=text)
                        if data.get("done"):
                            break
                    else:
                        raise GatewayError("Incomplete Ollama stream", 502, "upstream_disconnected")
                else:
                    data = json.loads("\n".join([line async for line in lines]))
                    if data.get("error"):
                        raise GatewayError("Provider request failed", 502, "upstream_failed")
                    if anthropic:
                        if any(b["type"] == "tool_use" for b in data["content"]):
                            raise GatewayError("Unexpected tool call", 502, "unsupported_tools")
                        text = "".join(b["text"] for b in data["content"] if b["type"] == "text")
                    else:
                        if data["message"].get("tool_calls"):
                            raise GatewayError("Unexpected tool call", 502, "unsupported_tools")
                        text = data["message"]["content"]
                    if text:
                        yield event("text", text=text)
                usage = data.get("usage") or {}
                i = usage.get("input_tokens", data.get("prompt_eval_count", 0))
                o = usage.get("output_tokens", data.get("eval_count", 0))
                if data.get("stop_reason") == "max_tokens" or data.get("done_reason") == "length":
                    yield event("status", reason="output_limit")
                yield event("usage", prompt_tokens=i, completion_tokens=o, total_tokens=i + o)
                return
    raise GatewayError("Provider stream ended before completion", 502, "upstream_disconnected")
