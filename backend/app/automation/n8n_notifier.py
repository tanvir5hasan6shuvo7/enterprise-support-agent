from datetime import datetime, timezone
from typing import Any
import httpx
from tenacity import RetryError, Retrying, retry_if_exception, stop_after_attempt, wait_exponential
from app.config import settings

_RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}


def _is_retryable_error(exc: BaseException) -> bool:
    if isinstance(exc, (httpx.TimeoutException, httpx.ConnectError)):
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
        with httpx.Client(timeout=settings.n8n_timeout_seconds) as client:
            for attempt in Retrying(
                stop=stop_after_attempt(3),
                wait=wait_exponential(multiplier=1, min=1, max=4),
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
