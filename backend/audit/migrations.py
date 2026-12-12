from __future__ import annotations

import sqlite3
from collections.abc import Callable


def _v1_requests(connection: sqlite3.Connection) -> None:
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
        """
    )


def _v2_protection(connection: sqlite3.Connection) -> None:
    columns = {row[1] for row in connection.execute("PRAGMA table_info(requests)")}
    if "protection" not in columns:
        connection.execute("ALTER TABLE requests ADD COLUMN protection TEXT")


def _v3_indexes(connection: sqlite3.Connection) -> None:
    connection.executescript(
        """
        CREATE INDEX IF NOT EXISTS idx_requests_created_at ON requests(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_requests_action ON requests(action);
        CREATE INDEX IF NOT EXISTS idx_requests_category ON requests(category);
        CREATE INDEX IF NOT EXISTS idx_requests_ttft ON requests(ttft_ms)
            WHERE ttft_ms IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_requests_tpot ON requests(tpot_ms)
            WHERE tpot_ms IS NOT NULL;
        """
    )


MIGRATIONS: tuple[tuple[int, Callable[[sqlite3.Connection], None]], ...] = (
    (1, _v1_requests),
    (2, _v2_protection),
    (3, _v3_indexes),
)


def migrate(connection: sqlite3.Connection) -> int:
    current = int(connection.execute("PRAGMA user_version").fetchone()[0])
    for version, migration in MIGRATIONS:
        if version <= current:
            continue
        migration(connection)
        connection.execute(f"PRAGMA user_version = {version}")
        current = version
    return current
