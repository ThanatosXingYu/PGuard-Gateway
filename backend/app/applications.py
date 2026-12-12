from hashlib import sha256
import json
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import RLock
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .errors import GatewayError
from .local_state import save_json


ApplicationScope = Literal["chat", "responses", "messages"]


class ApplicationBinding(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=100)
    backend_id: str
    policy_id: str
    scopes: list[ApplicationScope] = Field(
        default_factory=lambda: ["chat", "responses", "messages"],
        min_length=1,
    )
    expires_at: datetime | None = None
    requests_per_minute: int = Field(default=60, ge=0, le=600_000)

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


class UpdateApplication(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    scopes: list[ApplicationScope] = Field(min_length=1)
    expires_at: datetime | None = None
    requests_per_minute: int = Field(default=60, ge=0, le=600_000)

    @field_validator("expires_at")
    @classmethod
    def expiry_must_include_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("expires_at must include a timezone")
        return value


class ApplicationKeys:
    def __init__(self, path: Path):
        self.path = path
        self._rows = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        self._lock = RLock()

    @staticmethod
    def _status(row: dict) -> str:
        if row.get("revoked_at"):
            return "revoked"
        binding = IssuedBinding.model_validate(row["binding"])
        if binding.expires_at and binding.expires_at <= datetime.now(timezone.utc):
            return "expired"
        return "active"

    def _public(self, key: str, row: dict) -> dict:
        binding = IssuedBinding.model_validate(row["binding"])
        return {
            "id": key,
            **binding.model_dump(mode="json"),
            "status": self._status(row),
            "created_at": row.get("created_at"),
            "last_used_at": row.get("last_used_at"),
            "revoked_at": row.get("revoked_at"),
            "revoke_reason": row.get("revoke_reason"),
        }

    def list(self):
        values = [self._public(key, row) for key, row in self._rows.items()]
        return sorted(values, key=lambda item: item.get("created_at") or "", reverse=True)

    def issue(self, binding: IssuedBinding):
        with self._lock:
            now = datetime.now(timezone.utc)
            if binding.expires_at and binding.expires_at <= now:
                raise GatewayError("Application key expiry must be in the future", 400, "invalid_expiry")
            normalized = binding.model_copy(update={
                "scopes": list(dict.fromkeys(binding.scopes)),
                "expires_at": binding.expires_at.astimezone(timezone.utc) if binding.expires_at else None,
            })
            key_id = secrets.token_hex(8)
            token = f"pgk_{key_id}.{secrets.token_urlsafe(32)}"
            rows = {**self._rows, key_id: {
                "binding": normalized.model_dump(mode="json"),
                "digest": sha256(token.encode()).hexdigest(),
                "created_at": now.isoformat(),
                "last_used_at": None,
                "rate_window_started_at": None,
                "rate_count": 0,
                "revoked_at": None,
                "revoke_reason": None,
            }}
            save_json(self.path, rows)
            self._rows = rows
            return {
                "id": key_id,
                **normalized.model_dump(mode="json"),
                "status": "active",
                "created_at": now.isoformat(),
                "last_used_at": None,
                "key": token,
            }

    def revoke(self, key_id: str, reason: str = "Revoked by operator"):
        with self._lock:
            if key_id not in self._rows:
                raise GatewayError("Application key not found", 404, "key_not_found")
            row = self._rows[key_id]
            if row.get("revoked_at"):
                return
            rows = {
                **self._rows,
                key_id: {
                    **row,
                    "revoked_at": datetime.now(timezone.utc).isoformat(),
                    "revoke_reason": reason.strip() or "Revoked by operator",
                },
            }
            save_json(self.path, rows)
            self._rows = rows

    def update(self, key_id: str, value: UpdateApplication) -> dict:
        with self._lock:
            if key_id not in self._rows:
                raise GatewayError("Application key not found", 404, "key_not_found")
            row = self._rows[key_id]
            if row.get("revoked_at"):
                raise GatewayError("Revoked keys cannot be edited", 409, "application_key_revoked")
            now = datetime.now(timezone.utc)
            if value.expires_at and value.expires_at <= now:
                raise GatewayError("Application key expiry must be in the future", 400, "invalid_expiry")
            binding = IssuedBinding.model_validate(row["binding"]).model_copy(update={
                "name": value.name,
                "scopes": list(dict.fromkeys(value.scopes)),
                "expires_at": value.expires_at.astimezone(timezone.utc) if value.expires_at else None,
                "requests_per_minute": value.requests_per_minute,
            })
            updated = {**row, "binding": binding.model_dump(mode="json")}
            rows = {**self._rows, key_id: updated}
            save_json(self.path, rows)
            self._rows = rows
            return self._public(key_id, updated)

    def verify(self, token: str):
        identifier, separator, _ = token.removeprefix("pgk_").partition(".")
        with self._lock:
            row = self._rows.get(identifier) if separator and token.startswith("pgk_") else None
            if not row or not secrets.compare_digest(sha256(token.encode()).hexdigest(), row["digest"]):
                return None
            if row.get("revoked_at"):
                raise GatewayError("Application key is revoked", 401, "application_key_revoked")
            binding = IssuedBinding.model_validate(row["binding"])
            now = datetime.now(timezone.utc)
            if binding.expires_at and binding.expires_at <= now:
                raise GatewayError("Application key is expired", 401, "application_key_expired")
            if binding.requests_per_minute > 0:
                window_value = row.get("rate_window_started_at")
                try:
                    window_start = datetime.fromisoformat(window_value) if window_value else now
                except ValueError:
                    window_start = now
                count = int(row.get("rate_count", 0))
                if window_start.tzinfo is None:
                    window_start = window_start.replace(tzinfo=timezone.utc)
                if now - window_start >= timedelta(minutes=1):
                    window_start, count = now, 0
                if count >= binding.requests_per_minute:
                    raise GatewayError(
                        "Application key request limit exceeded",
                        429,
                        "application_rate_limited",
                    )
                row["rate_window_started_at"] = window_start.isoformat()
                row["rate_count"] = count + 1
            row["last_used_at"] = now.isoformat()
            save_json(self.path, self._rows)
            return identifier, binding, frozenset(binding.scopes)
