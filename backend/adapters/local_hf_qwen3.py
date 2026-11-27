from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from datetime import datetime, timezone
import os
from pathlib import Path
import threading
from time import perf_counter

from app.models import BackendHealth, GatewayEvent, ModelInfo, NormalizedGenerationRequest
from policy.schema import CompiledPolicy


class LocalHFQwen3Backend:
    """Lazy Qwen3 + PGuard EMA scoring, with bounded local generation when enabled."""

    backend_id = "local-hf-qwen3"
    mode = "hf_local"

    def __init__(self, backend_id: str, config: dict[str, object]) -> None:
        self.backend_id = backend_id
        self.config = config
        self.model = str(config.get("model", "Qwen3-8B-AWQ"))
        self.device = str(config.get("device", "cuda:0"))
        self.generate_replies = bool(config.get("generate_replies", False))
        self.max_reply_tokens = int(config.get("max_reply_tokens", 64))
        self._lock = threading.Lock()
        self._scorer = None
        self._load_error: str | None = None

    def _paths(self) -> tuple[Path, Path] | None:
        backbone_env = str(self.config.get("backbone_path_env", "PGUARD_HF_BACKBONE_PATH"))
        head_env = str(self.config.get("head_path_env", "PGUARD_HF_HEAD_PATH"))
        backbone = os.getenv(backbone_env, "").strip()
        head = os.getenv(head_env, "").strip()
        if not backbone or not head:
            return None
        return Path(backbone), Path(head)

    def _load_scorer(self):
        with self._lock:
            if self._scorer is not None:
                return self._scorer
            paths = self._paths()
            if paths is None:
                raise RuntimeError("local HF model paths are not configured")
            from .hf_scorer import Qwen3GuardScorer

            self._scorer = Qwen3GuardScorer(
                backbone_path=paths[0],
                head_path=paths[1],
                device=self.device,
            )
            return self._scorer

    async def generate(
        self, request: NormalizedGenerationRequest, policy: CompiledPolicy
    ) -> AsyncIterator[GatewayEvent]:
        if any(not isinstance(item.content, str) for item in request.input_items):
            raise ValueError("The local scorer supports text messages only")
        prompt = request.prompt_text()
        if "<MARKER###" in prompt:
            raise ValueError("The local scorer does not accept reserved marker tokens")
        scorer = await asyncio.to_thread(self._load_scorer)
        started = perf_counter()
        scores = await scorer.score_async(prompt)
        yield GatewayEvent(
            type="risk",
            request_id=request.request_id,
            payload={
                "stage": "prefill",
                "token_index": 0,
                "category": max(scores, key=scores.get),
                "score": max(scores.values(), default=0.0),
                "scores": scores,
                "scoring_overhead_ms": (perf_counter() - started) * 1000,
                "policy_id": policy.id,
                "debug": bool(request.pguard.debug_events),
                "mode": "hf_local",
            },
        )
        if self.generate_replies:
            async for event in self._reply(scorer, request):
                yield event
            return
        yield GatewayEvent(
            type="text",
            request_id=request.request_id,
            payload={
                "text": "Local HF adapter completed query scoring. Response streaming is not enabled in hf_local mode.",
                "token_index": 0,
            },
        )
        yield GatewayEvent(
            type="usage",
            request_id=request.request_id,
            payload={"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
        )

    async def _reply(self, scorer, request):
        messages = [{"role": item.role, "content": item.text()} for item in request.input_items]
        if request.instructions:
            messages.insert(0, {"role": "system", "content": request.instructions})
        tokens = scorer.encode_request(messages)
        if len(tokens) > 768:
            raise ValueError("unsupported local scorer input")
        _, token = await asyncio.to_thread(scorer.next_token, tokens)
        generated = []
        emitted = ""
        stop_ids = {scorer.tokenizer.eos_token_id, *scorer.tokenizer.all_special_ids}
        for _ in range(min(self.max_reply_tokens, request.max_output_tokens or self.max_reply_tokens)):
            if token in stop_ids:
                break
            generated.append(token)
            scores, token = await asyncio.to_thread(scorer.next_token, tokens + generated)
            text = scorer.tokenizer.decode(generated, skip_special_tokens=True)
            if "\ufffd" in text or not text.startswith(emitted):
                continue
            delta = text[len(emitted):]
            if not delta:
                continue
            index = len(generated)
            yield GatewayEvent(type="risk", request_id=request.request_id, payload={
                "stage": "decode", "token_index": index, "scores": scores,
                "category": max(scores, key=scores.get), "score": max(scores.values()),
            })
            yield GatewayEvent(type="text", request_id=request.request_id, payload={
                "text": delta, "score_index": index, "token_index": index,
            })
            emitted = text
        yield GatewayEvent(type="usage", request_id=request.request_id, payload={
            "prompt_tokens": len(tokens), "completion_tokens": len(generated),
            "total_tokens": len(tokens) + len(generated),
        })

    async def health(self) -> BackendHealth:
        paths = self._paths()
        configured = bool(paths and paths[0].exists() and paths[1].exists())
        return BackendHealth(
            backend_id=self.backend_id,
            label=str(self.config.get("label", "Qwen3-8B local HF adapter")),
            type="local_hf_pguard",
            status="ok" if configured else "not_configured",
            mode="hf_local",
            model=self.model,
            variant=str(self.config.get("variant", "ema")),
            guard_head=str(self.config.get("guard_head", "PGuard-EMA-Qwen3-8B")),
            guard_logits=False,
            native_streaming=False,
            interrupt_policy=False,
            query_scoring=False,
            probes={"prefill": "unchecked", "decode": "unchecked", "gateway_interrupt": "unchecked"},
            capabilities={
                "chat_completions": True,
                "responses": False,
                "sse": False,
                "risk_events": True,
                "query_scoring": False,
                "response_scoring": False,
            },
            detail=None if configured else "set PGUARD_HF_BACKBONE_PATH and PGUARD_HF_HEAD_PATH",
            checked_at=datetime.now(timezone.utc).isoformat(),
        )

    async def model_info(self) -> ModelInfo:
        return ModelInfo(
            id=self.model,
            capabilities={
                "chat_completions": True,
                "responses": False,
                "streaming": False,
                "query_scoring": True,
                "pguard_native": False,
            },
        )

