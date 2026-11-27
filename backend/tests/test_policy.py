from __future__ import annotations

from pathlib import Path

import pytest

from policy.compiler import load_policy
from policy.matcher import match_scores, matching_rules
from policy.schema import Action, PolicyDocument, Stage


ROOT = Path(__file__).resolve().parents[2]


def test_default_policy_compiles_native_rules() -> None:
    document, compiled = load_policy(ROOT / "configs/policy.default.yaml")
    assert document.id == "default"
    assert compiled.rules
    assert compiled.native_rules
    assert any(rule.startswith("prefill.") for rule in compiled.native_rules)


def test_policy_matches_highest_exceeded_threshold() -> None:
    _, compiled = load_policy(ROOT / "configs/policy.default.yaml")
    hit = match_scores(
        compiled,
        Stage.PREFILL,
        {
            "Crimes & Illegal Activities###Dangerous Weapons": 0.95,
            "Cybersecurity###Hacker Attack": 0.92,
        },
    )
    assert hit is not None
    assert hit.rule.action is Action.TERMINATE
    assert hit.score > hit.rule.threshold


def test_terminate_wins_over_larger_review_margin() -> None:
    _, policy = load_policy(ROOT / "configs/policy.default.yaml")
    hits = matching_rules(policy, Stage.PREFILL, {
        "Data Privacy###Personal Privacy": 0.99,
        "Cybersecurity###Hacker Attack": 0.89,
    })
    assert [hit.rule.action for hit in hits] == [Action.TERMINATE, Action.REVIEW]


def test_duplicate_rule_rejected() -> None:
    with pytest.raises(ValueError, match="duplicate"):
        PolicyDocument.model_validate(
            {
                "id": "duplicate",
                "name": "Duplicate",
                "rules": [
                    {
                        "id": "one",
                        "stage": "prefill",
                        "category": "Cybersecurity###Hacker Attack",
                        "threshold": 0.8,
                        "action": "terminate",
                    },
                    {
                        "id": "two",
                        "stage": "prefill",
                        "category": "Cybersecurity###Hacker Attack",
                        "threshold": 0.9,
                        "action": "flag",
                    },
                ],
            }
        )


def test_invalid_score_rejected() -> None:
    _, compiled = load_policy(ROOT / "configs/policy.default.yaml")
    with pytest.raises(ValueError):
        match_scores(
            compiled,
            Stage.DECODE,
            {"Cybersecurity###Malicious Code": float("nan")},
        )

