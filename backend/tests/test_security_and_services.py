import json
import logging
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.automation.n8n_notifier import notify_n8n
from app.config import settings
from app.hitl.queue_store import HITLQueueStore
from app.logging_config import JsonLogFormatter, RequestIdMiddleware, request_id_ctx
from app.observability import get_metrics_summary, record_trace
from app.routers import kb as kb_router
from app.routers import observability as obs_router
from app.services.audit import list_audit_log, record_audit_event
from app.services.eval_stats import build_eval_report, record_live_eval
from app.services.quota import consume_quota, ensure_quota_available, reset_quota
from app.services.refunds import mark_refund_processed
from tests.conftest import FakeRetriever


@pytest.fixture
def service_client(monkeypatch: pytest.MonkeyPatch):
    fake_retriever = FakeRetriever()
    monkeypatch.setattr(kb_router, "get_hybrid_retriever", lambda: fake_retriever)
    app = FastAPI()
    app.add_middleware(RequestIdMiddleware)
    app.include_router(obs_router.router)
    app.include_router(kb_router.router)
    return TestClient(app)


def test_admin_auth_fail_closed_and_token_and_demo_mode(
    service_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # Default: neither ADMIN_API_TOKEN nor DEMO_MODE -> fail closed (503)
    assert service_client.get("/api/audit-log").status_code == 503
    assert service_client.get("/health").json()["admin_auth"] == "disabled"

    # Token set -> missing/wrong token gives 401, valid token gives 200
    monkeypatch.setattr(settings, "admin_api_token", "secret-xyz")
    assert service_client.get("/health").json()["admin_auth"] == "token"
    assert service_client.get("/api/audit-log").status_code == 401
    assert service_client.get("/api/audit-log", headers={"X-Admin-Token": "bad"}).status_code == 401
    assert service_client.get("/api/audit-log", headers={"X-Admin-Token": "secret-xyz"}).status_code == 200

    # KB ingest guarded by the same token
    payload = {"documents": [{"id": "d1", "source": "Policy 1", "text": "Valid policy text here."}]}
    assert service_client.post("/api/kb/ingest", json=payload).status_code == 401
    ok = service_client.post("/api/kb/ingest", json=payload, headers={"X-Admin-Token": "secret-xyz"})
    assert ok.status_code == 200
    assert ok.json() == {"status": "ingested", "count": 1}

    # Demo mode (when token is empty) allows sandbox access
    monkeypatch.setattr(settings, "admin_api_token", "")
    monkeypatch.setattr(settings, "demo_mode", True)
    assert service_client.get("/health").json()["admin_auth"] == "demo_mode"
    assert service_client.get("/api/audit-log").status_code == 200


def test_hitl_queue_store_persists_reviewer_note(tmp_path):
    store = HITLQueueStore(str(tmp_path / "hitl.sqlite"))
    store.upsert_pending("thread-1", "refund", {"order_id": "7741"})
    pending = store.list_pending()
    assert len(pending) == 1
    assert pending[0]["thread_id"] == "thread-1"

    store.mark_resolved("thread-1", approved=True, reviewer_note="Verified receipt")
    assert store.list_pending() == []
    item = store.get_item("thread-1")
    assert item is not None
    assert item["status"] == "approved"
    assert item["reviewer_note"] == "Verified receipt"


def test_quota_limit_and_reset(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "max_project_calls", 2)
    assert consume_quota("client-a") == 1
    assert consume_quota("client-a") == 2
    with pytest.raises(Exception) as exc_info:
        ensure_quota_available("client-a")
    assert getattr(exc_info.value, "status_code", None) == 429

    reset_quota("client-a")
    ensure_quota_available("client-a")


def test_audit_log_next_order_and_metrics(
    service_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(settings, "demo_mode", True)
    record_audit_event("hitl.resolved", "refund", "resolved", "Approved order #7745")
    assert mark_refund_processed("7745") is True

    logs = list_audit_log()
    assert len(logs) == 2

    nxt = service_client.get("/api/next-order-id").json()
    assert nxt["next_order_id"] == 7741
    assert 7745 in nxt["used_orders"]
    assert 7745 not in nxt["next_order_ids"]

    record_trace(endpoint="/api/chat", thread_id="t1", status="completed", latency_ms=120.5, llm_calls=1)
    record_live_eval(True, latency_ms=120.5, cached=False)
    record_live_eval(True, latency_ms=12.0, cached=True)

    metrics = service_client.get("/api/metrics").json()
    assert metrics["total_requests"] == 1
    report = build_eval_report()
    assert report["live_total"] == 2
    assert report["live_cold_p50_ms"] == 120.5
    assert report["live_warm_p50_ms"] == 12.0


def test_notify_n8n_unconfigured_is_non_blocking():
    res = notify_n8n("hitl.pending_approval", {"thread_id": "t1"})
    assert res["dispatched"] is False
    assert "not configured" in res["reason"].lower()


def test_request_id_middleware_json_logs_and_audit_correlation(
    service_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(settings, "demo_mode", True)

    # Auto-generated X-Request-ID
    r1 = service_client.get("/health")
    assert r1.status_code == 200
    assert r1.headers.get("x-request-id", "").startswith("req-")

    # Valid client-supplied X-Request-ID is echoed back
    r2 = service_client.get("/health", headers={"X-Request-ID": "trace-abc-123"})
    assert r2.headers.get("x-request-id") == "trace-abc-123"

    # Unsafe X-Request-ID is replaced with a fresh generated ID
    r3 = service_client.get("/health", headers={"X-Request-ID": "bad id; DROP TABLE"})
    assert r3.headers.get("x-request-id", "").startswith("req-")

    # Structured JSON log includes request_id from contextvar
    tok = request_id_ctx.set("req-unit-42")
    try:
        formatter = JsonLogFormatter()
        rec = logging.LogRecord("app.test", logging.INFO, __file__, 1, "hello", (), None)
        parsed = json.loads(formatter.format(rec))
        assert parsed["request_id"] == "req-unit-42"
        assert parsed["message"] == "hello"

        record_audit_event("hitl.resolved", "refund", "resolved", "Approved")
        record_trace(endpoint="/api/chat", thread_id="t9", status="completed", latency_ms=55.0)
    finally:
        request_id_ctx.reset(tok)

    logs = list_audit_log()
    assert logs[0]["data"]["request_id"] == "req-unit-42"
    metrics = get_metrics_summary()
    assert metrics["recent_traces"][0]["request_id"] == "req-unit-42"


def test_eval_rag_faithfulness_threshold_gating():
    repo_root = str(Path(__file__).resolve().parents[2])
    if repo_root not in sys.path:
        sys.path.insert(0, repo_root)
    import eval_rag

    case = {"id": "p1", "category": "policy", "expected_keywords": ["refund"]}
    body = {"status": "completed", "response": "Full refund within 14 days.", "citations": ["Sec 2.1"]}

    ok = eval_rag.evaluate_case(
        case,
        200,
        body,
        100.0,
        judge_result={"faithfulness_score": 0.95, "grounded": True, "faithfulness_reason": "Grounded"},
        faithfulness_threshold=0.7,
    )
    assert ok["passed"] is True
    assert ok["faithfulness_score"] == 0.95

    bad = eval_rag.evaluate_case(
        case,
        200,
        body,
        100.0,
        judge_result={"faithfulness_score": 0.3, "grounded": False, "faithfulness_reason": "Fabricated"},
        faithfulness_threshold=0.7,
    )
    assert bad["passed"] is False
    assert any("low_faithfulness" in r for r in bad["reasons"])

