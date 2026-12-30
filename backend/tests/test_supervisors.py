import base64

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import settings
from app.routers import supervisor as supervisor_router
from app.services.supervisors import (
    create_approval_ticket,
    init_supervisor_db,
)


def _make_client(tmp_path, monkeypatch) -> TestClient:
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    init_supervisor_db()
    app = FastAPI()
    app.include_router(supervisor_router.router)
    return TestClient(app)


def test_supervisor_auth_jwt_and_401_protection(tmp_path, monkeypatch):
    client = _make_client(tmp_path, monkeypatch)

    # Unauthenticated request must return 401
    res_unauth = client.get("/api/supervisor/tickets")
    assert res_unauth.status_code == 401

    # Invalid password must return 401
    res_bad = client.post(
        "/api/auth/login",
        json={"email": "sarah@shuvoxai.xyz", "password": "wrong-password"},
    )
    assert res_bad.status_code == 401

    # Valid login returns signed JWT
    res_ok = client.post(
        "/api/auth/login",
        json={"email": "sarah@shuvoxai.xyz", "password": "sarah123"},
    )
    assert res_ok.status_code == 200
    token = res_ok.json()["access_token"]
    assert res_ok.json()["supervisor"]["role"] == "SUPPORT_LEAD"

    # /api/auth/me works with Bearer token
    res_me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert res_me.status_code == 200
    assert res_me.json()["supervisor"]["email"] == "sarah@shuvoxai.xyz"


def test_tiered_approval_double_proof_and_atomic_409_conflict(tmp_path, monkeypatch):
    client = _make_client(tmp_path, monkeypatch)

    sarah_token = client.post("/api/auth/demo-login", json={"supervisor_id": "SUP-01"}).json()["access_token"]
    marcus_token = client.post("/api/auth/demo-login", json={"supervisor_id": "SUP-02"}).json()["access_token"]
    alex_token = client.post("/api/auth/demo-login", json={"supervisor_id": "SUP-03"}).json()["access_token"]

    # Create a $1,200 high-value ticket
    ticket = create_approval_ticket(
        thread_id="demo-seed-high-val",
        order_id="ORD-9910",
        customer_id="CUST-555",
        customer_name="Jane Doe",
        refund_amount=1200.0,
        reason="Broken espresso boiler",
        ai_summary="High-value refund",
    )
    tid = ticket["id"]

    # 1. Sarah ($500 limit) cannot approve $1,200 -> 403 Forbidden
    r_sarah = client.post(
        f"/api/supervisor/tickets/{tid}/decide",
        headers={"Authorization": f"Bearer {sarah_token}"},
        json={"approved": True, "note": "Trying to approve", "confirm_password": "sarah123"},
    )
    assert r_sarah.status_code == 403

    # 2. Marcus ($5,000 limit) can claim soft-lock
    r_claim = client.post(
        f"/api/supervisor/tickets/{tid}/claim",
        headers={"Authorization": f"Bearer {marcus_token}"},
    )
    assert r_claim.status_code == 200
    assert r_claim.json()["ticket"]["locked_by"] == "SUP-02"

    # 2b. Sarah CANNOT steal Marcus's active soft-lock -> 409 Conflict
    r_steal = client.post(
        f"/api/supervisor/tickets/{tid}/claim",
        headers={"Authorization": f"Bearer {sarah_token}"},
    )
    assert r_steal.status_code == 409
    assert "Marcus Vance" in r_steal.json()["detail"]

    # 3. Marcus ($5,000 limit) approves $1,200 directly using his tab-scoped JWT -> 200 APPROVED
    r_marcus = client.post(
        f"/api/supervisor/tickets/{tid}/decide",
        headers={"Authorization": f"Bearer {marcus_token}"},
        json={"approved": True, "note": "Verified damage photo"},
    )
    assert r_marcus.status_code == 200
    assert r_marcus.json()["ticket"]["status"] == "APPROVED"

    # 5. Concurrent second supervisor (Alex) attempting to approve the same ticket -> 409 Conflict
    r_conflict = client.post(
        f"/api/supervisor/tickets/{tid}/decide",
        headers={"Authorization": f"Bearer {alex_token}"},
        json={"approved": True, "note": "Second attempt", "confirm_password": "alex123"},
    )
    assert r_conflict.status_code == 409
    assert "Marcus Vance" in r_conflict.json()["detail"]

    # 6. Audit logs captured LOGIN, TICKET_CREATED, TICKET_LOCKED, APPROVED
    r_logs = client.get(
        "/api/supervisor/audit-logs",
        headers={"Authorization": f"Bearer {marcus_token}"},
    )
    assert r_logs.status_code == 200
    actions = {entry["action"] for entry in r_logs.json()["logs"]}
    assert {"LOGIN", "TICKET_CREATED", "TICKET_LOCKED", "APPROVED"}.issubset(actions)


def test_evidence_upload_validates_mime_and_persists_file(tmp_path, monkeypatch):
    client = _make_client(tmp_path, monkeypatch)

    # Disallowed MIME type -> 400
    r_bad = client.post(
        "/api/chat/upload-evidence",
        json={
            "filename": "malware.exe",
            "content_type": "application/x-msdownload",
            "data_base64": base64.b64encode(b"MZ1234567890").decode(),
        },
    )
    assert r_bad.status_code == 400

    # Valid PNG -> 200 and persisted under data/uploads/
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    r_ok = client.post(
        "/api/chat/upload-evidence",
        json={
            "filename": "broken_cup.png",
            "content_type": "image/png",
            "data_base64": base64.b64encode(png_bytes).decode(),
        },
    )
    assert r_ok.status_code == 200
    body = r_ok.json()
    assert body["type"] == "image"
    assert body["url"].startswith("/api/uploads/")
    saved_name = body["url"].split("/")[-1]
    assert (tmp_path / "uploads" / saved_name).read_bytes() == png_bytes
    assert client.get(body["url"]).status_code == 200


def test_soft_lock_auto_expires_after_15_minutes(tmp_path, monkeypatch):
    import sqlite3

    client = _make_client(tmp_path, monkeypatch)

    sarah_token = client.post("/api/auth/demo-login", json={"supervisor_id": "SUP-01"}).json()["access_token"]
    marcus_token = client.post("/api/auth/demo-login", json={"supervisor_id": "SUP-02"}).json()["access_token"]

    ticket = create_approval_ticket(
        thread_id="demo-lock-expiry-test",
        order_id="ORD-9955",
        customer_id="CUST-777",
        customer_name="Expiry Test Buyer",
        refund_amount=185.0,
        reason="Broken grinder",
        ai_summary="COD refund",
    )
    tid = ticket["id"]

    # 1. Sarah claims the ticket -> fresh lock blocks Marcus (409)
    assert client.post(
        f"/api/supervisor/tickets/{tid}/claim",
        headers={"Authorization": f"Bearer {sarah_token}"},
    ).status_code == 200
    assert client.post(
        f"/api/supervisor/tickets/{tid}/claim",
        headers={"Authorization": f"Bearer {marcus_token}"},
    ).status_code == 409

    # 2. Simulate Sarah closing her laptop for 16 minutes (past 15-min TTL)
    db_path = tmp_path / "supervisor_console.db"
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "UPDATE approval_tickets SET locked_at = datetime('now', '-16 minutes') WHERE id = ?",
        (tid,),
    )
    conn.commit()
    conn.close()

    # 3. Listing tickets auto-releases the stale lock and logs exactly 1 TICKET_LOCK_EXPIRED event
    r_list = client.get(
        "/api/supervisor/tickets?status=PENDING",
        headers={"Authorization": f"Bearer {marcus_token}"},
    )
    assert r_list.status_code == 200
    found = next(t for t in r_list.json()["tickets"] if t["id"] == tid)
    assert found["locked_by"] is None

    # Repeat poll must NOT create duplicate TICKET_LOCK_EXPIRED audit entries
    client.get(
        "/api/supervisor/tickets?status=PENDING",
        headers={"Authorization": f"Bearer {marcus_token}"},
    )
    r_logs = client.get(
        "/api/supervisor/audit-logs",
        headers={"Authorization": f"Bearer {marcus_token}"},
    )
    expired_events = [
        e for e in r_logs.json()["logs"]
        if e["ticket_id"] == tid and e["action"] == "TICKET_LOCK_EXPIRED"
    ]
    assert len(expired_events) == 1

    # 4. Marcus can now claim the ticket cleanly, and Sarah is blocked (409)
    r_marcus_claim = client.post(
        f"/api/supervisor/tickets/{tid}/claim",
        headers={"Authorization": f"Bearer {marcus_token}"},
    )
    assert r_marcus_claim.status_code == 200
    assert r_marcus_claim.json()["ticket"]["locked_by"] == "SUP-02"
    assert client.post(
        f"/api/supervisor/tickets/{tid}/claim",
        headers={"Authorization": f"Bearer {sarah_token}"},
    ).status_code == 409


def test_gorgias_loop_resolutions_reject_reason_and_request_info(tmp_path, monkeypatch):
    client = _make_client(tmp_path, monkeypatch)

    sarah_token = client.post("/api/auth/demo-login", json={"supervisor_id": "SUP-01"}).json()["access_token"]
    marcus_token = client.post("/api/auth/demo-login", json={"supervisor_id": "SUP-02"}).json()["access_token"]
    sarah_hdr = {"Authorization": f"Bearer {sarah_token}"}
    marcus_hdr = {"Authorization": f"Bearer {marcus_token}"}

    # 1. Pre-seeded pending tickets include hydrated order_snapshot
    r_list = client.get("/api/supervisor/tickets?status=PENDING", headers=sarah_hdr)
    assert r_list.status_code == 200
    assert len(r_list.json()["tickets"]) >= 1
    first_snap = r_list.json()["tickets"][0]["order_snapshot"]
    assert first_snap["product_title"]
    assert first_snap["product_image_url"].startswith("/samples/")
    assert isinstance(first_snap["pre_checks"], list)

    # 2. Request Info -> AWAITING_CUSTOMER -> Customer Reply -> back to PENDING
    t_info = create_approval_ticket(
        thread_id="thread-info-flow",
        order_id="ORD-9961",
        customer_id="CUST-101",
        customer_name="Info Buyer",
        refund_amount=200.0,
        reason="Cracked lid",
        ai_summary="Needs clearer photo",
        payment_method="COD",
    )
    r_req = client.post(
        f"/api/supervisor/tickets/{t_info['id']}/request-info",
        headers=sarah_hdr,
        json={"message": "Please upload a clearer photo of the damaged area."},
    )
    assert r_req.status_code == 200
    assert r_req.json()["ticket"]["status"] == "AWAITING_CUSTOMER"

    r_reply = client.post(
        "/api/chat/customer-reply-info",
        json={
            "ticket_id": t_info["id"],
            "message": "Here is the clearer photo, my SSN is 123-45-6789",
            "evidence_urls": [{"type": "image", "url": "/samples/broken-item-proof.svg", "label": "Clearer Photo"}],
        },
    )
    assert r_reply.status_code == 200
    assert r_reply.json()["ticket"]["status"] == "AWAITING_CUSTOMER"
    assert r_reply.json()["ticket"]["info_request_message"] == ""
    assert "123-45-6789" not in r_reply.json()["ticket"]["reason"]

    # 3. Store Credit (+10% Bonus): $200 -> $220 STORE_CREDIT_ISSUED
    r_credit = client.post(
        f"/api/supervisor/tickets/{t_info['id']}/decide",
        headers=sarah_hdr,
        json={
            "approved": True,
            "resolution_type": "STORE_CREDIT_BONUS",
            "note": "VIP +10% credit bonus",
        },
    )
    assert r_credit.status_code == 200
    assert r_credit.json()["ticket"]["resolution_type"] == "STORE_CREDIT_BONUS"
    assert r_credit.json()["ticket"]["resolution_amount"] == 220.0
    assert r_credit.json()["ticket"]["payout_status"] == "STORE_CREDIT_ISSUED"

    # 4. Partial Refund ($300 on $1,240 order) + Structured Reject Reason
    t_part = create_approval_ticket(
        thread_id="thread-partial-flow",
        order_id="ORD-9962",
        customer_id="CUST-102",
        customer_name="Partial Buyer",
        refund_amount=1240.0,
        reason="Minor scratch on steel housing",
        ai_summary="Eligible for partial adjustment",
        payment_method="B2B_BANK",
    )
    r_part = client.post(
        f"/api/supervisor/tickets/{t_part['id']}/decide",
        headers=marcus_hdr,
        json={
            "approved": True,
            "resolution_type": "PARTIAL_REFUND",
            "resolution_amount": 300.0,
            "note": "Cosmetic scratch adjustment",
        },
    )
    assert r_part.status_code == 200
    assert r_part.json()["ticket"]["resolution_amount"] == 300.0
    assert r_part.json()["ticket"]["payout_status"] == "AWAITING_PAYOUT"

    t_rej = create_approval_ticket(
        thread_id="thread-reject-flow",
        order_id="ORD-9963",
        customer_id="CUST-103",
        customer_name="Reject Buyer",
        refund_amount=185.0,
        reason="Changed mind after 45 days",
        ai_summary="Outside 30-day window",
    )
    r_rej = client.post(
        f"/api/supervisor/tickets/{t_rej['id']}/decide",
        headers=sarah_hdr,
        json={
            "approved": False,
            "reject_reason": "Outside 30-day return/refund window",
            "note": "Delivered 45 days ago",
        },
    )
    assert r_rej.status_code == 200
    assert r_rej.json()["ticket"]["status"] == "REJECTED"
    assert r_rej.json()["ticket"]["reject_reason"] == "Outside 30-day return/refund window"
