from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

import pytest

from app.applications import ApplicationKeys, IssuedBinding
from app.errors import GatewayError


def binding(limit: int = 0) -> IssuedBinding:
    return IssuedBinding(
        name="concurrent",
        backend_id="scoring",
        model_id="scoring-model",
        policy_id="default",
        requests_per_minute=limit,
    )


def test_concurrent_authentication_updates_usage_atomically(tmp_path) -> None:
    store = ApplicationKeys(tmp_path / "applications.sqlite3")
    token = store.issue(binding())["key"]

    with ThreadPoolExecutor(max_workers=12) as executor:
        results = list(executor.map(
            lambda _: store.verify(token, client_ip="192.0.2.10"),
            range(40),
        ))

    assert all(result is not None for result in results)
    row = store.list()[0]
    assert row["total_requests"] == 40
    assert row["requests_today"] == 40
    assert row["total_rejections"] == 0
    assert row["last_ip"] == "192.0.2.10"


def test_concurrent_rate_limit_is_atomic(tmp_path) -> None:
    store = ApplicationKeys(tmp_path / "applications.sqlite3")
    token = store.issue(binding(limit=5))["key"]

    def authenticate(_: int) -> str:
        try:
            store.verify(token, client_ip="198.51.100.8")
            return "ok"
        except GatewayError as exc:
            return exc.code

    with ThreadPoolExecutor(max_workers=8) as executor:
        results = list(executor.map(authenticate, range(20)))

    assert results.count("ok") == 5
    assert results.count("application_rate_limited") == 15
    row = store.list()[0]
    assert row["total_requests"] == 5
    assert row["total_rejections"] == 15
    assert row["requests_today"] == 5
    assert row["rejections_today"] == 15
    assert row["failure_rate"] == 0.75


def test_legacy_json_is_migrated_without_plaintext_secret(tmp_path) -> None:
    legacy = tmp_path / "applications.json"
    legacy.write_text(
        """
        {
          "existing01": {
            "binding": {
              "name": "legacy key",
              "backend_id": "scoring",
              "model_id": "scoring-model",
              "policy_id": "default",
              "scopes": ["chat"],
              "expires_at": null,
              "requests_per_minute": 0
            },
            "digest": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "created_at": "2026-01-01T00:00:00+00:00",
            "last_used_at": null,
            "rate_window_started_at": null,
            "rate_count": 0,
            "revoked_at": null,
            "revoke_reason": null
          }
        }
        """,
        encoding="utf-8",
    )

    store = ApplicationKeys(tmp_path / "applications.sqlite3", legacy_path=legacy)

    assert store.list()[0]["name"] == "legacy key"
    assert "pgk_" not in (tmp_path / "applications.sqlite3").read_text(
        encoding="utf-8", errors="ignore",
    )


def test_rotation_revokes_old_key_and_preserves_binding(tmp_path) -> None:
    store = ApplicationKeys(tmp_path / "applications.sqlite3")
    issued = store.issue(binding())

    replacement = store.rotate(issued["id"])

    assert replacement["key"] != issued["key"]
    assert replacement["rotated_from"] == issued["id"]
    with pytest.raises(GatewayError, match="revoked"):
        store.verify(issued["key"])
    assert store.verify(replacement["key"]) is not None
