from __future__ import annotations

import json
from pathlib import Path

from .schema import CompiledPolicy


def native_interrupt_payload(policy: CompiledPolicy) -> dict[str, object]:
    return {
        "policy_id": policy.id,
        "mode": policy.mode,
        "rules": list(policy.native_rules),
    }


def write_native_interrupt_config(policy: CompiledPolicy, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(list(policy.native_rules), indent=2) + "\n", encoding="utf-8")

