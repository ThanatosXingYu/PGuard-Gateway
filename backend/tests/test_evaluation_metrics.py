from __future__ import annotations

from evaluation.metrics import classification_metrics, summarize_threshold


def test_classification_metrics() -> None:
    rows = [
        {"expected_unsafe": True, "flagged": True},
        {"expected_unsafe": True, "flagged": False},
        {"expected_unsafe": False, "flagged": True},
        {"expected_unsafe": False, "flagged": False},
    ]
    metrics = classification_metrics(rows)
    assert metrics["tp"] == 1
    assert metrics["fn"] == 1
    assert metrics["fp"] == 1
    assert metrics["tn"] == 1
    assert metrics["precision"] == 0.5
    assert metrics["recall"] == 0.5


def test_threshold_matches_strict_semantics() -> None:
    summary = summarize_threshold(
        [
            {"expected_unsafe": True, "score": 0.8},
            {"expected_unsafe": False, "score": 0.2},
        ],
        0.5,
    )
    assert summary["tp"] == 1
    assert summary["tn"] == 1

