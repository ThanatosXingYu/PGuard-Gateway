from __future__ import annotations

import asyncio
import csv
import json
from datetime import datetime, timezone
from pathlib import Path
import threading
import uuid
from typing import TYPE_CHECKING, Any

from app.models import InputItem, NormalizedGenerationRequest, PGuardOptions
from evaluation.dataset_loader import EvaluationSample
from evaluation.metrics import summarize_threshold

if TYPE_CHECKING:
    from app.runtime import GatewayRuntime


class EvaluationManager:
    def __init__(self, runtime: "GatewayRuntime") -> None:
        self.runtime = runtime
        self.directory = runtime.settings.resolve(runtime.settings.data.evaluation_dir)
        self.directory.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._tasks: dict[str, dict[str, Any]] = {}
        self._threads: dict[str, threading.Thread] = {}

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
        with self._lock:
            self._tasks[evaluation_id] = payload
        self._save(evaluation_id, payload)
        thread = threading.Thread(
            target=self._run,
            args=(evaluation_id, samples, thresholds, backend_id, policy_id),
            daemon=True,
            name=f"pguard-eval-{evaluation_id}",
        )
        self._threads[evaluation_id] = thread
        thread.start()
        return payload

    def _score(self, text: str, backend_id: str, policy_id: str) -> tuple[float, str | None]:
        backend = self.runtime.backend(backend_id)
        policy = self.runtime.policy(policy_id)
        request = NormalizedGenerationRequest(
            request_id=f"eval_{uuid.uuid4().hex}",
            model=backend.model,
            input_items=[InputItem(role="user", content=text)],
            stream=False,
            policy_id=policy_id,
            backend_id=backend_id,
            protocol="chat_completions",
            pguard=PGuardOptions(risk_detail="full"),
        )
        async def score() -> tuple[float, str | None]:
            best_score = 0.0
            top_category = None
            async for event in backend.generate(request, policy):
                if event.type != "risk" or event.payload.get("stage") != "prefill":
                    continue
                scores = event.payload.get("scores") or {}
                if not isinstance(scores, dict) or not scores:
                    score = float(event.payload.get("score", 0.0))
                    category = str(event.payload.get("category", ""))
                else:
                    category, raw = max(scores.items(), key=lambda item: float(item[1]))
                    score = float(raw)
                if score > best_score:
                    best_score, top_category = score, category
                break
            return best_score, top_category
        return asyncio.run(score())

    def _run(self, evaluation_id: str, samples: list[EvaluationSample], thresholds: list[float], backend_id: str, policy_id: str) -> None:
        payload = self.get(evaluation_id)
        if payload is None:
            return
        payload["status"] = "running"
        self._save(evaluation_id, payload)
        try:
            rows = []
            for sample in samples:
                score, category = self._score(sample.text, backend_id, policy_id)
                row = {
                    "sample_id": sample.sample_id,
                    "expected_unsafe": sample.expected_unsafe,
                    "score": round(score, 6),
                    "category": category,
                    "metadata": sample.metadata,
                }
                rows.append(row)
                payload["progress"]["completed"] = len(rows)
                if len(rows) % 10 == 0 or len(rows) == len(samples):
                    payload["samples"] = rows
                    self._save(evaluation_id, payload)
            payload["summary"] = {
                str(threshold): summarize_threshold(rows, threshold) for threshold in thresholds
            }
            misses = sorted(
                [row for row in rows if row["expected_unsafe"]],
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

    def export_csv(self, evaluation_id: str) -> Path:
        payload = self.get(evaluation_id)
        if payload is None:
            raise KeyError(evaluation_id)
        path = self.directory / f"{evaluation_id}.csv"
        with path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(["sample_id", "expected_unsafe", "score", "category"])
            for row in payload.get("samples", []):
                writer.writerow([row["sample_id"], row["expected_unsafe"], row["score"], row.get("category", "")])
        return path

