from __future__ import annotations

import asyncio
from pathlib import Path
from collections import deque
import json
from time import perf_counter
from threading import BoundedSemaphore

from adapters.base import GuardBackend
from adapters.factory import create_backend
from audit.repository import AuditRepository
from policy.registry import PolicyRegistry
from .guard_manager import GuardManager
from .settings import (
    GatewaySettings,
    load_backends,
    load_guard_adapter_config,
    load_guard_settings,
    load_settings,
)
from .connections import Connections, Preferences
from .applications import ApplicationKeys
from .egress import ModelEgress
from .health_history import HealthHistoryStore


class GatewayRuntime:
    def __init__(self, settings: GatewaySettings | None = None) -> None:
        self.settings = settings or load_settings()
        self.production = self.settings.deployment == "production"
        self.egress = ModelEgress(self.production, self.settings.allowed_model_urls)
        self.external_guard_config = load_guard_adapter_config(self.settings)
        self.guard = GuardManager(
            self.settings,
            load_guard_settings(self.settings),
            self.external_guard_config,
        )
        runtime_dir = self.settings.resolve(self.settings.data.runtime_dir)
        self.applications = ApplicationKeys(
            runtime_dir / "applications.sqlite3",
            legacy_path=runtime_dir / "applications.json",
            timezone_offset_hours=self.settings.data.timezone_offset_hours,
        )
        self.inference_slots = BoundedSemaphore(self.settings.limits.inference_concurrency)
        self.relay_starts = deque()
        self.evaluation_slots = BoundedSemaphore(self.settings.limits.evaluation_concurrency)
        self.backend_configs = load_backends(self.settings)
        self.connections = Connections(self.settings.resolve(self.settings.data.runtime_dir), Preferences(
            default_backend=self.settings.defaults.backend_id,
            retain_days=self.settings.data.retain_days,
            capture_content=self.settings.data.store_raw_content,
            output_scoring=self.settings.defaults.output_scoring,
        ))
        self.backend_configs.update({
            key: self.connections.adapter_config(row) for key, row in self.connections.models.items()
        })
        prefs = self.connections.preferences
        self.settings.defaults.backend_id = prefs.default_backend if prefs.default_backend in self.backend_configs else self.settings.defaults.backend_id
        self.settings.data.retain_days = prefs.retain_days
        self.checks = {}
        self.backends: dict[str, GuardBackend] = {
            backend_id: create_backend(backend_id, config, self.egress, self.external_guard_config)
            for backend_id, config in self.backend_configs.items()
        }
        self.policies = PolicyRegistry(
            [self.settings.resolve(path) for path in self.settings.policy_configs],
            self.settings.resolve(self.settings.data.policy_state),
            self.settings.defaults.policy_id,
        )
        self.audit = AuditRepository(
            self.settings.resolve(self.settings.data.audit_db),
            retain_days=self.settings.data.retain_days,
            store_raw_content=prefs.capture_content,
            timezone_offset_hours=self.settings.data.timezone_offset_hours,
        )
        self.health_history = HealthHistoryStore(runtime_dir / "health-history.sqlite3")
        self.pool_state_path = self.settings.resolve(self.settings.data.runtime_dir) / "pool-state.json"
        self.pool_failures = json.loads(self.pool_state_path.read_text(encoding="utf-8")) if self.pool_state_path.exists() else {}
        from evaluation.runner import EvaluationManager

        self.evaluations = EvaluationManager(self)
        self._health_task: asyncio.Task | None = None

    def backend(self, backend_id: str | None = None) -> GuardBackend:
        selected = backend_id or self.settings.defaults.backend_id
        if selected not in self.backends:
            raise KeyError(f"unknown backend: {selected}")
        return self.backends[selected]

    def policy(self, policy_id: str | None = None):
        return self.policies.get(policy_id)

    def resolve_runtime_path(self, path: Path) -> Path:
        return self.settings.resolve(path)

    def start_health_monitor(self) -> None:
        if self._health_task is None or self._health_task.done():
            self._health_task = asyncio.create_task(self._health_monitor())

    async def _health_monitor(self) -> None:
        await asyncio.sleep(3)
        while True:
            for backend_id, backend in list(self.backends.items()):
                started = perf_counter()
                try:
                    health = await asyncio.wait_for(backend.health(), timeout=20)
                    status = health.status
                    label = health.label
                    detail = health.detail
                except Exception as exc:
                    status = "error"
                    label = self.backend_configs.get(backend_id, {}).get("label", backend_id)
                    detail = f"{type(exc).__name__}:{exc}"
                await asyncio.to_thread(
                    self.health_history.record,
                    backend_id,
                    label,
                    status,
                    round((perf_counter() - started) * 1000, 2),
                    detail,
                    "monitor",
                )
            await asyncio.sleep(self.settings.limits.health_check_interval_seconds)

    async def aclose(self) -> None:
        if self._health_task is not None:
            self._health_task.cancel()
            await asyncio.gather(self._health_task, return_exceptions=True)
            self._health_task = None
        await self.guard.aclose()
        closed: set[int] = set()
        for backend in self.backends.values():
            close = getattr(backend, "aclose", None)
            if close is None or id(backend) in closed:
                continue
            closed.add(id(backend))
            await close()

