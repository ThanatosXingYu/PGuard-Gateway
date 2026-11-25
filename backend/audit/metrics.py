from __future__ import annotations

from app.models import RequestRecord


def apply_latency(record: RequestRecord, total_ms: float, output_tokens: int, ttft_ms: float | None = None) -> None:
    record.total_ms = round(total_ms, 2)
    record.output_tokens = output_tokens
    if ttft_ms is not None:
        record.ttft_ms = round(ttft_ms, 2)
    if output_tokens > 1:
        baseline = ttft_ms if ttft_ms is not None else total_ms
        record.tpot_ms = round(max(0.0, total_ms - baseline) / (output_tokens - 1), 2)

