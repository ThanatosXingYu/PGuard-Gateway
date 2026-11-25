from __future__ import annotations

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

