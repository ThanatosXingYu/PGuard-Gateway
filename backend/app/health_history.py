from __future__ import annotations

from datetime import datetime, timedelta, timezone
import sqlite3
from pathlib import Path
from typing import Any


class HealthHistoryStore:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS backend_health (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    backend_id TEXT NOT NULL,
                    label TEXT NOT NULL,
                    checked_at TEXT NOT NULL,
                    status TEXT NOT NULL,
                    latency_ms REAL,
                    detail TEXT,
                    source TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS backend_health_checked_idx
                ON backend_health(checked_at DESC);
                CREATE INDEX IF NOT EXISTS backend_health_backend_idx
                ON backend_health(backend_id, checked_at DESC);
                """
            )

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=5)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA busy_timeout=5000")
        connection.execute("PRAGMA synchronous=NORMAL")
        return connection

    def record(
        self,
        backend_id: str,
        label: str,
        status: str,
        latency_ms: float | None,
        detail: str | None,
        source: str,
    ) -> None:
        checked_at = datetime.now(timezone.utc).isoformat()
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO backend_health
                    (backend_id, label, checked_at, status, latency_ms, detail, source)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (backend_id, label, checked_at, status, latency_ms, detail, source),
            )
            cutoff = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
            connection.execute("DELETE FROM backend_health WHERE checked_at < ?", (cutoff,))

    def summaries(
        self,
        hours: int = 24,
        events_per_backend: int = 40,
    ) -> list[dict[str, Any]]:
        cutoff = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT * FROM backend_health
                WHERE checked_at >= ?
                ORDER BY checked_at ASC
                """,
                (cutoff,),
            ).fetchall()
        grouped: dict[str, list[sqlite3.Row]] = {}
        for row in rows:
            grouped.setdefault(row["backend_id"], []).append(row)
        result = []
        for backend_id, values in grouped.items():
            statuses = [row["status"] for row in values]
            ok_count = sum(status == "ok" for status in statuses)
            latencies = sorted(
                float(row["latency_ms"])
                for row in values
                if row["latency_ms"] is not None
            )
            failures: dict[str, int] = {}
            recoveries = 0
            incidents = 0
            previous = None
            timeline = []
            for row in values:
                current = row["status"]
                recovered = previous is not None and previous != "ok" and current == "ok"
                incident = previous == "ok" and current != "ok"
                recoveries += int(recovered)
                incidents += int(incident)
                if current != "ok":
                    reason = row["detail"] or current
                    failures[reason] = failures.get(reason, 0) + 1
                timeline.append({
                    "checked_at": row["checked_at"],
                    "status": current,
                    "latency_ms": row["latency_ms"],
                    "detail": row["detail"],
                    "source": row["source"],
                    "recovered": recovered,
                    "incident": incident,
                })
                previous = current
            latest = values[-1]
            result.append({
                "backend_id": backend_id,
                "label": latest["label"],
                "last_status": latest["status"],
                "last_checked_at": latest["checked_at"],
                "samples": len(values),
                "availability": round(ok_count / len(values), 4) if values else 0.0,
                "p50_latency_ms": _percentile(latencies, 0.5),
                "p95_latency_ms": _percentile(latencies, 0.95),
                "failures": sum(failures.values()),
                "failure_reasons": [
                    {"reason": reason, "count": count}
                    for reason, count in sorted(failures.items(), key=lambda item: item[1], reverse=True)
                ],
                "incidents": incidents,
                "recoveries": recoveries,
                "events": timeline[-events_per_backend:],
            })
        return sorted(result, key=lambda item: item["backend_id"])


def _percentile(values: list[float], fraction: float) -> float | None:
    if not values:
        return None
    index = min(len(values) - 1, max(0, int(len(values) * fraction + 0.999999) - 1))
    return round(values[index], 2)
