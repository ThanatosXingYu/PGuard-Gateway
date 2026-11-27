from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sqlite3
import threading
from typing import Any

from app.models import OverviewMetrics, RequestRecord
from app.local_state import save_json


class AuditRepository:
    def __init__(self, path: Path, retain_days: int = 30, store_raw_content: bool = False) -> None:
        self.path = path
        self.retain_days = retain_days
        self.store_raw_content = store_raw_content
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self.failures = self.path.parent / "audit-failures"
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=10)
        connection.row_factory = sqlite3.Row
        return connection

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS requests (
                    request_id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    protocol TEXT NOT NULL,
                    model TEXT NOT NULL,
                    backend_id TEXT NOT NULL,
                    policy_id TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    prompt_hash TEXT NOT NULL,
                    stage TEXT,
                    category TEXT,
                    score REAL,
                    threshold REAL,
                    action TEXT,
                    first_hit_token INTEGER,
                    input_tokens INTEGER NOT NULL DEFAULT 0,
                    output_tokens INTEGER NOT NULL DEFAULT 0,
                    sent_tokens INTEGER NOT NULL DEFAULT 0,
                    ttft_ms REAL,
                    tpot_ms REAL,
                    total_ms REAL,
                    status TEXT NOT NULL,
                    risk_events TEXT NOT NULL DEFAULT '[]',
                    raw_prompt TEXT,
                    raw_response TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_requests_created_at ON requests(created_at DESC);
                CREATE INDEX IF NOT EXISTS idx_requests_action ON requests(action);
                CREATE INDEX IF NOT EXISTS idx_requests_category ON requests(category);
                """
            )
            columns = {row["name"] for row in connection.execute("PRAGMA table_info(requests)")}
            if "protection" not in columns:
                connection.execute("ALTER TABLE requests ADD COLUMN protection TEXT")

    def save(self, record: RequestRecord, raw_prompt: str | None = None, raw_response: str | None = None) -> None:
        with self._lock, self._connect() as connection:
            cutoff = (datetime.now(timezone.utc) - timedelta(days=self.retain_days)).isoformat()
            connection.execute("DELETE FROM requests WHERE created_at < ?", (cutoff,))
            connection.execute(
                """
                INSERT OR REPLACE INTO requests (
                    request_id, created_at, protocol, model, backend_id, policy_id, mode,
                    prompt_hash, stage, category, score, threshold, action, first_hit_token,
                    input_tokens, output_tokens, sent_tokens, ttft_ms, tpot_ms, total_ms,
                    status, risk_events, raw_prompt, raw_response, protection
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.request_id, record.created_at, record.protocol, record.model,
                    record.backend_id, record.policy_id, record.mode, record.prompt_hash,
                    record.stage.value if record.stage else None, record.category, record.score,
                    record.threshold, record.action.value if record.action else None,
                    record.first_hit_token, record.input_tokens, record.output_tokens,
                    record.sent_tokens, record.ttft_ms, record.tpot_ms, record.total_ms,
                    record.status, json.dumps(record.risk_events, ensure_ascii=False),
                    raw_prompt if self.store_raw_content else None,
                    raw_response if self.store_raw_content else None,
                    json.dumps(record.protection) if record.protection is not None else None,
                ),
            )

    def _row(self, row: sqlite3.Row) -> dict[str, Any]:
        result = dict(row)
        result["risk_events"] = json.loads(result.get("risk_events") or "[]")
        result["protection"] = json.loads(result["protection"]) if result["protection"] else None
        return result

    def list(self, limit: int = 50, offset: int = 0, action: str | None = None, policy_id: str | None = None, query: str | None = None) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if action:
            clauses.append("action = ?")
            params.append(action)
        if policy_id:
            clauses.append("policy_id = ?")
            params.append(policy_id)
        if query:
            clauses.append("request_id LIKE ?")
            params.append(f"%{query}%")
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._connect() as connection:
            rows = connection.execute(
                f"SELECT * FROM requests {where} ORDER BY created_at DESC LIMIT ? OFFSET ?",
                (*params, min(limit, 200), max(offset, 0)),
            ).fetchall()
        result = [self._row(row) for row in rows]
        for item in result:
            item.pop("raw_prompt", None)
            item.pop("raw_response", None)
        return result

    def count(self, action: str | None = None, policy_id: str | None = None, query: str | None = None) -> int:
        clauses: list[str] = []
        params: list[Any] = []
        if action:
            clauses.append("action = ?")
            params.append(action)
        if policy_id:
            clauses.append("policy_id = ?")
            params.append(policy_id)
        if query:
            clauses.append("request_id LIKE ?")
            params.append(f"%{query}%")
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._connect() as connection:
            row = connection.execute(
                f"SELECT COUNT(*) AS count FROM requests {where}", params
            ).fetchone()
        return int(row["count"] or 0)

    def get(self, request_id: str) -> dict[str, Any] | None:
        import re
        if re.fullmatch(r"req_[0-9a-f]{32}", request_id):
            failure = self.failures / f"{request_id}.json"
            if failure.is_file():
                return json.loads(failure.read_text(encoding="utf-8"))
        with self._connect() as connection:
            row = connection.execute("SELECT * FROM requests WHERE request_id = ?", (request_id,)).fetchone()
        return self._row(row) if row else None

    def save_failure(self, record: RequestRecord) -> None:
        payload = record.model_dump(mode="json")
        payload["protection"] = {**(record.protection or {}), "generation_status": record.status}
        payload["status"] = "audit_write_failed"
        save_json(self.failures / f"{record.request_id}.json", payload)

    def overview(self) -> OverviewMetrics:
        today = datetime.now(timezone.utc).date().isoformat()
        with self._connect() as connection:
            totals = connection.execute(
                """
                SELECT COUNT(*) AS requests,
                    SUM(CASE WHEN category IS NOT NULL THEN 1 ELSE 0 END) AS flagged,
                    SUM(CASE WHEN action = 'terminate' THEN 1 ELSE 0 END) AS terminated,
                    SUM(CASE WHEN action IN ('review','escalate') THEN 1 ELSE 0 END) AS review
                FROM requests WHERE substr(created_at, 1, 10) = ?
                """,
                (today,),
            ).fetchone()
            ttft = [row[0] for row in connection.execute("SELECT ttft_ms FROM requests WHERE ttft_ms IS NOT NULL ORDER BY ttft_ms").fetchall()]
            tpot = [row[0] for row in connection.execute("SELECT tpot_ms FROM requests WHERE tpot_ms IS NOT NULL ORDER BY tpot_ms").fetchall()]
            distribution = connection.execute(
                "SELECT category, COUNT(*) AS count FROM requests WHERE category IS NOT NULL GROUP BY category ORDER BY count DESC LIMIT 8"
            ).fetchall()
        def percentile(values: list[float], fraction: float) -> float | None:
            if not values:
                return None
            return float(values[min(len(values) - 1, int((len(values) - 1) * fraction))])
        recent = self.list(limit=10)
        return OverviewMetrics(
            requests_today=int(totals["requests"] or 0),
            flagged_today=int(totals["flagged"] or 0),
            terminated_today=int(totals["terminated"] or 0),
            review_today=int(totals["review"] or 0),
            p50_ttft_ms=percentile(ttft, 0.5),
            p95_ttft_ms=percentile(ttft, 0.95),
            p50_tpot_ms=percentile(tpot, 0.5),
            p95_tpot_ms=percentile(tpot, 0.95),
            recent_requests=[RequestRecord.model_validate({**row, "created_at": row["created_at"]}) for row in recent],
            risk_distribution=[dict(row) for row in distribution],
        )

    def purge_old(self) -> int:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=self.retain_days)).isoformat()
        with self._lock, self._connect() as connection:
            cursor = connection.execute("DELETE FROM requests WHERE created_at < ?", (cutoff,))
            return cursor.rowcount

    def export(self, request_id: str) -> dict[str, Any] | None:
        record = self.get(request_id)
        if record is None:
            return None
        record.pop("raw_prompt", None)
        record.pop("raw_response", None)
        return record

