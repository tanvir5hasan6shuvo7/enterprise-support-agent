from typing import Annotated, Any, Literal, TypedDict

from langchain_core.messages import BaseMessage
from langgraph.graph.message import add_messages


class SupportAgentState(TypedDict, total=False):
    messages: Annotated[list[BaseMessage], add_messages]
    thread_id: str
    query: str
    rewritten_query: str
    rewrite_count: int
    retrieved_docs: list[dict[str, Any]]
    citations: list[str]
    is_sufficient: bool
    requires_hitl: bool
    action_type: Literal["none", "refund", "account_delete"]
    action_payload: dict[str, Any]
    order_id: str | None
    precheck_response: str | None
    hitl_decision: Literal["approved", "rejected"] | None
    final_response: str
    api_call_count: int
