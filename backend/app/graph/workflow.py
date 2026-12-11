import sqlite3
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph
from app.config import settings
from app.graph.nodes import (
    classify_action_node,
    execute_or_respond_node,
    hitl_approval_node,
    retrieve_node,
    rewrite_query_node,
)
from app.graph.state import SupportAgentState


def _route_after_retrieve(state: SupportAgentState) -> str:
    if state.get("is_sufficient"):
        return "classify_action"
    if state.get("rewrite_count", 0) < settings.max_rewrite_attempts:
        return "rewrite_query"
    return "classify_action"


def _route_after_classify(state: SupportAgentState) -> str:
    if state.get("requires_hitl"):
        return "hitl_approval"
    return "execute_or_respond"


def build_support_graph(checkpointer: SqliteSaver):
    builder = StateGraph(SupportAgentState)

    builder.add_node("retrieve", retrieve_node)
    builder.add_node("rewrite_query", rewrite_query_node)
    builder.add_node("classify_action", classify_action_node)
    builder.add_node("hitl_approval", hitl_approval_node)
    builder.add_node("execute_or_respond", execute_or_respond_node)

    builder.add_edge(START, "retrieve")
    builder.add_conditional_edges(
        "retrieve",
        _route_after_retrieve,
        {
            "rewrite_query": "rewrite_query",
            "classify_action": "classify_action",
        },
    )
    builder.add_edge("rewrite_query", "retrieve")
    builder.add_conditional_edges(
        "classify_action",
        _route_after_classify,
        {
            "hitl_approval": "hitl_approval",
            "execute_or_respond": "execute_or_respond",
        },
    )
    builder.add_edge("hitl_approval", "execute_or_respond")
    builder.add_edge("execute_or_respond", END)

    return builder.compile(checkpointer=checkpointer)


def get_checkpointer() -> SqliteSaver:
    conn = sqlite3.connect(settings.sqlite_checkpoint_path, check_same_thread=False)
    return SqliteSaver(conn)
