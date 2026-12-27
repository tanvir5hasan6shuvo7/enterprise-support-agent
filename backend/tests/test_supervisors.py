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
    assert body["url"].startswith("/static/uploads/")
    saved_name = body["url"].split("/")[-1]
    assert (tmp_path / "uploads" / saved_name).read_bytes() == png_bytes
