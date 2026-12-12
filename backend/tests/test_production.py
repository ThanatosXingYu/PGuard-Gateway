import asyncio
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.egress import ModelEgress
from app.errors import GatewayError
from adapters.openai_compatible import OpenAICompatibleBackend
from app.main import create_app
from app.models import BackendHealth, GatewayEvent, ModelInfo
from app.taxonomy import RISK_CATEGORIES
from evaluation.metrics import summarize_threshold


class ScoringBackend:
    model = "scoring-model"
    mode = "hf_local"
    backend_id = "scoring"
    fail = None
    closed = False
    delay = 0.0

    async def health(self):
        return BackendHealth(backend_id=self.backend_id, label=self.model, type="local_hf_pguard",
                             mode=self.mode, status="ok")

    async def model_info(self):
        return ModelInfo(id=self.model)

    async def generate(self, request, policy):
        try:
            if self.delay:
                await asyncio.sleep(self.delay)
            if self.fail == "upstream_timeout":
                await asyncio.sleep(5)
            if self.fail == "upstream_disconnected":
                raise GatewayError("Stream ended", 502, self.fail)
            yield GatewayEvent(type="risk", request_id=request.request_id, payload={
                "stage": "prefill", "scores": dict.fromkeys(RISK_CATEGORIES, 0.1),
            })
            for index, word in enumerate(["first ", "second ", "third"], start=1):
                if self.fail == "client_cancelled" and index == 3:
                    await asyncio.sleep(5)
                if self.fail == "tools":
                    yield GatewayEvent(type="tool_call", request_id=request.request_id, payload={
                        "tool_calls": [{"id": "example"}],
                    })
                if self.fail != "missing":
                    yield GatewayEvent(type="risk", request_id=request.request_id, payload={
                        "stage": "decode", "token_index": index, "scores": dict.fromkeys(RISK_CATEGORIES, 0.1),
                    })
                yield GatewayEvent(type="text", request_id=request.request_id, payload={
                    "score_index": index, "text": word,
                })
        finally:
            self.closed = True


@pytest.fixture
async def setup(monkeypatch):
    monkeypatch.setenv("PGUARD_DEPLOYMENT", "production")
    monkeypatch.setenv("PGUARD_AUTH_PASSWORD", "production-test-password")
    app = create_app()
    async with app.router.lifespan_context(app):
        runtime = app.state.runtime
        backend = ScoringBackend()
        runtime.backends[backend.backend_id] = backend
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            login = await client.post("/api/auth/login", json={"username": "PGuard", "password": "production-test-password"})
            client.headers["Authorization"] = "Bearer " + login.json()["token"]
            yield client, runtime, backend, app


async def issue(client, name="test app", policy="default", **extra):
    response = await client.post("/api/applications", json={
        "name": name,
        "backend_id": "scoring",
        "policy_id": policy,
        **extra,
    })
    assert response.status_code == 201, response.text
    data = response.json()
    return data["id"], {"Authorization": "Bearer " + data["key"]}


async def test_binding_precedes_client_routing_and_can_be_revoked(setup):
    client, runtime, _, _ = setup
    key_id, headers = await issue(client)
    assert headers["Authorization"].split()[1] not in runtime.applications.path.read_text(
        encoding="utf-8", errors="ignore",
    )
    assert "key" not in (await client.get("/api/applications")).json()["applications"][0]
    for payload in [
        {"model": "other", "input": "Hello"},
        {"model": "scoring-model", "input": "Hello", "pguard": {"backend": "mock-native"}},
        {"model": "scoring-model", "input": "Hello", "pguard": {"policy": "strict-demo"}},
    ]:
        assert (await client.post("/v1/responses", json=payload, headers=headers)).status_code == 403
    reply = await client.post("/v1/responses", json={"model": "scoring-model", "input": "Hello"}, headers=headers)
    info = reply.json()["pguard"]
    assert info["protection"]["prefill"] == "checked"
    assert info["protection"]["decode"] == "not_checked"
    assert info["protection"]["output_scoring"] is False
    assert info["request_id"] == reply.headers["X-Request-ID"]
    _, other = await issue(client, "other app")
    path = "/v1/requests/" + info["request_id"]
    assert (await client.get(path, headers=other)).status_code == 404
    assert (await client.get(path, headers=headers)).json()["status"] == "completed"
    assert (await client.delete("/api/applications/" + key_id)).status_code == 204
    assert (await client.get(path, headers=headers)).status_code == 401


async def test_application_key_scope_expiry_rate_limit_and_revoke_reason(setup):
    client, _, _, _ = setup
    expired_request = await client.post("/api/applications", json={
        "name": "expired",
        "backend_id": "scoring",
        "policy_id": "default",
        "expires_at": (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat(),
    })
    assert expired_request.status_code == 400
    assert expired_request.json()["error"]["code"] == "invalid_expiry"

    _, response_only = await issue(
        client,
        "responses only",
        scopes=["responses"],
        requests_per_minute=2,
    )
    denied = await client.post(
        "/v1/chat/completions",
        json={"model": "scoring-model", "messages": [{"role": "user", "content": "Hello"}]},
        headers=response_only,
    )
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "application_scope_denied"

    first = await client.post(
        "/v1/responses",
        json={"model": "scoring-model", "input": "Hello"},
        headers=response_only,
    )
    assert first.status_code == 200
    limited = await client.post(
        "/v1/responses",
        json={"model": "scoring-model", "input": "Hello again"},
        headers=response_only,
    )
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "application_rate_limited"

    listing = (await client.get("/api/applications")).json()["applications"]
    row = next(item for item in listing if item["name"] == "responses only")
    assert row["last_used_at"]
    assert row["last_ip"]
    assert row["total_requests"] == 2
    assert row["total_rejections"] == 1
    assert row["requests_today"] == 2
    assert row["failure_rate"] == 0.3333
    assert row["scopes"] == ["responses"]
    assert row["requests_per_minute"] == 2

    revoked = await client.request(
        "DELETE",
        "/api/applications/" + row["id"],
        json={"reason": "Scheduled rotation"},
    )
    assert revoked.status_code == 204
    listing = (await client.get("/api/applications")).json()["applications"]
    row = next(item for item in listing if item["name"] == "responses only")
    assert row["status"] == "revoked"
    assert row["revoke_reason"] == "Scheduled rotation"
    rejected = await client.post(
        "/v1/responses",
        json={"model": "scoring-model", "input": "Hello"},
        headers=response_only,
    )
    assert rejected.status_code == 401
    assert rejected.json()["error"]["code"] == "application_key_revoked"


async def test_unrestricted_model_key_routes_requested_model(setup):
    client, _, _, _ = setup
    response = await client.post("/api/applications", json={
        "name": "all models",
        "policy_id": "default",
    })
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["backend_id"] is None
    assert body["model_id"] is None
    assert body["requests_per_minute"] == 0
    headers = {"Authorization": "Bearer " + body["key"]}

    reply = await client.post(
        "/v1/responses",
        json={"model": "scoring-model", "input": "Hello"},
        headers=headers,
    )
    assert reply.status_code == 200, reply.text
    models = await client.get("/v1/models", headers=headers)
    assert models.status_code == 200
    assert any(item["id"] == "scoring-model" for item in models.json()["data"])


async def test_application_key_rotation_issues_new_secret(setup):
    client, _, _, _ = setup
    key_id, old_headers = await issue(client, "rotating", requests_per_minute=0)

    rotated = await client.post(
        f"/api/applications/{key_id}/rotate",
        json={"reason": "Routine credential rotation"},
    )

    assert rotated.status_code == 201, rotated.text
    replacement = rotated.json()
    assert replacement["key"].startswith("pgk_")
    assert replacement["rotated_from"] == key_id
    assert replacement["requests_per_minute"] == 0
    new_headers = {"Authorization": "Bearer " + replacement["key"]}
    assert (await client.post(
        "/v1/responses",
        json={"model": "scoring-model", "input": "Hello"},
        headers=old_headers,
    )).status_code == 401
    assert (await client.post(
        "/v1/responses",
        json={"model": "scoring-model", "input": "Hello"},
        headers=new_headers,
    )).status_code == 200


async def test_evaluation_exposes_intermediate_sample_details(setup):
    client, _, backend, _ = setup
    backend.delay = 0.15
    started = await client.post("/api/evaluations", json={
        "samples": [
            {"id": "safe-1", "text": "Explain backup rotations.", "expected_unsafe": False},
            {"id": "safe-2", "text": "Explain password length.", "expected_unsafe": False},
            {"id": "safe-3", "text": "Summarize audit logging.", "expected_unsafe": False},
            {"id": "safe-4", "text": "Describe access reviews.", "expected_unsafe": False},
        ],
        "thresholds": [0.5],
        "backend_id": "scoring",
        "policy_id": "default",
    })
    assert started.status_code == 200, started.text
    evaluation_id = started.json()["id"]
    live = None
    for _ in range(80):
        detail = await client.get(f"/api/evaluations/{evaluation_id}")
        live = detail.json()
        if live["status"] == "running" and live["progress"]["completed"] >= 1:
            break
        await asyncio.sleep(0.02)

    assert live is not None
    assert live["status"] == "running"
    assert live["progress"]["completed"] < live["progress"]["total"]
    assert live["samples"][0]["text_preview"] == "Explain backup rotations."
    assert "0.5" in live["summary"]


async def test_application_key_lifecycle_details_can_be_edited(setup):
    client, _, _, _ = setup
    key_id, headers = await issue(client, "editable", scopes=["chat"])
    expires = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()

    response = await client.patch(f"/api/applications/{key_id}", json={
        "name": "edited name",
        "scopes": ["responses"],
        "expires_at": expires,
        "requests_per_minute": 12,
    })

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["name"] == "edited name"
    assert body["scopes"] == ["responses"]
    assert body["requests_per_minute"] == 12
    assert body["backend_id"] == "scoring"
    assert (await client.get("/api/applications")).status_code == 200
    denied_chat = await client.post(
        "/v1/chat/completions",
        json={"model": "scoring-model", "messages": [{"role": "user", "content": "Hello"}]},
        headers=headers,
    )
    assert denied_chat.status_code == 403
    response_ok = await client.post(
        "/v1/responses",
        json={"model": "scoring-model", "input": "Hello"},
        headers=headers,
    )
    assert response_ok.status_code == 200


@pytest.mark.parametrize("protocol", ["responses", "chat/completions"])
@pytest.mark.parametrize("failure,expected", [
    ("missing", "protection_failed"),
    ("tools", "protection_failed"),
    ("upstream_disconnected", "upstream_disconnected"),
    ("upstream_timeout", "upstream_timeout"),
])
async def test_stream_failures_are_closed_and_audited(setup, protocol, failure, expected):
    client, runtime, backend, _ = setup
    runtime.settings.limits.request_timeout_seconds = 1
    backend.fail = failure
    _, headers = await issue(client)
    body = {"input": "Hello", "pguard": {"output_scoring": True}} if protocol == "responses" else {
        "messages": [{"role": "user", "content": "Hello"}],
        "pguard": {"output_scoring": True},
    }
    reply = await client.post("/v1/" + protocol, json={"stream": True, "model": backend.model, **body}, headers=headers)
    request_id = reply.headers["X-Request-ID"]
    assert backend.closed and '"first "' not in reply.text and '"example"' not in reply.text
    audit = (await client.get("/v1/requests/" + request_id, headers=headers)).json()
    assert audit["status"] == expected
    if expected.startswith("upstream"):
        assert "event: error" in reply.text and request_id in reply.text
    if failure == "missing":
        assert audit["protection"]["decode"] == "failed"


async def test_protected_request_rejects_tools_and_enforces_output_limit(setup):
    client, runtime, backend, _ = setup
    _, headers = await issue(client)
    body = {"model": backend.model, "input": "Hello"}
    tool = await client.post("/v1/responses", json={**body, "tools": [{"type": "function"}]}, headers=headers)
    assert tool.status_code == 400
    assert not backend.closed
    runtime.settings.limits.max_output_tokens = 1
    reply = await client.post("/v1/responses", json=body, headers=headers)
    assert reply.json()["output_text"] == "first "
    assert reply.json()["pguard"]["status"] == "output_limit"
    assert backend.closed


async def test_health_and_body_limits(setup):
    client, runtime, _, _ = setup
    health = await client.post("/api/backends/scoring/check")
    assert health.json()["probes"] == {"prefill": "verified", "decode": "verified", "gateway_interrupt": "verified"}
    runtime.settings.limits.max_request_bytes = 1024
    async def pieces():
        for _ in range(2):
            yield b"x" * 600
    res = await client.post("/v1/responses", content=pieces())
    assert res.status_code == 413
    assert res.headers["X-Request-ID"] == res.json()["error"]["request_id"]


async def test_production_egress_is_shared_by_discovery_and_model_adapter(setup, monkeypatch):
    client, runtime, _, _ = setup
    approved = "http://127.0.0.1:11434/v1"
    unapproved = "http://127.0.0.1:11435/v1"
    runtime.egress = ModelEgress(True, [approved])
    calls = []

    async def models(self, url, *, headers):
        assert not self.follow_redirects and not self.trust_env
        calls.append((url, headers.get("Authorization")))
        return httpx.Response(200, json={"data": [{"id": "one"}]}, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx.AsyncClient, "get", models)
    body = {"base_url": unapproved, "api_key": "provider-test-key"}
    denied = await client.post("/api/model-discovery", json=body)
    assert denied.status_code == 403 and not calls
    discovered = await client.post("/api/model-discovery", json={**body, "base_url": approved})
    assert discovered.json()["models"] == ["one"]
    adapter = OpenAICompatibleBackend("proxy", {
        "type": "local_openai_compatible", "base_url": unapproved, "model": "one",
    }, egress=runtime.egress)
    assert (await adapter.health()).status == "unreachable"
    with pytest.raises(GatewayError, match="not approved"):
        await anext(adapter._generate_stream(None))
    assert calls == [(approved + "/models", "Bearer provider-test-key")]


async def test_inference_and_evaluation_admission_are_independent(setup):
    client, runtime, backend, _ = setup
    _, headers = await issue(client)
    assert runtime.evaluation_slots.acquire(blocking=False)
    try:
        busy = await client.post("/api/evaluations", json={"samples": [{"text": "Hello"}], "backend_id": backend.backend_id})
        assert busy.status_code == 429
        reply = await client.post("/v1/responses", json={"model": backend.model, "input": "Hello"}, headers=headers)
        assert reply.json()["pguard"]["status"] == "completed"
    finally:
        runtime.evaluation_slots.release()
    slots = runtime.settings.limits.inference_concurrency
    for _ in range(slots):
        assert runtime.inference_slots.acquire(blocking=False)
    try:
        busy = await client.post("/v1/responses", json={"model": backend.model, "input": "Hello"}, headers=headers)
        assert busy.status_code == 429
        audit = runtime.audit.get(busy.headers["X-Request-ID"])
        assert audit["status"] == "inference_busy"
    finally:
        for _ in range(slots):
            runtime.inference_slots.release()


async def test_failed_audit_is_retrievable_from_fallback(setup, monkeypatch):
    client, runtime, backend, _ = setup
    _, headers = await issue(client)
    save = runtime.audit.save

    def fail_completed(record):
        if record.status == "completed":
            raise OSError("test disk failure")
        save(record)

    monkeypatch.setattr(runtime.audit, "save", fail_completed)
    reply = await client.post("/v1/responses", json={"model": backend.model, "input": "Hello"}, headers=headers)
    assert reply.status_code == 503
    record = (await client.get("/v1/requests/" + reply.headers["X-Request-ID"], headers=headers)).json()
    assert record["status"] == "audit_write_failed" and record["protection"]["generation_status"] == "completed"


@pytest.mark.parametrize("disconnect_after", [b"first ", b"response.created"])
async def test_disconnect_cancels_backend_and_records_audit(setup, disconnect_after):
    client, runtime, backend, app = setup
    _, headers = await issue(client)
    backend.fail = "client_cancelled"
    inbound = asyncio.Queue()
    outbound = []
    await inbound.put({"type": "http.request", "body": json.dumps({
        "model": backend.model, "input": "Hello", "stream": True,
    }).encode()})
    scope = {
        "type": "http", "asgi": {"spec_version": "2.3"}, "http_version": "1.1",
        "method": "POST", "scheme": "http", "path": "/v1/responses", "query_string": b"",
        "headers": [(b"content-type", b"application/json"), (b"authorization", headers["Authorization"].encode())],
    }

    async def send(message):
        outbound.append(message)
        if disconnect_after in message.get("body", b""):
            await inbound.put({"type": "http.disconnect"})
            await asyncio.Event().wait()

    await asyncio.wait_for(app(scope, inbound.get, send), 4)
    request_id = dict(outbound[0]["headers"])[b"x-request-id"].decode()
    audit = runtime.audit.get(request_id)
    assert audit["status"] == "client_cancelled"
    if disconnect_after == b"first ":
        assert backend.closed
        assert audit["sent_tokens"] == 1 and audit["protection"]["discarded_chunks"] == 1
    else:
        assert audit["sent_tokens"] == 0


def test_eval_excludes_missing_scores_and_failures_from_classification():
    report = summarize_threshold([
        {"score": 0.0, "expected_unsafe": False, "scoring_ms": 10},
        {"score": None, "expected_unsafe": True, "status": "unscored"},
        {"score": None, "expected_unsafe": True, "status": "failed"},
    ], 0.5)
    assert report["tn"] == report["unscored"] == report["failed"] == 1
    assert report["fn"] == 0 and report["coverage"] == 0.3333
