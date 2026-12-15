"""Request trace & cost observability (data/observability.db)."""
import os
import sqlite3
import threading
import time
from typing import Any

from app.config import settings
from app.db import connect
from app.logging_config import get_request_id

_METRICS_LOCK = threading.Lock()
_DEFAULT_COST_PER_CALL_USD = float(os.getenv("ESTIMATED_COST_PER_CALL_USD", "0.0005"))


def _db_path():
    return settings.data_path("observability.db")


def init_metrics_db() -> None:
    with connect(_db_path()) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS request_traces (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp REAL NOT NULL,
                request_id TEXT NOT NULL DEFAULT '',
                endpoint TEXT NOT NULL,
                thread_id TEXT NOT NULL,
                status TEXT NOT NULL,
                latency_ms REAL NOT NULL,
                cache_hit INTEGER NOT NULL DEFAULT 0,
                interrupt_triggered INTEGER NOT NULL DEFAULT 0,
                estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
                error_detail TEXT
            )
            """
        )
        cols = {r[1] for r in conn.execute("PRAGMA table_info(request_traces)").fetchall()}
        if "request_id" not in cols:
            conn.execute("ALTER TABLE request_traces ADD COLUMN request_id TEXT NOT NULL DEFAULT ''")


def record_trace(
    *,
    endpoint: str,
    thread_id: str,
    status: str,
    latency_ms: float,
    cache_hit: bool = False,
    interrupt_triggered: bool = False,
    llm_calls: int = 1,
    error_detail: str | None = None,
    request_id: str | None = None,
) -> None:
    req_id = request_id if request_id is not None else get_request_id()
    cost = (
        0.0
        if cache_hit or status == "error"
        else round(max(0, llm_calls) * _DEFAULT_COST_PER_CALL_USD, 6)
    )
    with _METRICS_LOCK:
        init_metrics_db()
        with connect(_db_path()) as conn:
            conn.execute(
                """
                INSERT INTO request_traces (
                    timestamp, request_id, endpoint, thread_id, status, latency_ms,
                    cache_hit, interrupt_triggered, estimated_cost_usd, error_detail
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    time.time(),
                    req_id,
                    endpoint,
                    thread_id,
                    status,
                    round(latency_ms, 2),
                    1 if cache_hit else 0,
                    1 if interrupt_triggered else 0,
                    cost,
                    error_detail,
                ),
            )


def get_metrics_summary(limit: int = 20) -> dict[str, Any]:
    with _METRICS_LOCK:
        init_metrics_db()
        with connect(_db_path()) as conn:
            conn.row_factory = sqlite3.Row
            agg = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_requests,
                    COALESCE(SUM(cache_hit), 0) AS cache_hits,
                    COALESCE(SUM(interrupt_triggered), 0) AS hitl_interrupts,
                    COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS errors,
                    COALESCE(AVG(latency_ms), 0.0) AS avg_latency_ms,
                    COALESCE(SUM(estimated_cost_usd), 0.0) AS total_estimated_cost_usd
                FROM request_traces
                """
            ).fetchone()

            rows = conn.execute(
                """
                SELECT
                    id, timestamp, request_id, endpoint, thread_id, status, latency_ms,
                    cache_hit, interrupt_triggered, estimated_cost_usd, error_detail
                FROM request_traces
                ORDER BY id DESC
                LIMIT ?
                """,
                (max(1, min(limit, 100)),),
            ).fetchall()

    total = int(agg["total_requests"]) if agg else 0
    hits = int(agg["cache_hits"]) if agg else 0
    traces = [
        {
            "id": r["id"],
            "request_id": r["request_id"],
            "endpoint": r["endpoint"],
            "thread_id": r["thread_id"],
            "status": r["status"],
            "latency_ms": r["latency_ms"],
            "cache_hit": bool(r["cache_hit"]),
            "interrupt_triggered": bool(r["interrupt_triggered"]),
            "estimated_cost_usd": r["estimated_cost_usd"],
            "error_detail": r["error_detail"],
        }
        for r in rows
    ]

    return {
        "total_requests": total,
        "cache_hit_rate": round((hits / total) * 100, 1) if total > 0 else 0.0,
        "hitl_interrupts": int(agg["hitl_interrupts"]) if agg else 0,
        "errors": int(agg["errors"]) if agg else 0,
        "avg_latency_ms": round(float(agg["avg_latency_ms"]), 2) if agg else 0.0,
        "total_estimated_cost_usd": round(float(agg["total_estimated_cost_usd"]), 6) if agg else 0.0,
        "recent_traces": traces,
    }
