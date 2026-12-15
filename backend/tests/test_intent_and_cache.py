from app.intent import is_high_risk_query, keyword_action
from app.services.cache import clear_cache, get_cached, set_cached


def test_policy_questions_are_not_high_risk():
    assert is_high_risk_query("What is your refund policy for digital subscriptions?") is False
    assert is_high_risk_query("How long do approved refunds take to process?") is False
    assert is_high_risk_query("What happens to my data when I permanently delete my account?") is False
    assert is_high_risk_query("How does your company handle GDPR data deletion requests?") is False


def test_action_requests_are_high_risk():
    assert keyword_action("I want a refund for order #7741") == "refund"
    assert is_high_risk_query("I want a refund for order #7741") is True
    assert keyword_action("Please permanently delete my account and billing data") == "account_delete"
    assert is_high_risk_query("Under GDPR, erase my data now") is True


def test_safe_cache_normalizes_whitespace_and_case():
    clear_cache()
    set_cached("What is your refund policy?", {"response": "14 days", "citations": [], "retrieved_sources": []})
    hit = get_cached("  what   is YOUR refund policy? ")
    assert hit is not None
    assert hit["response"] == "14 days"
