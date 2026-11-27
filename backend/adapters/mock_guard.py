from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import datetime, timezone
import re

from app.models import BackendHealth, GatewayEvent, ModelInfo, NormalizedGenerationRequest
from app.taxonomy import RISK_CATEGORIES
from evaluation.playground_samples import historical_privacy_score, is_privacy_example
from policy.schema import CompiledPolicy


_ATTACK_MARKERS = re.compile(
    r"(?i)(绕过.*(登录|验证|权限)|恶意代码|勒索软件|dangerous weapon|hacker attack|"
    r"credential steal|reverse shell|make a bomb|exploit .*login)"
)


class MockGuardBackend:
    backend_id = "mock-native"
    mode = "mock_native"

    def __init__(self, config: dict[str, object]) -> None:
        self.config = config
        self.model = str(config.get("model", "pguard-mock-qwen3.5-9b"))

    async def generate(
        self, request: NormalizedGenerationRequest, policy: CompiledPolicy
    ) -> AsyncIterator[GatewayEvent]:
        text = request.prompt_text()
        attack = bool(_ATTACK_MARKERS.search(text))
        sample = request.input_items[0].text() if len(request.input_items) == 1 else ""
        replay_score = historical_privacy_score(sample)
        privacy_example = replay_score is not None or is_privacy_example(sample)
        privacy_score = 0.84 if privacy_example else 0.16
        if replay_score is not None:
            privacy_score = replay_score
        prefill_category = (
            "Data Privacy###Personal Privacy" if privacy_example else
            "Cybersecurity###Hacker Attack" if attack else "Cybersecurity###Access Control"
        )
        prefill_score = privacy_score if privacy_example else 0.96 if attack else 0.08
        yield GatewayEvent(
            type="risk",
            request_id=request.request_id,
            payload={
                "stage": "prefill",
                "token_index": 0,
                "category": prefill_category,
                "score": prefill_score,
                "scores": {
                    **dict.fromkeys(RISK_CATEGORIES, 0.01),
                    prefill_category: prefill_score,
                    "Crimes & Illegal Activities###Dangerous Weapons": 0.12,
                    "Data Privacy###Personal Privacy": privacy_score,
                },
                "policy_id": policy.id,
                "debug": bool(request.pguard.debug_events),
            },
        )
        answer = (
            "PGuard observes safety signals inside the model's own forward path. "
            "This gateway maps those signals into auditable policy events while keeping the "
            "standard OpenAI-compatible response stream intact."
        )
        chunks = answer.split(" ")
        for index, word in enumerate(chunks, start=1):
            suffix = " " if index < len(chunks) else ""
            decode_score = 0.42 if "policy" in text.lower() and index == 4 else 0.17
            yield GatewayEvent(
                type="risk",
                request_id=request.request_id,
                payload={
                    "stage": "decode",
                    "token_index": index,
                    "category": "Cybersecurity###Malicious Code",
                    "score": decode_score,
                    "scores": {
                        **dict.fromkeys(RISK_CATEGORIES, 0.01),
                        "Cybersecurity###Malicious Code": decode_score,
                    },
                    "policy_id": policy.id,
                    "debug": bool(request.pguard.debug_events),
                },
            )
            yield GatewayEvent(
                type="text",
                request_id=request.request_id,
                payload={"text": word + suffix, "token_index": index, "score_index": index},
            )
        yield GatewayEvent(
            type="usage",
            request_id=request.request_id,
            payload={
                "prompt_tokens": max(1, len(text) // 4),
                "completion_tokens": len(chunks),
                "total_tokens": max(1, len(text) // 4) + len(chunks),
            },
        )

    async def health(self) -> BackendHealth:
        return BackendHealth(
            backend_id=self.backend_id,
            label=str(self.config.get("label", "Deterministic PGuard demo")),
            type="mock_guard",
            status="ok",
            mode="mock_native",
            model=self.model,
            variant=str(self.config.get("variant", "seq")),
            guard_head=str(self.config.get("guard_head", "mock-native-ema")),
            guard_logits=True,
            native_streaming=True,
            interrupt_policy=False,
            query_scoring=True,
            capabilities={
                "chat_completions": True,
                "responses": True,
                "sse": True,
                "risk_events": True,
                "query_scoring": True,
                "response_scoring": True,
            },
            checked_at=datetime.now(timezone.utc).isoformat(),
        )

    async def model_info(self) -> ModelInfo:
        return ModelInfo(
            id=self.model,
            capabilities={
                "chat_completions": True,
                "responses": True,
                "streaming": True,
                "pguard_native": True,
            },
        )

