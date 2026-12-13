import asyncio
import logging
import asyncio
import hashlib
import logging
import os
import sqlite3
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from langchain_core.messages import HumanMessage
from langgraph.types import Command
from pydantic import BaseModel, Field, field_validator
from app.automation.n8n_notifier import notify_n8n
from app.graph.workflow import build_support_graph, get_checkpointer
from app.hitl.queue_store import get_hitl_queue_store
from app.rag.hybrid_retriever import get_hybrid_retriever
from app.observability import get_metrics_summary, init_metrics_db, record_trace
CACHE_TTL_SECONDS = 86400
_RESPONSE_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_CACHE_LOCK = threading.Lock()
logger = logging.getLogger(__name__)
def _cache_key(message: str) -> str:
    normalized = " ".join(message.strip().lower().split())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()
def _is_high_risk_query(message: str) -> bool:
    m = message.lower()
    if any(w in m for w in ("policy", "what is", "how does", "explain", "tell me about")):
        return False
    return any(
        k in m
        for k in (
            "process a refund",
            "issue a refund",
            "refund for order",
            "refund order",
            "order #",
            "gdpr",
            "delete my data",
            "erase my data",
            "delete my account",
        )
    )


def _get_cached_response(message: str) -> dict[str, Any] | None:
    key = _cache_key(message)
    with _CACHE_LOCK:
        entry = _RESPONSE_CACHE.get(key)
        if not entry:
            return None
        expires_at, payload = entry
        if time.time() > expires_at:
            _RESPONSE_CACHE.pop(key, None)
            return None
        return dict(payload)
def _set_cached_response(message: str, payload: dict[str, Any]) -> None:
    key = _cache_key(message)
    with _CACHE_LOCK:
        if len(_RESPONSE_CACHE) >= 256:
            oldest_key = next(iter(_RESPONSE_CACHE))
            _RESPONSE_CACHE.pop(oldest_key, None)
        _RESPONSE_CACHE[key] = (time.time() + CACHE_TTL_SECONDS, dict(payload))
def _get_current_quota(client_key: str) -> int:
    _init_quota_db()
    with sqlite3.connect(_QUOTA_DB_PATH) as conn:
        row = conn.execute(
            "SELECT calls_used FROM client_quota WHERE client_key = ?",
            (client_key,),
        ).fetchone()
        return int(row[0]) if row else 0
MAX_LIFETIME_CALLS = int(os.getenv("MAX_PROJECT_CALLS", "5"))
_QUOTA_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "client_quota.db"
_QUOTA_LOCK = threading.Lock()
def _init_quota_db() -> None:
    _QUOTA_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(_QUOTA_DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS client_quota (
                client_key TEXT PRIMARY KEY,
                calls_used INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        conn.commit()
def _consume_client_quota(client_key: str) -> int:
    with _QUOTA_LOCK:
        _init_quota_db()
        with sqlite3.connect(_QUOTA_DB_PATH) as conn:
            row = conn.execute(
                "SELECT calls_used FROM client_quota WHERE client_key = ?",
                (client_key,),
            ).fetchone()
            current_used = int(row[0]) if row else 0
            if current_used >= MAX_LIFETIME_CALLS:
                raise HTTPException(
                    status_code=429,
                    detail=(
                        f"Demo call limit reached ({MAX_LIFETIME_CALLS}/{MAX_LIFETIME_CALLS}). "
                        "No quota reset is available for this client."
                    ),
                )
            next_used = current_used + 1
            conn.execute(
                """
                INSERT INTO client_quota (client_key, calls_used)
                VALUES (?, ?)
                ON CONFLICT(client_key) DO UPDATE SET calls_used = excluded.calls_used
                """,
                (client_key, next_used),
            )
            conn.commit()
            return next_used
def _resolve_client_key(request: Request, x_client_id: str | None) -> str:
    ip = request.client.host if request.client else "local"
    cid = (x_client_id or "").strip() or "default"
    raw = f"{ip}:{cid}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()
class ChatRequest(BaseModel):
    thread_id: str = Field(..., min_length=1, examples=["thread-101"])
    message: str = Field(..., min_length=1, examples=["What is your refund policy?"])
class HITLResumeRequest(BaseModel):
    thread_id: str = Field(..., min_length=1, examples=["thread-101"])
    approved: bool
    reviewer_note: str = ""
class KBDocumentInput(BaseModel):
    id: str = Field(..., min_length=1, examples=["policy-warranty-01"])
    source: str = Field(..., min_length=1, examples=["Hardware Warranty Policy (Sec 3.1)"])
    category: str = Field(default="general", examples=["warranty"])
    text: str = Field(..., min_length=5, examples=["All enterprise hardware includes a 24-month replacement warranty."])
class KBIngestRequest(BaseModel):
    documents: list[KBDocumentInput]
class AgentResponse(BaseModel):
    thread_id: str
    status: str
    response: str = ""
    citations: list[str] = []
    retrieved_sources: list[dict[str, Any]] = []
    interrupt_payload: dict[str, Any] | None = None
    automation: dict[str, Any] | None = None
    api_calls_used: int = 0
    cached: bool = False
    @field_validator("response", mode="before")
    @classmethod
    def _coerce_response(cls, v: Any) -> str:
        return "" if v is None else str(v)
@asynccontextmanager
async def lifespan(app: FastAPI):
    _init_quota_db()
    init_metrics_db()
    checkpointer = get_checkpointer()
    app.state.graph = build_support_graph(checkpointer)
    get_hybrid_retriever()
    get_hitl_queue_store()
    yield
app = FastAPI(
    title="Enterprise Autonomous Support Agent API",
    version="1.3.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
def _format_graph_output(
    thread_id: str,
    graph: Any,
    config: dict[str, Any],
    client_calls_used: int,
    automation_info: dict[str, Any] | None = None,
) -> AgentResponse:
    snapshot = graph.get_state(config)
    values = snapshot.values or {}
    if snapshot.tasks and snapshot.tasks[0].interrupts:
        interrupt_val = snapshot.tasks[0].interrupts[0].value
        payload_dict = interrupt_val if isinstance(interrupt_val, dict) else {"detail": interrupt_val}
        get_hitl_queue_store().upsert_pending(
            thread_id=thread_id,
            action_type=str(payload_dict.get("action_type") or values.get("action_type") or "sensitive_action"),
            payload=payload_dict.get("payload") if isinstance(payload_dict.get("payload"), dict) else payload_dict,
        )
        return AgentResponse(
            thread_id=thread_id,
            status="pending_approval",
            citations=values.get("citations", []),
            retrieved_sources=values.get("retrieved_docs", []),
            interrupt_payload=payload_dict,
            automation=automation_info,
            api_calls_used=client_calls_used,
        )
    return AgentResponse(
        thread_id=thread_id,
        status="completed",
        response=(str(values.get("final_response") or "") if isinstance(values, dict) else ""),
        citations=values.get("citations", []),
        retrieved_sources=values.get("retrieved_docs", []),
        automation=automation_info,
        api_calls_used=client_calls_used,
    )
@app.get("/health", tags=["System"])
def health_check() -> dict[str, str]:
    return {"status": "ok", "rag": "hybrid_chromadb_bm25_reranker", "hitl_queue": "sqlite"}
@app.post("/api/kb/ingest", tags=["Knowledge Base"])
def ingest_kb_documents(req: KBIngestRequest) -> dict[str, Any]:
    retriever = get_hybrid_retriever()
    count = retriever.ingest_documents([d.model_dump() for d in req.documents])
    return {"status": "ingested", "count": count}
@app.get("/api/hitl/pending", tags=["HITL Admin"])
def list_pending_hitl() -> dict[str, Any]:
    items = get_hitl_queue_store().list_pending()
    return {"count": len(items), "items": items}
@app.post("/api/chat", response_model=AgentResponse, tags=["Support Agent"])
async def chat_endpoint(
    req: ChatRequest,
    request: Request,
    x_client_id: str | None = Header(default=None, alias="X-Client-ID"),
) -> AgentResponse:
    _started_at = time.perf_counter()
    client_key = _resolve_client_key(request, x_client_id)
    cached = None if _is_high_risk_query(req.message) else _get_cached_response(req.message)
    if cached is not None:
        calls_used = _get_current_quota(client_key)
        _cached_res = AgentResponse(
            thread_id=req.thread_id,
            status="completed",
            response=str(cached.get("response") or ""),
            citations=list(cached.get("citations") or []),
            retrieved_sources=list(cached.get("retrieved_sources") or []),
            api_calls_used=calls_used,
            cached=True,
        )
        record_trace(endpoint="/api/chat", thread_id=req.thread_id, status="cached", latency_ms=(time.perf_counter() - _started_at) * 1000, cache_hit=True, llm_calls=0)
        return _cached_res
    calls_used = _consume_client_quota(client_key)
    graph = getattr(request.app.state, "graph", None)
    if graph is None:
        raise HTTPException(status_code=503, detail="Support graph not initialized.")
    config = {"configurable": {"thread_id": req.thread_id}}
    try:
        await asyncio.to_thread(
            graph.invoke,
            {
                "query": req.message,
                "thread_id": req.thread_id,
                "rewritten_query": "",
                "rewrite_count": 0,
                "hitl_decision": None,
                "final_response": "",
                "messages": [{"role": "user", "content": req.message}],
            },
            config=config,
        )
    except HTTPException:
        raise
    except Exception:
        logging.getLogger(__name__).exception("Graph execution failed in /api/chat for thread_id=%s", req.thread_id)
        raise HTTPException(
            status_code=500,
            detail="Unable to process request right now. Please try again.",
        )
    result = _format_graph_output(
        thread_id=req.thread_id,
        graph=graph,
        config=config,
        client_calls_used=calls_used,
    )
    if result.status == "completed" and result.response:
        _set_cached_response(
            req.message,
            {
                "response": result.response,
                "citations": result.citations,
                "retrieved_sources": result.retrieved_sources,
            },
        )
    record_trace(endpoint="/api/chat", thread_id=req.thread_id, status=result.status, latency_ms=(time.perf_counter() - _started_at) * 1000, cache_hit=False, interrupt_triggered=(result.status == "pending_approval"), llm_calls=1)
    return result
@app.post("/api/hitl/resume", response_model=AgentResponse, tags=["HITL Admin"])
async def resume_hitl_endpoint(
    req: HITLResumeRequest,
    request: Request,
    x_client_id: str | None = Header(default=None, alias="X-Client-ID"),
) -> AgentResponse:
    from langgraph.types import Command
    client_key = _resolve_client_key(request, x_client_id)
    calls_used = _get_current_quota(client_key)
    graph = getattr(request.app.state, "graph", None)
    if graph is None:
        raise HTTPException(status_code=503, detail="Support graph not initialized.")
    config = {"configurable": {"thread_id": req.thread_id}}
    resume_val = {"approved": req.approved, "reviewer_note": req.reviewer_note}
    try:
        await asyncio.to_thread(graph.invoke, Command(resume=resume_val), config=config)
    except HTTPException:
        raise
    except Exception as exc:
        logging.getLogger(__name__).exception("Graph resume failed")
        raise HTTPException(status_code=500, detail="Unable to resume workflow right now. Please try again.") from exc
    get_hitl_queue_store().mark_resolved(req.thread_id, approved=req.approved)
    return _format_graph_output(
        thread_id=req.thread_id,
        graph=graph,
        config=config,
        client_calls_used=calls_used,
    )
@app.get("/api/next-order-id")
async def get_next_unused_order_id():
    import sqlite3, pathlib
    used = set()
    search_roots = [pathlib.Path("/app"), pathlib.Path(__file__).resolve().parent, pathlib.Path(".")]
    seen_dbs = set()
    for base in search_roots:
        if not base.exists():
            continue
        for db in base.rglob("*.db"):
            rp = str(db.resolve())
            if rp in seen_dbs:
                continue
            seen_dbs.add(rp)
            try:
                c = sqlite3.connect(rp)
                tables = [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")]
                for t in tables:
                    cols = [r[1] for r in c.execute(f"PRAGMA table_info({t})")]
                    for col in cols:
                        if "order" in col.lower():
                            for (val,) in c.execute(f"SELECT {col} FROM {t}"):
                                d = "".join(ch for ch in str(val) if ch.isdigit())
                                if d and len(d) >= 4:
                                    used.add(int(d))
                c.close()
            except Exception:
                pass
    n = max([7740, *used]) + 1
    while n in used:
        n += 1
    return {"next_order_id": n, "used_orders": sorted(used)}
@app.get("/api/audit-log")
async def get_audit_log():
    import sqlite3, pathlib
    logs = []
    search_roots = [pathlib.Path("/app"), pathlib.Path(__file__).resolve().parent, pathlib.Path(".")]
    seen_dbs = set()
    for base in search_roots:
        if not base.exists():
            continue
        for db in base.rglob("*.db"):
            rp = str(db.resolve())
            if rp in seen_dbs:
                continue
            seen_dbs.add(rp)
            try:
                c = sqlite3.connect(rp)
                tables = [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")]
                for t in tables:
                    if "refund" in t.lower() or "audit" in t.lower() or "action" in t.lower():
                        cols = [r[1] for r in c.execute(f"PRAGMA table_info({t})")]
                        rows = c.execute(f"SELECT * FROM {t} ORDER BY rowid DESC LIMIT 10").fetchall()
                        for row in rows:
                            record = dict(zip(cols, row))
                            logs.append({
                                "table": t,
                                "data": {k: str(v) for k, v in record.items()}
                            })
                c.close()
            except Exception:
                pass
    return {"count": len(logs), "logs": logs[:10]}


@app.get("/api/metrics", tags=["Observability"])
def metrics_endpoint(limit: int = 20) -> dict[str, Any]:
    return get_metrics_summary(limit=limit)



@app.get("/api/eval-report", tags=["Observability"])
def eval_report_endpoint() -> dict[str, Any]:
    import json
    from pathlib import Path

    candidates = [
        Path("/app/data/eval_report.json"),
        Path(__file__).resolve().parents[2] / "data" / "eval_report.json",
        Path(__file__).resolve().parents[2] / "eval_report.json",
    ]
    for path in candidates:
        if path.exists():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                results = data.get("results", [])
                total = data.get("total_cases", len(results))
                hits = sum(1 for r in results if r.get("cached"))
                hit_rate = round((hits / total) * 100) if total else 0
                return {
                    "total_cases": total,
                    "passed": data.get("passed", 0),
                    "score_pct": data.get("score_pct", 0.0),
                    "avg_latency_ms": data.get("avg_latency_ms", 0.0),
                    "cache_hits": hits,
                    "cache_hit_rate_pct": hit_rate,
                }
            except Exception:
                pass
    return {
        "total_cases": 0,
        "passed": 0,
        "score_pct": 0.0,
        "avg_latency_ms": 0.0,
        "cache_hits": 0,
        "cache_hit_rate_pct": 0,
    }
