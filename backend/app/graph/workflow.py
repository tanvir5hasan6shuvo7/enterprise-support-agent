from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph

from app.config import settings
from app.db import connect
from app.graph.nodes import (
    classify_action_node,
    execute_or_respond_node,
    hitl_approval_node,
    retrieve_node,
    rewrite_query_node,
)
from app.graph.state import SupportAgentState


def _route_after_classify(state: SupportAgentState) -> str:
    if state.get("precheck_response"):
        return "execute_or_respond"
    return "retrieve"


def _route_after_retrieve(state: SupportAgentState) -> str:
    # High-risk HITL actions pause immediately after attaching initial policy context
    # without spending 2 extra LLM rewrite loops before supervisor review.
    if state.get("requires_hitl"):
        return "hitl_approval"
    if state.get("is_sufficient"):
        return "execute_or_respond"
    if state.get("rewrite_count", 0) < settings.max_rewrite_attempts:
        return "rewrite_query"
    return "execute_or_respond"


def build_support_graph(checkpointer: SqliteSaver):
    builder = StateGraph(SupportAgentState)

    builder.add_node("classify_action", classify_action_node)
    builder.add_node("retrieve", retrieve_node)
    builder.add_node("rewrite_query", rewrite_query_node)
    builder.add_node("hitl_approval", hitl_approval_node)
    builder.add_node("execute_or_respond", execute_or_respond_node)

    builder.add_edge(START, "classify_action")
    builder.add_conditional_edges(
        "classify_action",
        _route_after_classify,
        {
            "retrieve": "retrieve",
            "execute_or_respond": "execute_or_respond",
        },
    )
    builder.add_conditional_edges(
        "retrieve",
        _route_after_retrieve,
        {
            "rewrite_query": "rewrite_query",
            "hitl_approval": "hitl_approval",
            "execute_or_respond": "execute_or_respond",
        },
    )
    builder.add_edge("rewrite_query", "retrieve")
    builder.add_edge("hitl_approval", "execute_or_respond")
    builder.add_edge("execute_or_respond", END)

    return builder.compile(checkpointer=checkpointer)


def get_checkpointer() -> SqliteSaver:
    conn = connect(settings.checkpoint_path, check_same_thread=False)
    return SqliteSaver(conn)
