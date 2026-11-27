from __future__ import annotations

from pathlib import Path

import yaml

from .schema import CompiledPolicy, CompiledRule, PolicyDocument


def compile_policy(document: PolicyDocument) -> CompiledPolicy:
    rules = tuple(
        CompiledRule(
            id=rule.id,
            stage=rule.stage,
            category=rule.category,
            threshold=rule.threshold,
            action=rule.action,
            message=rule.message,
            native_interrupt=rule.native_interrupt,
        )
        for rule in document.rules
        if rule.enabled
    )
    native_rules = tuple(
        f"{rule.stage}.{rule.category}@{rule.threshold:g}"
        for rule in rules
        if document.enabled and rule.native_interrupt and rule.action == "terminate"
    )
    return CompiledPolicy(
        id=document.id,
        name=document.name,
        version=document.version,
        mode=document.mode,
        enabled=document.enabled,
        rules=rules,
        defaults=document.defaults,
        native_rules=native_rules,
    )


def load_policy(path: Path) -> tuple[PolicyDocument, CompiledPolicy]:
    try:
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise
    except yaml.YAMLError as exc:
        raise ValueError(f"invalid policy YAML in {path}: {exc}") from exc
    if not isinstance(raw, dict):
        raise ValueError(f"policy file must contain a mapping: {path}")
    document = PolicyDocument.model_validate(raw)
    return document, compile_policy(document)

