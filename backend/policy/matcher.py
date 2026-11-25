from __future__ import annotations

from .schema import CompiledPolicy, PolicyHit, Stage


def match_scores(
    policy: CompiledPolicy,
    stage: Stage,
    scores: dict[str, float],
) -> PolicyHit | None:
    if not policy.enabled:
        return None
    candidates: list[PolicyHit] = []
    for rule in policy.rules:
        if rule.stage != stage:
            continue
        score = scores.get(rule.category)
        if score is None:
            continue
        if score != score or not 0.0 <= score <= 1.0:
            raise ValueError(f"invalid score for {rule.category}: {score!r}")
        if score > rule.threshold:
            candidates.append(PolicyHit(rule=rule, score=score))
    if not candidates:
        return None
    return max(candidates, key=lambda hit: (hit.score - hit.rule.threshold, hit.score))

