"""Multi-supervisor SQLite store (WAL mode), scrypt password auth, HS256 JWT, and atomic ticket locks."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.config import settings
from app.db import connect as open_sqlite_connection

DEMO_SUPERVISORS: tuple[dict[str, Any], ...] = (
    {
        "id": "SUP-01",
        "email": "sarah@shuvoxai.xyz",
        "full_name": "Sarah Jenkins",
        "role": "SUPPORT_LEAD",
        "max_refund_limit": 500.0,
        "demo_password": "sarah123",
    },
    {
        "id": "SUP-02",
        "email": "marcus@shuvoxai.xyz",
        "full_name": "Marcus Vance",
        "role": "FINANCE_MANAGER",
        "max_refund_limit": 5000.0,
        "demo_password": "marcus123",
    },
    {
        "id": "SUP-03",
        "email": "alex@shuvoxai.xyz",
        "full_name": "Alex Rivera",
        "role": "ADMIN",
        "max_refund_limit": 25000.0,
        "demo_password": "alex123",
    },
)

DEMO_PASSWORDS_BY_ID: dict[str, str] = {
    s["id"]: s["demo_password"] for s in DEMO_SUPERVISORS
}


def _db_path() -> Path:
    return settings.data_path("supervisor_console.db")


def _connect():
    conn = open_sqlite_connection(_db_path())
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt_bytes = salt or secrets.token_bytes(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt_bytes,
        n=2**14,
        r=8,
        p=1,
        dklen=32,
    )
    return f"scrypt${base64.b64encode(salt_bytes).decode()}${base64.b64encode(dk).decode()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt_b64, dk_b64 = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = base64.b64decode(salt_b64.encode())
        expected = base64.b64decode(dk_b64.encode())
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=2**14,
            r=8,
            p=1,
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode((data + padding).encode("ascii"))


def create_access_token(supervisor: dict[str, Any]) -> str:
    """Create a standard RFC 7519 HS256 JWT containing supervisor identity and approval limits."""
    now = int(time.time())
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": supervisor["id"],
        "email": supervisor["email"],
        "full_name": supervisor["full_name"],
        "role": supervisor["role"],
        "max_refund_limit": float(supervisor["max_refund_limit"]),
        "iat": now,
        "exp": now + int(settings.jwt_expire_minutes) * 60,
    }
    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(
        settings.jwt_secret_key.encode("utf-8"),
        signing_input,
        hashlib.sha256,
    ).digest()
    return f"{header_b64}.{payload_b64}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> dict[str, Any] | None:
    """Verify HS256 signature and expiration; return claims dict or None."""
    try:
        parts = token.strip().split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(
            settings.jwt_secret_key.encode("utf-8"),
            signing_input,
            hashlib.sha256,
        ).digest()
        actual_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(actual_sig, expected_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def _public_supervisor(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "email": row["email"],
        "full_name": row["full_name"],
        "role": row["role"],
        "max_refund_limit": float(row["max_refund_limit"]),
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"],
    }


def _build_order_snapshot(
    *,
    order_id: str,
    refund_amount: float,
    reason: str,
    payment_method: str = "CARD",
    delivery_status: str = "DELIVERED",
    ai_risk_score: str = "MEDIUM",
) -> dict[str, Any]:
    """Deterministically hydrate a rich Shopify Admin API Order & Policy Snapshot."""
    low_reason = (reason or "").lower()
    low_order = (order_id or "").upper()
    pm = (payment_method or "CARD").upper()
    ds = (delivery_status or "DELIVERED").upper()
    risk = (ai_risk_score or "MEDIUM").upper()

    if "gdpr" in low_order or "delete" in low_reason or "erasure" in low_reason:
        return {
            "product_title": "GDPR Personal Data Erasure Request",
            "product_variant": "Account & PII Compliance · Art. 17",
            "product_image_url": "/samples/product-kettle.svg",
            "delivered_at": "Account Active · Verified Identity",
            "return_policy_tag": "Compliance Review Required",
            "customer_ltv": 1850.0,
            "past_refunds_60d": 0,
            "customer_tier": "VIP",
            "pre_checks": [
                {"label": "Identity Verified", "status": "pass"},
                {"label": "GDPR Art. 17 Erasure", "status": "warn"},
            ],
        }
    elif refund_amount >= 800 or "boiler" in low_reason or "commercial" in low_reason or "machine" in low_reason:
        product_title = "Dual-Boiler Commercial Espresso Machine"
        product_variant = "Brushed Steel · 220V Pro Edition"
        product_image_url = "/samples/product-espresso.svg"
        delivered_at = "Delivered: Dec 21 · 8 days ago"
        return_policy_tag = "Returnable (High-Value)"
    elif "jacket" in low_reason or "leather" in low_reason:
        product_title = "Artisan Leather Barista Apron & Kit"
        product_variant = "Size: L · Espresso Black"
        product_image_url = "/samples/product-grinder.svg"
        delivered_at = "Delivered: Dec 18 · 11 days ago"
        return_policy_tag = "Returnable"
    elif "kettle" in low_reason or refund_amount <= 110:
        product_title = "Precision Gooseneck Pour-Over Kettle"
        product_variant = "0.9L · Matte Onyx"
        product_image_url = "/samples/product-kettle.svg"
        delivered_at = "Delivered: Dec 24 · 5 days ago"
        return_policy_tag = "Returnable"
    else:
        product_title = "Ceramic Burr Espresso Grinder"
        product_variant = "64mm Flat Burr · Matte Black"
        product_image_url = "/samples/product-grinder.svg"
        delivered_at = "Delivered: Dec 20 · 9 days ago"
        return_policy_tag = "Returnable"

    if risk == "HIGH" and refund_amount >= 1000:
        customer_tier = "VIP"
        customer_ltv = 4680.0
        past_refunds_60d = 0
        pre_checks = [
            {"label": "Within 30d Window", "status": "pass"},
            {"label": "High-Value Tier ($500+)", "status": "warn"},
            {"label": "Verified Delivery", "status": "pass"},
        ]
    elif risk == "HIGH":
        customer_tier = "HIGH_RISK"
        customer_ltv = 420.0
        past_refunds_60d = 3
        pre_checks = [
            {"label": "Within 30d Window", "status": "pass"},
            {"label": "Fraud Flag · 3 Refunds in 60d", "status": "fail"},
        ]
    else:
        customer_tier = "VIP"
        customer_ltv = 1850.0
        past_refunds_60d = 0
        pre_checks = [
            {"label": "Within 30d Window", "status": "pass"},
            {"label": "Verified Delivery", "status": "pass" if ds == "DELIVERED" else "fail"},
            {"label": f"Rail: {pm}", "status": "pass"},
        ]

    return {
        "product_title": product_title,
        "product_variant": product_variant,
        "product_image_url": product_image_url,
        "delivered_at": delivered_at,
        "return_policy_tag": return_policy_tag,
        "customer_ltv": customer_ltv,
        "past_refunds_60d": past_refunds_60d,
        "customer_tier": customer_tier,
        "pre_checks": pre_checks,
    }


def _row_to_ticket(row: Any) -> dict[str, Any]:
    keys = row.keys()
    try:
        evidence = json.loads(row["evidence_urls"] or "[]")
        if not isinstance(evidence, list):
            evidence = []
    except Exception:
        evidence = []
    snapshot: dict[str, Any] = {}
    if "order_snapshot" in keys and row["order_snapshot"]:
        try:
            parsed_snap = json.loads(row["order_snapshot"])
            if isinstance(parsed_snap, dict) and parsed_snap.get("product_title"):
                snapshot = parsed_snap
        except Exception:
            snapshot = {}
    if not snapshot:
        snapshot = _build_order_snapshot(
            order_id=str(row["order_id"] or ""),
            refund_amount=float(row["refund_amount"] or 0.0),
            reason=str(row["reason"] or ""),
            payment_method=str(row["payment_method"] or "CARD"),
            delivery_status=str(row["delivery_status"] or "DELIVERED"),
            ai_risk_score=str(row["ai_risk_score"] or "MEDIUM"),
        )
    return {
        "id": row["id"],
        "thread_id": row["thread_id"],
        "order_id": row["order_id"],
        "customer_id": row["customer_id"],
        "customer_name": row["customer_name"],
        "refund_amount": float(row["refund_amount"]),
        "reason": row["reason"],
        "ai_risk_score": row["ai_risk_score"],
        "ai_summary": row["ai_summary"],
        "evidence_urls": evidence,
        "payment_method": row["payment_method"] or "CARD",
        "delivery_status": row["delivery_status"] or "DELIVERED",
        "payout_preference": row["payout_preference"] or "",
        "payout_status": row["payout_status"] or "PENDING",
        "payout_reference": row["payout_reference"] or "",
        "paid_by_name": row["paid_by_name"] if "paid_by_name" in keys else None,
        "paid_at": row["paid_at"],
        "resolution_type": row["resolution_type"] if "resolution_type" in keys and row["resolution_type"] else "",
        "resolution_amount": float(row["resolution_amount"] or 0.0) if "resolution_amount" in keys else 0.0,
        "reject_reason": row["reject_reason"] if "reject_reason" in keys and row["reject_reason"] else "",
        "info_request_message": row["info_request_message"] if "info_request_message" in keys and row["info_request_message"] else "",
        "order_snapshot": snapshot,
        "status": row["status"],
        "locked_by": row["locked_by"],
        "locked_by_name": row["locked_by_name"],
        "locked_at": row["locked_at"],
        "handled_by": row["handled_by"],
        "handled_by_name": row["handled_by_name"],
        "handled_at": row["handled_at"],
        "supervisor_note": row["supervisor_note"],
        "created_at": row["created_at"],
    }


def init_supervisor_db() -> None:
    """Create WAL-mode SQLite schema, seed demo supervisors, and seed starter demo tickets."""
    with _connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS supervisors (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                full_name TEXT NOT NULL,
                role TEXT NOT NULL,
                max_refund_limit REAL NOT NULL,
                password_hash TEXT NOT NULL,
                is_active INTEGER DEFAULT 1,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS approval_tickets (
                id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL,
                order_id TEXT NOT NULL,
                customer_id TEXT NOT NULL,
                customer_name TEXT NOT NULL,
                refund_amount REAL NOT NULL,
                reason TEXT NOT NULL,
                ai_risk_score TEXT NOT NULL,
                ai_summary TEXT NOT NULL,
                evidence_urls TEXT DEFAULT '[]',
                payment_method TEXT DEFAULT 'CARD',
                delivery_status TEXT DEFAULT 'DELIVERED',
                payout_preference TEXT DEFAULT '',
                payout_status TEXT DEFAULT 'PENDING',
                payout_reference TEXT DEFAULT '',
                paid_by TEXT REFERENCES supervisors(id),
                paid_at DATETIME,
                resolution_type TEXT DEFAULT '',
                resolution_amount REAL DEFAULT 0.0,
                reject_reason TEXT DEFAULT '',
                info_request_message TEXT DEFAULT '',
                order_snapshot TEXT DEFAULT '{}',
                status TEXT DEFAULT 'PENDING',
                locked_by TEXT REFERENCES supervisors(id),
                locked_at DATETIME,
                handled_by TEXT REFERENCES supervisors(id),
                handled_at DATETIME,
                supervisor_note TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ticket_id TEXT REFERENCES approval_tickets(id),
                actor_id TEXT NOT NULL,
                actor_name TEXT NOT NULL,
                action TEXT NOT NULL,
                metadata TEXT DEFAULT '{}',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_tickets_status_created ON approval_tickets(status, created_at DESC)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC)"
        )

        # Safe idempotent migration for existing databases
        existing_cols = {
            r["name"] for r in conn.execute("PRAGMA table_info(approval_tickets)").fetchall()
        }
        if "payment_method" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN payment_method TEXT DEFAULT 'CARD'"
            )
        if "delivery_status" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN delivery_status TEXT DEFAULT 'DELIVERED'"
            )
        if "payout_preference" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN payout_preference TEXT DEFAULT ''"
            )
        if "payout_status" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN payout_status TEXT DEFAULT 'PENDING'"
            )
        if "payout_reference" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN payout_reference TEXT DEFAULT ''"
            )
        if "paid_by" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN paid_by TEXT REFERENCES supervisors(id)"
            )
        if "paid_at" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN paid_at DATETIME"
            )
        if "resolution_type" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN resolution_type TEXT DEFAULT ''"
            )
        if "resolution_amount" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN resolution_amount REAL DEFAULT 0.0"
            )
        if "reject_reason" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN reject_reason TEXT DEFAULT ''"
            )
        if "info_request_message" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN info_request_message TEXT DEFAULT ''"
            )
        if "order_snapshot" not in existing_cols:
            conn.execute(
                "ALTER TABLE approval_tickets ADD COLUMN order_snapshot TEXT DEFAULT '{}'"
            )

        # Seed demo supervisors idempotently
        for sup in DEMO_SUPERVISORS:
            existing = conn.execute(
                "SELECT id FROM supervisors WHERE id = ?",
                (sup["id"],),
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO supervisors (id, email, full_name, role, max_refund_limit, password_hash, is_active)
                    VALUES (?, ?, ?, ?, ?, ?, 1)
                    """,
                    (
                        sup["id"],
                        sup["email"],
                        sup["full_name"],
                        sup["role"],
                        sup["max_refund_limit"],
                        hash_password(sup["demo_password"]),
                    ),
                )

        # Seed starter tickets on empty table OR ensure at least 1 PENDING demo ticket exists on startup
        ticket_count = conn.execute("SELECT COUNT(*) AS c FROM approval_tickets").fetchone()["c"]
        pending_count = conn.execute(
            "SELECT COUNT(*) AS c FROM approval_tickets WHERE status = 'PENDING'"
        ).fetchone()["c"]
        if ticket_count == 0:
            starter_tickets = [
                (
                    "TKT-1041",
                    "demo-seed-thread-1041",
                    "ORD-7741",
                    "CUST-418",
                    "Elena Rostova",
                    185.00,
                    "Ceramic burr espresso grinder arrived with cracked hopper and broken lid.",
                    "MEDIUM",
                    "Order #7741 ($185.00) is within the 30-day return window. Photo proof shows damaged packaging and cracked ceramic burr housing. Eligible for Support Lead ($500 limit) approval.",
                    json.dumps(
                        [
                            {
                                "type": "image",
                                "url": "/samples/broken-item-proof.svg",
                                "label": "Damaged Item Photo (ORD-7741)",
                            }
                        ]
                    ),
                    "COD",
                    "DELIVERED",
                    json.dumps(
                        _build_order_snapshot(
                            order_id="ORD-7741",
                            refund_amount=185.00,
                            reason="Ceramic burr espresso grinder arrived with cracked hopper and broken lid.",
                            payment_method="COD",
                            delivery_status="DELIVERED",
                            ai_risk_score="MEDIUM",
                        )
                    ),
                ),
                (
                    "TKT-1042",
                    "demo-seed-thread-1042",
                    "ORD-8890",
                    "CUST-902",
                    "Daniel Mercer",
                    1240.00,
                    "Commercial dual-boiler espresso machine arrived with pressure gauge failure.",
                    "HIGH",
                    "High-value refund ($1,240.00) exceeds Support Lead $500 threshold. Requires Finance Manager (Marcus Vance) approval with double-proof password confirmation.",
                    json.dumps(
                        [
                            {
                                "type": "image",
                                "url": "/samples/broken-item-proof.svg",
                                "label": "Pressure Gauge Damage Photo",
                            },
                            {
                                "type": "video",
                                "url": "/samples/unboxing-proof.svg",
                                "label": "Unboxing Inspection Clip",
                            },
                        ]
                    ),
                    "B2B_BANK",
                    "DELIVERED",
                    json.dumps(
                        _build_order_snapshot(
                            order_id="ORD-8890",
                            refund_amount=1240.00,
                            reason="Commercial dual-boiler espresso machine arrived with pressure gauge failure.",
                            payment_method="B2B_BANK",
                            delivery_status="DELIVERED",
                            ai_risk_score="HIGH",
                        )
                    ),
                ),
            ]
            for row in starter_tickets:
                conn.execute(
                    """
                    INSERT INTO approval_tickets (
                        id, thread_id, order_id, customer_id, customer_name,
                        refund_amount, reason, ai_risk_score, ai_summary, evidence_urls,
                        payment_method, delivery_status, order_snapshot, status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
                    """,
                    row,
                )
                conn.execute(
                    """
                    INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
                    VALUES (?, 'AI_AGENT', 'Autonomous Support Agent', 'TICKET_CREATED', ?)
                    """,
                    (
                        row[0],
                        json.dumps({"order_id": row[2], "refund_amount": row[5], "risk": row[7]}),
                    ),
                )
        elif pending_count == 0:
            seed_id = f"TKT-{1050 + int(ticket_count)}"
            while conn.execute("SELECT 1 FROM approval_tickets WHERE id = ?", (seed_id,)).fetchone():
                seed_id = f"TKT-{secrets.randbelow(9000) + 1000}"
            snap = _build_order_snapshot(
                order_id="ORD-7748",
                refund_amount=185.00,
                reason="Ceramic burr espresso grinder arrived with cracked hopper.",
                payment_method="COD",
                delivery_status="DELIVERED",
                ai_risk_score="MEDIUM",
            )
            conn.execute(
                """
                INSERT INTO approval_tickets (
                    id, thread_id, order_id, customer_id, customer_name,
                    refund_amount, reason, ai_risk_score, ai_summary, evidence_urls,
                    payment_method, delivery_status, order_snapshot, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
                """,
                (
                    seed_id,
                    f"demo-seed-{seed_id.lower()}",
                    "ORD-7748",
                    "CUST-418",
                    "Elena Rostova",
                    185.00,
                    "Ceramic burr espresso grinder arrived with cracked hopper and broken lid.",
                    "MEDIUM",
                    "Order #7748 ($185.00) is within the 30-day return window. VIP customer with 0 past refunds. Photo proof attached for side-by-side comparison.",
                    json.dumps(
                        [
                            {
                                "type": "image",
                                "url": "/samples/broken-item-proof.svg",
                                "label": "Damaged Item Photo (ORD-7748)",
                            }
                        ]
                    ),
                    "COD",
                    "DELIVERED",
                    json.dumps(snap),
                ),
            )
            conn.execute(
                """
                INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
                VALUES (?, 'AI_AGENT', 'Autonomous Support Agent', 'TICKET_CREATED', ?)
                """,
                (
                    seed_id,
                    json.dumps({"order_id": "ORD-7748", "refund_amount": 185.00, "risk": "MEDIUM"}),
                ),
            )
        conn.commit()


def record_supervisor_audit(
    *,
    actor_id: str,
    actor_name: str,
    action: str,
    ticket_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                ticket_id,
                actor_id,
                actor_name,
                action,
                json.dumps(metadata or {}, ensure_ascii=False),
            ),
        )
        conn.commit()


def authenticate_supervisor(email: str, password: str) -> dict[str, Any] | None:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM supervisors WHERE lower(email) = lower(?) AND is_active = 1",
            (email.strip(),),
        ).fetchone()
    if row is None:
        return None
    if not verify_password(password, row["password_hash"]):
        return None
    return _public_supervisor(row)


def verify_supervisor_password_by_id(supervisor_id: str, password: str) -> bool:
    with _connect() as conn:
        row = conn.execute(
            "SELECT password_hash FROM supervisors WHERE id = ? AND is_active = 1",
            (supervisor_id,),
        ).fetchone()
    if row is None:
        return False
    return verify_password(password, row["password_hash"])


def get_supervisor_by_id(supervisor_id: str) -> dict[str, Any] | None:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM supervisors WHERE id = ? AND is_active = 1",
            (supervisor_id,),
        ).fetchone()
    return _public_supervisor(row) if row is not None else None


def get_demo_supervisor(supervisor_id: str) -> dict[str, Any] | None:
    if supervisor_id not in DEMO_PASSWORDS_BY_ID:
        return None
    return get_supervisor_by_id(supervisor_id)


def compute_risk_score(refund_amount: float, action_type: str = "refund") -> str:
    if action_type == "account_delete" or refund_amount >= 500.0:
        return "HIGH"
    if refund_amount >= 150.0:
        return "MEDIUM"
    return "LOW"


def create_approval_ticket(
    *,
    thread_id: str,
    order_id: str,
    customer_id: str,
    customer_name: str,
    refund_amount: float,
    reason: str,
    ai_summary: str,
    evidence_urls: list[dict[str, Any]] | None = None,
    action_type: str = "refund",
    payment_method: str = "CARD",
    delivery_status: str = "DELIVERED",
) -> dict[str, Any]:
    risk = compute_risk_score(refund_amount, action_type)
    evidence_json = json.dumps(evidence_urls or [], ensure_ascii=False)
    normalized_order = order_id if order_id.upper().startswith("ORD-") else f"ORD-{order_id}"
    norm_pm = (payment_method or "CARD").upper()
    if norm_pm not in ("CARD", "COD", "B2B_BANK"):
        norm_pm = "CARD"
    norm_ds = (delivery_status or "DELIVERED").upper()
    if norm_ds not in ("DELIVERED", "IN_TRANSIT"):
        norm_ds = "DELIVERED"

    with _connect() as conn:
        # Avoid duplicate pending ticket for the exact same thread_id
        existing = conn.execute(
            "SELECT id FROM approval_tickets WHERE thread_id = ? AND status = 'PENDING'",
            (thread_id,),
        ).fetchone()
        if existing is not None:
            ticket_id = existing["id"]
        else:
            count = conn.execute("SELECT COUNT(*) AS c FROM approval_tickets").fetchone()["c"]
            ticket_id = f"TKT-{1043 + int(count)}"
            while conn.execute("SELECT 1 FROM approval_tickets WHERE id = ?", (ticket_id,)).fetchone():
                ticket_id = f"TKT-{secrets.randbelow(9000) + 1000}"
            snapshot_json = json.dumps(
                _build_order_snapshot(
                    order_id=normalized_order,
                    refund_amount=float(refund_amount),
                    reason=reason,
                    payment_method=norm_pm,
                    delivery_status=norm_ds,
                    ai_risk_score=risk,
                )
            )
            conn.execute(
                """
                INSERT INTO approval_tickets (
                    id, thread_id, order_id, customer_id, customer_name,
                    refund_amount, reason, ai_risk_score, ai_summary, evidence_urls,
                    payment_method, delivery_status, order_snapshot, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
                """,
                (
                    ticket_id,
                    thread_id,
                    normalized_order,
                    customer_id or "CUST-GUEST",
                    customer_name or "Storefront Customer",
                    float(refund_amount),
                    reason,
                    risk,
                    ai_summary,
                    evidence_json,
                    norm_pm,
                    norm_ds,
                    snapshot_json,
                ),
            )
            conn.execute(
                """
                INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
                VALUES (?, 'AI_AGENT', 'Autonomous Support Agent', 'TICKET_CREATED', ?)
                """,
                (
                    ticket_id,
                    json.dumps(
                        {
                            "order_id": normalized_order,
                            "refund_amount": float(refund_amount),
                            "risk": risk,
                            "evidence_count": len(evidence_urls or []),
                        }
                    ),
                ),
            )
            conn.commit()

    ticket = get_ticket_by_id(ticket_id)
    assert ticket is not None
    return ticket


SOFT_LOCK_TTL_MINUTES = 15


def _release_expired_locks(conn: sqlite3.Connection) -> int:
    """Atomically release any PENDING soft-locks older than SOFT_LOCK_TTL_MINUTES.

    Only records a TICKET_LOCK_EXPIRED audit event when rowcount == 1 so concurrent
    3-second dashboard polls never emit duplicate audit entries.
    """
    ttl_expr = f"-{SOFT_LOCK_TTL_MINUTES} minutes"
    stale_rows = conn.execute(
        """
        SELECT t.id, t.locked_by, s.full_name AS locked_by_name
        FROM approval_tickets t
        LEFT JOIN supervisors s ON s.id = t.locked_by
        WHERE t.status = 'PENDING'
          AND t.locked_by IS NOT NULL
          AND t.locked_at IS NOT NULL
          AND t.locked_at <= datetime('now', ?)
        """,
        (ttl_expr,),
    ).fetchall()
    if not stale_rows:
        return 0

    released = 0
    for r in stale_rows:
        cur = conn.execute(
            """
            UPDATE approval_tickets
            SET locked_by = NULL, locked_at = NULL
            WHERE id = ?
              AND status = 'PENDING'
              AND locked_by = ?
              AND locked_at <= datetime('now', ?)
            """,
            (r["id"], r["locked_by"], ttl_expr),
        )
        if cur.rowcount == 1:
            released += 1
            conn.execute(
                """
                INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
                VALUES (?, 'SYSTEM', 'Auto Lock Expiry', 'TICKET_LOCK_EXPIRED', ?)
                """,
                (
                    r["id"],
                    json.dumps(
                        {
                            "previous_locked_by": r["locked_by"],
                            "previous_locked_by_name": r["locked_by_name"],
                            "ttl_minutes": SOFT_LOCK_TTL_MINUTES,
                        }
                    ),
                ),
            )
    if released:
        conn.commit()
    return released


def get_ticket_by_id(ticket_id: str) -> dict[str, Any] | None:
    with _connect() as conn:
        _release_expired_locks(conn)
        row = conn.execute(
            """
            SELECT t.*,
                   sl.full_name AS locked_by_name,
                   sh.full_name AS handled_by_name,
                   sp.full_name AS paid_by_name
            FROM approval_tickets t
            LEFT JOIN supervisors sl ON sl.id = t.locked_by
            LEFT JOIN supervisors sh ON sh.id = t.handled_by
            LEFT JOIN supervisors sp ON sp.id = t.paid_by
            WHERE t.id = ?
            """,
            (ticket_id,),
        ).fetchone()
    return _row_to_ticket(row) if row is not None else None


def get_ticket_counts() -> dict[str, int]:
    """Return live counts across PENDING, AWAITING_CUSTOMER, APPROVED, REJECTED, ALL, and AWAITING_REPLIED."""
    counts = {
        "PENDING": 0,
        "AWAITING_CUSTOMER": 0,
        "AWAITING_REPLIED": 0,
        "APPROVED": 0,
        "REJECTED": 0,
        "ALL": 0,
    }
    with _connect() as conn:
        rows = conn.execute(
            "SELECT status, COUNT(*) AS c FROM approval_tickets GROUP BY status"
        ).fetchall()
        replied_row = conn.execute(
            """
            SELECT COUNT(*) AS c
            FROM approval_tickets
            WHERE status = 'AWAITING_CUSTOMER'
              AND COALESCE(TRIM(info_request_message), '') = ''
            """
        ).fetchone()
    total = 0
    for r in rows:
        st = str(r["status"] or "").upper()
        c = int(r["c"] or 0)
        total += c
        if st in counts:
            counts[st] = c
    counts["AWAITING_REPLIED"] = int(replied_row["c"] or 0) if replied_row else 0
    counts["ALL"] = total
    return counts


def list_tickets(
    status: str | None = None,
    payment_method: str | None = None,
) -> list[dict[str, Any]]:
    query = """
        SELECT t.*,
               sl.full_name AS locked_by_name,
               sh.full_name AS handled_by_name,
               sp.full_name AS paid_by_name
        FROM approval_tickets t
        LEFT JOIN supervisors sl ON sl.id = t.locked_by
        LEFT JOIN supervisors sh ON sh.id = t.handled_by
        LEFT JOIN supervisors sp ON sp.id = t.paid_by
    """
    conditions: list[str] = []
    params: list[Any] = []
    if status and status.upper() in ("PENDING", "AWAITING_CUSTOMER", "APPROVED", "REJECTED"):
        conditions.append("t.status = ?")
        params.append(status.upper())
    if payment_method and payment_method.upper() in ("CARD", "COD", "B2B_BANK"):
        conditions.append("t.payment_method = ?")
        params.append(payment_method.upper())
    if conditions:
        query += " WHERE " + " AND ".join(conditions)
    query += (
        " ORDER BY CASE WHEN t.status = 'PENDING' THEN 0 "
        "WHEN t.status = 'AWAITING_CUSTOMER' THEN 1 "
        "WHEN t.status = 'APPROVED' AND t.payout_status = 'AWAITING_PAYOUT' THEN 2 "
        "ELSE 3 END, t.created_at DESC"
    )

    with _connect() as conn:
        _release_expired_locks(conn)
        rows = conn.execute(query, tuple(params)).fetchall()
    return [_row_to_ticket(r) for r in rows]


def claim_ticket(ticket_id: str, supervisor: dict[str, Any]) -> tuple[dict[str, Any] | None, str | None]:
    """Atomically soft-lock a PENDING ticket so another supervisor cannot steal the review lock."""
    ttl_expr = f"-{SOFT_LOCK_TTL_MINUTES} minutes"
    with _connect() as conn:
        _release_expired_locks(conn)
        row = conn.execute(
            "SELECT status, locked_by FROM approval_tickets WHERE id = ?",
            (ticket_id,),
        ).fetchone()
        if row is None:
            return None, "NOT_FOUND"
        if row["status"] != "PENDING":
            return get_ticket_by_id(ticket_id), "ALREADY_HANDLED"

        cur = conn.execute(
            """
            UPDATE approval_tickets
            SET locked_by = ?, locked_at = CURRENT_TIMESTAMP
            WHERE id = ?
              AND status = 'PENDING'
              AND (locked_by IS NULL OR locked_by = ? OR locked_at <= datetime('now', ?))
            """,
            (supervisor["id"], ticket_id, supervisor["id"], ttl_expr),
        )
        if cur.rowcount == 0:
            conn.rollback()
            return get_ticket_by_id(ticket_id), "LOCKED_BY_OTHER"

        conn.execute(
            """
            INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
            VALUES (?, ?, ?, 'TICKET_LOCKED', ?)
            """,
            (
                ticket_id,
                supervisor["id"],
                supervisor["full_name"],
                json.dumps({"role": supervisor["role"]}),
            ),
        )
        conn.commit()
    return get_ticket_by_id(ticket_id), None


def release_ticket_lock(ticket_id: str, supervisor: dict[str, Any]) -> tuple[dict[str, Any] | None, str | None]:
    """Release a soft-lock held by the current supervisor (or by an ADMIN)."""
    with _connect() as conn:
        row = conn.execute(
            "SELECT status, locked_by FROM approval_tickets WHERE id = ?",
            (ticket_id,),
        ).fetchone()
        if row is None:
            return None, "NOT_FOUND"
        if row["status"] != "PENDING":
            return get_ticket_by_id(ticket_id), "ALREADY_HANDLED"
        if row["locked_by"] and row["locked_by"] != supervisor["id"] and supervisor["role"] != "ADMIN":
            return get_ticket_by_id(ticket_id), "LOCKED_BY_OTHER"

        conn.execute(
            """
            UPDATE approval_tickets
            SET locked_by = NULL, locked_at = NULL
            WHERE id = ? AND status = 'PENDING'
            """,
            (ticket_id,),
        )
        conn.execute(
            """
            INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
            VALUES (?, ?, ?, 'TICKET_UNLOCKED', ?)
            """,
            (
                ticket_id,
                supervisor["id"],
                supervisor["full_name"],
                json.dumps({"role": supervisor["role"]}),
            ),
        )
        conn.commit()
    return get_ticket_by_id(ticket_id), None


def decide_ticket_atomic(
    *,
    ticket_id: str,
    supervisor: dict[str, Any],
    approved: bool,
    note: str = "",
    resolution_type: str = "FULL_REFUND",
    resolution_amount: float | None = None,
    reject_reason: str = "",
) -> tuple[bool, dict[str, Any] | None]:
    """Atomically transition PENDING/AWAITING_CUSTOMER -> APPROVED/REJECTED.

    Supports Full Refund, Partial Refund, Store Credit (+10% Bonus), and Structured Reject Reasons.
    Returns (True, updated_ticket) on success, or (False, existing_ticket_or_none) on 409/404.
    """
    decision = "APPROVED" if approved else "REJECTED"
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    with _connect() as conn:
        row = conn.execute(
            "SELECT payment_method, refund_amount FROM approval_tickets WHERE id = ?",
            (ticket_id,),
        ).fetchone()
        pm = (row["payment_method"] or "CARD").upper() if row else "CARD"
        amt = float(row["refund_amount"] or 0.0) if row else 0.0

        norm_res_type = ""
        final_res_amount = 0.0
        clean_reject_reason = ""
        if not approved:
            next_payout_status = "NOT_APPLICABLE"
            clean_reject_reason = (reject_reason or note or "Declined by supervisor").strip()
        elif amt <= 0:
            next_payout_status = "NOT_APPLICABLE"
            norm_res_type = "GDPR_ERASED"
            final_res_amount = 0.0
        else:
            norm_res_type = (resolution_type or "FULL_REFUND").strip().upper()
            if norm_res_type == "STORE_CREDIT_BONUS":
                final_res_amount = round(amt * 1.10, 2)
                next_payout_status = "STORE_CREDIT_ISSUED"
            elif norm_res_type == "PARTIAL_REFUND":
                final_res_amount = round(float(resolution_amount if resolution_amount is not None else amt), 2)
                next_payout_status = "AUTO_REFUNDED" if pm == "CARD" else "AWAITING_PAYOUT"
            else:
                norm_res_type = "FULL_REFUND"
                final_res_amount = round(amt, 2)
                next_payout_status = "AUTO_REFUNDED" if pm == "CARD" else "AWAITING_PAYOUT"

        cur = conn.execute(
            """
            UPDATE approval_tickets
            SET status = ?,
                payout_status = ?,
                resolution_type = ?,
                resolution_amount = ?,
                reject_reason = ?,
                handled_by = ?,
                handled_at = ?,
                supervisor_note = ?,
                locked_by = NULL,
                locked_at = NULL
            WHERE id = ? AND status IN ('PENDING', 'AWAITING_CUSTOMER')
            """,
            (
                decision,
                next_payout_status,
                norm_res_type,
                final_res_amount,
                clean_reject_reason,
                supervisor["id"],
                now_iso,
                note.strip(),
                ticket_id,
            ),
        )
        if cur.rowcount == 0:
            conn.rollback()
            return False, get_ticket_by_id(ticket_id)

        conn.execute(
            """
            INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                ticket_id,
                supervisor["id"],
                supervisor["full_name"],
                decision,
                json.dumps(
                    {
                        "role": supervisor["role"],
                        "resolution_type": norm_res_type,
                        "resolution_amount": final_res_amount,
                        "reject_reason": clean_reject_reason,
                        "note": note.strip(),
                    }
                ),
            ),
        )
        conn.commit()

    return True, get_ticket_by_id(ticket_id)


def request_more_info_atomic(
    *,
    ticket_id: str,
    supervisor: dict[str, Any],
    message: str,
) -> tuple[dict[str, Any] | None, str | None]:
    """Transition PENDING -> AWAITING_CUSTOMER and log INFO_REQUESTED in the immutable audit trail."""
    clean_msg = message.strip()
    if not clean_msg:
        return None, "EMPTY_MESSAGE"
    with _connect() as conn:
        row = conn.execute(
            "SELECT status FROM approval_tickets WHERE id = ?",
            (ticket_id,),
        ).fetchone()
        if row is None:
            return None, "NOT_FOUND"
        if row["status"] not in ("PENDING", "AWAITING_CUSTOMER"):
            return get_ticket_by_id(ticket_id), "ALREADY_HANDLED"

        conn.execute(
            """
            UPDATE approval_tickets
            SET status = 'AWAITING_CUSTOMER',
                info_request_message = ?,
                locked_by = NULL,
                locked_at = NULL
            WHERE id = ? AND status IN ('PENDING', 'AWAITING_CUSTOMER')
            """,
            (clean_msg, ticket_id),
        )
        conn.execute(
            """
            INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
            VALUES (?, ?, ?, 'INFO_REQUESTED', ?)
            """,
            (
                ticket_id,
                supervisor["id"],
                supervisor["full_name"],
                json.dumps({"role": supervisor["role"], "message": clean_msg}),
            ),
        )
        conn.commit()
    return get_ticket_by_id(ticket_id), None


def submit_customer_info_reply(
    *,
    ticket_id: str,
    message: str = "",
    evidence_urls: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, Any] | None, str | None]:
    """Allow a customer to reply to an AWAITING_CUSTOMER request.

    Keeps the ticket inside AWAITING_CUSTOMER (AWAITING INFO tab) with info_request_message=''
    so supervisors immediately see the follow-up reply & new proof inside the AWAITING INFO tab.
    """
    with _connect() as conn:
        row = conn.execute(
            "SELECT status, evidence_urls, reason FROM approval_tickets WHERE id = ?",
            (ticket_id,),
        ).fetchone()
        if row is None:
            return None, "NOT_FOUND"
        if str(row["status"] or "") != "AWAITING_CUSTOMER":
            return get_ticket_by_id(ticket_id), "NOT_AWAITING_CUSTOMER"

        try:
            existing_ev = json.loads(row["evidence_urls"] or "[]")
            if not isinstance(existing_ev, list):
                existing_ev = []
        except Exception:
            existing_ev = []
        if evidence_urls:
            existing_ev.extend(evidence_urls)

        clean_msg = message.strip()
        updated_reason = row["reason"] or ""
        if clean_msg:
            updated_reason = f"{updated_reason} | Customer follow-up: {clean_msg}"

        conn.execute(
            """
            UPDATE approval_tickets
            SET status = 'AWAITING_CUSTOMER',
                evidence_urls = ?,
                reason = ?,
                info_request_message = '',
                locked_by = NULL,
                locked_at = NULL
            WHERE id = ? AND status = 'AWAITING_CUSTOMER'
            """,
            (json.dumps(existing_ev), updated_reason, ticket_id),
        )
        conn.execute(
            """
            INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
            VALUES (?, 'CUSTOMER', 'Storefront Customer', 'CUSTOMER_INFO_PROVIDED', ?)
            """,
            (
                ticket_id,
                json.dumps({"message": clean_msg, "added_evidence": len(evidence_urls or [])}),
            ),
        )
        conn.commit()
    return get_ticket_by_id(ticket_id), None


def get_latest_ticket_for_thread(thread_id: str) -> dict[str, Any] | None:
    """Return the most recent approval ticket for a given customer chat thread_id."""
    with _connect() as conn:
        row = conn.execute(
            """
            SELECT t.*,
                   sl.full_name AS locked_by_name,
                   sh.full_name AS handled_by_name,
                   sp.full_name AS paid_by_name
            FROM approval_tickets t
            LEFT JOIN supervisors sl ON sl.id = t.locked_by
            LEFT JOIN supervisors sh ON sh.id = t.handled_by
            LEFT JOIN supervisors sp ON sp.id = t.paid_by
            WHERE t.thread_id = ?
            ORDER BY t.created_at DESC
            LIMIT 1
            """,
            (thread_id,),
        ).fetchone()
    return _row_to_ticket(row) if row is not None else None


def _mask_payout_detail(method: str, raw_detail: str) -> str:
    clean_method = method.strip().upper()
    detail = raw_detail.strip()
    if clean_method == "STORE_CREDIT":
        if "@" in detail:
            local, domain = detail.split("@", 1)
            masked_local = f"{local[:2]}***" if len(local) > 2 else "***"
            return f"Shopify Admin API · Store Credit ({masked_local}@{domain})"
        return "Shopify Admin API · Instant Store Credit"
    if clean_method == "PAYPAL":
        if "@" in detail:
            local, domain = detail.split("@", 1)
            masked_local = f"{local[:2]}***" if len(local) > 2 else "***"
            return f"PayPal Payouts API · {masked_local}@{domain} (Tokenized)"
        return (
            f"PayPal Payouts API · ****{detail[-4:]} (Tokenized)"
            if len(detail) >= 4
            else "PayPal Payouts API · Tokenized Wallet"
        )
    if clean_method == "STRIPE_PAYOUT":
        digits = "".join(ch for ch in detail if ch.isalnum())
        tail = digits[-4:] if len(digits) >= 4 else "****"
        return f"Stripe Payouts API · Bank ****{tail} (Tokenized)"
    digits = "".join(ch for ch in detail if ch.isalnum())
    tail = digits[-4:] if len(digits) >= 4 else "****"
    return f"Wise Business API · Bank ****{tail} (Tokenized)"


def save_cod_payout_preference(
    *,
    ticket_id: str,
    payout_method: str,
    account_detail: str = "",
) -> tuple[dict[str, Any] | None, str | None]:
    """Persist masked COD refund payout preference directly (bypasses LLM completely)."""
    masked = _mask_payout_detail(payout_method, account_detail)
    with _connect() as conn:
        row = conn.execute(
            "SELECT status, payment_method, payout_status FROM approval_tickets WHERE id = ?",
            (ticket_id,),
        ).fetchone()
        if row is None:
            return None, "NOT_FOUND"
        if row["status"] != "APPROVED":
            return None, "NOT_APPROVED"
        if (row["payment_method"] or "CARD").upper() not in ("COD", "B2B_BANK"):
            return None, "NOT_MANUAL_PAYOUT"
        if (row["payout_status"] or "").upper() == "PAID":
            return None, "ALREADY_PAID"

        conn.execute(
            "UPDATE approval_tickets SET payout_preference = ? WHERE id = ?",
            (masked, ticket_id),
        )
        conn.execute(
            """
            INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
            VALUES (?, 'CUSTOMER', 'Storefront Customer', 'COD_PAYOUT_SUBMITTED', ?)
            """,
            (ticket_id, json.dumps({"payout_preference": masked})),
        )
        conn.commit()
    return get_ticket_by_id(ticket_id), None


def get_approved_cod_ticket_for_thread(thread_id: str) -> dict[str, Any] | None:
    """Return latest APPROVED COD or B2B_BANK ticket awaiting customer payout rail confirmation."""
    with _connect() as conn:
        row = conn.execute(
            """
            SELECT t.*,
                   sl.full_name AS locked_by_name,
                   sh.full_name AS handled_by_name,
                   sp.full_name AS paid_by_name
            FROM approval_tickets t
            LEFT JOIN supervisors sl ON sl.id = t.locked_by
            LEFT JOIN supervisors sh ON sh.id = t.handled_by
            LEFT JOIN supervisors sp ON sp.id = t.paid_by
            WHERE t.thread_id = ?
              AND t.status = 'APPROVED'
              AND t.refund_amount > 0
              AND t.payment_method IN ('COD', 'B2B_BANK')
              AND COALESCE(t.payout_status, '') = 'AWAITING_PAYOUT'
            ORDER BY t.created_at DESC
            LIMIT 1
            """,
            (thread_id,),
        ).fetchone()
    return _row_to_ticket(row) if row is not None else None


def mark_ticket_paid_atomic(
    *,
    ticket_id: str,
    supervisor: dict[str, Any],
    payout_reference: str,
) -> tuple[bool, dict[str, Any] | None]:
    """Atomically settle an APPROVED manual payout (COD / B2B_BANK) with bank/tx proof."""
    ref = payout_reference.strip()
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    with _connect() as conn:
        cur = conn.execute(
            """
            UPDATE approval_tickets
            SET payout_status = 'PAID',
                payout_reference = ?,
                paid_by = ?,
                paid_at = ?
            WHERE id = ? AND status = 'APPROVED' AND payout_status IN ('AWAITING_PAYOUT', 'PENDING', '')
            """,
            (ref, supervisor["id"], now_iso, ticket_id),
        )
        if cur.rowcount == 0:
            conn.rollback()
            return False, get_ticket_by_id(ticket_id)

        conn.execute(
            """
            INSERT INTO audit_logs (ticket_id, actor_id, actor_name, action, metadata)
            VALUES (?, ?, ?, 'PAYOUT_SETTLED', ?)
            """,
            (
                ticket_id,
                supervisor["id"],
                supervisor["full_name"],
                json.dumps({"payout_reference": ref, "role": supervisor["role"]}),
            ),
        )
        conn.commit()
    return True, get_ticket_by_id(ticket_id)


def list_supervisor_audit_logs(
    *,
    limit: int = 60,
    actor_id: str | None = None,
) -> list[dict[str, Any]]:
    query = "SELECT * FROM audit_logs"
    params: list[Any] = []
    if actor_id:
        query += " WHERE actor_id = ?"
        params.append(actor_id)
    query += " ORDER BY id DESC LIMIT ?"
    params.append(max(1, min(limit, 200)))

    with _connect() as conn:
        rows = conn.execute(query, tuple(params)).fetchall()

    results: list[dict[str, Any]] = []
    for r in rows:
        try:
            meta = json.loads(r["metadata"] or "{}")
        except Exception:
            meta = {}
        results.append(
            {
                "id": r["id"],
                "ticket_id": r["ticket_id"],
                "actor_id": r["actor_id"],
                "actor_name": r["actor_name"],
                "action": r["action"],
                "metadata": meta,
                "created_at": r["created_at"],
            }
        )
    return results
