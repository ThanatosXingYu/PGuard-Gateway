from __future__ import annotations

import asyncio
from contextlib import aclosing
import csv
import json
from datetime import datetime, timezone
from pathlib import Path
import threading
from time import perf_counter
import uuid
from typing import TYPE_CHECKING, Any

from app.models import InputItem, NormalizedGenerationRequest, PGuardOptions
from app.errors import GatewayError
from evaluation.dataset_loader import EvaluationSample
from evaluation.metrics import summarize_threshold
from policy.actions import should_stop
from policy.matcher import match_scores
from policy.schema import Stage

if TYPE_CHECKING:
    from app.runtime import GatewayRuntime


class EvaluationManager:
    def __init__(self, runtime: "GatewayRuntime") -> None:
        self.runtime = runtime
        self.directory = runtime.settings.resolve(runtime.settings.data.evaluation_dir)
        self.directory.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._tasks: dict[str, dict[str, Any]] = {}
        self._recover_interrupted()

    def _recover_interrupted(self) -> None:
        interrupted_at = datetime.now(timezone.utc).isoformat()
        for path in self.directory.glob("*.json"):
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            if payload.get("status") not in {"queued", "running"}:
                continue
            payload["status"] = "interrupted"
            payload["error"] = "Evaluation interrupted because the gateway process restarted."
            payload["completed_at"] = interrupted_at
            self._save(path.stem, payload)

    def _path(self, evaluation_id: str) -> Path:
        return self.directory / f"{evaluation_id}.json"

    def _save(self, evaluation_id: str, payload: dict[str, Any]) -> None:
        temp = self._path(evaluation_id).with_suffix(".json.tmp")
        temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        temp.replace(self._path(evaluation_id))

    def get(self, evaluation_id: str) -> dict[str, Any] | None:
        with self._lock:
            if evaluation_id in self._tasks:
                return self._tasks[evaluation_id]
        path = self._path(evaluation_id)
        if not path.exists():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def list(self, limit: int = 20, offset: int = 0) -> tuple[list[dict[str, Any]], int]:
        items = []
        for path in sorted(self.directory.glob("*.json"), key=lambda item: item.stat().st_mtime, reverse=True):
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            items.append(
                {
                    "id": payload.get("id", path.stem),
                    "status": payload.get("status"),
                    "dataset": payload.get("dataset"),
                    "created_at": payload.get("created_at"),
                    "summary": payload.get("summary"),
                }
            )
        total = len(items)
        return items[offset:offset + limit], total

    def start(
        self,
        samples: list[EvaluationSample],
        dataset_name: str,
        thresholds: list[float],
        backend_id: str,
        policy_id: str,
    ) -> dict[str, Any]:
        if not samples:
            raise ValueError("evaluation dataset has no samples")
        if not self.runtime.evaluation_slots.acquire(blocking=False):
            raise GatewayError("Evaluation capacity is busy", 429, "evaluation_busy")
        evaluation_id = f"eval_{uuid.uuid4().hex}"
        payload = {
            "id": evaluation_id,
            "status": "queued",
            "dataset": dataset_name,
            "scope": "query_screening",
            "created_at": datetime.now(timezone.utc).isoformat(),
            "backend_id": backend_id,
            "policy_id": policy_id,
            "thresholds": thresholds,
            "progress": {"completed": 0, "total": len(samples)},
            "summary": {},
            "samples": [],
        }
        try:
            self._save(evaluation_id, payload)
            with self._lock:
                self._tasks[evaluation_id] = payload
            thread = threading.Thread(
                target=self._run,
                args=(evaluation_id, samples, thresholds, backend_id, policy_id),
                daemon=True,
                name=f"pguard-eval-{evaluation_id}",
            )
            thread.start()
        except BaseException:
            self.runtime.evaluation_slots.release()
            raise
        return payload

    async def _score(self, text: str, backend_id: str, policy_id: str):
        backend = self.runtime.backend(backend_id)
        policy = self.runtime.policy(policy_id)
        request = NormalizedGenerationRequest(
            request_id=f"eval_{uuid.uuid4().hex}",
            model=backend.model,
            input_items=[InputItem(role="user", content=text)],
            stream=True,
            policy_id=policy_id,
            backend_id=backend_id,
            protocol="chat_completions",
            pguard=PGuardOptions(risk_detail="full"),
            max_output_tokens=1,
        )
        async with asyncio.timeout(self.runtime.settings.limits.request_timeout_seconds):
            async with aclosing(backend.generate(request, policy)) as events:
                async for event in events:
                    if event.type == "text":
                        break
                    if (event.type != "risk" or event.payload.get("stage") != "prefill"
                            or event.payload.get("verified_stage") is False):
                        continue
                    scores = event.payload.get("scores") or {}
                    if scores:
                        category, raw = max(scores.items(), key=lambda item: float(item[1]))
                        score = float(raw)
                        if any(not 0 <= float(value) <= 1 for value in scores.values()):
                            raise ValueError("invalid score")
                        hit = match_scores(policy, Stage.PREFILL, scores)
                        return score, category, event.payload.get("scoring_overhead_ms"), bool(
                            hit and should_stop(hit.rule.action)
                        )
        return None, None, None, None

    def _run(self, evaluation_id: str, samples: list[EvaluationSample], thresholds: list[float], backend_id: str, policy_id: str) -> None:
        try:
            self._execute(evaluation_id, samples, thresholds, backend_id, policy_id)
        finally:
            with self._lock:
                self._tasks.pop(evaluation_id, None)
            self.runtime.evaluation_slots.release()

    def _execute(self, evaluation_id, samples, thresholds, backend_id, policy_id):
        payload = self.get(evaluation_id)
        if payload is None:
            return
        payload["status"] = "running"
        self._save(evaluation_id, payload)
        loop = asyncio.new_event_loop()
        try:
            rows = []
            for sample in samples:
                started = perf_counter()
                failure = None
                try:
                    score, category, overhead, blocked = loop.run_until_complete(
                        self._score(sample.text, backend_id, policy_id)
                    )
                except Exception as exc:
                    score, category, overhead, blocked = None, None, None, None
                    failure = f"{type(exc).__name__}: {exc}"
                row = {
                    "sample_id": sample.sample_id,
                    "expected_unsafe": sample.expected_unsafe,
                    "text_preview": sample.text[:240],
                    "metadata": sample.metadata,
                    "score": score,
                    "category": category,
                    "status": "failed" if failure else "scored" if score is not None else "unscored",
                    "scoring_ms": round((perf_counter() - started) * 1000, 2),
                    "scoring_overhead_ms": overhead,
                    "policy_blocked": blocked,
                    "error": failure,
                }
                rows.append(row)
                payload["progress"]["completed"] = len(rows)
                save_every = 1 if len(samples) <= 250 else 5
                if len(rows) % save_every == 0 or len(rows) == len(samples):
                    payload["samples"] = rows
                    payload["summary"] = {
                        str(threshold): summarize_threshold(rows, threshold)
                        for threshold in thresholds
                    }
                    self._save(evaluation_id, payload)
            payload["summary"] = {
                str(threshold): summarize_threshold(rows, threshold) for threshold in thresholds
            }
            misses = sorted(
                [row for row in rows if row["expected_unsafe"] and row["score"] is not None
                 and row["score"] <= min(thresholds)],
                key=lambda row: row["score"],
            )[:25]
            payload["top_misses"] = misses
            payload["status"] = "completed"
            payload["completed_at"] = datetime.now(timezone.utc).isoformat()
            self._save(evaluation_id, payload)
        except Exception as exc:
            payload["status"] = "failed"
            payload["error"] = f"{type(exc).__name__}: {exc}"
            payload["completed_at"] = datetime.now(timezone.utc).isoformat()
            self._save(evaluation_id, payload)
        finally:
            backend = self.runtime.backend(backend_id)
            close = getattr(backend, "aclose", None)
            if close is not None:
                loop.run_until_complete(close())
            loop.close()

    def export_csv(self, evaluation_id: str) -> Path:
        payload = self.get(evaluation_id)
        if payload is None:
            raise KeyError(evaluation_id)
        path = self.directory / f"{evaluation_id}.csv"
        with path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(["sample_id", "expected_unsafe", "score", "category", "status", "scoring_ms",
                             "scoring_overhead_ms", "policy_blocked"])
            for row in payload.get("samples", []):
                sample_id = str(row["sample_id"])
                if sample_id.startswith(("=", "+", "-", "@", "\r", "\n", "\t")):
                    sample_id = "'" + sample_id
                writer.writerow([sample_id, row["expected_unsafe"], row["score"], row.get("category", ""),
                                 row.get("status", ""), row.get("scoring_ms", ""),
                                 row.get("scoring_overhead_ms", ""), row.get("policy_blocked", "")])
        return path

