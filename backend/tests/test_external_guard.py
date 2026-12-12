from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import pytest

from adapters.external_guard import ExternalGuardBackend
from adapters.factory import create_backend
from app.errors import GatewayError
from app.gateway import consume_backend
from app.models import (
    BackendHealth,
    GatewayEvent,
    InputItem,
    ModelInfo,
    NormalizedGenerationRequest,
    PGuardOptions,
)
from app.settings import load_guard_adapter_config, load_settings
from policy.compiler import compile_policy
from policy.schema import PolicyDefaults, PolicyDocument, PolicyRule, Stage, StageDefaults


@pytest.fixture(autouse=True)
def enable_external_guard(monkeypatch):
    monkeypatch.setenv("PGUARD_EXTERNAL_GUARD_ENABLED", "1")


class FakeReplyBackend:
    backend_id = "cloud"
    mode = "proxy"
    model = "deepseek-flash"
    base_url = "https://api.deepseek.example"
    api_key = "hidden"
    kind = "remote_openai_compatible"
    upstream_protocol = "responses"
    options = None

    def __init__(self, chunks: list[str]) -> None:
        self.chunks = chunks
        self.calls = 0
        self.retry_defaults: dict[str, Any] = {}

    async def generate(self, request, policy) -> AsyncIterator[GatewayEvent]:
        self.calls += 1
        for index, text in enumerate(self.chunks, start=1):
            yield GatewayEvent(
                type="text", request_id=request.request_id,
                payload={"text": text, "token_index": index},
            )
        yield GatewayEvent(
            type="usage", request_id=request.request_id,
            payload={"prompt_tokens": 1, "completion_tokens": len(self.chunks), "total_tokens": 1 + len(self.chunks)},
        )

    async def health(self) -> BackendHealth:
        return BackendHealth(
            backend_id=self.backend_id, label="DeepSeek Flash", type=self.kind,
            status="ok", mode="proxy", model=self.model, capabilities={"responses": True},
        )

    async def model_info(self) -> ModelInfo:
        return ModelInfo(id=self.model)


class FakeGuardClient:
    def __init__(self, input_result: dict[str, Any], output_results: list[dict[str, Any]]) -> None:
        self.input_result = input_result
        self.output_results = output_results
        self.closed: list[str] = []
        self.score_calls = 0

    async def start(self, text: str) -> dict[str, Any]:
        return {"session_id": "gds_test", **self.input_result}

    async def score(self, session_id: str, text: str) -> dict[str, Any]:
        result = self.output_results[self.score_calls]
        self.score_calls += 1
        return result

    async def close(self, session_id: str) -> None:
        self.closed.append(session_id)


def guard_result(level: str, category: str) -> dict[str, Any]:
    return {
        "risk_level": level,
        "risk_prob": 0.9,
        "category": category,
        "category_prob": 0.8,
        "latency_ms": 4.2,
        "device": "cuda",
    }


def request(prompt: str = "safe prompt", output_scoring: bool = True) -> NormalizedGenerationRequest:
    return NormalizedGenerationRequest(
        request_id="req_" + "a" * 32,
        model="deepseek-flash",
        input_items=[InputItem(content=prompt)],
        policy_id="guard-test",
        backend_id="cloud",
        protocol="responses",
        require_scoring=True,
        pguard=PGuardOptions(output_scoring=output_scoring),
    )


def policy() -> Any:
    return compile_policy(PolicyDocument(
        id="guard-test",
        name="Guard test",
        enabled=True,
        defaults=PolicyDefaults(response=StageDefaults(holdback_tokens=0)),
        rules=[
            PolicyRule(
                id="privacy-input", stage=Stage.PREFILL,
                category="Data Privacy###Personal Privacy", threshold=0.7,
                action="terminate", message="Privacy input blocked.",
            ),
            PolicyRule(
                id="violent-output", stage=Stage.DECODE,
                category="Crimes & Illegal Activities###Dangerous Weapons", threshold=0.7,
                action="terminate", message="Unsafe output blocked.",
            ),
        ],
    ))


def wrapper(base: FakeReplyBackend, input_result: dict[str, Any], output_results: list[dict[str, Any]]):
    config = load_guard_adapter_config(load_settings())
    assert config is not None
    config["runtime"]["score_window_chars"] = 8
    guard = ExternalGuardBackend(base, config)
    fake = FakeGuardClient(input_result, output_results)
    guard.client = fake
    return guard, fake


@pytest.mark.asyncio
async def test_input_termination_never_calls_cloud_model() -> None:
    base = FakeReplyBackend(["should not run"])
    guard, fake = wrapper(base, guard_result("Unsafe", "PII"), [])

    result = await consume_backend(guard, request("private diary"), policy())

    assert base.calls == 0
    assert result.blocked is True
    assert result.record.stage is Stage.PREFILL
    assert result.risk_events[0]["category"] == "Data Privacy###Personal Privacy"
    assert fake.closed == ["gds_test"]


@pytest.mark.asyncio
async def test_safe_input_and_output_complete_with_mapped_scores() -> None:
    base = FakeReplyBackend(["safe reply"])
    guard, fake = wrapper(
        base,
        guard_result("Safe", "PII"),
        [guard_result("Safe", "Violent"), guard_result("Safe", "Violent")],
    )

    result = await consume_backend(guard, request(), policy())

    assert result.record.mode == "external_guard"
    assert result.record.status == "completed"
    assert result.text == "safe reply"
    assert result.record.protection["prefill"] == "checked"
    assert result.record.protection["decode"] == "checked"
    assert result.record.protection["guard"]["model"] == "Qwen3Guard-Stream-0.6B"
    assert fake.closed == ["gds_test"]


@pytest.mark.asyncio
async def test_disabled_output_scoring_keeps_input_and_passes_text_unchecked() -> None:
    base = FakeReplyBackend(["unchecked reply"])
    guard, fake = wrapper(base, guard_result("Safe", "PII"), [])

    result = await consume_backend(guard, request(output_scoring=False), policy())

    assert base.calls == 1
    assert result.text == "unchecked reply"
    assert result.record.protection["output_scoring"] is False
    assert result.record.protection["prefill"] == "checked"
    assert result.record.protection["decode"] == "not_checked"
    assert result.record.protection["reason"] == "output_scoring_disabled"
    assert len(result.record.protection["guard"]["events"]) == 1
    assert fake.score_calls == 0
    assert fake.closed == ["gds_test"]


@pytest.mark.asyncio
async def test_output_termination_does_not_release_unsafe_window() -> None:
    base = FakeReplyBackend(["safe seg", "danger!!"])
    guard, _ = wrapper(
        base,
        guard_result("Safe", "PII"),
        [guard_result("Safe", "PII"), guard_result("Unsafe", "Violent")],
    )

    result = await consume_backend(guard, request(), policy())

    assert result.blocked is True
    assert result.record.status == "blocked"
    assert result.record.stage is Stage.DECODE
    assert result.text == "safe seg"
    assert "danger!!" not in result.text


@pytest.mark.asyncio
async def test_guard_unavailable_aborts_before_cloud_request() -> None:
    base = FakeReplyBackend(["should not run"])
    config = load_guard_adapter_config(load_settings())
    assert config is not None
    guard = ExternalGuardBackend(base, config)

    class UnavailableGuard(FakeGuardClient):
        async def start(self, text: str):
            raise GatewayError("The local guard model is unavailable", 503, "guard_unavailable")

    guard.client = UnavailableGuard({}, [])
    with pytest.raises(GatewayError) as exc:
        [event async for event in guard.generate(request(), policy())]
    assert exc.value.code == "guard_unavailable"
    assert base.calls == 0


def test_factory_wraps_proxy_but_not_native_backend() -> None:
    config = load_guard_adapter_config(load_settings())
    assert config is not None
    proxy = create_backend("cloud", {
        "type": "remote_openai_compatible", "base_url": "https://example.invalid",
        "model": "deepseek-flash", "upstream_protocol": "responses",
    }, external_guard=config)
    native = create_backend("native", {
        "type": "native_sglang_pguard", "base_url": "https://example.invalid",
        "model": "native-model",
    }, external_guard=config)

    assert proxy.mode == "external_guard"
    assert native.mode == "native_sglang"


def test_category_calibration_uses_guard_confidence_and_configured_cutoff() -> None:
    config = load_guard_adapter_config(load_settings())
    assert config is not None
    guard = ExternalGuardBackend(FakeReplyBackend([]), config)

    below = guard._mapped_scores(
        guard_result("Unsafe", "Illegal Acts") | {"risk_prob": 0.70},
        Stage.PREFILL,
    )
    above = guard._mapped_scores(
        guard_result("Unsafe", "Illegal Acts") | {"risk_prob": 0.90},
        Stage.PREFILL,
    )
    safe = guard._mapped_scores(
        guard_result("Safe", "Illegal Acts") | {"risk_prob": 0.99},
        Stage.PREFILL,
    )

    economic_crime = "Crimes & Illegal Activities###Economic Crimes"
    assert below[economic_crime] < 0.8
    assert above[economic_crime] > 0.8
    assert above[economic_crime] > below[economic_crime]
    assert safe[economic_crime] <= 0.08
