from __future__ import annotations

from typing import Any

from app.models import BackendType
from app.egress import ModelEgress
from .base import GuardBackend
from .mock_guard import MockGuardBackend
from .openai_compatible import OpenAICompatibleBackend


def create_backend(
    backend_id: str,
    config: dict[str, Any],
    egress: ModelEgress | None = None,
    external_guard: dict[str, Any] | None = None,
) -> GuardBackend:
    backend_type = config.get("type")
    if backend_type == BackendType.MOCK_GUARD:
        return MockGuardBackend(config)
    if backend_type in {
        BackendType.LOCAL_OPENAI,
        BackendType.REMOTE_OPENAI,
        BackendType.NATIVE_SGLANG,
    }:
        backend = OpenAICompatibleBackend(backend_id, config, egress=egress)
        if external_guard and backend.mode == "proxy":
            from .external_guard import ExternalGuardBackend

            return ExternalGuardBackend(backend, external_guard)
        return backend
    if backend_type == BackendType.LOCAL_HF:
        from .local_hf_qwen3 import LocalHFQwen3Backend

        return LocalHFQwen3Backend(backend_id, config)
    raise ValueError(f"unsupported backend type: {backend_type!r}")

