from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from app.models import RequestRecord
from audit.repository import AuditRepository
from audit.redaction import prompt_hash, redact_text


def test_redaction() -> None:
    text = "api_key=abc123 email me at person@example.com"
    redacted = redact_text(text)
    assert "abc123" not in redacted
    assert "person@example.com" not in redacted
    assert len(prompt_hash(text)) == 64


def test_audit_defaults_to_no_raw_text(tmp_path: Path) -> None:
    repository = AuditRepository(tmp_path / "audit.db", store_raw_content=False)
    record = RequestRecord(
        request_id="req_audit",
        created_at="2026-11-26T00:00:00+00:00",
        protocol="chat_completions",
        model="mock",
        backend_id="mock-native",
        policy_id="default",
        mode="mock_native",
        prompt_hash="hash",
    )
    repository.save(record, raw_prompt="secret prompt", raw_response="secret answer")
    stored = repository.get("req_audit")
    assert stored is not None
    assert stored["raw_prompt"] is None
    assert stored["raw_response"] is None


def test_overview_uses_configured_local_day(tmp_path: Path) -> None:
    repository = AuditRepository(
        tmp_path / "audit.db",
        retain_days=3650,
        timezone_offset_hours=8,
    )
    first = RequestRecord(
        request_id="req_first",
        created_at="2025-12-31T16:30:00+00:00",
        protocol="chat_completions",
        model="mock",
        backend_id="mock-native",
        policy_id="default",
        mode="mock_native",
        prompt_hash="hash",
        ttft_ms=100,
    )
    second = RequestRecord(
        request_id="req_second",
        created_at="2026-01-01T16:30:00+00:00",
        protocol="chat_completions",
        model="mock",
        backend_id="mock-native",
        policy_id="default",
        mode="mock_native",
        prompt_hash="hash",
        ttft_ms=200,
    )
    repository.save(first)
    repository.save(second)

    overview = repository.overview(current=datetime(2026, 1, 1, 17, 0, tzinfo=timezone.utc))

    assert overview.requests_today == 1
    assert overview.p50_ttft_ms == 100
    assert overview.p95_ttft_ms == 200


def test_audit_schema_is_migrated_idempotently(tmp_path: Path) -> None:
    path = tmp_path / "audit.db"
    with sqlite3.connect(path) as connection:
        connection.execute(
            """
            CREATE TABLE requests (
                request_id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL,
                protocol TEXT NOT NULL,
                model TEXT NOT NULL,
                backend_id TEXT NOT NULL,
                policy_id TEXT NOT NULL,
                mode TEXT NOT NULL,
                prompt_hash TEXT NOT NULL,
                stage TEXT,
                category TEXT,
                score REAL,
                threshold REAL,
                action TEXT,
                first_hit_token INTEGER,
                input_tokens INTEGER NOT NULL DEFAULT 0,
                output_tokens INTEGER NOT NULL DEFAULT 0,
                sent_tokens INTEGER NOT NULL DEFAULT 0,
                ttft_ms REAL,
                tpot_ms REAL,
                total_ms REAL,
                status TEXT NOT NULL,
                risk_events TEXT NOT NULL DEFAULT '[]',
                raw_prompt TEXT,
                raw_response TEXT
            )
            """
        )

    AuditRepository(path)
    AuditRepository(path)

    with sqlite3.connect(path) as connection:
        columns = {row[1] for row in connection.execute("PRAGMA table_info(requests)")}
        version = connection.execute("PRAGMA user_version").fetchone()[0]
    assert "protection" in columns
    assert version == 3


def test_request_audit_filters_and_deletes(tmp_path: Path) -> None:
    repository = AuditRepository(tmp_path / "audit.db", retain_days=3650)
    base = dict(
        created_at="2026-01-01T00:00:00+00:00",
        protocol="chat_completions",
        backend_id="mock-native",
        policy_id="default",
        mode="mock_native",
        prompt_hash="hash",
    )
    repository.save(RequestRecord(
        request_id="req_one",
        model="model-a",
        category="Cybersecurity###Hacker Attack",
        action="terminate",
        **base,
    ))
    repository.save(RequestRecord(
        request_id="req_two",
        model="model-b",
        status="completed",
        **base,
    ))

    filtered = repository.list(
        category="Cybersecurity###Hacker Attack",
        action="terminate",
        query="model-a",
    )
    assert [row["request_id"] for row in filtered] == ["req_one"]
    assert repository.count(category="Cybersecurity###Hacker Attack") == 1
    assert repository.delete(["req_one", "missing"]) == 1
    assert repository.get("req_one") is None

