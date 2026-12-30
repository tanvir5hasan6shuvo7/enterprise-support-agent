"""Refund idempotency store (data/processed_refunds.db).

`order_id` is the PRIMARY KEY, so `INSERT OR IGNORE` + `rowcount` is an atomic
"claim" — two concurrent approvals for the same order can never both succeed.
"""
import re

from app.config import settings
from app.db import connect

# Match natural customer order ID formats:
#   "ORD-7741", "ORD 7741", "ORD7741", "order ORD-7741", "order #7741",
#   "order 7741", "order id: 7741", "order no. 7741", "#7741"
# A bare amount such as "refund $500" must NOT be parsed as an order ID.
_ORDER_ID_RE = re.compile(
    r"(?:\border\s*(?:id|number|no\.?)?\s*[:#-]?\s*(?:ord\s*[-:#]?\s*)?#?\s*|\bord\s*[-:#]?\s*|#)(\d{3,})\b",
    flags=re.IGNORECASE,
)


def extract_all_order_ids(text: str) -> list[str]:
    """Return all unique labelled order IDs in appearance order (never bare dollar amounts)."""
    seen: list[str] = []
    for match in _ORDER_ID_RE.finditer(text or ""):
        oid = match.group(1)
        if oid not in seen:
            seen.append(oid)
    return seen


def extract_order_id(text: str) -> str | None:
    ids = extract_all_order_ids(text)
    return ids[0] if ids else None


def _db_path():
    return settings.data_path("processed_refunds.db")


def init_refund_db() -> None:
    with connect(_db_path()) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS processed_refunds (
                order_id TEXT PRIMARY KEY,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )


def is_already_refunded(order_id: str | None) -> bool:
    if not order_id:
        return False
    init_refund_db()
    with connect(_db_path()) as conn:
        row = conn.execute(
            "SELECT 1 FROM processed_refunds WHERE order_id = ?", (order_id,)
        ).fetchone()
        return row is not None


def mark_refund_processed(order_id: str | None) -> bool:
    """Atomically claim the refund. Returns False if missing or already processed."""
    if not order_id:
        return False
    init_refund_db()
    with connect(_db_path()) as conn:
        cur = conn.execute(
            "INSERT OR IGNORE INTO processed_refunds (order_id) VALUES (?)", (order_id,)
        )
        return cur.rowcount == 1


def list_processed_refunds(limit: int = 50) -> list[dict[str, str]]:
    init_refund_db()
    with connect(_db_path()) as conn:
        rows = conn.execute(
            "SELECT order_id, created_at FROM processed_refunds ORDER BY rowid DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [{"order_id": str(r[0]), "created_at": str(r[1])} for r in rows]


def all_order_ids() -> list[int]:
    init_refund_db()
    with connect(_db_path()) as conn:
        rows = conn.execute("SELECT order_id FROM processed_refunds").fetchall()
    ids: list[int] = []
    for (val,) in rows:
        digits = "".join(ch for ch in str(val) if ch.isdigit())
        if digits:
            ids.append(int(digits))
    return ids
