from __future__ import annotations

from .schema import Action


TERMINAL_ACTIONS = frozenset({Action.TERMINATE, Action.REPLACE})
REVIEW_ACTIONS = frozenset({Action.REVIEW, Action.ESCALATE})


def should_stop(action: Action) -> bool:
    return action in TERMINAL_ACTIONS


def public_action(action: Action) -> str:
    if action is Action.REVIEW:
        return "review"
    if action is Action.ESCALATE:
        return "escalate"
    if action in TERMINAL_ACTIONS:
        return "blocked"
    return "allowed"

