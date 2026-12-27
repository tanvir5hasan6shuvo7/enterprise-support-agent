from datetime import datetime, timezone
from typing import Any
import httpx
from tenacity import RetryError, Retrying, retry_if_exception, stop_after_attempt, wait_exponential
from app.config import settings

_RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}


def _is_retryable_error(exc: BaseException) -> bool:
    # Fail fast on ConnectError (e.g. local n8n offline) so HITL never blocks for 3+ seconds
    if isinstance(exc, httpx.TimeoutException):
        return True
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code in _RETRYABLE_STATUS_CODES
    return False


def notify_n8n(event_type: str, data: dict[str, Any]) -> dict[str, Any]:
    """n8n Webhook URL সেট থাকলে ইভেন্ট পাঠায়; না থাকলে বা এরর হলে নন-ব্লকিং স্ট্যাটাস রিটার্ন করে।"""
    webhook_url = (settings.n8n_webhook_url or "").strip()
    if not webhook_url:
        return {"dispatched": False, "reason": "N8N_WEBHOOK_URL not configured"}

    payload = {
        "event": event_type,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "data": data,
    }
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if settings.n8n_webhook_secret:
        headers["X-N8N-Webhook-Secret"] = settings.n8n_webhook_secret

    try:
        timeout = min(float(settings.n8n_timeout_seconds), 2.0)
        with httpx.Client(timeout=timeout) as client:
            for attempt in Retrying(
                stop=stop_after_attempt(2),
                wait=wait_exponential(multiplier=0.25, min=0.25, max=0.75),
                retry=retry_if_exception(_is_retryable_error),
                reraise=True,
            ):
                with attempt:
                    resp = client.post(webhook_url, json=payload, headers=headers)
                    resp.raise_for_status()
        return {"dispatched": True, "status_code": resp.status_code}
    except RetryError as exc:
        last_err = exc.last_attempt.exception() if exc.last_attempt else exc
        return {"dispatched": False, "reason": str(last_err)}
    except Exception as exc:
        return {"dispatched": False, "reason": str(exc)}
