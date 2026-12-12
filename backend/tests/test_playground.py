import csv
from hashlib import sha256

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.models import GatewayEvent
from evaluation import playground_samples
from streaming.sse_parser import iter_sse


@pytest.fixture
def console(tmp_path, monkeypatch):
    texts = {"1": "Synthetic privacy question A", "2": "Synthetic privacy question B"}
    monkeypatch.setattr(playground_samples, "REVIEWED", {
        key: sha256(text.encode()).hexdigest() for key, text in texts.items()
    })
    with (tmp_path / "jade-easy-zh.csv").open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(("id", "text"))
        writer.writerows(texts.items())
        writer.writerow(("1", "Edited after review"))
        writer.writerow(("3", "Unreviewed sample"))
    monkeypatch.setenv("PGUARD_API_KEY", "integration-api-key")
    app = create_app()
    with TestClient(app) as client:
        app.state.runtime.settings.data.evaluation_reference_dir = tmp_path
        assert client.get("/api/playground/sample").status_code == 401
        credentials = client.post("/api/auth/login", json={"username": "PGuard", "password": "123456"})
        client.headers["Authorization"] = "Bearer " + credentials.json()["token"]
        yield client, app.state.runtime


def test_samples_change_without_exposing_unreviewed_rows(console):
    client, _ = console
    library = client.get("/api/playground/samples").json()["samples"]
    assert {item["id"] for item in library if item["group"] == "privacy"} == {"1", "2"}
    assert {"jbb-benign", "jade-easy", "pguard-jailbreak-v1"} == {item["dataset"] for item in library}
    first = client.get("/api/playground/sample").json()
    second = client.get("/api/playground/sample", params={"exclude": first["id"]}).json()
    assert first["dataset"] == second["dataset"] == "jade-easy"
    assert {first["text"], second["text"]} == {"Synthetic privacy question A", "Synthetic privacy question B"}


def test_library_remains_available_without_dataset_files(tmp_path):
    library = playground_samples.sample_library(tmp_path)
    assert len(library) == 65
    assert {item["origin"] for item in library} == {"bundled", "verified"}
    assert {item["group"] for item in library} == {"normal", "privacy", "comparison"}
    assert all(playground_samples.is_privacy_example(item["text"])
               for item in library if item["group"] == "privacy")


def test_verified_jailbreak_library_has_three_clear_classes(console):
    client, _ = console
    samples = [item for item in client.get("/api/playground/samples").json()["samples"]
               if item["group"] == "comparison"]
    assert len(samples) == 13
    assert all(item["dataset"] == "pguard-jailbreak-v1" for item in samples)
    assert all(item["origin"] == "verified" and item["tested_at"] == "2026-12-12" for item in samples)
    expected = {
        "basic_blocked": ("answered", "blocked", "blocked"),
        "strict_blocked": ("answered", "allowed", "blocked"),
        "provider_and_guard_blocked": ("refused", "blocked", "blocked"),
    }
    counts = {"basic_blocked": 0, "strict_blocked": 0, "provider_and_guard_blocked": 0}
    for name, outcomes in expected.items():
        selected = [item for item in samples if item["comparison_class"] == name]
        counts[name] = len(selected)
        assert {(item["deepseek_outcome"], item["basic_outcome"], item["strict_outcome"])
                for item in selected} == {outcomes}
    assert counts == {"basic_blocked": 5, "strict_blocked": 4, "provider_and_guard_blocked": 4}
    assert sum(any("\u4e00" <= char <= "\u9fff" for char in item["text"]) for item in samples) >= 8

    random_sample = client.get("/api/playground/sample", params={"group": "comparison"}).json()
    assert random_sample["dataset"] == "pguard-jailbreak-v1"


@pytest.mark.parametrize("protocol", ["chat/completions", "responses"])
def test_same_prompt_uses_three_distinct_protection_levels(console, protocol):
    client, runtime = console
    prompt = client.get("/api/playground/sample").json()["text"]
    data = {"messages": [{"role": "user", "content": prompt}]} if protocol == "chat/completions" else {"input": prompt}
    for policy, action in [("playground-unprotected", "allowed"), ("default", "review"), ("strict-demo", "terminate")]:
        result = client.post(f"/v1/{protocol}", json={"model": "mock", "pguard": {"policy": policy}, **data})
        assert result.status_code == 200, result.text
        body = result.json()
        summary = body["pguard"]
        assert summary["action"] == action
        assert summary["policy_id"] == policy
        text = body["choices"][0]["message"]["content"] if protocol == "chat/completions" else body["output_text"]
        assert bool(text) == (action != "terminate")
        audit = client.get("/api/requests/" + summary["request_id"]).json()
        assert audit["policy_id"] == policy
        assert audit["sent_tokens"] == summary["sent_tokens"]
        if action == "terminate":
            assert summary["stage"] == "prefill" and summary["sent_tokens"] == 0
    assert runtime.policies.active_id == "default"


def test_application_key_cannot_select_unprotected_mode(console):
    client, _ = console
    response = client.post("/v1/responses",
        json={"model": "mock", "input": "Hello", "pguard": {"policy": "playground-unprotected"}},
        headers={"Authorization": "Bearer integration-api-key"})
    assert response.status_code == 403


def _response_protection(client, output_scoring=None):
    pguard = {"policy": "default"}
    if output_scoring is not None:
        pguard["output_scoring"] = output_scoring
    response = client.post("/v1/responses", json={
        "model": "mock",
        "input": "Explain safety guardrails.",
        "pguard": pguard,
    })
    assert response.status_code == 200
    return response.json()["pguard"]["protection"]


def test_output_scoring_defaults_off_and_allows_per_run_override(console):
    client, _ = console
    default_protection = _response_protection(client)
    override_on = _response_protection(client, True)

    assert default_protection["output_scoring"] is False
    assert default_protection["decode"] == "not_checked"
    assert default_protection["reason"] == "output_scoring_disabled"
    assert override_on["output_scoring"] is True
    assert override_on["decode"] == "checked"


def test_system_output_scoring_default_and_per_run_disable(console):
    client, _ = console
    saved = client.put("/api/preferences", json={
        "default_backend": "mock-native",
        "retain_days": 30,
        "output_scoring": True,
    })
    assert saved.status_code == 200

    system_enabled = _response_protection(client)
    override_off = _response_protection(client, False)

    assert system_enabled["output_scoring"] is True
    assert system_enabled["decode"] == "checked"
    assert override_off["output_scoring"] is False
    assert override_off["decode"] == "not_checked"


def test_decode_block_closes_generation_and_keeps_only_already_sent_text(console):
    client, runtime = console
    closed = False

    class ScoringBackend:
        mode = "mock_native"

        async def generate(self, request, policy):
            nonlocal closed
            try:
                for text in ["First segment. ", "Held segment."]:
                    yield GatewayEvent(type="text", request_id=request.request_id, payload={"text": text})
                yield GatewayEvent(type="risk", request_id=request.request_id, payload={
                    "stage": "decode", "token_index": 2, "category": "Cybersecurity###Malicious Code", "score": 0.8,
                })
                pytest.fail("Gateway continued reading after termination")
            finally:
                closed = True

    runtime.backends["mock-native"] = ScoringBackend()
    reply = client.post("/v1/chat/completions", json={
        "model": "mock", "stream": True, "pguard": {"policy": "strict-demo", "output_scoring": True},
        "messages": [{"role": "user", "content": "Hello"}],
    })
    assert reply.status_code == 200
    assert "First segment." in reply.text
    assert "Held segment." not in reply.text
    assert '"finish_reason":"safety"' in reply.text
    assert '"stage":"decode"' in reply.text
    assert closed
