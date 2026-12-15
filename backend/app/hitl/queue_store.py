import json
import sqlite3
from datetime import datetime, timezone
from typing import Any

from app.config import settings
from app.db import connect


class HITLQueueStore:
    def __init__(self, db_path: str | None = None) -> None:
        self._db_path = db_path or settings.checkpoint_path
        self._init_table()

    def _connect(self) -> sqlite3.Connection:
        conn = connect(self._db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_table(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS hitl_queue (
                    thread_id TEXT PRIMARY KEY,
                    action_type TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending_approval',
                    reviewer_note TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )

    def upsert_pending(self, thread_id: str, action_type: str, payload: dict[str, Any]) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO hitl_queue (thread_id, action_type, payload_json, status, created_at, updated_at)
                VALUES (?, ?, ?, 'pending_approval', ?, ?)
                ON CONFLICT(thread_id) DO UPDATE SET
                    action_type = excluded.action_type,
                    payload_json = excluded.payload_json,
                    status = 'pending_approval',
                    updated_at = excluded.updated_at
                """,
                (thread_id, action_type, json.dumps(payload), now, now),
            )

    def mark_resolved(self, thread_id: str, approved: bool, reviewer_note: str = "") -> None:
        now = datetime.now(timezone.utc).isoformat()
        status = "approved" if approved else "rejected"
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE hitl_queue
                SET status = ?, reviewer_note = ?, updated_at = ?
                WHERE thread_id = ?
                """,
                (status, reviewer_note, now, thread_id),
            )

    def get_item(self, thread_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            r = conn.execute(
                """
                SELECT thread_id, action_type, payload_json, status, reviewer_note, created_at, updated_at
                FROM hitl_queue
                WHERE thread_id = ?
                """,
                (thread_id,),
            ).fetchone()
        if not r:
            return None
        try:
            payload = json.loads(r["payload_json"])
        except Exception:
            payload = {}
        return {
            "thread_id": r["thread_id"],
            "action_type": r["action_type"],
            "payload": payload,
            "status": r["status"],
            "reviewer_note": r["reviewer_note"],
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
        }

    def list_pending(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT thread_id, action_type, payload_json, status, reviewer_note, created_at, updated_at
                FROM hitl_queue
                WHERE status = 'pending_approval'
                ORDER BY created_at DESC
                """
            ).fetchall()

        results: list[dict[str, Any]] = []
        for r in rows:
            try:
                payload = json.loads(r["payload_json"])
            except Exception:
                payload = {}
            results.append(
                {
                    "thread_id": r["thread_id"],
                    "action_type": r["action_type"],
                    "payload": payload,
                    "status": r["status"],
                    "reviewer_note": r["reviewer_note"],
                    "created_at": r["created_at"],
                    "updated_at": r["updated_at"],
                }
            )
        return results


_queue_store: HITLQueueStore | None = None


def get_hitl_queue_store() -> HITLQueueStore:
    global _queue_store
    if _queue_store is None:
        _queue_store = HITLQueueStore()
    return _queue_store


def reset_hitl_queue_store() -> None:
    global _queue_store
    _queue_store = None
