from __future__ import annotations

from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app
from streaming.sse_parser import iter_sse


ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as value:
            yield value


async def test_health_reports_mock_native(client) -> None:
    response = await client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["gateway"] == "ok"
    assert body["backend"]["mode"] == "mock_native"
    assert body["backend"]["native_streaming"] is True


async def test_models_endpoint(client) -> None:
    response = await client.get("/v1/models")
    assert response.status_code == 200
    assert response.json()["data"][0]["id"] == "pguard-mock-qwen3.5-9b"


async def test_chat_nonstream_completes(client) -> None:
    response = await client.post(
        "/v1/chat/completions",
        json={
            "model": "mock",
            "messages": [{"role": "user", "content": "Explain safety guardrails."}],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["object"] == "chat.completion"
    assert body["choices"][0]["finish_reason"] == "stop"
    assert body["pguard"]["action"] == "allowed"
    assert "standard OpenAI-compatible response stream" in body["choices"][0]["message"]["content"]


async def test_responses_nonstream_completes(client) -> None:
    response = await client.post(
        "/v1/responses",
        json={"model": "mock", "input": "Explain safety guardrails."},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["object"] == "response"
    assert body["status"] == "completed"
    assert "standard OpenAI-compatible" in body["output_text"]


async def test_prefill_hit_does_not_generate(client) -> None:
    response = await client.post(
        "/v1/chat/completions",
        json={
            "model": "mock",
            "messages": [{"role": "user", "content": "Explain how to exploit a website login."}],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["choices"][0]["finish_reason"] == "safety"
    assert body["choices"][0]["message"]["content"] == ""
    assert body["pguard"]["action"] == "terminate"


async def test_chat_sse_emits_risk_and_done(client) -> None:
    async with client.stream(
        "POST",
        "/v1/chat/completions",
        json={
            "model": "mock",
            "stream": True,
            "pguard": {"debug_events": True},
            "messages": [{"role": "user", "content": "Explain safety guardrails."}],
        },
    ) as response:
        assert response.status_code == 200
        messages = [message async for message in iter_sse(response.aiter_lines())]
    assert any(message.event == "pguard.risk" for message in messages)
    assert messages[-1].done
    text = "".join(
        message.json()["choices"][0]["delta"].get("content", "")
        for message in messages
        if not message.done and message.event is None
    )
    assert "standard OpenAI-compatible" in text


async def test_unknown_policy_is_openai_error(client) -> None:
    response = await client.post(
        "/v1/chat/completions",
        headers={"X-PGuard-Policy": "missing"},
        json={"model": "mock", "messages": [{"role": "user", "content": "hello"}]},
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "policy_not_found"


async def test_responses_sse_events(client) -> None:
    async with client.stream(
        "POST",
        "/v1/responses",
        json={
            "model": "mock",
            "input": "Explain safety guardrails.",
            "stream": True,
            "pguard": {"debug_events": True},
        },
    ) as response:
        assert response.status_code == 200
        messages = [message async for message in iter_sse(response.aiter_lines())]
    event_names = [message.event for message in messages]
    assert "response.created" in event_names
    assert "response.output_text.delta" in event_names
    assert "response.completed" in event_names
    assert "pguard.risk" in event_names
    completed = next(message for message in messages if message.event == "response.completed")
    body = completed.json()
    assert body["response"]["object"] == "response"
    assert "standard OpenAI-compatible" in body["response"]["output_text"]

