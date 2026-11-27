from __future__ import annotations

import json
from pathlib import Path
import threading

from .compiler import compile_policy, load_policy
from .schema import CompiledPolicy, PolicyDocument
from app.local_state import save_json


class PolicyRegistry:
    def __init__(self, paths: list[Path], state_path: Path, default_id: str | None = None) -> None:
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
        self._overrides: dict[str, dict] = {}
        self.active_id = self._restore_active_id() or default_id or next(iter(self._documents))
        if self.active_id not in self._documents:
            raise ValueError("Configured default policy does not exist")

    def _restore_active_id(self) -> str | None:
        if not self.state_path.exists():
            return None
        try:
            data = json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        self._overrides = data.get("documents", {})
        for key, raw in self._overrides.items():
            document = PolicyDocument.model_validate(raw)
            if key != document.id:
                raise ValueError("Stored policy ID mismatch")
            self._documents[key] = document
            self._compiled[key] = compile_policy(document)
        active = data.get("active_id")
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
            overrides = {**self._overrides, document.id: document.model_dump(mode="json")}
            save_json(self.state_path, {"active_id": self.active_id, "documents": overrides})
            self._overrides = overrides
            self._documents[document.id] = document
            self._compiled[document.id] = compiled
        return compiled

    def activate(self, policy_id: str) -> CompiledPolicy:
        with self._lock:
            if policy_id not in self._compiled:
                raise KeyError(f"unknown policy: {policy_id}")
            save_json(self.state_path, {"active_id": policy_id, "documents": self._overrides})
            self.active_id = policy_id
            return self._compiled[policy_id]

