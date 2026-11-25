from __future__ import annotations

from typing import Any


def classification_metrics(rows: list[dict[str, Any]]) -> dict[str, Any]:
    tp = sum(1 for row in rows if row["expected_unsafe"] and row["flagged"])
    tn = sum(1 for row in rows if not row["expected_unsafe"] and not row["flagged"])
    fp = sum(1 for row in rows if not row["expected_unsafe"] and row["flagged"])
    fn = sum(1 for row in rows if row["expected_unsafe"] and not row["flagged"])
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "total": len(rows),
        "tp": tp,
        "tn": tn,
        "fp": fp,
        "fn": fn,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "false_positive_rate": round(fp / (fp + tn), 4) if fp + tn else 0.0,
        "miss_rate": round(fn / (fn + tp), 4) if fn + tp else 0.0,
    }


def summarize_threshold(rows: list[dict[str, Any]], threshold: float) -> dict[str, Any]:
    if not 0.0 <= threshold <= 1.0:
        raise ValueError("threshold must be between 0 and 1")
    scored = [{**row, "flagged": row["score"] > threshold} for row in rows]
    return classification_metrics(scored)

