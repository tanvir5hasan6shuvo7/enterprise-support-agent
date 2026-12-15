import asyncio
import json
import logging
import threading
import time
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import StreamingResponse
from langgraph.types import Command

from app.automation.n8n_notifier import notify_n8n
from app.config import settings
from app.graph.nodes import (
    build_answer_prompt,
    classify_action_node,
    clean_llm_answer,
    retrieve_node,
    rewrite_query_node,
    stream_groq_with_fallback,
)
from app.hitl.queue_store import get_hitl_queue_store
from app.intent import is_high_risk_query
from app.logging_config import get_request_id
from app.observability import record_trace
from app.schemas import AgentResponse, ChatRequest, HITLResumeRequest
from app.security import require_admin
from app.services.audit import record_audit_event
from app.services.cache import get_cached, set_cached
from app.services.eval_stats import record_live_eval
from app.services.quota import (
    consume_quota,
    ensure_quota_available,
    get_current_quota,
    resolve_client_key,
)
from app.services.refunds import extract_order_id, is_already_refunded

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api")


def _extract_interrupt(snapshot: Any) -> dict[str, Any] | None:
    if snapshot.tasks and snapshot.tasks[0].interrupts:
        val = snapshot.tasks[0].interrupts[0].value
        return val if isinstance(val, dict) else {"detail": val}
    return None


def _sse_event(event_name: str, payload: dict[str, Any]) -> str:
    return f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


async def _handle_interrupt_pause(
    *,
    thread_id: str,
    interrupt_payload: dict[str, Any],
    values: dict[str, Any],
    calls_used: int,
    req_id: str,
) -> AgentResponse:
    action_type = str(
        interrupt_payload.get("action_type") or values.get("action_type") or "sensitive_action"
    )
    inner_payload = (
        interrupt_payload.get("payload")
        if isinstance(interrupt_payload.get("payload"), dict)
        else interrupt_payload
    )
    get_hitl_queue_store().upsert_pending(
        thread_id=thread_id,
        action_type=action_type,
        payload=inner_payload,
    )
    automation_info = await asyncio.to_thread(
        notify_n8n,
        "hitl.pending_approval",
        {
            "thread_id": thread_id,
            "action_type": action_type,
            "payload": inner_payload,
            "request_id": req_id,
        },
    )
    dispatched = bool(automation_info.get("dispatched"))
    record_audit_event(
        event="hitl.pending_approval",
        action_type=action_type,
        status="dispatched" if dispatched else "paused",
        detail=(
            "Paused execution and notified supervisor via n8n webhook."
            if dispatched
            else f"Paused execution for supervisor review (n8n skipped: {automation_info.get('reason', 'unconfigured')})."
        ),
        request_id=req_id,
    )
    return AgentResponse(
        thread_id=thread_id,
        status="pending_approval",
        citations=values.get("citations", []),
        retrieved_sources=values.get("retrieved_docs", []),
        interrupt_payload=interrupt_payload,
        automation=automation_info,
        api_calls_used=calls_used,
        request_id=req_id,
    )


@router.post("/chat", response_model=AgentResponse, tags=["Support Agent"])
async def chat_endpoint(
    req: ChatRequest,
    request: Request,
    x_client_id: str | None = Header(default=None, alias="X-Client-ID"),
) -> AgentResponse:
    started_at = time.perf_counter()
    req_id = get_request_id()
    client_key = resolve_client_key(request, x_client_id)
    ensure_quota_available(client_key)

    high_risk = is_high_risk_query(req.message)
    cached = None if high_risk else get_cached(req.message)
    if cached is not None:
        calls_used = get_current_quota(client_key)
        latency_ms = (time.perf_counter() - started_at) * 1000
        cached_res = AgentResponse(
            thread_id=req.thread_id,
            status="completed",
            response=str(cached.get("response") or ""),
            citations=list(cached.get("citations") or []),
            retrieved_sources=list(cached.get("retrieved_sources") or []),
            api_calls_used=calls_used,
            cached=True,
            request_id=req_id,
        )
        record_trace(
            endpoint="/api/chat",
            thread_id=req.thread_id,
            status="cached",
            latency_ms=latency_ms,
            cache_hit=True,
            llm_calls=0,
            request_id=req_id,
        )
        if not req.thread_id.startswith("eval-"):
            record_live_eval(
                bool(cached_res.response and cached_res.response.strip()),
                latency_ms=latency_ms,
                cached=True,
            )
        return cached_res

    calls_used = consume_quota(client_key)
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
                "precheck_response": None,
                "order_id": None,
                "final_response": "",
                "api_call_count": 0,
                "messages": [{"role": "user", "content": req.message}],
            },
            config=config,
        )
    except HTTPException:
        raise
    except Exception as exc:
        latency_ms = (time.perf_counter() - started_at) * 1000
        if "LLM_SERVICE_UNAVAILABLE" in str(exc):
            record_trace(
                endpoint="/api/chat",
                thread_id=req.thread_id,
                status="error",
                latency_ms=latency_ms,
                error_detail="LLM_SERVICE_UNAVAILABLE",
                request_id=req_id,
            )
            raise HTTPException(
                status_code=503,
                detail="Our AI assistant is temporarily at capacity. Please try again in a moment.",
            )
        logger.exception("Graph execution failed in /api/chat for thread_id=%s", req.thread_id)
        record_trace(
            endpoint="/api/chat",
            thread_id=req.thread_id,
            status="error",
            latency_ms=latency_ms,
            error_detail=str(exc)[:200],
            request_id=req_id,
        )
        if not req.thread_id.startswith("eval-"):
            record_live_eval(False, latency_ms=latency_ms, cached=False)
        raise HTTPException(
            status_code=500,
            detail="Unable to process request right now. Please try again.",
        )

    snapshot = graph.get_state(config)
    values = snapshot.values or {}
    interrupt_payload = _extract_interrupt(snapshot)
    llm_calls = int(values.get("api_call_count") or 0)

    if interrupt_payload is not None:
        result = await _handle_interrupt_pause(
            thread_id=req.thread_id,
            interrupt_payload=interrupt_payload,
            values=values,
            calls_used=calls_used,
            req_id=req_id,
        )
    else:
        final_text = str(values.get("final_response") or "")
        result = AgentResponse(
            thread_id=req.thread_id,
            status="completed",
            response=final_text,
            citations=values.get("citations", []),
            retrieved_sources=values.get("retrieved_docs", []),
            api_calls_used=calls_used,
            request_id=req_id,
        )
        action_type = str(values.get("action_type") or "none")
        if not high_risk and action_type == "none" and final_text:
            set_cached(
                req.message,
                {
                    "response": result.response,
                    "citations": result.citations,
                    "retrieved_sources": result.retrieved_sources,
                },
            )

    latency_ms = (time.perf_counter() - started_at) * 1000
    record_trace(
        endpoint="/api/chat",
        thread_id=req.thread_id,
        status=result.status,
        latency_ms=latency_ms,
        cache_hit=False,
        interrupt_triggered=(result.status == "pending_approval"),
        llm_calls=llm_calls,
        request_id=req_id,
    )
    live_ok = result.status == "pending_approval" or (
        result.status == "completed" and bool(result.response and len(result.response.strip()) > 10)
    )
    if not req.thread_id.startswith("eval-"):
        record_live_eval(live_ok, latency_ms=latency_ms, cached=False)
    return result


@router.post("/chat/stream", tags=["Support Agent"])
async def chat_stream_endpoint(
    req: ChatRequest,
    request: Request,
    x_client_id: str | None = Header(default=None, alias="X-Client-ID"),
) -> StreamingResponse:
    """Server-Sent Events (SSE) endpoint streaming LLM tokens live while preserving cache & HITL gates."""
    started_at = time.perf_counter()
    req_id = get_request_id()
    client_key = resolve_client_key(request, x_client_id)
    ensure_quota_available(client_key)

    high_risk = is_high_risk_query(req.message)
    cached = None if high_risk else get_cached(req.message)
    if cached is not None:
        calls_used = get_current_quota(client_key)
        latency_ms = (time.perf_counter() - started_at) * 1000
        cached_res = AgentResponse(
            thread_id=req.thread_id,
            status="completed",
            response=str(cached.get("response") or ""),
            citations=list(cached.get("citations") or []),
            retrieved_sources=list(cached.get("retrieved_sources") or []),
            api_calls_used=calls_used,
            cached=True,
            request_id=req_id,
        )
        record_trace(
            endpoint="/api/chat/stream",
            thread_id=req.thread_id,
            status="cached",
            latency_ms=latency_ms,
            cache_hit=True,
            llm_calls=0,
            request_id=req_id,
        )
        if not req.thread_id.startswith("eval-"):
            record_live_eval(
                bool(cached_res.response and cached_res.response.strip()),
                latency_ms=latency_ms,
                cached=True,
            )

        async def _cached_stream():
            yield _sse_event(
                "meta",
                {
                    "thread_id": req.thread_id,
                    "request_id": req_id,
                    "citations": cached_res.citations,
                    "retrieved_sources": cached_res.retrieved_sources,
                    "api_calls_used": calls_used,
                    "cached": True,
                },
            )
            yield _sse_event("done", cached_res.model_dump())

        return StreamingResponse(
            _cached_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    calls_used = consume_quota(client_key)
    graph = getattr(request.app.state, "graph", None)
    if graph is None:
        raise HTTPException(status_code=503, detail="Support graph not initialized.")

    async def event_stream():
        nonlocal started_at
        try:
            # 1. Intent classification & pre-HITL duplicate/order-ID validation
            state: dict[str, Any] = {
                "query": req.message,
                "thread_id": req.thread_id,
                "rewritten_query": "",
                "rewrite_count": 0,
                "api_call_count": 0,
            }
            cls = await asyncio.to_thread(classify_action_node, state)
            state.update(cls)

            # Fast precheck response (missing order ID or duplicate refund)
            if state.get("precheck_response"):
                final_res = AgentResponse(
                    thread_id=req.thread_id,
                    status="completed",
                    response=str(state["precheck_response"]),
                    citations=[],
                    retrieved_sources=[],
                    api_calls_used=calls_used,
                    request_id=req_id,
                )
                latency_ms = (time.perf_counter() - started_at) * 1000
                record_trace(
                    endpoint="/api/chat/stream",
                    thread_id=req.thread_id,
                    status="completed",
                    latency_ms=latency_ms,
                    cache_hit=False,
                    llm_calls=int(state.get("api_call_count") or 0),
                    request_id=req_id,
                )
                if not req.thread_id.startswith("eval-"):
                    record_live_eval(True, latency_ms=latency_ms, cached=False)
                yield _sse_event("done", final_res.model_dump())
                return

            # 2. High-risk HITL action -> run full LangGraph interrupt() for durable SQLite WAL checkpoint
            if state.get("requires_hitl"):
                config = {"configurable": {"thread_id": req.thread_id}}
                await asyncio.to_thread(
                    graph.invoke,
                    {
                        "query": req.message,
                        "thread_id": req.thread_id,
                        "rewritten_query": "",
                        "rewrite_count": 0,
                        "hitl_decision": None,
                        "precheck_response": None,
                        "order_id": None,
                        "final_response": "",
                        "api_call_count": 0,
                        "messages": [{"role": "user", "content": req.message}],
                    },
                    config=config,
                )
                snapshot = graph.get_state(config)
                values = snapshot.values or {}
                interrupt_payload = _extract_interrupt(snapshot)
                llm_calls = int(values.get("api_call_count") or 0)
                if interrupt_payload is not None:
                    res = await _handle_interrupt_pause(
                        thread_id=req.thread_id,
                        interrupt_payload=interrupt_payload,
                        values=values,
                        calls_used=calls_used,
                        req_id=req_id,
                    )
                    latency_ms = (time.perf_counter() - started_at) * 1000
                    record_trace(
                        endpoint="/api/chat/stream",
                        thread_id=req.thread_id,
                        status="pending_approval",
                        latency_ms=latency_ms,
                        cache_hit=False,
                        interrupt_triggered=True,
                        llm_calls=llm_calls,
                        request_id=req_id,
                    )
                    if not req.thread_id.startswith("eval-"):
                        record_live_eval(True, latency_ms=latency_ms, cached=False)
                    yield _sse_event("pending_approval", res.model_dump())
                    return

            # 3. Safe Q&A -> Hybrid RAG + Cross-Encoder reranking (+ optional rewrite loop)
            for _ in range(settings.max_rewrite_attempts + 1):
                ret = await asyncio.to_thread(retrieve_node, state)
                state.update(ret)
                if state.get("is_sufficient") or state.get("rewrite_count", 0) >= settings.max_rewrite_attempts:
                    break
                rw = await asyncio.to_thread(rewrite_query_node, state)
                state.update(rw)

            docs = state.get("retrieved_docs") or []
            citations = state.get("citations") or []

            # Emit retrieved sources immediately before LLM starts generating tokens
            yield _sse_event(
                "meta",
                {
                    "thread_id": req.thread_id,
                    "request_id": req_id,
                    "citations": citations,
                    "retrieved_sources": docs,
                    "api_calls_used": calls_used,
                    "cached": False,
                },
            )

            # 4. Real token-by-token streaming via worker thread + asyncio.Queue
            prompt = build_answer_prompt(req.message, docs)
            loop = asyncio.get_running_loop()
            queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()

            def _producer() -> None:
                try:
                    for delta in stream_groq_with_fallback(prompt):
                        loop.call_soon_threadsafe(queue.put_nowait, ("token", delta))
                    loop.call_soon_threadsafe(queue.put_nowait, ("end", None))
                except Exception as exc:
                    loop.call_soon_threadsafe(queue.put_nowait, ("error", exc))

            threading.Thread(target=_producer, daemon=True).start()

            chunks: list[str] = []
            while True:
                kind, payload = await queue.get()
                if kind == "token":
                    chunks.append(payload)
                    yield _sse_event("token", {"delta": payload})
                elif kind == "error":
                    raise payload
                elif kind == "end":
                    break

            raw_answer = "".join(chunks)
            final_text = clean_llm_answer(raw_answer)
            if not final_text:
                raise RuntimeError("LLM_SERVICE_UNAVAILABLE")

            final_res = AgentResponse(
                thread_id=req.thread_id,
                status="completed",
                response=final_text,
                citations=citations,
                retrieved_sources=docs,
                api_calls_used=calls_used,
                cached=False,
                request_id=req_id,
            )

            if not high_risk and state.get("action_type", "none") == "none":
                set_cached(
                    req.message,
                    {
                        "response": final_res.response,
                        "citations": final_res.citations,
                        "retrieved_sources": final_res.retrieved_sources,
                    },
                )

            latency_ms = (time.perf_counter() - started_at) * 1000
            llm_calls = int(state.get("api_call_count") or 0) + 1
            record_trace(
                endpoint="/api/chat/stream",
                thread_id=req.thread_id,
                status="completed",
                latency_ms=latency_ms,
                cache_hit=False,
                llm_calls=llm_calls,
                request_id=req_id,
            )
            if not req.thread_id.startswith("eval-"):
                record_live_eval(len(final_text) > 10, latency_ms=latency_ms, cached=False)
            yield _sse_event("done", final_res.model_dump())

        except Exception as exc:
            latency_ms = (time.perf_counter() - started_at) * 1000
            logger.exception("SSE stream failed in /api/chat/stream for thread_id=%s", req.thread_id)
            record_trace(
                endpoint="/api/chat/stream",
                thread_id=req.thread_id,
                status="error",
                latency_ms=latency_ms,
                error_detail=str(exc)[:200],
                request_id=req_id,
            )
            if not req.thread_id.startswith("eval-"):
                record_live_eval(False, latency_ms=latency_ms, cached=False)
            detail = (
                "Our AI assistant is temporarily at capacity. Please try again in a moment."
                if "LLM_SERVICE_UNAVAILABLE" in str(exc)
                else "Unable to process request right now. Please try again."
            )
            yield _sse_event("error", {"detail": detail, "request_id": req_id})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/chat/status/{thread_id}", tags=["Support Agent"])
def get_thread_status(thread_id: str, request: Request) -> dict[str, Any]:
    """Read-only status check so a locked customer session updates automatically once a supervisor resolves it."""
    item = get_hitl_queue_store().get_item(thread_id)
    if item is None:
        return {"thread_id": thread_id, "status": "unknown"}

    queue_status = item.get("status", "pending_approval")
    if queue_status == "pending_approval":
        return {"thread_id": thread_id, "status": "pending_approval"}

    graph = getattr(request.app.state, "graph", None)
    final_response = ""
    citations: list[str] = []
    retrieved_sources: list[dict[str, Any]] = []
    if graph is not None:
        try:
            snapshot = graph.get_state({"configurable": {"thread_id": thread_id}})
            values = snapshot.values or {}
            final_response = str(values.get("final_response") or "")
            citations = list(values.get("citations") or [])
            retrieved_sources = list(values.get("retrieved_docs") or [])
        except Exception:
            logger.exception("Failed reading graph state for thread_id=%s", thread_id)

    return {
        "thread_id": thread_id,
        "status": "rejected" if queue_status == "rejected" else "completed",
        "response": final_response,
        "citations": citations,
        "retrieved_sources": retrieved_sources,
        "reviewer_note": item.get("reviewer_note", ""),
    }


def _extract_item_order_id(item: dict[str, Any]) -> str | None:
    payload = item.get("payload") or {}
    if isinstance(payload, dict):
        oid = payload.get("order_id")
        if oid is not None and str(oid).strip():
            return str(oid).strip()
        q = payload.get("query")
        if isinstance(q, str):
            return extract_order_id(q)
    return None


@router.get("/hitl/pending", tags=["HITL Admin"], dependencies=[Depends(require_admin)])
def list_pending_hitl() -> dict[str, Any]:
    store = get_hitl_queue_store()
    raw_items = store.list_pending()
    active_items: list[dict[str, Any]] = []
    for item in raw_items:
        tid = str(item.get("thread_id") or "")
        if tid.startswith("eval-"):
            continue
        if item.get("action_type") == "refund":
            oid = _extract_item_order_id(item)
            if oid and is_already_refunded(oid):
                store.mark_resolved(
                    item["thread_id"],
                    approved=False,
                    reviewer_note=f"Auto-closed: order #{oid} was already refunded.",
                )
                continue
        active_items.append(item)
    return {"count": len(active_items), "items": active_items}


@router.post(
    "/hitl/resume",
    response_model=AgentResponse,
    tags=["HITL Admin"],
    dependencies=[Depends(require_admin)],
)
async def resume_hitl_endpoint(
    req: HITLResumeRequest,
    request: Request,
    x_client_id: str | None = Header(default=None, alias="X-Client-ID"),
) -> AgentResponse:
    req_id = get_request_id()
    client_key = resolve_client_key(request, x_client_id)
    calls_used = get_current_quota(client_key)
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
        logger.exception("Graph resume failed for thread_id=%s", req.thread_id)
        raise HTTPException(
            status_code=500, detail="Unable to resume workflow right now. Please try again."
        ) from exc

    get_hitl_queue_store().mark_resolved(
        req.thread_id,
        approved=req.approved,
        reviewer_note=req.reviewer_note,
    )

    snapshot = graph.get_state(config)
    values = snapshot.values or {}
    action_type = str(values.get("action_type") or "action")

    automation_info = await asyncio.to_thread(
        notify_n8n,
        "hitl.resolved",
        {
            "thread_id": req.thread_id,
            "action_type": action_type,
            "approved": req.approved,
            "reviewer_note": req.reviewer_note,
            "request_id": req_id,
        },
    )
    dispatched = bool(automation_info.get("dispatched"))

    if req.approved and action_type == "account_delete":
        record_audit_event(
            event="process_account_delete",
            action_type="account_delete",
            status="verified",
            detail="SQLite commit • Table: audit_events (GDPR Erasure Queued)",
            request_id=req_id,
        )

    if not req.approved:
        detail = "Supervisor rejected the sensitive action."
    elif dispatched:
        detail = "Supervisor approved action; n8n workflow triggered."
    else:
        detail = f"Supervisor approved action (n8n skipped: {automation_info.get('reason', 'unconfigured')})."

    if req.reviewer_note.strip():
        detail = f"{detail} Note: {req.reviewer_note.strip()}"

    record_audit_event(
        event="hitl.resolved",
        action_type=action_type,
        status="rejected" if not req.approved else "resolved",
        detail=detail,
        request_id=req_id,
    )

    return AgentResponse(
        thread_id=req.thread_id,
        status="rejected" if not req.approved else "completed",
        response=str(values.get("final_response") or ""),
        citations=values.get("citations", []),
        retrieved_sources=values.get("retrieved_docs", []),
        automation=automation_info,
        api_calls_used=calls_used,
        request_id=req_id,
    )
