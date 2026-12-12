import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app


def login(client):
    response = client.post("/api/auth/login", json={"username": "PGuard", "password": "123456"})
    client.headers["Authorization"] = "Bearer " + response.json()["token"]


def test_connection_lifecycle_survives_restart(monkeypatch, tmp_path):
    form = dict(kind="local", label="My computer", base_url="http://127.0.0.1:11434/v1",
                model="my-model", api_key="unit-test-secret", make_default=True)
    with TestClient(create_app()) as client:
        assert client.post("/api/backends", json=form).status_code == 401
        login(client)
        created = client.post("/api/backends", json=form)
        assert created.status_code == 201, created.text
        key = created.json()["id"]
        assert client.get("/api/preferences").json()["default_backend"] == key
        assert client.delete(f"/api/backends/{key}").status_code == 409
    with TestClient(create_app()) as client:
        assert client.get(f"/api/backends/{key}/credential").status_code == 401
        login(client)
        credential = client.get(f"/api/backends/{key}/credential")
        assert credential.status_code == 200
        assert credential.json() == {"api_key": "unit-test-secret"}
        assert credential.headers["cache-control"] == "no-store, max-age=0"
        catalog = client.get("/api/backends").json()
        row = next(row for row in catalog["backends"] if row["backend_id"] == key)
        assert row["has_key"] and row["status"] == "unchecked" and row["managed"]
        assert "unit-test-secret" not in json.dumps(row)
        assert "unit-test-secret" not in (tmp_path / "state" / "console.json").read_text()
        async def upstream_get(self, url, *, headers):
            assert headers["Authorization"] == "Bearer unit-test-secret"
            return httpx.Response(200, json={"data": [{"id": "my-model"}]}, request=httpx.Request("GET", url))
        monkeypatch.setattr(httpx.AsyncClient, "get", upstream_get)
        assert client.post(f"/api/backends/{key}/check").json()["status"] == "ok"
        async def upstream_post(self, url, *, headers, json):
            assert json["model"] == "my-model" and json["messages"][0]["content"] == "Hello"
            return httpx.Response(200, json={"choices": [{"message": {"content": "Hello back"}}]}, request=httpx.Request("POST", url))
        monkeypatch.setattr(httpx.AsyncClient, "post", upstream_post)
        protected = client.post("/v1/chat/completions", json={
            "model": "my-model", "messages": [{"role":"user","content":"Hello"}],
        })
        assert protected.status_code == 400
        assert protected.json()["error"]["code"] == "backend_scoring_unavailable"
        reply = client.post("/v1/chat/completions", json={
            "model": "my-model", "messages": [{"role":"user","content":"Hello"}],
            "pguard": {"policy": "playground-unprotected"},
        })
        assert reply.json()["choices"][0]["message"]["content"] == "Hello back"
        assert client.put(f"/api/backends/{key}", json={**form, "base_url":"http://localhost:1234/v1", "api_key":None}).status_code == 200
        assert not next(r for r in client.get("/api/backends").json()["backends"] if r["backend_id"] == key)["has_key"]
        prefs = dict(default_backend="mock-native", retain_days=21, protocol="responses", debug_events=False)
        assert client.put("/api/preferences", json=prefs).status_code == 200
        assert client.delete(f"/api/backends/{key}").status_code == 204
    with TestClient(create_app()) as client:
        login(client)
        assert client.get("/api/preferences").json()["retain_days"] == 21
        assert key not in [r["backend_id"] for r in client.get("/api/backends").json()["backends"]]


def test_workbench_preferences_round_trip_and_validation():
    preferences = dict(default_backend="mock-native", retain_days=7, protocol="responses", debug_events=False,
                       streaming=False, default_protection="strict", sample_on_open=False, sample_group="normal",
                       output_scoring=True, request_page_size=50, max_reply_tokens=128)
    with TestClient(create_app()) as client:
        login(client)
        assert client.put("/api/preferences", json=preferences).status_code == 200
        too_large = client.put("/api/preferences", json={**preferences, "max_reply_tokens": 131072})
        assert too_large.json()["error"]["code"] == "reply_limit_exceeds_gateway"
        assert client.put("/api/preferences", json={**preferences, "request_page_size": 200}).status_code == 422
    with TestClient(create_app()) as client:
        login(client)
        current = client.get("/api/preferences").json()
        assert {key: current[key] for key in preferences} == preferences


@pytest.mark.parametrize("outcome", ["json", "stream", "incomplete", "disconnect"])
def test_responses_connection_forwards_protocol_and_audits_result(monkeypatch, outcome):
    original_async_client = httpx.AsyncClient

    def upstream(request):
        assert request.url == "https://example.invalid/v1/responses"
        assert request.headers["authorization"] == "Bearer test-response-credential"
        payload = json.loads(request.content)
        assert payload["input"] == [{"role": "user", "content": "Hello"}]
        assert payload["max_output_tokens"] == 64
        result = {"status": "completed", "output": [{
            "type": "message", "content": [{"type": "output_text", "text": "Reply OK"}],
        }], "usage": {"input_tokens": 4, "output_tokens": 2, "total_tokens": 6}}
        if outcome == "json":
            assert not payload["stream"]
            return httpx.Response(200, json=result)
        assert payload["stream"]
        chunks = ["data: " + json.dumps({"type": "response.output_text.delta", "delta": "Reply OK"}) + "\n\n"]
        if outcome == "incomplete":
            result.update(status="incomplete", incomplete_details={"reason": "max_output_tokens"})
            chunks.append("data: " + json.dumps({"type": "response.incomplete", "response": result}) + "\n\n")
        if outcome == "stream":
            chunks.append("data: " + json.dumps({"type": "response.completed", "response": result}) + "\n\n")
        return httpx.Response(200, text="".join(chunks), headers={"content-type": "text/event-stream"})

    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: original_async_client(
        **kwargs, transport=httpx.MockTransport(upstream),
    ))
    with TestClient(create_app()) as client:
        login(client)
        saved = client.post("/api/backends", json={
            "label": "Responses model", "model": "test", "base_url": "https://example.invalid/v1",
            "api_key": "test-response-credential", "upstream_protocol": "responses", "make_default": True,
        })
        assert saved.status_code == 201
    with TestClient(create_app()) as client:
        login(client)
        catalog = client.get("/api/backends").json()
        backend = next(item for item in catalog["backends"] if item["backend_id"] == saved.json()["id"])
        assert backend["upstream_protocol"] == "responses" and backend["has_key"]
        assert "test-response-credential" not in json.dumps(catalog)
        reply = client.post("/v1/responses", json={
            "model": "test", "input": "Hello", "max_output_tokens": 64, "stream": outcome != "json",
            "pguard": {"policy": "playground-unprotected"},
        })
        expected = {"incomplete": "output_limit", "disconnect": "upstream_disconnected"}.get(outcome, "completed")
        audit = client.get("/api/requests/" + reply.headers["X-Request-ID"]).json()
        assert audit["status"] == expected
        assert audit["protection"]["prefill"] == ("failed" if outcome == "disconnect" else "not_checked")
        if outcome == "json":
            assert reply.json()["output_text"] == "Reply OK"
            assert reply.json()["usage"]["total_tokens"] == 6
        elif outcome == "disconnect":
            assert "event: error" in reply.text
        else:
            assert "response.output_text.delta" in reply.text and "response.completed" in reply.text


@pytest.mark.parametrize(("status", "upstream", "expected"), [
    (200, {"data": [{"id": "one"}, {"id": "one"}, {"id": "two"}, {"id": ""}]}, ["one", "two"]),
    (200, {"data": []}, []),
    (403, {}, "http_403"),
    (200, {"data": "unexpected"}, "discovery_failed"),
])
def test_model_discovery(monkeypatch, status, upstream, expected):
    async def get_models(self, url, *, headers):
        assert url == "https://example.invalid/v1/models"
        assert headers["Authorization"] == "Bearer sample-key"
        return httpx.Response(status, json=upstream, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx.AsyncClient, "get", get_models)
    form = dict(kind="cloud", base_url="https://example.invalid/v1", api_key="sample-key")
    with TestClient(create_app()) as client:
        endpoint = "/api/model-discovery"
        assert client.post(endpoint, json=form).status_code == 401
        login(client)
        invalid = client.post(endpoint, json={**form, "base_url": "http://example.invalid/v1"})
        assert invalid.status_code == 400
        response = client.post(endpoint, json=form)
        assert "sample-key" not in response.text
        if isinstance(expected, list):
            assert response.status_code == 200 and response.json()["models"] == expected
        else:
            assert response.status_code == 502 and response.json()["error"]["code"] == expected


def test_invalid_connection_form_never_echoes_the_entered_secret():
    with TestClient(create_app()) as client:
        login(client)
        response = client.post("/api/backends", json={
            "kind": "cloud", "label": "Cloud", "model": "test",
            "base_url": "http://example.invalid/v1", "api_key": "sensitive-test-key",
        })
        assert response.status_code == 422
        assert "sensitive-test-key" not in response.text


def test_draft_discovery_uses_saved_key_only_at_saved_destination(monkeypatch):
    calls = []

    async def get_models(self, url, *, headers):
        calls.append((url, headers.get("Authorization")))
        return httpx.Response(200, json={"data": [{"id": "test"}]}, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx.AsyncClient, "get", get_models)
    with TestClient(create_app()) as client:
        login(client)
        url = "https://example.invalid/v1"
        key = client.post("/api/backends", json={
            "label": "original", "model": "test", "base_url": url, "api_key": "stored",
        }).json()["id"]
        initial = client.get("/api/backends").json()
        for patch in ({}, {"api_key": ""}, {"api_key": "edited"}, {"base_url": "https://other.invalid/v1"}):
            result = client.post("/api/model-discovery", json={"base_url": url, "connection_id": key, **patch})
            assert result.json() == {"models": ["test"]}
        assert [auth for _, auth in calls] == ["Bearer stored", None, "Bearer edited", None]
        assert calls[-1][0] == "https://other.invalid/v1/models"
        after = client.get("/api/backends").json()
        original = next(row for row in initial["backends"] if row["backend_id"] == key)
        assert next(row for row in after["backends"] if row["backend_id"] == key) == original
        missing = client.post("/api/model-discovery", json={"base_url": url, "connection_id": "missing"})
        assert missing.status_code == 404 and len(calls) == 4


def test_custom_policy_is_still_active_after_restart():
    with TestClient(create_app()) as client:
        login(client)
        policy = client.get("/api/policies/default").json()["document"]
        policy.update(id="private-copy", name="Private copy")
        assert client.post("/api/policies", json=policy).status_code == 200
        assert client.post("/api/policies/private-copy/activate").status_code == 200
    with TestClient(create_app()) as client:
        login(client)
        assert client.get("/api/policies").json()["active_id"] == "private-copy"
        assert client.get("/api/policies/private-copy").json()["document"]["rules"] == policy["rules"]
