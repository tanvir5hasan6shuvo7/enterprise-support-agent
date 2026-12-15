"""Per-client lifetime call quota for the public demo (data/client_quota.db)."""
import hashlib
import threading

from fastapi import HTTPException, Request

from app.config import settings
from app.db import connect

_LOCK = threading.Lock()


def _db_path():
    return settings.data_path("client_quota.db")


def init_quota_db() -> None:
    with connect(_db_path()) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS client_quota (
                client_key TEXT PRIMARY KEY,
                calls_used INTEGER NOT NULL DEFAULT 0
            )
            """
        )


def resolve_client_key(request: Request, x_client_id: str | None) -> str:
    ip = request.client.host if request.client else "local"
    cid = (x_client_id or "").strip() or "default"
    return hashlib.sha256(f"{ip}:{cid}".encode("utf-8")).hexdigest()


def _limit_error() -> HTTPException:
    limit = settings.max_project_calls
    return HTTPException(
        status_code=429,
        detail=f"Demo call limit reached ({limit}/{limit}). No quota reset is available for this client.",
    )


def get_current_quota(client_key: str) -> int:
    init_quota_db()
    with connect(_db_path()) as conn:
        row = conn.execute(
            "SELECT calls_used FROM client_quota WHERE client_key = ?", (client_key,)
        ).fetchone()
        return int(row[0]) if row else 0


def ensure_quota_available(client_key: str) -> None:
    if get_current_quota(client_key) >= settings.max_project_calls:
        raise _limit_error()


def consume_quota(client_key: str) -> int:
    with _LOCK:
        init_quota_db()
        with connect(_db_path()) as conn:
            row = conn.execute(
                "SELECT calls_used FROM client_quota WHERE client_key = ?", (client_key,)
            ).fetchone()
            current = int(row[0]) if row else 0
            if current >= settings.max_project_calls:
                raise _limit_error()
            conn.execute(
                """
                INSERT INTO client_quota (client_key, calls_used) VALUES (?, ?)
                ON CONFLICT(client_key) DO UPDATE SET calls_used = excluded.calls_used
                """,
                (client_key, current + 1),
            )
            return current + 1


def reset_quota(client_key: str) -> None:
    with _LOCK:
        init_quota_db()
        with connect(_db_path()) as conn:
            conn.execute("DELETE FROM client_quota WHERE client_key = ?", (client_key,))
