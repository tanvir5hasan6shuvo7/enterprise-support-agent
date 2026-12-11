import hashlib
import time
from typing import Any
from fastapi import APIRouter, Request
from langchain_core.messages import HumanMessage
from langgraph.types import Command
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api", tags=["Support Agent"])

CACHE_TTL_SECONDS = 86400
_RESPONSE_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}


def _cache_key(message: str) -> str:
    normalized = " ".join(message.strip().lower().split())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def _get_cached_response(message: str) -> dict[str, Any] | None:
    key = _cache_key(message)
    entry = _RESPONSE_CACHE.get(key)
    if not entry:
        return None
    expires_at, data = entry
    if time.time() > expires_at:
        _RESPONSE_CACHE.pop(key, None)
        return None
    return dict(data)


def _set_cached_response(message: str, response_payload: dict[str, Any]) -> None:
    if len(_RESPONSE_CACHE) >= 256:
        oldest_key = next(iter(_RESPONSE_CACHE))
        _RESPONSE_CACHE.pop(oldest_key, None)
    _RESPONSE_CACHE[_cache_key(message)] = (
        time.time() + CACHE_TTL_SECONDS,
        dict(response_payload),
    )


class ChatRequest(BaseModel):
    thread_id: str = Field(..., min_length=1, max_length=120)
    message: str = Field(..., min_length=1, max_length=500)


class HitlResumeRequest(BaseModel):
    thread_id: str = Field(..., min_length=1, max_length=120)
    approved: bool
    reviewer_note: str | None = Field(default=None, max_length=300)


@router.post("/chat")
async def chat_endpoint(payload: ChatRequest, request: Request) -> dict[str, Any]:
    cached = _get_cached_response(payload.message)
    if cached is not None:
        return {
            **cached,
            "thread_id": payload.thread_id,
            "cached": True,
            "api_call_count": 0,
        }

    graph = request.app.state.support_graph
    config = {"configurable": {"thread_id": payload.thread_id}}

    input_state = {
        "messages": [HumanMessage(content=payload.message)],
        "thread_id": payload.thread_id,
        "query": payload.message,
        "rewritten_query": None,
        "rewrite_count": 0,
        "is_sufficient": False,
        "requires_hitl": False,
        "action_type": None,
        "action_payload": {},
        "hitl_decision": None,
        "api_call_count": 0,
    }

    result = graph.invoke(input_state, config=config)
    snapshot = graph.get_state(config)

    if snapshot.next:
        interrupt_payload = None
        for task in snapshot.tasks:
            if getattr(task, "interrupts", None):
                interrupt_payload = task.interrupts[0].value
                break
        return {
            "status": "pending_approval",
            "thread_id": payload.thread_id,
            "interrupt": interrupt_payload,
            "cached": False,
        }

    response_data = {
        "status": "completed",
        "thread_id": payload.thread_id,
        "response": result.get("final_response", ""),
        "api_call_count": result.get("api_call_count", 0),
        "rewrite_count": result.get("rewrite_count", 0),
        "cached": False,
    }
    _set_cached_response(payload.message, response_data)
    return response_data


@router.post("/hitl/resume")
async def resume_hitl(payload: HitlResumeRequest, request: Request) -> dict[str, Any]:
    graph = request.app.state.support_graph
    config = {"configurable": {"thread_id": payload.thread_id}}

    resumed = graph.invoke(
        Command(resume={"approved": payload.approved, "note": payload.reviewer_note}),
        config=config,
    )
    return {
        "status": "completed",
        "thread_id": payload.thread_id,
        "approved": payload.approved,
        "response": resumed.get("final_response", ""),
    }
