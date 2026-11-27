from hashlib import sha256
import json
import secrets
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field

from .errors import GatewayError
from .local_state import save_json


class ApplicationBinding(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=100)
    backend_id: str
    policy_id: str


class IssuedBinding(ApplicationBinding):
    model_id: str | None = None


class ApplicationKeys:
    def __init__(self, path: Path):
        self.path = path
        self._rows = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}

    def list(self):
        return [{"id": key, **row["binding"]} for key, row in self._rows.items()]

    def issue(self, binding: IssuedBinding):
        key_id = secrets.token_hex(8)
        token = f"pgk_{key_id}.{secrets.token_urlsafe(32)}"
        rows = {**self._rows, key_id: {
            "binding": binding.model_dump(), "digest": sha256(token.encode()).hexdigest(),
        }}
        save_json(self.path, rows)
        self._rows = rows
        return {"id": key_id, **binding.model_dump(), "key": token}

    def revoke(self, key_id: str):
        if key_id not in self._rows:
            raise GatewayError("Application key not found", 404, "key_not_found")
        rows = {key: row for key, row in self._rows.items() if key != key_id}
        save_json(self.path, rows)
        self._rows = rows

    def verify(self, token: str):
        identifier, separator, _ = token.removeprefix("pgk_").partition(".")
        row = self._rows.get(identifier) if separator and token.startswith("pgk_") else None
        if row and secrets.compare_digest(sha256(token.encode()).hexdigest(), row["digest"]):
            return identifier, IssuedBinding.model_validate(row["binding"])
        return None
