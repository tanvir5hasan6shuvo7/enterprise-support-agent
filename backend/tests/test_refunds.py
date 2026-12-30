from app.db import connect
from app.rag.hybrid_retriever import DEFAULT_DOCUMENTS
from app.services.refunds import (
    all_order_ids,
    extract_all_order_ids,
    extract_order_id,
    is_already_refunded,
    mark_refund_processed,
)


def test_extract_all_order_ids_supports_multi_order_requests():
    msg = "Please refund my orders #9201, #9202, and order 9203 for $500 total."
    assert extract_all_order_ids(msg) == ["9201", "9202", "9203"]


def test_default_refund_policy_includes_dollar_threshold():
    refund_doc = next(d for d in DEFAULT_DOCUMENTS if d["id"] == "policy-refund-01")
    assert "$500" in refund_doc["text"]
    assert "exceeding  require" not in refund_doc["text"]


def test_extract_order_id_handles_valid_and_rejects_dollar_amounts():
    assert extract_order_id("I want a refund for order #7741") == "7741"
    assert extract_order_id("Please refund order 8820 right now") == "8820"
    assert extract_order_id("Refund order id: 9012") == "9012"
    assert extract_order_id("Refund #4510 please") == "4510"
    assert extract_order_id("Please refund for ORD-7741") == "7741"
    assert extract_order_id("I want a refund for order ORD-7845") == "7845"
    assert extract_order_id("Refund ORD 8890 please") == "8890"
    assert extract_order_id("Refund ord9912") == "9912"
    # Bare dollar amount or missing number must NOT be misread as an order ID
    assert extract_order_id("Please refund $500 immediately") is None
    assert extract_order_id("Issue a refund for order # without any number") is None
    assert extract_order_id("I want a refund please") is None


def test_atomic_refund_idempotency_and_missing_order_rejected():
    assert mark_refund_processed(None) is False
    assert mark_refund_processed("") is False

    assert is_already_refunded("7741") is False
    assert mark_refund_processed("7741") is True
    assert is_already_refunded("7741") is True
    # Second attempt for the same order ID must fail atomically
    assert mark_refund_processed("7741") is False
    assert all_order_ids() == [7741]


def test_sqlite_wal_mode_enabled(tmp_path):
    db_file = tmp_path / "wal_check.db"
    with connect(db_file) as conn:
        mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
    assert str(mode).lower() == "wal"
