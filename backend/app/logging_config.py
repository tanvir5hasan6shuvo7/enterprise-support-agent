"""Structured JSON logging and pure-ASGI X-Request-ID correlation middleware.

Uses a pure ASGI middleware (rather than Starlette's BaseHTTPMiddleware) so
Server-Sent Events (SSE) responses stream immediately without buffering.
"""
import contextvars
import json
import logging
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Any

request_id_ctx: contextvars.ContextVar[str] = contextvars.ContextVar(
    "request_id", default="-"
)

_SAFE_REQ_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_ACCESS_LOGGER = logging.getLogger("app.access")


def get_request_id() -> str:
    return request_id_ctx.get()


def _normalize_request_id(raw: str | None) -> str:
    if raw:
        candidate = raw.strip()
        if _SAFE_REQ_ID_RE.match(candidate):
            return candidate
    return f"req-{uuid.uuid4().hex[:12]}"


class JsonLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "request_id": get_request_id(),
            "message": record.getMessage(),
        }
        extra_fields = getattr(record, "structured", None)
        if isinstance(extra_fields, dict):
            payload.update(extra_fields)
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


def configure_logging(level: int = logging.INFO) -> None:
    root = logging.getLogger()
    root.setLevel(level)
    handler = logging.StreamHandler()
    handler.setFormatter(JsonLogFormatter())
    root.handlers = [handler]


class RequestIdMiddleware:
    """Pure ASGI middleware attaching X-Request-ID to context, headers, and JSON logs."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        incoming_id: str | None = None
        for name, value in scope.get("headers") or []:
            if name.lower() == b"x-request-id":
                incoming_id = value.decode("latin-1", errors="ignore")
                break

        req_id = _normalize_request_id(incoming_id)
        token = request_id_ctx.set(req_id)
        started = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: dict[str, Any]) -> None:
            nonlocal status_code
            if message.get("type") == "http.response.start":
                status_code = int(message.get("status", 200))
                headers = list(message.get("headers") or [])
                headers = [h for h in headers if h[0].lower() != b"x-request-id"]
                headers.append((b"x-request-id", req_id.encode("ascii")))
                message["headers"] = headers
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            duration_ms = round((time.perf_counter() - started) * 1000, 2)
            path = scope.get("path", "")
            method = scope.get("method", "")
            if path != "/health":
                _ACCESS_LOGGER.info(
                    "%s %s -> %s (%.2fms)",
                    method,
                    path,
                    status_code,
                    duration_ms,
                    extra={
                        "structured": {
                            "event": "http.request",
                            "method": method,
                            "path": path,
                            "status_code": status_code,
                            "duration_ms": duration_ms,
                        }
                    },
                )
            request_id_ctx.reset(token)
