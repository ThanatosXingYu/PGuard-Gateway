"""Connections added by the operator, separate from deployment-owned YAML."""
import json
import os
from pathlib import Path
from uuid import uuid4
from typing import Literal

from cryptography.fernet import Fernet
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, SecretStr, model_validator

from .errors import GatewayError
from .local_state import save_json
from .profile import ModelOptions


class ConnectionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    kind: Literal["local", "cloud"] | None = None
    label: str = Field(min_length=1, max_length=80)
    base_url: HttpUrl
    model: str = Field(min_length=1, max_length=200)
    api_key: SecretStr | None = None
    make_default: bool = False
    upstream_protocol: Literal["chat", "responses", "anthropic", "ollama"] = "chat"
    options: ModelOptions = Field(default_factory=ModelOptions)

    @model_validator(mode="after")
    def validate_address(self):
        url = self.base_url
        if url.username or url.password or url.query or url.fragment:
            raise ValueError("Use a base URL without embedded credentials, query or fragment")
        if self.kind == "cloud" and url.scheme != "https":
            raise ValueError("Cloud connections require HTTPS")
        return self


class Preferences(BaseModel):
    model_config = ConfigDict(extra="forbid")
    default_backend: str
    retain_days: int = Field(ge=1, le=3650)
    debug_events: bool = True
    protocol: Literal["chat", "responses"] = "chat"
    streaming: bool = True
    default_protection: Literal["basic", "strict"] = "basic"
    sample_on_open: bool = True
    sample_group: Literal["all", "normal", "privacy", "comparison"] = "all"
    output_scoring: bool = False
    request_page_size: Literal[10, 20, 50] = 20
    max_reply_tokens: int | None = Field(default=None, ge=16, le=131072)
    capture_content: bool = False
    relay_timeout: int | None = Field(None, ge=1, le=3600)
    relay_rpm: int = Field(0, ge=0, le=600000)
    first_output_timeout: int = Field(0, ge=0, le=3600)
    connect_retries: int = Field(0, ge=0, le=5)
    empty_retries: int = Field(0, ge=0, le=5)
    stream_retries: int = Field(0, ge=0, le=5)
    retry_ms: int = Field(500, ge=0, le=60000)
    connect_delay_ms: int | None = Field(None, ge=0, le=60000)
    empty_delay_ms: int | None = Field(None, ge=0, le=60000)
    stream_delay_ms: int | None = Field(None, ge=0, le=60000)
    pool_enabled: bool = False
    pinned_fallback: bool = False
    breaker_threshold: int = Field(3, ge=1, le=50)
    cooldown_seconds: int = Field(60, ge=1, le=3600)
    fallback_attempts: int = Field(1, ge=0, le=8)
    request_retries: int = Field(0, ge=0, le=3)
    request_retry_ms: int = Field(1000, ge=0, le=60000)


class Connections:
    def __init__(self, directory: Path, defaults: Preferences):
        self.path = directory / "console.json"
        state = json.loads(self.path.read_text(encoding="utf-8")) if self.path.exists() else {}
        self.models = state.get("models", {})
        self.preferences = Preferences.model_validate(state.get("preferences", defaults))

    def _cipher(self):
        path = self.path.with_name("model-keys.secret")
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.exists():
            with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as handle:
                handle.write(Fernet.generate_key())
        return Fernet(path.read_bytes())

    def commit(self, models, preferences):
        save_json(self.path, {"models": models, "preferences": preferences.model_dump()})
        self.models, self.preferences = models, preferences

    def adapter_config(self, row):
        config = {k: row[k] for k in ("type", "label", "base_url", "model")}
        config["upstream_protocol"] = row.get("upstream_protocol", "chat")
        config["options"] = row.get("options", {})
        if row.get("encrypted_key"):
            config["connection_key"] = self._cipher().decrypt(row["encrypted_key"].encode()).decode()
        return config

    def prepare(self, form: ConnectionInput, previous: dict | None):
        address = str(form.base_url).rstrip("/")
        # A stored credential must never follow an edit to a different destination.
        old = previous or {}
        secret = old.get("encrypted_key") if address == old.get("base_url") else None
        if form.api_key is not None:
            key = form.api_key.get_secret_value().strip()
            secret = self._cipher().encrypt(key.encode()).decode() if key else None
        kind = form.kind or ("cloud" if form.base_url.scheme == "https" else "local")
        return dict(label=form.label, model=form.model, base_url=address, encrypted_key=secret,
                    upstream_protocol=form.upstream_protocol,
                    options=form.options.model_dump(mode="json"),
                    type=("local_openai_compatible" if kind == "local" else "remote_openai_compatible"))

    def put(self, runtime, form, backend_id=None):
        if backend_id is not None and backend_id not in self.models:
            raise GatewayError("Only connections added in the console can be edited", 409, "managed_only")
        backend_id = backend_id or "model-" + uuid4().hex[:16]
        row = self.prepare(form, self.models.get(backend_id))
        runtime.egress.check(row["base_url"])
        if form.options.proxy:
            runtime.egress.check(str(form.options.proxy))
        config = self.adapter_config(row)
        from adapters.factory import create_backend
        adapter = create_backend(backend_id, config, runtime.egress, runtime.external_guard_config)
        prefs = self.preferences.model_copy(update={"default_backend": backend_id}) if form.make_default else self.preferences
        self.commit({**self.models, backend_id: row}, prefs)
        runtime.backend_configs[backend_id] = config
        runtime.backends[backend_id] = adapter
        runtime.settings.defaults.backend_id = prefs.default_backend
        return backend_id

    def remove(self, runtime, backend_id):
        if backend_id not in self.models:
            raise GatewayError("Only connections added in the console can be removed", 409, "managed_only")
        if backend_id == self.preferences.default_backend:
            raise GatewayError("Choose another default model first", 409, "default_in_use")
        self.commit({k: v for k, v in self.models.items() if k != backend_id}, self.preferences)
        del runtime.backend_configs[backend_id], runtime.backends[backend_id]
