from __future__ import annotations

from pathlib import Path

from adapters.base import GuardBackend
from adapters.factory import create_backend
from audit.repository import AuditRepository
from policy.registry import PolicyRegistry
from .settings import GatewaySettings, load_backends, load_settings


class GatewayRuntime:
    def __init__(self, settings: GatewaySettings | None = None) -> None:
        self.settings = settings or load_settings()
        self.backend_configs = load_backends(self.settings)
        self.backends: dict[str, GuardBackend] = {
            backend_id: create_backend(backend_id, config)
            for backend_id, config in self.backend_configs.items()
        }
        self.policies = PolicyRegistry(
            [self.settings.resolve(path) for path in self.settings.policy_configs],
            self.settings.resolve(self.settings.data.policy_state),
        )
        self.audit = AuditRepository(
            self.settings.resolve(self.settings.data.audit_db),
            retain_days=self.settings.data.retain_days,
            store_raw_content=self.settings.data.store_raw_content,
        )
        from evaluation.runner import EvaluationManager

        self.evaluations = EvaluationManager(self)

    def backend(self, backend_id: str | None = None) -> GuardBackend:
        selected = backend_id or self.settings.defaults.backend_id
        if selected not in self.backends:
            raise KeyError(f"unknown backend: {selected}")
        return self.backends[selected]

    def policy(self, policy_id: str | None = None):
        return self.policies.get(policy_id)

    def resolve_runtime_path(self, path: Path) -> Path:
        return self.settings.resolve(path)

