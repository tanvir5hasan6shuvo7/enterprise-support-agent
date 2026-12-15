"""Deterministic keyword rules shared by the API risk gate and the graph classifier.

Keeping one list means the cache bypass and the HITL safety guard can never drift apart.
"""

POLICY_QUESTION_MARKERS = (
    "policy",
    "what is",
    "what happens",
    "how long",
    "how does",
    "how do",
    "explain",
    "tell me about",
    "rules",
)

REFUND_ACTION_KEYWORDS = (
    "want a refund",
    "refund for order",
    "refund my order",
    "refund order",
    "process a refund",
    "issue a refund",
    "request a refund",
    "need a refund",
)

ACCOUNT_DELETE_KEYWORDS = (
    "delete my account",
    "close my account",
    "remove my account",
    "delete my data",
    "erase my data",
    "gdpr",
    "permanently delete",
)


def is_policy_question(message: str) -> bool:
    m = message.lower()
    return any(w in m for w in POLICY_QUESTION_MARKERS)


def keyword_action(message: str) -> str:
    """Return "refund", "account_delete" or "none" using keyword rules only."""
    m = message.lower()
    if is_policy_question(m):
        return "none"
    if any(k in m for k in ACCOUNT_DELETE_KEYWORDS):
        return "account_delete"
    if any(k in m for k in REFUND_ACTION_KEYWORDS) or "order #" in m:
        return "refund"
    return "none"


def is_high_risk_query(message: str) -> bool:
    """Pre-graph risk gate: high-risk messages must never be served from the cache."""
    return keyword_action(message) != "none"
