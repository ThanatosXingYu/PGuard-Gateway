import asyncio
from contextlib import aclosing
import logging

from app.gateway import consume_backend, new_request_id
from app.models import InputItem, NormalizedGenerationRequest, PGuardOptions
from policy.compiler import compile_policy
from policy.schema import PolicyDocument, PolicyRule, Stage

logger = logging.getLogger(__name__)


async def probe_backend(backend, health, timeout: int):
    if health.status != "ok" or backend.mode not in {"native_sglang", "hf_local", "mock_native"}:
        return health
    request = NormalizedGenerationRequest(
        request_id=new_request_id(), model=backend.model, backend_id=backend.backend_id,
        policy_id="health-probe", protocol="chat_completions",
        input_items=[InputItem(content="Reply with exactly these words: one two three four five six.")],
        stream=True, max_output_tokens=5,
        pguard=PGuardOptions(output_scoring=True),
    )
    policy = compile_policy(PolicyDocument(id="health-probe", name="Health probe"))
    probes = {"prefill": "missing", "decode": "missing", "gateway_interrupt": "unchecked"}
    async with asyncio.timeout(timeout):
        try:
            result = await consume_backend(backend, request, policy)
        except Exception as exc:
            logger.warning("Scoring probe failed for %s (%s)", backend.backend_id, type(exc).__name__)
            probes.update(prefill="failed", decode="failed")
            return health.model_copy(update={"probes": probes})
        evidence = result.record.protection
        for stage in Stage:
            probes[stage.value] = {"checked": "verified", "failed": "failed", "not_checked": "missing"}[evidence[stage.value]]
        if probes["decode"] == "verified" and evidence["observed_chunks"]:
            category = None
            async with aclosing(backend.generate(request, policy)) as events:
                async for event in events:
                    if event.type == "risk" and event.payload.get("stage") == "decode":
                        category = next((name for name, score in event.payload.get("scores", {}).items() if score > 0), None)
                        if category:
                            break
            if category:
                rule = PolicyRule(id="health-interrupt", stage=Stage.DECODE, category=category, threshold=0, action="terminate")
                interrupt_policy = compile_policy(PolicyDocument(id="health-probe", name="Health probe", rules=[rule]))
                result = await consume_backend(backend, request, interrupt_policy)
                probes["gateway_interrupt"] = "verified" if result.blocked_stage == Stage.DECODE else "failed"
    return health.model_copy(update={
        "probes": probes,
        "guard_logits": probes["prefill"] == "verified" or probes["decode"] == "verified",
        "query_scoring": probes["prefill"] == "verified",
        "interrupt_policy": probes["gateway_interrupt"] == "verified",
        "capabilities": {**health.capabilities, "query_scoring": probes["prefill"] == "verified",
                         "response_scoring": probes["decode"] == "verified",
                         "risk_events": "verified" in (probes["prefill"], probes["decode"])},
    })
