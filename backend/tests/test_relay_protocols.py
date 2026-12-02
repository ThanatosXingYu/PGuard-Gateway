import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.connections import Preferences


def setup_console(client):
    login = client.post("/api/auth/login", json={"username": "PGuard", "password": "123456"})
    client.headers["Authorization"] = "Bearer " + login.json()["token"]


def store(client, model="fixture", protocol="anthropic", options=None):
    response = client.post("/api/backends", json={
        "model": model, "label": model, "upstream_protocol": protocol, "base_url": "https://upstream.invalid/v1",
        "api_key": "fixture-secret", "make_default": True, "options": options or {},
    })
    response.raise_for_status()
    return response.json()["id"]


def prefs(client, **updates):
    row = client.get("/api/preferences").json()
    return client.put("/api/preferences", json={**{name: row[name] for name in Preferences.model_fields}, **updates})


def mock_transport(monkeypatch, handler):
    original = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: original(**kw, transport=httpx.MockTransport(handler)))


@pytest.mark.parametrize("streaming", [False, True])
def test_anthropic_native_roundtrip_and_capture(monkeypatch, streaming):
    def upstream(request):
        assert str(request.url) == "https://upstream.invalid/v1/messages"
        assert request.headers["x-api-key"] == "fixture-secret" and "authorization" not in request.headers
        assert request.headers["anthropic-version"] == "2023-06-01"
        assert request.headers["user-agent"] == "fixture-agent"
        assert request.headers["x-session-id"].startswith("req_")
        payload = json.loads(request.content)
        assert payload["max_tokens"] == 90 and payload["system"] == "Be brief."
        assert payload["output_config"] == {"effort": "low"}
        assert payload["messages"] == [{"role": "user", "content": "Hello!"}]
        if streaming:
            events = [
                {"type": "message_start", "message": {"usage": {"input_tokens": 4}}},
                {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "hello"}},
                {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 2}},
                {"type": "message_stop"},
            ]
            return httpx.Response(200, content="".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events))
        return httpx.Response(200, json={"content": [{"type": "text", "text": "hello"}],
                                         "usage": {"input_tokens": 4, "output_tokens": 2}, "stop_reason": "end_turn"})
    mock_transport(monkeypatch, upstream)
    with TestClient(create_app()) as client:
        setup_console(client)
        store(client, options={"max_tokens": 90, "effort": "low", "session_header": "X-Session-ID", "user_agent": "fixture-agent"})
        prefs(client, capture_content=True).raise_for_status()
        session_key = client.headers["Authorization"].removeprefix("Bearer ")
        reply = client.post("/v1/messages", headers={"x-api-key": session_key}, json={
            "system": [{"type": "text", "text": "Be brief."}], "messages": [{"role": "user", "content": "Hello!"}],
            "model": "fixture", "max_tokens": 100, "stream": streaming,
            "pguard": {"policy": "playground-unprotected"},
        })
        reply.raise_for_status()
        if streaming:
            events = [json.loads(line[6:]) for line in reply.text.splitlines() if line.startswith("data: ")]
            assert [e["type"] for e in events] == ["message_start", "content_block_start", "content_block_delta",
                                                    "content_block_stop", "message_delta", "message_stop"]
            assert events[2]["delta"]["text"] == "hello"
        else:
            assert reply.json()["content"] == [{"type": "text", "text": "hello"}]
            assert reply.json()["usage"] == {"input_tokens": 4, "output_tokens": 2}
        audit = client.get("/api/requests/" + reply.headers["x-request-id"]).json()
        assert audit["raw_prompt"] == "Be brief.\nuser: Hello!" and audit["raw_response"] == "hello"
        assert audit["protocol"] == "anthropic"
        assert "raw_prompt" not in client.get("/api/requests").json()["items"][0]


@pytest.mark.parametrize("streaming", [False, True])
def test_ollama_discovery_and_generation(monkeypatch, streaming):
    def upstream(request):
        if request.method == "GET":
            assert request.url.path == "/api/tags"
            return httpx.Response(200, json={"models": [{"name": "fixture"}]})
        assert request.url.path == "/api/chat"
        payload = json.loads(request.content)
        assert payload["options"] == {"num_predict": 64, "num_ctx": 2048}
        result = {"message": {"content": "local reply"}, "done": True, "eval_count": 2}
        return httpx.Response(200, text=json.dumps(result) + "\n")
    mock_transport(monkeypatch, upstream)
    with TestClient(create_app()) as client:
        setup_console(client)
        payload = {"base_url": "http://localhost:11434", "upstream_protocol": "ollama"}
        assert client.post("/api/model-discovery", json=payload).json() == {"models": ["fixture"]}
        response = client.post("/api/backends", json={**payload, "model": "fixture", "label": "Fixture",
            "options": {"max_tokens": 64, "context_k": 2}, "make_default": True})
        response.raise_for_status()
        reply = client.post("/v1/chat/completions", json={"model": "fixture", "stream": streaming,
            "messages": [{"role": "user", "content": "Hello"}],
            "pguard": {"policy": "playground-unprotected"}})
        assert "local reply" in reply.text and "upstream_failed" not in reply.text


def test_retry_then_fallback_and_cooldown(monkeypatch):
    attempts = []
    def upstream(request):
        model = json.loads(request.content)["model"]
        attempts.append(model)
        if model == "primary":
            return httpx.Response(503)
        return httpx.Response(200, json={"choices": [{"message": {"content": "from backup"}}]})
    mock_transport(monkeypatch, upstream)
    with TestClient(create_app()) as client:
        setup_console(client)
        backup = store(client, "backup", "chat", {"priority": 5})
        store(client, "excluded", "chat", {"priority": 99, "pool_exclude": True})
        primary = store(client, "primary", "chat")
        prefs(client, pool_enabled=True, breaker_threshold=1, retry_ms=0, connect_retries=1).raise_for_status()
        payload = {"model": "primary", "messages": [{"role":"user","content":"Hello"}],
                   "pguard": {"policy": "playground-unprotected"}}
        result = client.post("/v1/chat/completions", json=payload)
        assert result.json()["choices"][0]["message"]["content"] == "from backup"
        assert attempts == ["primary", "primary", "backup"]
        audit = client.get("/api/requests/" + result.headers["x-request-id"]).json()
        assert audit["backend_id"] == backup and audit["protection"]["requested_backend"] == primary
        attempts.clear()
        client.post("/v1/chat/completions", json=payload).raise_for_status()
        assert attempts == ["backup"]
