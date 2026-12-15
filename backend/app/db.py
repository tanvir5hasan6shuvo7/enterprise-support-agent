"""Shared SQLite helpers.

Every connection runs in WAL mode so readers never block the single writer, and
uses a busy timeout so concurrent requests wait instead of failing with
`database is locked`.
"""
import sqlite3
from pathlib import Path

BUSY_TIMEOUT_MS = 5000


def connect(path: str | Path, *, check_same_thread: bool = True) -> sqlite3.Connection:
    conn = sqlite3.connect(
        str(path),
        timeout=BUSY_TIMEOUT_MS / 1000,
        check_same_thread=check_same_thread,
    )
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(f"PRAGMA busy_timeout={BUSY_TIMEOUT_MS}")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn
