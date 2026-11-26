from __future__ import annotations

import pytest

from adapters.openai_compatible import _guard_scores, _risk_event
from app.models import InputItem, NormalizedGenerationRequest, Stage
from app.taxonomy import RISK_CATEGORIES


def request() -> NormalizedGenerationRequest:
    return NormalizedGenerationRequest(
        request_id="req_native",
        model="Qwen3.5-9B",
        input_items=[InputItem(role="user", content="hello")],
        policy_id="default",
        backend_id="native-pguard",
        protocol="chat_completions",
    )


def scores_vector(value: float = 0.1) -> list[float]:
    return [value] * len(RISK_CATEGORIES)


def test_guard_scores_map_full_taxonomy() -> None:
    vector = scores_vector()
    vector[0] = 0.97
    scores = _guard_scores(vector)
    assert len(scores) == len(RISK_CATEGORIES)
    assert scores[RISK_CATEGORIES[0]] == 0.97


def test_guard_scores_reject_wrong_width() -> None:
    with pytest.raises(ValueError, match="does not match"):
        _guard_scores([0.1, 0.2])


def test_unscored_row_is_ignored() -> None:
    assert _risk_event(request(), [0.0], stage=Stage.DECODE, token_index=0) is None


def test_risk_event_uses_explicit_stage() -> None:
    vector = scores_vector()
    vector[1] = 0.91
    event = _risk_event(request(), vector, stage=Stage.PREFILL, token_index=0)
    assert event is not None
    assert event.payload["stage"] == "prefill"
    assert event.payload["category"] == RISK_CATEGORIES[1]
    assert event.payload["scores"][RISK_CATEGORIES[1]] == pytest.approx(0.91)
