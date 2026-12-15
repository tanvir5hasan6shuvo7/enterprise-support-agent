import re
import threading
from typing import Any

from app.config import settings

DEFAULT_DOCUMENTS: list[dict[str, str]] = [
    {
        "id": "policy-refund-01",
        "source": "Refund & Return Policy (Sec 2.1)",
        "category": "refund",
        "text": (
            "Customers can request a full refund within 14 calendar days of delivery if the product is "
            "unused and in original packaging. Digital subscriptions are refundable within 7 days if "
            "less than 10% quota is used. Refunds exceeding $500 require mandatory supervisor/admin approval."
        ),
    },
    {
        "id": "policy-refund-02",
        "source": "Refund Processing Timeline (Sec 2.4)",
        "category": "refund",
        "text": (
            "Approved refunds are returned to the original payment method within 5 to 7 business days. "
            "International card refunds may take up to 10 business days depending on the issuing bank."
        ),
    },
    {
        "id": "policy-account-01",
        "source": "Account Privacy & Deletion Policy (Sec 5.2)",
        "category": "account",
        "text": (
            "Permanent account deletion erases personal profile records, API tokens, and billing history "
            "within 30 days in compliance with GDPR. Because account deletion is irreversible, every "
            "deletion request must pass human administrator verification before execution."
        ),
    },
    {
        "id": "policy-shipping-01",
        "source": "Shipping & Fulfillment Guide (Sec 1.3)",
        "category": "shipping",
        "text": (
            "Standard domestic shipping takes 3 to 5 business days. Express courier shipping takes "
            "1 to 2 business days. Real-time tracking links are automatically emailed once the "
            "warehouse scans the parcel."
        ),
    },
    {
        "id": "policy-billing-01",
        "source": "Billing & Tax Invoices (Sec 4.1)",
        "category": "billing",
        "text": (
            "Customers can download itemized VAT/GST invoices anytime from Dashboard > Billing > "
            "Invoice History. Company tax IDs added before the billing cycle end will automatically "
            "appear on subsequent invoices."
        ),
    },
    {
        "id": "policy-security-01",
        "source": "Security & Two-Factor Auth (Sec 6.1)",
        "category": "security",
        "text": (
            "Workspace owners can enforce TOTP Two-Factor Authentication (2FA) and SSO SAML 2.0 across "
            "all team seats. Lost 2FA recovery requires identity verification via registered backup email."
        ),
    },
]


def _tokenize(text: str) -> list[str]:
    return re.findall(r"\w+", text.lower())


class HybridRAGRetriever:
    def __init__(self) -> None:
        import chromadb
        from chromadb.utils import embedding_functions
        from sentence_transformers import CrossEncoder

        self._client = chromadb.PersistentClient(path=settings.chroma_dir)
        self._embed_fn = embedding_functions.SentenceTransformerEmbeddingFunction(
            model_name=settings.embedding_model
        )
        self._collection = self._client.get_or_create_collection(
            name="enterprise_support_kb",
            embedding_function=self._embed_fn,
            metadata={"hnsw:space": "cosine"},
        )
        self._reranker = CrossEncoder(settings.reranker_model)
        self._index_lock = threading.Lock()
        self._ids: list[str] = []
        self._doc_map: dict[str, dict[str, Any]] = {}
        self._bm25: Any = None
        self._seed_if_empty()
        self._rebuild_bm25_index()

    def _seed_if_empty(self) -> None:
        if self._collection.count() == 0:
            self.ingest_documents(DEFAULT_DOCUMENTS)
        else:
            # Repair legacy seed document if it was missing the $500 threshold
            existing = self._collection.get(ids=["policy-refund-01"], include=["documents"])
            docs = existing.get("documents") or []
            if docs and "Refunds exceeding  require" in docs[0]:
                self.ingest_documents([DEFAULT_DOCUMENTS[0]])

    def _rebuild_bm25_index(self) -> None:
        from rank_bm25 import BM25Okapi

        all_records = self._collection.get(include=["documents", "metadatas"])
        ids: list[str] = all_records.get("ids") or []
        documents: list[str] = all_records.get("documents") or []
        metadatas: list[dict[str, Any]] = all_records.get("metadatas") or []

        doc_map: dict[str, dict[str, Any]] = {}
        for doc_id, text, meta in zip(ids, documents, metadatas):
            doc_map[doc_id] = {
                "id": doc_id,
                "text": text,
                "source": (meta or {}).get("source", doc_id),
                "category": (meta or {}).get("category", "general"),
            }

        tokenized_corpus = [_tokenize(d) for d in documents]
        bm25 = BM25Okapi(tokenized_corpus) if tokenized_corpus else None

        with self._index_lock:
            self._ids = ids
            self._doc_map = doc_map
            self._bm25 = bm25

    def ingest_documents(self, docs: list[dict[str, str]]) -> int:
        if not docs:
            return 0
        self._collection.upsert(
            ids=[d["id"] for d in docs],
            documents=[d["text"] for d in docs],
            metadatas=[
                {
                    "source": d.get("source", d["id"]),
                    "category": d.get("category", "general"),
                }
                for d in docs
            ],
        )
        self._rebuild_bm25_index()
        return len(docs)

    def search_and_rerank(self, query: str, top_k: int = 3) -> list[dict[str, Any]]:
        with self._index_lock:
            ids = list(self._ids)
            doc_map = dict(self._doc_map)
            bm25 = self._bm25

        if not ids or bm25 is None:
            return []

        # 1. Dense Vector Search (ChromaDB)
        n_results = min(6, len(ids))
        vec_res = self._collection.query(query_texts=[query], n_results=n_results)
        vec_ids = (vec_res.get("ids") or [[]])[0]

        # 2. Sparse Keyword Search (cached BM25 index)
        bm25_scores = bm25.get_scores(_tokenize(query))
        bm25_ranked_indices = sorted(
            range(len(ids)), key=lambda i: bm25_scores[i], reverse=True
        )[:n_results]
        bm25_ids = [ids[i] for i in bm25_ranked_indices if bm25_scores[i] > 0]

        # 3. Reciprocal Rank Fusion (RRF)
        rrf_k = 60
        rrf_scores: dict[str, float] = {}
        for rank, doc_id in enumerate(vec_ids):
            rrf_scores[doc_id] = rrf_scores.get(doc_id, 0.0) + 1.0 / (rrf_k + rank + 1)
        for rank, doc_id in enumerate(bm25_ids):
            rrf_scores[doc_id] = rrf_scores.get(doc_id, 0.0) + 1.0 / (rrf_k + rank + 1)

        candidate_ids = sorted(
            rrf_scores.keys(), key=lambda did: rrf_scores[did], reverse=True
        )[:6]
        candidates = [dict(doc_map[did]) for did in candidate_ids if did in doc_map]

        if not candidates:
            return []

        # 4. Cross-Encoder Reranking
        pairs = [(query, c["text"]) for c in candidates]
        ce_scores = self._reranker.predict(pairs)

        for cand, score in zip(candidates, ce_scores):
            cand["rerank_score"] = round(float(score), 4)
            cand["rrf_score"] = round(rrf_scores[cand["id"]], 4)

        reranked = sorted(candidates, key=lambda c: c["rerank_score"], reverse=True)
        return reranked[:top_k]


_retriever_instance: HybridRAGRetriever | None = None


def get_hybrid_retriever() -> HybridRAGRetriever:
    global _retriever_instance
    if _retriever_instance is None:
        _retriever_instance = HybridRAGRetriever()
    return _retriever_instance
