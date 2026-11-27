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
        login(client)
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
        reply = client.post("/v1/chat/completions", json={"model": "my-model", "messages": [{"role":"user","content":"Hello"}]})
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
