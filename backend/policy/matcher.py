from __future__ import annotations

from .schema import Action, CompiledPolicy, PolicyHit, Stage


ACTION_PRIORITY = {
    Action.TERMINATE: 5,
    Action.REPLACE: 4,
    Action.ESCALATE: 3,
    Action.REVIEW: 2,
    Action.FLAG: 1,
    Action.PASS: 0,
}


def hit_order(hit: PolicyHit) -> tuple[int, float, float, str]:
    return (
        -ACTION_PRIORITY[hit.rule.action],
        -(hit.score - hit.rule.threshold),
        -hit.score,
        hit.rule.id,
    )


def matching_rules(
    policy: CompiledPolicy,
    stage: Stage,
    scores: dict[str, float],
) -> list[PolicyHit]:
    if not policy.enabled:
        return []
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
    return sorted(candidates, key=hit_order)


def match_scores(policy: CompiledPolicy, stage: Stage, scores: dict[str, float]) -> PolicyHit | None:
    hits = matching_rules(policy, stage, scores)
    return hits[0] if hits else None

