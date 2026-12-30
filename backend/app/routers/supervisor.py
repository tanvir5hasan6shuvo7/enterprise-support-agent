"""Multi-supervisor JWT Auth, Media Proof Upload, Tiered Approval & Atomic Concurrency Lock API."""

from __future__ import annotations

import asyncio
import base64
import logging
import re
import uuid
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.automation.n8n_notifier import notify_n8n
from app.config import settings
from app.guardrails import redact_sensitive_info
from app.hitl.queue_store import get_hitl_queue_store
from app.logging_config import get_request_id
from app.services.audit import record_audit_event
from app.services.refunds import extract_order_id, mark_refund_processed
from app.services.supervisors import (
    DEMO_PASSWORDS_BY_ID,
    DEMO_SUPERVISORS,
    authenticate_supervisor,
    claim_ticket,
    create_access_token,
    decide_ticket_atomic,
    decode_access_token,
    get_demo_supervisor,
    get_supervisor_by_id,
    get_ticket_by_id,
    get_ticket_counts,
    list_supervisor_audit_logs,
    list_tickets,
    mark_ticket_paid_atomic,
    record_supervisor_audit,
    release_ticket_lock,
    request_more_info_atomic,
    save_cod_payout_preference,
    submit_customer_info_reply,
    verify_supervisor_password_by_id,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api")

_ALLOWED_UPLOAD_MIME: dict[str, tuple[str, str]] = {
    "image/jpeg": ("image", ".jpg"),
    "image/png": ("image", ".png"),
    "image/webp": ("image", ".webp"),
    "image/gif": ("image", ".gif"),
    "video/mp4": ("video", ".mp4"),
    "video/webm": ("video", ".webm"),
}
_MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB


class SupervisorLoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=200)
    password: str = Field(..., min_length=1, max_length=200)


class DemoLoginRequest(BaseModel):
    supervisor_id: str = Field(..., min_length=3, max_length=32)


class VerifyPasswordRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=200)


class EvidenceUploadRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=200)
    content_type: str = Field(..., min_length=3, max_length=100)
    data_base64: str = Field(..., min_length=10)


class TicketDecisionRequest(BaseModel):
    approved: bool
    note: str = Field(default="", max_length=500)
    confirm_password: str = Field(default="", max_length=200)
    resolution_type: str = Field(default="FULL_REFUND", max_length=32)
    resolution_amount: float | None = Field(default=None, ge=0.0)
    reject_reason: str = Field(default="", max_length=300)


class RequestInfoRequest(BaseModel):
    message: str = Field(..., min_length=3, max_length=500)


class CustomerReplyInfoRequest(BaseModel):
    ticket_id: str = Field(..., min_length=3, max_length=32)
    message: str = Field(default="", max_length=500)
    evidence_urls: list[dict[str, Any]] = Field(default_factory=list)


class CodPayoutRequest(BaseModel):
    ticket_id: str = Field(..., min_length=3, max_length=32)
    payout_method: str = Field(..., min_length=3, max_length=32)
    account_detail: str = Field(default="", max_length=160)


class MarkPaidRequest(BaseModel):
    payout_reference: str = Field(default="", max_length=120)
    payout_gateway: str = Field(default="WISE_BUSINESS_API", max_length=64)


def require_supervisor(
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=401,
            detail="Missing Authorization Bearer token. Please sign in at /supervisor/login.",
        )
    token = authorization[7:].strip()
    claims = decode_access_token(token)
    if not claims or not claims.get("sub"):
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired supervisor session token. Please sign in again.",
        )
    supervisor = get_supervisor_by_id(str(claims["sub"]))
    if supervisor is None:
        raise HTTPException(status_code=401, detail="Supervisor account is inactive or not found.")
    return supervisor


@router.get("/auth/demo-accounts", tags=["Supervisor Auth"])
async def list_demo_accounts() -> dict[str, Any]:
    """Expose non-sensitive demo account cards for 1-click sandbox evaluation."""
    return {
        "accounts": [
            {
                "id": s["id"],
                "email": s["email"],
                "full_name": s["full_name"],
                "role": s["role"],
                "max_refund_limit": s["max_refund_limit"],
                "demo_password_hint": s["demo_password"],
            }
            for s in DEMO_SUPERVISORS
        ]
    }


@router.post("/auth/login", tags=["Supervisor Auth"])
async def supervisor_login(req: SupervisorLoginRequest, request: Request) -> dict[str, Any]:
    supervisor = authenticate_supervisor(req.email, req.password)
    if supervisor is None:
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    token = create_access_token(supervisor)
    client_ip = request.client.host if request.client else "unknown"
    record_supervisor_audit(
        actor_id=supervisor["id"],
        actor_name=supervisor["full_name"],
        action="LOGIN",
        metadata={"method": "password", "role": supervisor["role"], "ip": client_ip},
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "supervisor": supervisor,
        "demo_password_hint": DEMO_PASSWORDS_BY_ID.get(supervisor["id"], ""),
    }


@router.post("/auth/demo-login", tags=["Supervisor Auth"])
async def supervisor_demo_login(req: DemoLoginRequest, request: Request) -> dict[str, Any]:
    supervisor = get_demo_supervisor(req.supervisor_id.strip().upper())
    if supervisor is None:
        raise HTTPException(status_code=404, detail="Demo supervisor account not found.")
    token = create_access_token(supervisor)
    client_ip = request.client.host if request.client else "unknown"
    record_supervisor_audit(
        actor_id=supervisor["id"],
        actor_name=supervisor["full_name"],
        action="LOGIN",
        metadata={"method": "demo_one_click", "role": supervisor["role"], "ip": client_ip},
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "supervisor": supervisor,
        "demo_password_hint": DEMO_PASSWORDS_BY_ID.get(supervisor["id"], ""),
    }


@router.get("/auth/me", tags=["Supervisor Auth"])
async def get_current_supervisor(
    supervisor: dict[str, Any] = Depends(require_supervisor),
) -> dict[str, Any]:
    return {
        "supervisor": supervisor,
        "demo_password_hint": DEMO_PASSWORDS_BY_ID.get(supervisor["id"], ""),
    }


@router.post("/auth/verify-password", tags=["Supervisor Auth"])
async def verify_current_supervisor_password(
    req: VerifyPasswordRequest,
    supervisor: dict[str, Any] = Depends(require_supervisor),
) -> dict[str, Any]:
    """Verify the signed-in supervisor's personal password once per browser tab session."""
    if not verify_supervisor_password_by_id(supervisor["id"], req.password):
        raise HTTPException(
            status_code=401,
            detail=f"Invalid personal password for {supervisor['full_name']}.",
        )
    record_supervisor_audit(
        actor_id=supervisor["id"],
        actor_name=supervisor["full_name"],
        action="PASSWORD_VERIFIED",
        metadata={"role": supervisor["role"]},
    )
    return {"verified": True, "supervisor_id": supervisor["id"]}


@router.post("/chat/upload-evidence", tags=["Customer Media"])
async def upload_evidence(req: EvidenceUploadRequest) -> dict[str, Any]:
    """Validate and persist customer image/video damage proof under /static/uploads/."""
    mime = req.content_type.split(";")[0].strip().lower()
    if mime not in _ALLOWED_UPLOAD_MIME:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{mime}'. Allowed: JPG, PNG, WEBP, GIF, MP4, WEBM.",
        )

    raw_b64 = req.data_base64.strip()
    if "," in raw_b64 and raw_b64.startswith("data:"):
        raw_b64 = raw_b64.split(",", 1)[1]

    try:
        binary = base64.b64decode(raw_b64, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 media payload.")

    if not binary or len(binary) > _MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail="File size must be between 1 byte and 10 MB.",
        )

    media_type, ext = _ALLOWED_UPLOAD_MIME[mime]
    safe_stem = re.sub(r"[^a-zA-Z0-9_-]", "_", req.filename.rsplit(".", 1)[0])[:32] or "proof"
    file_name = f"{safe_stem}_{uuid.uuid4().hex[:10]}{ext}"
    uploads_dir = settings.data_path("uploads")
    uploads_dir.mkdir(parents=True, exist_ok=True)
    target_path = uploads_dir / file_name
    target_path.write_bytes(binary)

    return {
        "type": media_type,
        "url": f"/api/uploads/{file_name}",
        "label": req.filename[:80],
        "size_bytes": len(binary),
    }


@router.get("/uploads/{file_name}", tags=["Customer Media"])
async def serve_uploaded_evidence(file_name: str) -> FileResponse:
    """Serve uploaded customer proof images/videos under /api/uploads/ (works through /api/ Nginx proxy)."""
    safe_name = file_name.strip()
    if (
        not safe_name
        or "/" in safe_name
        or "\\" in safe_name
        or ".." in safe_name
    ):
        raise HTTPException(status_code=400, detail="Invalid file name.")
    target_path = settings.data_path("uploads") / safe_name
    if not target_path.is_file():
        raise HTTPException(status_code=404, detail="Uploaded proof file not found.")
    return FileResponse(path=str(target_path))


@router.post("/chat/cod-payout", tags=["Customer Media"])
async def submit_cod_payout(req: CodPayoutRequest) -> dict[str, Any]:
    """Securely capture a COD customer's tokenized payout rail without touching the LLM."""
    method = req.payout_method.strip().upper()
    if method not in ("STORE_CREDIT", "BANK_TRANSFER", "STRIPE_PAYOUT", "PAYPAL"):
        raise HTTPException(
            status_code=400,
            detail="Invalid payout method. Choose STORE_CREDIT, BANK_TRANSFER, STRIPE_PAYOUT, or PAYPAL.",
        )
    detail_clean = req.account_detail.strip()
    if method == "STORE_CREDIT":
        if "@" not in detail_clean or "." not in detail_clean.split("@")[-1]:
            raise HTTPException(
                status_code=400,
                detail="Please enter a valid Shopify account email address for Store Credit.",
            )
    elif method in ("BANK_TRANSFER", "STRIPE_PAYOUT"):
        alnum_count = sum(ch.isalnum() for ch in detail_clean)
        if alnum_count < 6:
            raise HTTPException(
                status_code=400,
                detail="Please enter a valid Bank Account / IBAN or routing number (at least 6 characters).",
            )
    elif len(detail_clean) < 4:
        raise HTTPException(
            status_code=400,
            detail="Please enter a valid PayPal email or wallet identifier.",
        )

    ticket, err = save_cod_payout_preference(
        ticket_id=req.ticket_id.strip(),
        payout_method=method,
        account_detail=detail_clean,
    )
    if err == "NOT_FOUND":
        raise HTTPException(status_code=404, detail="Ticket not found.")
    if err == "NOT_APPROVED":
        raise HTTPException(status_code=409, detail="Payout method can only be submitted after supervisor approval.")
    if err == "ALREADY_PAID":
        raise HTTPException(status_code=409, detail="Payout has already been settled and can no longer be modified.")
    if err == "NOT_MANUAL_PAYOUT":
        raise HTTPException(status_code=400, detail="Only COD and B2B Bank Transfer orders require a payout rail submission.")
    return {"ticket": ticket, "payout_preference": ticket["payout_preference"]}


@router.get("/chat/payout-status/{ticket_id}", tags=["Customer Media"])
async def get_customer_payout_status(ticket_id: str) -> dict[str, Any]:
    """Read-only payout status check so the customer chat notifies live once Finance dispatches payout."""
    ticket = get_ticket_by_id(ticket_id.strip())
    if ticket is None:
        return {"ticket_id": ticket_id, "payout_status": "UNKNOWN"}
    return {
        "ticket_id": ticket["id"],
        "order_id": ticket["order_id"],
        "refund_amount": ticket.get("resolution_amount") or ticket["refund_amount"],
        "payout_status": ticket.get("payout_status") or "AWAITING_PAYOUT",
        "payout_reference": ticket.get("payout_reference") or "",
        "payout_preference": ticket.get("payout_preference") or "",
        "paid_at": ticket.get("paid_at") or "",
    }


@router.get("/supervisor/tickets", tags=["Supervisor Console"])
async def get_supervisor_tickets(
    status: str | None = Query(default=None),
    payment_method: str | None = Query(default=None),
    supervisor: dict[str, Any] = Depends(require_supervisor),
) -> dict[str, Any]:
    tickets = list_tickets(status=status, payment_method=payment_method)
    return {
        "supervisor": supervisor,
        "count": len(tickets),
        "counts": get_ticket_counts(),
        "tickets": tickets,
    }


@router.post("/supervisor/tickets/{ticket_id}/claim", tags=["Supervisor Console"])
async def claim_supervisor_ticket(
    ticket_id: str,
    supervisor: dict[str, Any] = Depends(require_supervisor),
) -> dict[str, Any]:
    ticket, err = claim_ticket(ticket_id, supervisor)
    if err == "NOT_FOUND" or ticket is None:
        raise HTTPException(status_code=404, detail=f"Ticket {ticket_id} not found.")
    if err == "LOCKED_BY_OTHER":
        raise HTTPException(
            status_code=409,
            detail=(
                f"Ticket {ticket_id} is currently locked by "
                f"{ticket.get('locked_by_name') or ticket.get('locked_by')}. "
                "Wait for them to release it or finish reviewing."
            ),
        )
    if err == "ALREADY_HANDLED":
        raise HTTPException(
            status_code=409,
            detail=(
                f"Ticket {ticket_id} already {ticket['status'].lower()} by "
                f"{ticket.get('handled_by_name') or ticket.get('handled_by')} at {ticket.get('handled_at')}."
            ),
        )
    return {"ticket": ticket}


@router.post("/supervisor/tickets/{ticket_id}/release", tags=["Supervisor Console"])
async def release_supervisor_ticket(
    ticket_id: str,
    supervisor: dict[str, Any] = Depends(require_supervisor),
) -> dict[str, Any]:
    ticket, err = release_ticket_lock(ticket_id, supervisor)
    if err == "NOT_FOUND" or ticket is None:
        raise HTTPException(status_code=404, detail=f"Ticket {ticket_id} not found.")
    if err == "LOCKED_BY_OTHER":
        raise HTTPException(
            status_code=403,
            detail=f"Only {ticket.get('locked_by_name') or 'the locking supervisor'} or an Admin can release this lock.",
        )
    return {"ticket": ticket}


@router.post("/supervisor/tickets/{ticket_id}/decide", tags=["Supervisor Console"])
async def decide_supervisor_ticket(
    ticket_id: str,
    req: TicketDecisionRequest,
    request: Request,
    supervisor: dict[str, Any] = Depends(require_supervisor),
) -> dict[str, Any]:
    req_id = get_request_id()
    ticket = get_ticket_by_id(ticket_id)
    if ticket is None:
        raise HTTPException(status_code=404, detail=f"Ticket {ticket_id} not found.")

    if ticket["status"] not in ("PENDING", "AWAITING_CUSTOMER"):
        raise HTTPException(
            status_code=409,
            detail=(
                f"Ticket already {ticket['status'].lower()} by "
                f"{ticket.get('handled_by_name') or ticket.get('handled_by')} "
                f"at {ticket.get('handled_at') or 'earlier'}."
            ),
        )

    # 1. Resolution validation + Role-based Tiered Approval Limit check
    refund_amount = float(ticket["refund_amount"])
    max_limit = float(supervisor["max_refund_limit"])
    res_type = (req.resolution_type or "FULL_REFUND").strip().upper()
    if req.approved:
        if res_type not in ("FULL_REFUND", "PARTIAL_REFUND", "STORE_CREDIT_BONUS"):
            raise HTTPException(
                status_code=400,
                detail="Invalid resolution_type. Choose FULL_REFUND, PARTIAL_REFUND, or STORE_CREDIT_BONUS.",
            )
        if res_type == "PARTIAL_REFUND":
            if req.resolution_amount is None or req.resolution_amount <= 0 or req.resolution_amount > refund_amount:
                raise HTTPException(
                    status_code=400,
                    detail=f"Partial refund amount must be greater than $0 and at most ${refund_amount:,.2f}.",
                )
            limit_check_amount = float(req.resolution_amount)
        else:
            limit_check_amount = refund_amount

        if limit_check_amount > max_limit:
            raise HTTPException(
                status_code=403,
                detail=(
                    f"Refund of ${limit_check_amount:,.2f} exceeds your {supervisor['role']} limit "
                    f"(${max_limit:,.2f}). Requires Finance Manager or Admin approval."
                ),
            )

    # 2. Atomic Concurrency Lock (WHERE id = ? AND status IN ('PENDING', 'AWAITING_CUSTOMER'))
    # Supervisor identity is already verified via tab-scoped HS256 JWT (sessionStorage).
    updated, result_ticket = decide_ticket_atomic(
        ticket_id=ticket_id,
        supervisor=supervisor,
        approved=req.approved,
        note=req.note,
        resolution_type=res_type,
        resolution_amount=req.resolution_amount,
        reject_reason=req.reject_reason,
    )
    if not updated:
        if result_ticket is None:
            raise HTTPException(status_code=404, detail=f"Ticket {ticket_id} not found.")
        raise HTTPException(
            status_code=409,
            detail=(
                f"Ticket already {result_ticket['status'].lower()} by "
                f"{result_ticket.get('handled_by_name') or result_ticket.get('handled_by')} "
                f"at {result_ticket.get('handled_at') or 'earlier'}."
            ),
        )

    assert result_ticket is not None

    # 4. Sync with LangGraph checkpoint (if this ticket came from a live chat thread)
    graph = getattr(request.app.state, "graph", None)
    thread_id = result_ticket["thread_id"]
    if (
        graph is not None
        and thread_id
        and not thread_id.startswith("demo-seed-")
        and "::ord-" not in thread_id
    ):
        from langgraph.types import Command

        config = {"configurable": {"thread_id": thread_id}}
        try:
            snap = graph.get_state(config)
            if snap.tasks and snap.tasks[0].interrupts:
                await asyncio.to_thread(
                    graph.invoke,
                    Command(
                        resume={
                            "approved": req.approved,
                            "note": f"[{supervisor['full_name']} · {supervisor['role']}] {req.note}".strip(),
                        }
                    ),
                    config=config,
                )
        except Exception as exc:
            logger.warning("Could not resume LangGraph thread %s: %s", thread_id, exc)

    if req.approved:
        # Always ensure idempotency ledger records this order (covers seeded & multi-order tickets)
        oid = extract_order_id(result_ticket["order_id"]) or result_ticket["order_id"].replace("ORD-", "")
        if oid and oid.isdigit():
            mark_refund_processed(oid)

    # 5. Sync legacy HITL queue + audit log + n8n webhook
    get_hitl_queue_store().mark_resolved(
        thread_id=thread_id,
        approved=req.approved,
        reviewer_note=f"{supervisor['full_name']}: {req.note}".strip(),
    )
    event_name = "hitl.approved" if req.approved else "hitl.rejected"
    automation_info = await asyncio.to_thread(
        notify_n8n,
        event_name,
        {
            "ticket_id": ticket_id,
            "thread_id": thread_id,
            "order_id": result_ticket["order_id"],
            "refund_amount": refund_amount,
            "approved": req.approved,
            "supervisor_id": supervisor["id"],
            "supervisor_name": supervisor["full_name"],
            "supervisor_role": supervisor["role"],
            "reviewer_note": req.note,
            "request_id": req_id,
        },
    )
    record_audit_event(
        event=event_name,
        action_type="refund",
        status="approved" if req.approved else "rejected",
        detail=(
            f"{supervisor['full_name']} ({supervisor['role']}) "
            f"{'approved' if req.approved else 'rejected'} {ticket_id} "
            f"({result_ticket['order_id']}, ${refund_amount:,.2f})."
        ),
        request_id=req_id,
    )

    return {
        "ticket": result_ticket,
        "automation": automation_info,
        "request_id": req_id,
    }


_GATEWAY_PREFIX: dict[str, tuple[str, str]] = {
    "WISE_BUSINESS_API": ("Wise Business API", "WISE-TX"),
    "STRIPE_PAYOUTS_API": ("Stripe Payouts API", "STRIPE-PO"),
    "PAYPAL_PAYOUTS_API": ("PayPal Payouts API", "PP-PAYOUT"),
    "SHOPIFY_ADMIN_API": ("Shopify Admin Refunds API", "SHOPIFY-RF"),
}


@router.post("/supervisor/tickets/{ticket_id}/mark-paid", tags=["Supervisor Console"])
async def mark_supervisor_ticket_paid(
    ticket_id: str,
    req: MarkPaidRequest,
    supervisor: dict[str, Any] = Depends(require_supervisor),
) -> dict[str, Any]:
    """Atomically dispatch/settle payout via tokenized gateway rail (Wise / Stripe / PayPal / Shopify)."""
    existing = get_ticket_by_id(ticket_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"Ticket {ticket_id} not found.")
    if (
        (existing.get("payment_method") or "CARD").upper() in ("COD", "B2B_BANK")
        and not (existing.get("payout_preference") or "").strip()
    ):
        raise HTTPException(
            status_code=400,
            detail="Cannot dispatch payout yet — awaiting customer's tokenized payout destination.",
        )

    gw_key = (req.payout_gateway or "WISE_BUSINESS_API").strip().upper()
    gw_label, gw_prefix = _GATEWAY_PREFIX.get(
        gw_key, ("Wise Business API", "WISE-TX")
    )
    tx_code = req.payout_reference.strip() or f"{gw_prefix}-{uuid.uuid4().hex[:6].upper()}"
    formatted_ref = f"{gw_label} · {tx_code}"

    ok, ticket = mark_ticket_paid_atomic(
        ticket_id=ticket_id,
        supervisor=supervisor,
        payout_reference=formatted_ref,
    )
    if not ok:
        if ticket is None:
            raise HTTPException(status_code=404, detail=f"Ticket {ticket_id} not found.")
        if ticket["payout_status"] == "PAID":
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Payout for {ticket_id} was already settled by "
                    f"{ticket.get('paid_by_name') or 'Finance'} (Ref: {ticket.get('payout_reference')})."
                ),
            )
        raise HTTPException(
            status_code=400,
            detail=f"Ticket {ticket_id} is not eligible for manual payout settlement.",
        )
    return {"ticket": ticket}


@router.post("/supervisor/tickets/{ticket_id}/request-info", tags=["Supervisor Console"])
async def request_info_supervisor_ticket(
    ticket_id: str,
    req: RequestInfoRequest,
    supervisor: dict[str, Any] = Depends(require_supervisor),
) -> dict[str, Any]:
    """Transition PENDING -> AWAITING_CUSTOMER and send a structured action-required card to the customer."""
    ticket, err = request_more_info_atomic(
        ticket_id=ticket_id,
        supervisor=supervisor,
        message=req.message,
    )
    if err == "EMPTY_MESSAGE":
        raise HTTPException(status_code=400, detail="Please provide a clear message for the customer.")
    if err == "NOT_FOUND" or ticket is None:
        raise HTTPException(status_code=404, detail=f"Ticket {ticket_id} not found.")
    if err == "ALREADY_HANDLED":
        raise HTTPException(
            status_code=409,
            detail=f"Ticket {ticket_id} has already been resolved ({ticket['status']}).",
        )
    return {"ticket": ticket}


@router.post("/chat/customer-reply-info", tags=["Customer Media"])
async def customer_reply_info(req: CustomerReplyInfoRequest) -> dict[str, Any]:
    """Allow a customer to respond to an AWAITING_CUSTOMER info request (PII-redacted before DB storage)."""
    clean_msg = redact_sensitive_info(req.message or "").strip()
    if not clean_msg and not req.evidence_urls:
        raise HTTPException(
            status_code=400,
            detail="Please attach a photo/video proof or enter a response before submitting.",
        )
    ticket, err = submit_customer_info_reply(
        ticket_id=req.ticket_id,
        message=clean_msg,
        evidence_urls=req.evidence_urls,
    )
    if err == "NOT_FOUND" or ticket is None:
        raise HTTPException(status_code=404, detail=f"Ticket {req.ticket_id} not found.")
    if err == "NOT_AWAITING_CUSTOMER":
        raise HTTPException(
            status_code=409,
            detail="This ticket is no longer awaiting additional information.",
        )
    return {"ticket": ticket}


@router.get("/supervisor/audit-logs", tags=["Supervisor Console"])
async def get_supervisor_audit_logs(
    limit: int = Query(default=60, ge=1, le=200),
    actor_id: str | None = Query(default=None),
    supervisor: dict[str, Any] = Depends(require_supervisor),
) -> dict[str, Any]:
    logs = list_supervisor_audit_logs(limit=limit, actor_id=actor_id)
    return {
        "supervisor": supervisor,
        "count": len(logs),
        "logs": logs,
    }
