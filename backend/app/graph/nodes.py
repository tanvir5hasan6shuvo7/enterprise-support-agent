import json
from typing import Any
from tenacity import retry, stop_after_attempt, wait_exponential
from openai import OpenAI
from langchain_core.messages import AIMessage
from langgraph.types import interrupt
from app.config import settings
from app.graph.state import SupportAgentState
from app.rag.hybrid_retriever import get_hybrid_retriever

import re
import sqlite3
from pathlib import Path

_REFUND_DB_PATH = Path("/app/data/processed_refunds.db")


def _extract_order_id(text: str) -> str | None:
    m = re.search(r"#?\b(order[-_\s]*)?#?(\d{3,})\b", text, flags=re.IGNORECASE)
    if m:
        return m.group(2)
    m2 = re.search(r"#(\w+)", text)
    return m2.group(1).upper() if m2 else None


def _init_refund_db() -> None:
    _REFUND_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(_REFUND_DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS processed_refunds (
                order_id TEXT PRIMARY KEY,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        conn.commit()


def _is_already_refunded(order_id: str | None) -> bool:
    if not order_id:
        return False
    _init_refund_db()
    with sqlite3.connect(_REFUND_DB_PATH) as conn:
        row = conn.execute(
            "SELECT 1 FROM processed_refunds WHERE order_id = ?",
            (order_id,),
        ).fetchone()
        return row is not None


def _mark_refund_processed(order_id: str | None) -> bool:
    if not order_id:
        return True
    _init_refund_db()
    with sqlite3.connect(_REFUND_DB_PATH) as conn:
        cur = conn.execute(
            "INSERT OR IGNORE INTO processed_refunds (order_id) VALUES (?)",
            (order_id,),
        )
        conn.commit()
        return cur.rowcount == 1


def _get_llm_client() -> OpenAI:
    return OpenAI(
        api_key=settings.groq_api_key,
        base_url=settings.groq_base_url,
    )


def _sanitize_text(val: str) -> str:
    """Clean mojibake characters, non-breaking spaces, and curly punctuation."""
    if not val:
        return ""
    try:
        fixed = val.encode("latin-1").decode("utf-8")
    except Exception:
        fixed = val
    replacements = {
        "\u00e2\u0080\u00af": " ",
        "\u00e2\u0080\u0099": "'",
        "\u00e2\u0080\u009c": '"',
        "\u00e2\u0080\u009d": '"',
        "\u00e2\u0080\u0094": "-",
        "\u00e2\u0080\u0093": "-",
        "\u202f": " ",
        "\u00a0": " ",
        "\u2019": "'",
        "\u2018": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2014": "-",
        "\u2013": "-",
    }
    for bad, good in replacements.items():
        fixed = fixed.replace(bad, good)
    fixed = re.sub(r"\n{3,}", "\n\n", fixed)
    fixed = fixed.replace("\u3010", "[").replace("\u3011", "]")
    import re as _re
    fixed = _re.sub(r"\]+", "]", fixed)
    fixed = _re.sub(r"\[\[", "[", fixed)
    return fixed.strip()


@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=1, max=6),
    reraise=True,
)
def _call_groq_with_retry(prompt: str) -> str:
    client = _get_llm_client()
    candidate_models = list(
        dict.fromkeys(
            [
                settings.groq_model,
                "openai/gpt-oss-120b",
                "qwen/qwen3.8-27b",
            ]
        )
    )
    last_exc: Exception | None = None
    _re = __import__("re")
    for model_name in candidate_models:
        try:
            response = client.chat.completions.create(
                model=model_name,
                messages=[{"role": "user", "content": prompt}],
                temperature=0.2,
                max_tokens=900,
            )
            raw_text = (response.choices[0].message.content or "").strip()
            raw_text = _re.sub(r"<think>[\s\S]*?</think>", "", raw_text, flags=_re.I).strip()
            text = _sanitize_text(raw_text)
            if not text:
                raise ValueError(f"Empty LLM response from {model_name}")
            return text
        except Exception as exc:
            last_exc = exc
            err_str = str(exc).lower()
            if any(
                k in err_str
                for k in (
                    "429",
                    "404",
                    "503",
                    "rate_limit",
                    "rate limit",
                    "does not exist",
                    "not found",
                    "decommissioned",
                    "overloaded",
                )
            ):
                __import__("logging").getLogger(__name__).warning(
                    "Groq model %s unavailable (%s); trying next fallback model.",
                    model_name,
                    type(exc).__name__,
                )
                continue
            raise
    if last_exc is not None:
        raise last_exc
    raise RuntimeError("No Groq model succeeded")

def _generate_text(prompt: str, state: SupportAgentState) -> tuple[str, int]:
    """Generate text via Groq API with tenacity retries and safe fallback."""
    current_calls = state.get("api_call_count", 0)
    try:
        text = _call_groq_with_retry(prompt)
        return text, current_calls + 1
    except Exception as exc:
        __import__("logging").getLogger(__name__).warning("Groq _generate_text failed: %s", exc)
        return "", current_calls + 1


def retrieve_node(state: SupportAgentState) -> dict[str, Any]:
    """ChromaDB + BM25 Hybrid Search ও Cross-Encoder Reranking চালিয়ে ডকুমেন্ট আনে।"""
    search_q = state.get("rewritten_query") or state["query"]
    retriever = get_hybrid_retriever()
    top_docs = retriever.search_and_rerank(search_q, top_k=3)

    context_lines = [
        f"- Source: {d['source']} | Score: {d['rerank_score']} | Content: {str(d.get('text', ''))[:450]}"
        for d in top_docs
    ]
    citations = list(dict.fromkeys(d["source"] for d in top_docs))

    prompt = f"""
You are a strict RAG evaluator.
User Query: "{search_q}"
Retrieved & Reranked Context:
{chr(10).join(context_lines)}

Does the retrieved context contain enough specific policy/support facts to answer the query accurately?
Reply ONLY with JSON: {{"sufficient": true}} or {{"sufficient": false}}.
"""
    raw, calls = _generate_text(prompt, state)
    sufficient = False
    try:
        cleaned = raw.strip().removeprefix("`json").removesuffix("`").strip()
        parsed = json.loads(cleaned)
        sufficient = bool(parsed.get("sufficient", False))
    except Exception:
        sufficient = len(top_docs) > 0

    return {
        "retrieved_docs": top_docs,
        "citations": citations,
        "is_sufficient": sufficient,
        "api_call_count": calls,
    }


def rewrite_query_node(state: SupportAgentState) -> dict[str, Any]:
    """পর্যাপ্ত তথ্য না পেলে কোয়েরি রি-রাইট করে।"""
    rewrite_count = state.get("rewrite_count", 0)
    if rewrite_count >= settings.max_rewrite_attempts:
        return {"rewrite_count": rewrite_count}

    prompt = f"""
Rewrite the following customer support query to improve hybrid vector + keyword retrieval accuracy.
Keep it concise and focused on policies, billing, refunds, shipping, security, or account actions.
Original Query: "{state['query']}"
Reply with ONLY the rewritten query text.
"""
    rewritten, calls = _generate_text(prompt, state)
    return {
        "rewritten_query": rewritten or state["query"],
        "rewrite_count": rewrite_count + 1,
        "api_call_count": calls,
    }


def classify_action_node(state: SupportAgentState) -> dict[str, Any]:
    """ইউজার আসলেই রিফান্ড বা অ্যাকাউন্ট ডিলিটের অ্যাকশন এক্সিকিউট করতে চাচ্ছে কি না নির্ণয় করে।"""
    latest_text = state["query"]
    prompt = f"""
Classify whether the customer is requesting to EXECUTE a state-changing action right now.
Allowed actions: "none", "refund", "account_delete".

Rules:
- Choose "refund" ONLY if the user is actively requesting/initiating a refund for an order/payment (e.g., "I want a refund", "refund my order #123"). Questions asking ABOUT the refund policy ("What is the refund policy?", "How long do refunds take?") MUST be "none".
- Choose "account_delete" ONLY if the user is requesting to delete/close their account. Questions about account deletion rules MUST be "none".
- Otherwise choose "none".

Message: "{latest_text}"
Reply ONLY with JSON: {{"action": "none" | "refund" | "account_delete", "reason": "short summary"}}
"""
    raw, calls = _generate_text(prompt, state)
    action = "none"
    reason = ""
    try:
        cleaned = raw.strip().removeprefix("`json").removesuffix("`").strip()
        parsed = json.loads(cleaned)
        if parsed.get("action") in ("none", "refund", "account_delete"):
            action = parsed["action"]
        reason = str(parsed.get("reason", ""))
    except Exception:
        action = "none"

    if action == "none":
        _low = latest_text.lower()
        _is_policy_q = any(
            w in _low
            for w in ("policy", "what is", "how long", "how does", "explain", "tell me about", "rules")
        )
        if not _is_policy_q:
            if any(k in _low for k in ("delete my account", "close my account", "gdpr", "erase my data", "remove my account")):
                action = "account_delete"
                reason = reason or "Account deletion request detected by safety guard"
            elif any(k in _low for k in ("want a refund", "refund for order", "refund my order", "process a refund", "issue a refund", "request a refund")):
                action = "refund"
                reason = reason or "Refund execution request detected by safety guard"

    requires_hitl = action in ("refund", "account_delete")
    return {
        "requires_hitl": requires_hitl,
        "action_type": action,
        "action_payload": {"reason": reason, "query": latest_text} if requires_hitl else {},
        "api_call_count": calls,
    }


def hitl_approval_node(state: SupportAgentState) -> dict[str, Any]:
    """LangGraph interrupt দিয়ে অ্যাডমিনের সিদ্ধান্তের জন্য অপেক্ষা করে।"""
    decision_data = interrupt(
        {
            "thread_id": state["thread_id"],
            "action_type": state.get("action_type"),
            "payload": state.get("action_payload", {}),
            "message": "Admin approval required before executing sensitive action.",
        }
    )

    approved = bool(decision_data.get("approved", False)) if isinstance(decision_data, dict) else False
    return {
        "hitl_decision": "approved" if approved else "rejected",
    }


def execute_or_respond_node(state: SupportAgentState) -> dict[str, Any]:
    """HITL ফলাফল ও Reranked RAG কনটেক্সট মিলিয়ে সাইটেশনসহ চূড়ান্ত উত্তর তৈরি করে।"""
    hitl_decision = state.get("hitl_decision")
    action_type = state.get("action_type")
    docs = state.get("retrieved_docs", [])
    citations = state.get("citations", [])

    context_block = "\n".join(
        f"- [{d.get('source', 'KB')}]: {d.get('text', '')}" for d in docs
    )
    sources_footer = ""

    if action_type in ("refund", "account_delete") and hitl_decision == "rejected":
        msg = (
            f"Your request for '{action_type}' was reviewed by an administrator and could not be approved at this time.\n"
            f"Reference Policy:\n{context_block}{sources_footer}"
        )
        return {
            "final_response": msg,
            "messages": [AIMessage(content=msg)],
        }

    order_id = _extract_order_id(state.get("query", ""))
    if action_type == "refund" and _is_already_refunded(order_id):
        dup_msg = f"You already refunded your product for order #{order_id}.{sources_footer}"
        return {
            "final_response": dup_msg,
            "messages": [AIMessage(content=dup_msg)],
        }

    action_note = ""
    if action_type in ("refund", "account_delete") and hitl_decision == "approved":
        if action_type == "refund" and not _mark_refund_processed(order_id):
            dup_msg = f"You already refunded your product for order #{order_id}.{sources_footer}"
            return {"final_response": dup_msg, "messages": [AIMessage(content=dup_msg)]}
        action_note = f"\n\n[Admin Approved] Action '{action_type}' has been queued for processing."

    prompt = f"""
You are an enterprise customer support agent.
Answer the customer's query accurately using ONLY the facts in the context below.
Preserve exact numbers, dollar amounts, and time periods as written.
Do NOT include inline bracketed citations (sources are already displayed separately in the UI).
Do NOT use Markdown tables; use clean, concise bullet points instead.
Write directly as a live chat support agent—never use email greetings, sign-offs, or placeholders like [Customer Name], [Your Name], or [Company Name].

Customer Query: "{state['query']}"
Context:
{context_block}
{action_note}

Provide a clear, polite, well-structured response.
"""
    answer, calls = _generate_text(prompt, state)
    if not answer and action_type in ("refund", "account_delete") and hitl_decision == "approved":
        answer = f"Your {action_type.replace('_', ' ')} request has been reviewed and approved by our support supervisor and is now queued for processing."
    elif not answer.strip():
        raise RuntimeError("LLM_SERVICE_UNAVAILABLE")
    _re = __import__("re")
    answer = _re.sub(r"(?im)^Subject:.*\n*", "", answer)
    answer = _re.sub(r"(?im)^(Dear|Hello|Hi)\s*(\[[^\]]+\]|Customer|Valued Customer)?,?\s*\n+", "", answer)
    answer = _re.sub(r"(?ims)\n*(Warm regards|Best regards|Kind regards|Regards|Sincerely|Thank you),?\s*[\r\n ].*$", "", answer)
    answer = _re.sub(r"\n*---\s*$", "", answer).strip()
    answer = _re.sub(r"\[(?:Your Company|Company Name|Your Name)\]", "Enterprise Support Team", answer, flags=_re.I)
    final_msg = _sanitize_text(f"{answer}{action_note}{sources_footer}".strip())
    return {
        "final_response": final_msg,
        "messages": [AIMessage(content=final_msg)],
        "api_call_count": calls,
    }



