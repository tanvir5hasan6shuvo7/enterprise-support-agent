from pathlib import Path
from typing import Any

import pytest

from app.config import settings
from app.hitl.queue_store import reset_hitl_queue_store
from app.services.cache import clear_cache


class FakeRetriever:
    def __init__(self, docs: list[dict[str, Any]] | None = None) -> None:
        self.docs = docs or [
            {
                "id": "policy-refund-01",
                "source": "Refund & Return Policy (Sec 2.1)",
                "category": "refund",
                "text": "Customers can request a full refund within 14 calendar days. Refunds exceeding $500 require supervisor approval.",
                "rerank_score": 4.2,
                "rrf_score": 0.032,
            }
        ]
        self.ingested: list[dict[str, Any]] = []

    def search_and_rerank(self, query: str, top_k: int = 3) -> list[dict[str, Any]]:
        return self.docs[:top_k]

    def ingest_documents(self, docs: list[dict[str, Any]]) -> int:
        self.ingested.extend(docs)
        return len(docs)


@pytest.fixture(autouse=True)
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Isolate every test to a fresh SQLite data_dir, empty cache, and default settings."""
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    monkeypatch.setattr(settings, "sqlite_checkpoint_path", str(tmp_path / "checkpoints.sqlite"))
    monkeypatch.setattr(settings, "chroma_persist_dir", str(tmp_path / "chroma_db"))
    monkeypatch.setattr(settings, "admin_api_token", "")
    monkeypatch.setattr(settings, "demo_mode", False)
    monkeypatch.setattr(settings, "max_project_calls", 5)
    monkeypatch.setattr(settings, "n8n_webhook_url", "")
    clear_cache()
    reset_hitl_queue_store()
    yield
    clear_cache()
    reset_hitl_queue_store()
