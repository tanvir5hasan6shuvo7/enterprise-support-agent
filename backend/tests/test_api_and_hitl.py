import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.graph import nodes
from app.graph.workflow import build_support_graph, get_checkpointer
from app.hitl.queue_store import get_hitl_queue_store
from app.main import create_app
from app.routers import chat as chat_router
from app.routers import kb as kb_router
from app.services.refunds import is_already_refunded, mark_refund_processed
from tests.conftest import FakeRetriever


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch):
    fake_retriever = FakeRetriever()
    monkeypatch.setattr(nodes, "get_hybrid_retriever", lambda: fake_retriever)
    monkeypatch.setattr(kb_router, "get_hybrid_retriever", lambda: fake_retriever)
    monkeypatch.setattr(
        nodes,
        "_call_groq_with_fallback",
        lambda prompt: "Customers can request a full refund within 14 calendar days. Refunds over $500 need supervisor approval.",
    )

    n8n_calls: list[tuple[str, dict]] = []

    def fake_notify(event_type: str, data: dict):
        n8n_calls.append((event_type, data))
        return {"dispatched": True, "status_code": 200}

    monkeypatch.setattr(chat_router, "notify_n8n", fake_notify)

    app = create_app(enable_lifespan=False)
    checkpointer = get_checkpointer()
    app.state.graph = build_support_graph(checkpointer)
    app.state.fake_retriever = fake_retriever
    app.state.n8n_calls = n8n_calls
    return TestClient(app)


def test_admin_endpoints_fail_closed_by_default(client: TestClient):
    assert client.get("/api/hitl/pending").status_code == 503
    assert client.get("/api/audit-log").status_code == 503
    assert client.post("/api/hitl/resume", json={"thread_id": "t1", "approved": True}).status_code == 503
    assert client.post(
        "/api/kb/ingest",
        json={"documents": [{"id": "d1", "source": "S1", "text": "Some valid policy text"}]},
    ).status_code == 503


def test_admin_token_enforced(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "admin_api_token", "super-secret-token")

    assert client.get("/api/hitl/pending").status_code == 401
    assert client.get("/api/hitl/pending", headers={"X-Admin-Token": "wrong"}).status_code == 401
    res = client.get("/api/hitl/pending", headers={"X-Admin-Token": "super-secret-token"})
    assert res.status_code == 200
    assert res.json() == {"count": 0, "items": []}


def test_policy_query_caches_second_request(client: TestClient):
    r1 = client.post(
        "/api/chat",
        json={"thread_id": "t-cache-1", "message": "What is your refund policy?"},
        headers={"X-Client-ID": "c1"},
    )
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["status"] == "completed"
    assert b1["cached"] is False
    assert b1["api_calls_used"] == 1
    assert "$500" in b1["response"]

    r2 = client.post(
        "/api/chat",
        json={"thread_id": "t-cache-2", "message": "what is your refund policy?"},
        headers={"X-Client-ID": "c1"},
    )
    assert r2.status_code == 200
    b2 = r2.json()
    assert b2["cached"] is True
    # Cached response does not consume additional demo quota
    assert b2["api_calls_used"] == 1


def test_hitl_refund_interrupt_resume_and_duplicate_block(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(settings, "admin_api_token", "admin-123")
    admin_hdr = {"X-Admin-Token": "admin-123"}

    # 1. Refund without order ID is rejected BEFORE pausing for HITL
    missing = client.post(
        "/api/chat",
        json={"thread_id": "t-no-id", "message": "I want a refund for $500 right now"},
        headers={"X-Client-ID": "c2"},
    )
    assert missing.status_code == 200
    assert missing.json()["status"] == "completed"
    assert "order number" in missing.json()["response"].lower()

    # 2. Valid refund triggers HITL pause and dispatches n8n webhook
    paused = client.post(
        "/api/chat",
        json={"thread_id": "t-ref-7741", "message": "I want a refund for order #7741"},
        headers={"X-Client-ID": "c2"},
    )
    assert paused.status_code == 200
    pb = paused.json()
    assert pb["status"] == "pending_approval"
    assert pb["interrupt_payload"]["action_type"] == "refund"
    assert pb["automation"]["dispatched"] is True
    assert client.app.state.n8n_calls[-1][0] == "hitl.pending_approval"

    pending_list = client.get("/api/hitl/pending", headers=admin_hdr).json()
    assert pending_list["count"] == 1
    assert pending_list["items"][0]["thread_id"] == "t-ref-7741"

    # Public read-only status endpoint shows pending_approval while locked
    st_pending = client.get("/api/chat/status/t-ref-7741").json()
    assert st_pending["status"] == "pending_approval"

    # 3. Supervisor approves with a reviewer note
    resumed = client.post(
        "/api/hitl/resume",
        json={
            "thread_id": "t-ref-7741",
            "approved": True,
            "reviewer_note": "Checked invoice #7741",
        },
        headers={**admin_hdr, "X-Client-ID": "c2"},
    )
    assert resumed.status_code == 200
    rb = resumed.json()
    assert rb["status"] == "completed"
    assert "[Admin Approved]" in rb["response"]
    assert is_already_refunded("7741") is True
    assert client.app.state.n8n_calls[-1][0] == "hitl.resolved"

    # Customer's locked tab now sees completed + final response via /api/chat/status
    st_done = client.get("/api/chat/status/t-ref-7741").json()
    assert st_done["status"] == "completed"
    assert "[Admin Approved]" in st_done["response"]

    # Reviewer note was persisted to hitl_queue
    stored = get_hitl_queue_store().get_item("t-ref-7741")
    assert stored is not None
    assert stored["status"] == "approved"
    assert stored["reviewer_note"] == "Checked invoice #7741"

    # 4. Duplicate refund for #7741 is blocked BEFORE HITL pause and never served from cache
    dup = client.post(
        "/api/chat",
        json={"thread_id": "t-ref-7741-dup", "message": "I want a refund for order #7741"},
        headers={"X-Client-ID": "c2"},
    )
    assert dup.status_code == 200
    db = dup.json()
    assert db["status"] == "completed"
    assert db["cached"] is False
    assert "already been refunded" in db["response"].lower()

    # 5. Next-order-id advances past 7741
    nxt = client.get("/api/next-order-id").json()
    assert nxt["next_order_id"] == 7742
    assert 7741 in nxt["used_orders"]


def test_hitl_rejection_does_not_mark_refund_processed(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(settings, "demo_mode", True)

    paused = client.post(
        "/api/chat",
        json={"thread_id": "t-rej-8820", "message": "Process a refund for order #8820"},
        headers={"X-Client-ID": "c3"},
    )
    assert paused.json()["status"] == "pending_approval"

    rejected = client.post(
        "/api/hitl/resume",
        json={"thread_id": "t-rej-8820", "approved": False, "reviewer_note": "Past 14-day window"},
        headers={"X-Client-ID": "c3"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"
    assert "could not be approved" in rejected.json()["response"].lower()
    assert is_already_refunded("8820") is False


def test_atomic_race_condition_after_approval(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(settings, "demo_mode", True)

    paused = client.post(
        "/api/chat",
        json={"thread_id": "t-race-9001", "message": "Process a refund for order #9001"},
        headers={"X-Client-ID": "c4"},
    )
    assert paused.json()["status"] == "pending_approval"

    # Simulate another worker completing the refund before this supervisor clicks approve
    assert mark_refund_processed("9001") is True

    resumed = client.post(
        "/api/hitl/resume",
        json={"thread_id": "t-race-9001", "approved": True, "reviewer_note": "Late approval"},
        headers={"X-Client-ID": "c4"},
    )
    assert resumed.status_code == 200
    assert "already been refunded" in resumed.json()["response"].lower()


def test_health_and_eval_report_and_kb_ingest(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(settings, "admin_api_token", "tok")

    health = client.get("/health").json()
    assert health["status"] == "ok"
    assert health["hitl_queue"] == "sqlite_wal"
    assert health["admin_auth"] == "token"

    ingest = client.post(
        "/api/kb/ingest",
        json={
            "documents": [
                {
                    "id": "policy-warranty-01",
                    "source": "Hardware Warranty (Sec 3.1)",
                    "category": "warranty",
                    "text": "Enterprise hardware carries a 24-month replacement warranty.",
                }
            ]
        },
        headers={"X-Admin-Token": "tok"},
    )
    assert ingest.status_code == 200
    assert ingest.json() == {"status": "ingested", "count": 1}

    report = client.get("/api/eval-report")
    assert report.status_code == 200
    body = report.json()
    assert "total_cases" in body
    assert "live_total" in body


def test_think_tag_stripper_and_sse_streaming(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    stripper = nodes.ThinkTagStripper()
    parts = ["<thi", "nk>hidden ", "reasoning</th", "ink>Hello ", "world!"]
    visible = "".join(stripper.feed(p) for p in parts) + stripper.flush()
    assert visible == "Hello world!"

    monkeypatch.setattr(
        chat_router,
        "stream_groq_with_fallback",
        lambda prompt: iter(["Full refund ", "within 14 ", "calendar days."]),
    )
    res = client.post(
        "/api/chat/stream",
        json={"thread_id": "t-stream-1", "message": "What is your refund policy?"},
        headers={"X-Client-ID": "c-stream", "X-Request-ID": "req-stream-99"},
    )
    assert res.status_code == 200
    assert res.headers.get("x-request-id") == "req-stream-99"
    text = res.text
    assert "event: meta" in text
    assert "event: token" in text
    assert "event: done" in text
    assert "Full refund within 14 calendar days." in text
