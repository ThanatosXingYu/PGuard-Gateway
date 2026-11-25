from __future__ import annotations

import json
from pathlib import Path
import threading

from .compiler import compile_policy, load_policy
from .schema import CompiledPolicy, PolicyDocument


class PolicyRegistry:
    def __init__(self, paths: list[Path], state_path: Path) -> None:
        self._lock = threading.RLock()
        self._documents: dict[str, PolicyDocument] = {}
        self._compiled: dict[str, CompiledPolicy] = {}
        self.state_path = state_path
        self.active_id: str | None = None
        for path in paths:
            document, compiled = load_policy(path)
            self._documents[document.id] = document
            self._compiled[document.id] = compiled
        if not self._documents:
            raise ValueError("at least one policy is required")
        self.active_id = self._restore_active_id() or next(iter(self._documents))

    def _restore_active_id(self) -> str | None:
        if not self.state_path.exists():
            return None
        try:
            data = json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        active = data.get("active_id") if isinstance(data, dict) else None
        return active if active in self._documents else None

    def get(self, policy_id: str | None = None) -> CompiledPolicy:
        with self._lock:
            selected = policy_id or self.active_id
            if selected not in self._compiled:
                raise KeyError(f"unknown policy: {selected}")
            return self._compiled[selected]

    def documents(self) -> list[PolicyDocument]:
        with self._lock:
            return [self._documents[key] for key in sorted(self._documents)]

    def list_public(self) -> list[dict[str, object]]:
        with self._lock:
            return [
                {
                    "id": document.id,
                    "name": document.name,
                    "description": document.description,
                    "version": document.version,
                    "mode": document.mode,
                    "enabled": document.enabled,
                    "active": document.id == self.active_id,
                    "rule_count": len(document.rules),
                }
                for document in self.documents()
            ]

    def upsert(self, document: PolicyDocument) -> CompiledPolicy:
        compiled = compile_policy(document)
        with self._lock:
            self._documents[document.id] = document
            self._compiled[document.id] = compiled
        return compiled

    def activate(self, policy_id: str) -> CompiledPolicy:
        with self._lock:
            if policy_id not in self._compiled:
                raise KeyError(f"unknown policy: {policy_id}")
            self.active_id = policy_id
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            self.state_path.write_text(
                json.dumps({"active_id": policy_id}, indent=2) + "\n", encoding="utf-8"
            )
            return self._compiled[policy_id]

