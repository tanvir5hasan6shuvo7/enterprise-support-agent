"""Append-only audit trail (data/audit_events.db)."""
import logging

from app.config import settings
from app.db import connect
from app.logging_config import get_request_id
from app.services.refunds import list_processed_refunds

logger = logging.getLogger(__name__)


def _db_path():
    return settings.data_path("audit_events.db")


def init_audit_db() -> None:
    with connect(_db_path()) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event TEXT NOT NULL,
                action_type TEXT NOT NULL,
                status TEXT NOT NULL,
                detail TEXT NOT NULL,
                request_id TEXT NOT NULL DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        cols = {r[1] for r in conn.execute("PRAGMA table_info(audit_events)").fetchall()}
        if "request_id" not in cols:
            conn.execute("ALTER TABLE audit_events ADD COLUMN request_id TEXT NOT NULL DEFAULT ''")


def record_audit_event(
    event: str,
    action_type: str,
    status: str,
    detail: str,
    request_id: str | None = None,
) -> None:
    req_id = request_id if request_id is not None else get_request_id()
    try:
        init_audit_db()
        with connect(_db_path()) as conn:
            conn.execute(
                "INSERT INTO audit_events (event, action_type, status, detail, request_id) VALUES (?, ?, ?, ?, ?)",
                (event, action_type, status, detail, req_id),
            )
    except Exception:
        logger.exception("Failed to record audit event %s", event)


def list_audit_log(limit: int = 50) -> list[dict]:
    logs: list[dict] = []
    try:
        init_audit_db()
        with connect(_db_path()) as conn:
            rows = conn.execute(
                "SELECT id, event, action_type, status, detail, request_id, created_at "
                "FROM audit_events ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
        for row in rows:
            logs.append(
                {
                    "table": "audit_events",
                    "data": {
                        "id": str(row[0]),
                        "event": str(row[1]),
                        "action_type": str(row[2]),
                        "status": str(row[3]),
                        "detail": str(row[4]),
                        "request_id": str(row[5] or ""),
                        "created_at": str(row[6]),
                    },
                }
            )
    except Exception:
        logger.exception("Failed to read audit events")

    try:
        for r in list_processed_refunds(limit):
            logs.append({"table": "processed_refunds", "data": r})
    except Exception:
        logger.exception("Failed to read processed refunds")

    logs.sort(key=lambda x: x["data"].get("created_at", ""), reverse=True)
    return logs[:limit]
