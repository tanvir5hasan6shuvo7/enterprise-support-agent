from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request

from app.config import settings
from app.observability import get_metrics_summary
from app.security import require_admin
from app.services.audit import list_audit_log
from app.services.eval_stats import build_eval_report
from app.services.quota import reset_quota, resolve_client_key
from app.services.refunds import all_order_ids

router = APIRouter()


@router.get("/health", tags=["System"])
def health_check() -> dict[str, str]:
    auth_mode = (
        "token"
        if settings.admin_api_token
        else ("demo_mode" if settings.demo_mode else "disabled")
    )
    return {
        "status": "ok",
        "rag": "hybrid_chromadb_bm25_reranker",
        "hitl_queue": "sqlite_wal",
        "admin_auth": auth_mode,
    }


@router.get("/api/audit-log", tags=["Compliance"], dependencies=[Depends(require_admin)])
def get_audit_log(limit: int = 50) -> dict[str, Any]:
    safe_limit = max(1, min(limit, 200))
    logs = list_audit_log(limit=safe_limit)
    return {"count": len(logs), "logs": logs}


@router.get("/api/metrics", tags=["Observability"])
def metrics_endpoint(limit: int = 20) -> dict[str, Any]:
    return get_metrics_summary(limit=limit)


@router.get("/api/eval-report", tags=["Observability"])
def eval_report_endpoint() -> dict[str, Any]:
    return build_eval_report()


@router.get("/api/next-order-id", tags=["Demo Helper"])
def get_next_unused_order_id() -> dict[str, Any]:
    used_set = set(all_order_ids())
    short_ids = sorted(oid for oid in used_set if 1000 <= oid <= 999999)

    # Always pick the smallest unused order IDs starting from 7741 so large/random
    # orders (e.g. #465638 or #999999) never push suggestions to huge numbers.
    unused: list[int] = []
    candidate = 7741
    while len(unused) < 3:
        if candidate not in used_set:
            unused.append(candidate)
        candidate += 1

    return {
        "next_order_id": unused[0],
        "next_order_ids": unused,
        "used_orders": short_ids,
    }


@router.post("/api/dev/reset-quota", tags=["Dev Tools"])
def dev_reset_quota(
    request: Request,
    x_client_id: str | None = Header(default=None, alias="X-Client-ID"),
) -> dict[str, Any]:
    host = (request.headers.get("host") or "").lower()
    origin = (request.headers.get("origin") or "").lower()
    is_local = (
        (host.startswith("localhost") or host.startswith("127.0.0.1"))
        and (not origin or "localhost" in origin or "127.0.0.1" in origin)
        and not request.headers.get("x-forwarded-for")
    )
    if not is_local:
        raise HTTPException(status_code=403, detail="Quota reset is only allowed on localhost.")
    client_key = resolve_client_key(request, x_client_id)
    reset_quota(client_key)
    return {"status": "reset", "client_key": client_key}
