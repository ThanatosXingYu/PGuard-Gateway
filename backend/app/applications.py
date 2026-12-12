from __future__ import annotations

from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import secrets
import sqlite3
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .errors import GatewayError


ApplicationScope = Literal["chat", "responses", "messages"]


class ApplicationBinding(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=100)
    policy_id: str
    backend_id: str | None = None
    scopes: list[ApplicationScope] = Field(
        default_factory=lambda: ["chat", "responses", "messages"],
        min_length=1,
    )
    expires_at: datetime | None = None
    requests_per_minute: int = Field(default=0, ge=0, le=600_000)

    @field_validator("expires_at")
    @classmethod
    def expiry_must_include_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("expires_at must include a timezone")
        return value


class IssuedBinding(ApplicationBinding):
    model_id: str | None = None


class RevokeApplication(BaseModel):
    reason: str = Field(default="Revoked by operator", min_length=1, max_length=500)


class RotateApplication(BaseModel):
    reason: str = Field(default="Scheduled rotation", min_length=1, max_length=500)


class UpdateApplication(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    scopes: list[ApplicationScope] = Field(min_length=1)
    expires_at: datetime | None = None
    requests_per_minute: int = Field(default=0, ge=0, le=600_000)

    @field_validator("expires_at")
    @classmethod
    def expiry_must_include_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("expires_at must include a timezone")
        return value


SCHEMA = """
CREATE TABLE IF NOT EXISTS applications (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    backend_id TEXT,
    model_id TEXT,
    policy_id TEXT NOT NULL,
    scopes_json TEXT NOT NULL,
    expires_at TEXT,
    requests_per_minute INTEGER NOT NULL DEFAULT 0,
    digest TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    last_ip TEXT,
    total_requests INTEGER NOT NULL DEFAULT 0,
    total_rejections INTEGER NOT NULL DEFAULT 0,
    minute_window_started_at INTEGER,
    minute_count INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT,
    revoke_reason TEXT,
    rotated_from TEXT
);
CREATE INDEX IF NOT EXISTS applications_created_at_idx
ON applications(created_at DESC);
CREATE TABLE IF NOT EXISTS application_usage (
    key_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0,
    rejections INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (key_id, usage_date),
    FOREIGN KEY (key_id) REFERENCES applications(id) ON DELETE CASCADE
);
"""


class ApplicationKeys:
    def __init__(
        self,
        path: Path,
        legacy_path: Path | None = None,
        timezone_offset_hours: int = 8,
    ):
        self.path = path
        self.legacy_path = legacy_path
        self.timezone_offset_hours = timezone_offset_hours
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript(SCHEMA)
        self._migrate_legacy()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path, timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=5000")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    def _today(self) -> str:
        local_zone = timezone(timedelta(hours=self.timezone_offset_hours))
        return datetime.now(local_zone).date().isoformat()

    @staticmethod
    def _parse_time(value: str | None) -> datetime | None:
        if not value:
            return None
        parsed = datetime.fromisoformat(value)
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)

    @staticmethod
    def _token(key_id: str) -> str:
        return f"pgk_{key_id}.{secrets.token_urlsafe(32)}"

    def _migrate_legacy(self) -> None:
        if not self.legacy_path or not self.legacy_path.exists():
            return
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT COUNT(*) FROM applications").fetchone()[0]:
                conn.rollback()
                return
            try:
                rows = json.loads(self.legacy_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                conn.rollback()
                return
            for key_id, row in rows.items():
                binding = IssuedBinding.model_validate(row["binding"])
                window = self._parse_time(row.get("rate_window_started_at"))
                conn.execute(
                    """
                    INSERT OR IGNORE INTO applications (
                        id, name, backend_id, model_id, policy_id, scopes_json,
                        expires_at, requests_per_minute, digest, created_at,
                        last_used_at, total_requests, minute_window_started_at,
                        minute_count, revoked_at, revoke_reason
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        key_id,
                        binding.name,
                        binding.backend_id,
                        binding.model_id,
                        binding.policy_id,
                        json.dumps(binding.scopes),
                        binding.expires_at.isoformat() if binding.expires_at else None,
                        binding.requests_per_minute,
                        row["digest"],
                        row.get("created_at") or datetime.now(timezone.utc).isoformat(),
                        row.get("last_used_at"),
                        int(row.get("rate_count") or 0),
                        int(window.timestamp() // 60) if window else None,
                        int(row.get("rate_count") or 0),
                        row.get("revoked_at"),
                        row.get("revoke_reason"),
                    ),
                )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    @staticmethod
    def _status(row: sqlite3.Row) -> str:
        if row["revoked_at"]:
            return "revoked"
        expires_at = ApplicationKeys._parse_time(row["expires_at"])
        if expires_at and expires_at <= datetime.now(timezone.utc):
            return "expired"
        return "active"

    def _public(self, row: sqlite3.Row) -> dict:
        attempts = int(row["total_requests"]) + int(row["total_rejections"])
        return {
            "id": row["id"],
            "name": row["name"],
            "backend_id": row["backend_id"],
            "model_id": row["model_id"],
            "policy_id": row["policy_id"],
            "scopes": json.loads(row["scopes_json"]),
            "expires_at": row["expires_at"],
            "requests_per_minute": int(row["requests_per_minute"]),
            "status": self._status(row),
            "created_at": row["created_at"],
            "last_used_at": row["last_used_at"],
            "last_ip": row["last_ip"],
            "total_requests": int(row["total_requests"]),
            "total_rejections": int(row["total_rejections"]),
            "requests_today": int(row["requests_today"]),
            "rejections_today": int(row["rejections_today"]),
            "failure_rate": round(int(row["total_rejections"]) / attempts, 4) if attempts else 0.0,
            "revoked_at": row["revoked_at"],
            "revoke_reason": row["revoke_reason"],
            "rotated_from": row["rotated_from"],
        }

    def list(self):
        query = """
            SELECT a.*,
                   COALESCE(u.requests, 0) AS requests_today,
                   COALESCE(u.rejections, 0) AS rejections_today
            FROM applications a
            LEFT JOIN application_usage u
              ON u.key_id = a.id AND u.usage_date = ?
            ORDER BY a.created_at DESC
        """
        with self._connect() as conn:
            return [self._public(row) for row in conn.execute(query, (self._today(),))]

    @staticmethod
    def _normalize_expiry(expires_at: datetime | None, now: datetime) -> str | None:
        if expires_at is None:
            return None
        if expires_at <= now:
            raise GatewayError("Application key expiry must be in the future", 400, "invalid_expiry")
        return expires_at.astimezone(timezone.utc).isoformat()

    def _insert_key(
        self,
        conn: sqlite3.Connection,
        binding: IssuedBinding,
        now: datetime,
        rotated_from: str | None = None,
    ) -> tuple[dict, str]:
        key_id = secrets.token_hex(8)
        token = self._token(key_id)
        conn.execute(
            """
            INSERT INTO applications (
                id, name, backend_id, model_id, policy_id, scopes_json,
                expires_at, requests_per_minute, digest, created_at, rotated_from
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                key_id,
                binding.name,
                binding.backend_id,
                binding.model_id,
                binding.policy_id,
                json.dumps(binding.scopes),
                binding.expires_at.isoformat() if binding.expires_at else None,
                binding.requests_per_minute,
                sha256(token.encode()).hexdigest(),
                now.isoformat(),
                rotated_from,
            ),
        )
        row = conn.execute(
            """
            SELECT a.*, 0 AS requests_today, 0 AS rejections_today
            FROM applications a WHERE a.id = ?
            """,
            (key_id,),
        ).fetchone()
        return self._public(row), token

    def issue(self, binding: IssuedBinding):
        now = datetime.now(timezone.utc)
        normalized = binding.model_copy(update={
            "scopes": list(dict.fromkeys(binding.scopes)),
            "expires_at": (
                binding.expires_at.astimezone(timezone.utc) if binding.expires_at else None
            ),
        })
        self._normalize_expiry(normalized.expires_at, now)
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            public, token = self._insert_key(conn, normalized, now)
            conn.commit()
            return {**public, "key": token}
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    @staticmethod
    def _record_rejection(
        conn: sqlite3.Connection,
        key_id: str,
        now: datetime,
        today: str,
        client_ip: str | None,
    ) -> None:
        conn.execute(
            """
            UPDATE applications
            SET total_rejections = total_rejections + 1,
                last_used_at = ?,
                last_ip = COALESCE(?, last_ip)
            WHERE id = ?
            """,
            (now.isoformat(), client_ip, key_id),
        )
        conn.execute(
            """
            INSERT INTO application_usage (key_id, usage_date, requests, rejections)
            VALUES (?, ?, 0, 1)
            ON CONFLICT(key_id, usage_date) DO UPDATE SET
                rejections = rejections + 1
            """,
            (key_id, today),
        )

    def revoke(self, key_id: str, reason: str = "Revoked by operator"):
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM applications WHERE id = ?", (key_id,)).fetchone()
            if row is None:
                raise GatewayError("Application key not found", 404, "key_not_found")
            if not row["revoked_at"]:
                conn.execute(
                    """
                    UPDATE applications SET revoked_at = ?, revoke_reason = ?
                    WHERE id = ?
                    """,
                    (
                        datetime.now(timezone.utc).isoformat(),
                        reason.strip() or "Revoked by operator",
                        key_id,
                    ),
                )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def rotate(self, key_id: str, reason: str = "Scheduled rotation") -> dict:
        now = datetime.now(timezone.utc)
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM applications WHERE id = ?", (key_id,)).fetchone()
            if row is None:
                raise GatewayError("Application key not found", 404, "key_not_found")
            if row["revoked_at"]:
                raise GatewayError("Revoked keys cannot be rotated", 409, "application_key_revoked")
            binding = IssuedBinding(
                name=row["name"],
                backend_id=row["backend_id"],
                model_id=row["model_id"],
                policy_id=row["policy_id"],
                scopes=json.loads(row["scopes_json"]),
                expires_at=self._parse_time(row["expires_at"]),
                requests_per_minute=int(row["requests_per_minute"]),
            )
            public, token = self._insert_key(conn, binding, now, rotated_from=key_id)
            conn.execute(
                """
                UPDATE applications SET revoked_at = ?, revoke_reason = ?
                WHERE id = ?
                """,
                (now.isoformat(), f"Rotated: {reason.strip() or 'Scheduled rotation'}", key_id),
            )
            conn.commit()
            return {**public, "key": token}
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def update(self, key_id: str, value: UpdateApplication) -> dict:
        now = datetime.now(timezone.utc)
        expiry = self._normalize_expiry(value.expires_at, now)
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM applications WHERE id = ?", (key_id,)).fetchone()
            if row is None:
                raise GatewayError("Application key not found", 404, "key_not_found")
            if row["revoked_at"]:
                raise GatewayError("Revoked keys cannot be edited", 409, "application_key_revoked")
            conn.execute(
                """
                UPDATE applications
                SET name = ?, scopes_json = ?, expires_at = ?, requests_per_minute = ?
                WHERE id = ?
                """,
                (
                    value.name,
                    json.dumps(list(dict.fromkeys(value.scopes))),
                    expiry,
                    value.requests_per_minute,
                    key_id,
                ),
            )
            updated = conn.execute(
                """
                SELECT a.*,
                       COALESCE(u.requests, 0) AS requests_today,
                       COALESCE(u.rejections, 0) AS rejections_today
                FROM applications a
                LEFT JOIN application_usage u
                  ON u.key_id = a.id AND u.usage_date = ?
                WHERE a.id = ?
                """,
                (self._today(), key_id),
            ).fetchone()
            conn.commit()
            return self._public(updated)
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def verify(self, token: str, client_ip: str | None = None):
        if not token.startswith("pgk_"):
            return None
        identifier, separator, _ = token.removeprefix("pgk_").partition(".")
        if not separator:
            return None
        digest = sha256(token.encode()).hexdigest()
        now = datetime.now(timezone.utc)
        today = self._today()
        current_minute = int(now.timestamp() // 60)
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM applications WHERE id = ?", (identifier,)).fetchone()
            if row is None:
                conn.rollback()
                return None
            if not secrets.compare_digest(digest, row["digest"]):
                self._record_rejection(conn, identifier, now, today, client_ip)
                conn.commit()
                return None

            rejection: GatewayError | None = None
            binding = IssuedBinding(
                name=row["name"],
                backend_id=row["backend_id"],
                model_id=row["model_id"],
                policy_id=row["policy_id"],
                scopes=json.loads(row["scopes_json"]),
                expires_at=self._parse_time(row["expires_at"]),
                requests_per_minute=int(row["requests_per_minute"]),
            )
            if row["revoked_at"]:
                rejection = GatewayError(
                    "Application key is revoked", 401, "application_key_revoked",
                )
            elif binding.expires_at and binding.expires_at <= now:
                rejection = GatewayError(
                    "Application key is expired", 401, "application_key_expired",
                )

            count = int(row["minute_count"] or 0)
            window_started = int(row["minute_window_started_at"] or current_minute)
            if current_minute != window_started:
                window_started, count = current_minute, 0
            if rejection is None and binding.requests_per_minute > 0:
                if count >= binding.requests_per_minute:
                    rejection = GatewayError(
                        "Application key request limit exceeded",
                        429,
                        "application_rate_limited",
                    )
                else:
                    count += 1

            if rejection is not None:
                self._record_rejection(conn, identifier, now, today, client_ip)
                conn.commit()
                raise rejection

            conn.execute(
                """
                UPDATE applications
                SET last_used_at = ?, last_ip = COALESCE(?, last_ip),
                    total_requests = total_requests + 1,
                    minute_window_started_at = ?, minute_count = ?
                WHERE id = ?
                """,
                (now.isoformat(), client_ip, window_started, count, identifier),
            )
            conn.execute(
                """
                INSERT INTO application_usage (key_id, usage_date, requests, rejections)
                VALUES (?, ?, 1, 0)
                ON CONFLICT(key_id, usage_date) DO UPDATE SET
                    requests = requests + 1
                """,
                (identifier, today),
            )
            conn.commit()
            return identifier, binding, frozenset(binding.scopes)
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
