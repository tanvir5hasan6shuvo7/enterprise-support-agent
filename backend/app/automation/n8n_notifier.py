from datetime import datetime, timezone
from typing import Any
import httpx
from app.config import settings


def notify_n8n(event_type: str, data: dict[str, Any]) -> dict[str, Any]:
    """n8n Webhook URL সেট থাকলে ইভেন্ট পাঠায়; না থাকলে বা এরর হলে নন-ব্লকিং স্ট্যাটাস রিটার্ন করে।"""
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
            resp = client.post(webhook_url, json=payload, headers=headers)
            resp.raise_for_status()
        return {"dispatched": True, "status_code": resp.status_code}
    except Exception as exc:
        return {"dispatched": False, "reason": str(exc)}
