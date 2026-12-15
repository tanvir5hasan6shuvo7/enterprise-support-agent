import hmac
import logging

from fastapi import Header, HTTPException

from app.config import settings

logger = logging.getLogger(__name__)


def admin_auth_required() -> bool:
    return bool(settings.admin_api_token) or not settings.demo_mode


def require_admin(x_admin_token: str | None = Header(default=None, alias="X-Admin-Token")) -> None:
    """FastAPI dependency guarding supervisor/admin endpoints."""
    expected = settings.admin_api_token
    if expected:
        if not x_admin_token or not hmac.compare_digest(x_admin_token, expected):
            raise HTTPException(status_code=401, detail="Invalid or missing admin token.")
        return
    if settings.demo_mode:
        # Public sandbox: the visitor plays the supervisor. Never enable in production.
        return
    raise HTTPException(
        status_code=503,
        detail="Admin endpoints are disabled: set ADMIN_API_TOKEN (or DEMO_MODE=true for the sandbox).",
    )
