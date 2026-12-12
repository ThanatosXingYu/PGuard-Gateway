from __future__ import annotations

from datetime import datetime, time, timedelta, timezone
import json
from math import ceil
from pathlib import Path
import sqlite3
import threading
from typing import Any

from app.models import OverviewMetrics, RequestRecord
from app.local_state import save_json
from audit.migrations import migrate


class AuditRepository:
    def __init__(
        self,
        path: Path,
        retain_days: int = 30,
        store_raw_content: bool = False,
        timezone_offset_hours: int = 8,
    ) -> None:
        self.path = path
        self.retain_days = retain_days
        self.store_raw_content = store_raw_content
        self.timezone_offset_hours = timezone_offset_hours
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
            migrate(connection)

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

    @staticmethod
    def _where(
        *,
        ids: list[str] | None = None,
        action: str | None = None,
        policy_id: str | None = None,
        query: str | None = None,
        category: str | None = None,
        mode: str | None = None,
        status: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
    ) -> tuple[str, list[Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if ids:
            placeholders = ",".join("?" for _ in ids)
            clauses.append(f"request_id IN ({placeholders})")
            params.extend(ids)
        if action:
            clauses.append("action = ?")
            params.append(action)
        if policy_id:
            clauses.append("policy_id = ?")
            params.append(policy_id)
        if query:
            search = f"%{query}%"
            clauses.append(
                "(request_id LIKE ? OR model LIKE ? OR backend_id LIKE ? OR policy_id LIKE ?)"
            )
            params.extend([search, search, search, search])
        if category:
            clauses.append("category = ?")
            params.append(category)
        if mode:
            clauses.append("mode = ?")
            params.append(mode)
        if status:
            clauses.append("status = ?")
            params.append(status)
        if date_from:
            clauses.append("created_at >= ?")
            params.append(date_from)
        if date_to:
            clauses.append("created_at <= ?")
            params.append(date_to)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        return where, params

    def list(
        self,
        limit: int = 50,
        offset: int = 0,
        action: str | None = None,
        policy_id: str | None = None,
        query: str | None = None,
        category: str | None = None,
        mode: str | None = None,
        status: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        sort: str = "newest",
    ) -> list[dict[str, Any]]:
        where, params = self._where(
            action=action,
            policy_id=policy_id,
            query=query,
            category=category,
            mode=mode,
            status=status,
            date_from=date_from,
            date_to=date_to,
        )
        ordering = {
            "newest": "created_at DESC",
            "oldest": "created_at ASC",
            "latency": "total_ms DESC NULLS LAST, created_at DESC",
        }.get(sort, "created_at DESC")
        with self._connect() as connection:
            rows = connection.execute(
                f"SELECT * FROM requests {where} ORDER BY {ordering} LIMIT ? OFFSET ?",
                (*params, min(limit, 200), max(offset, 0)),
            ).fetchall()
        result = [self._row(row) for row in rows]
        for item in result:
            item.pop("raw_prompt", None)
            item.pop("raw_response", None)
        return result

    def count(
        self,
        action: str | None = None,
        policy_id: str | None = None,
        query: str | None = None,
        category: str | None = None,
        mode: str | None = None,
        status: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
    ) -> int:
        where, params = self._where(
            action=action,
            policy_id=policy_id,
            query=query,
            category=category,
            mode=mode,
            status=status,
            date_from=date_from,
            date_to=date_to,
        )
        with self._connect() as connection:
            row = connection.execute(
                f"SELECT COUNT(*) AS count FROM requests {where}", params
            ).fetchone()
        return int(row["count"] or 0)

    def delete(self, request_ids: list[str]) -> int:
        ids = list(dict.fromkeys(item for item in request_ids if item))
        if not ids:
            return 0
        placeholders = ",".join("?" for _ in ids)
        with self._lock, self._connect() as connection:
            cursor = connection.execute(
                f"DELETE FROM requests WHERE request_id IN ({placeholders})",
                ids,
            )
            return cursor.rowcount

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

    def overview(self, current: datetime | None = None) -> OverviewMetrics:
        local_zone = timezone(timedelta(hours=self.timezone_offset_hours))
        local_now = (current or datetime.now(timezone.utc)).astimezone(local_zone)
        day_start = datetime.combine(local_now.date(), time.min, tzinfo=local_zone)
        day_end = day_start + timedelta(days=1)
        start_utc = day_start.astimezone(timezone.utc).isoformat()
        end_utc = day_end.astimezone(timezone.utc).isoformat()
        with self._connect() as connection:
            totals = connection.execute(
                """
                SELECT COUNT(*) AS requests,
                    SUM(CASE WHEN category IS NOT NULL THEN 1 ELSE 0 END) AS flagged,
                    SUM(CASE WHEN action = 'terminate' THEN 1 ELSE 0 END) AS terminated,
                    SUM(CASE WHEN action IN ('review','escalate') THEN 1 ELSE 0 END) AS review
                FROM requests WHERE created_at >= ? AND created_at < ?
                """,
                (start_utc, end_utc),
            ).fetchone()
            ttft_count = int(connection.execute(
                "SELECT COUNT(*) FROM requests WHERE ttft_ms IS NOT NULL"
            ).fetchone()[0])
            tpot_count = int(connection.execute(
                "SELECT COUNT(*) FROM requests WHERE tpot_ms IS NOT NULL"
            ).fetchone()[0])

            def percentile(column: str, count: int, fraction: float) -> float | None:
                if count == 0:
                    return None
                offset = min(count - 1, max(0, ceil(count * fraction) - 1))
                row = connection.execute(
                    f"SELECT {column} FROM requests WHERE {column} IS NOT NULL "
                    f"ORDER BY {column} LIMIT 1 OFFSET ?",
                    (offset,),
                ).fetchone()
                return float(row[0]) if row else None

            p50_ttft = percentile("ttft_ms", ttft_count, 0.5)
            p95_ttft = percentile("ttft_ms", ttft_count, 0.95)
            p50_tpot = percentile("tpot_ms", tpot_count, 0.5)
            p95_tpot = percentile("tpot_ms", tpot_count, 0.95)
            distribution = connection.execute(
                "SELECT category, COUNT(*) AS count FROM requests WHERE category IS NOT NULL GROUP BY category ORDER BY count DESC LIMIT 8"
            ).fetchall()
        recent = self.list(limit=10)
        return OverviewMetrics(
            requests_today=int(totals["requests"] or 0),
            flagged_today=int(totals["flagged"] or 0),
            terminated_today=int(totals["terminated"] or 0),
            review_today=int(totals["review"] or 0),
            p50_ttft_ms=p50_ttft,
            p95_ttft_ms=p95_ttft,
            p50_tpot_ms=p50_tpot,
            p95_tpot_ms=p95_tpot,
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

    def export_rows(
        self,
        *,
        ids: list[str] | None = None,
        action: str | None = None,
        policy_id: str | None = None,
        query: str | None = None,
        category: str | None = None,
        mode: str | None = None,
        status: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        sort: str = "newest",
        limit: int = 10_000,
    ) -> list[dict[str, Any]]:
        where, params = self._where(
            ids=ids,
            action=action,
            policy_id=policy_id,
            query=query,
            category=category,
            mode=mode,
            status=status,
            date_from=date_from,
            date_to=date_to,
        )
        ordering = {
            "newest": "created_at DESC",
            "oldest": "created_at ASC",
            "latency": "total_ms DESC NULLS LAST, created_at DESC",
        }.get(sort, "created_at DESC")
        with self._connect() as connection:
            rows = connection.execute(
                f"SELECT * FROM requests {where} ORDER BY {ordering} LIMIT ?",
                (*params, max(1, min(limit, 20_000))),
            ).fetchall()
        result = [self._row(row) for row in rows]
        for item in result:
            item.pop("raw_prompt", None)
            item.pop("raw_response", None)
        return result

    def usage_groups(self, days: int = 14, current: datetime | None = None) -> list[dict[str, Any]]:
        local_zone = timezone(timedelta(hours=self.timezone_offset_hours))
        local_now = (current or datetime.now(timezone.utc)).astimezone(local_zone)
        start_day = local_now.date() - timedelta(days=max(1, days) - 1)
        start = datetime.combine(start_day, time.min, tzinfo=local_zone).astimezone(timezone.utc)
        modifier = f"{self.timezone_offset_hours:+d} hours"
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT
                    date(datetime(created_at, ?)) AS usage_date,
                    backend_id,
                    model,
                    CASE
                        WHEN protection IS NOT NULL AND json_valid(protection)
                        THEN json_extract(protection, '$.application_id')
                        ELSE NULL
                    END AS application_id,
                    COUNT(*) AS requests,
                    COALESCE(SUM(input_tokens), 0) AS input_tokens,
                    COALESCE(SUM(output_tokens), 0) AS output_tokens,
                    SUM(CASE WHEN status NOT IN ('completed', 'blocked') THEN 1 ELSE 0 END) AS failures
                FROM requests
                WHERE created_at >= ?
                GROUP BY usage_date, backend_id, model, application_id
                ORDER BY usage_date ASC
                """,
                (modifier, start.isoformat()),
            ).fetchall()
        return [dict(row) for row in rows]

