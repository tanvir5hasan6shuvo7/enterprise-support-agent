"""Safe-only in-process response cache (policy Q&A only — never high-risk actions)."""
import hashlib
import threading
import time
from typing import Any

from app.config import settings

_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_LOCK = threading.Lock()


def _key(message: str) -> str:
    normalized = " ".join(message.strip().lower().split())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def get_cached(message: str) -> dict[str, Any] | None:
    key = _key(message)
    with _LOCK:
        entry = _CACHE.get(key)
        if not entry:
            return None
        expires_at, payload = entry
        if time.time() > expires_at:
            _CACHE.pop(key, None)
            return None
        return dict(payload)


def set_cached(message: str, payload: dict[str, Any]) -> None:
    key = _key(message)
    with _LOCK:
        if key not in _CACHE and len(_CACHE) >= settings.response_cache_max_entries:
            _CACHE.pop(next(iter(_CACHE)), None)
        _CACHE[key] = (time.time() + settings.response_cache_ttl_seconds, dict(payload))


def clear_cache() -> None:
    with _LOCK:
        _CACHE.clear()
