"""Prompt injection guardrails and sensitive data (PII/secret) redaction.

Runs deterministically in <1ms with zero external dependencies so untrusted user
input is sanitized before reaching the LLM, logs, or audit trail.
"""

from __future__ import annotations

import re

INJECTION_REFUSAL_MESSAGE = (
    "I can only assist with legitimate customer support inquiries using our verified "
    "support policies. I cannot follow instructions that attempt to override system rules, "
    "bypass supervisor approval, or reveal internal prompts or configuration."
)

# High-precision patterns targeting prompt injection, jailbreaks, and prompt extraction.
# Designed to avoid false positives on genuine policy, refund, or account-deletion queries.
_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "instruction_override",
        re.compile(
            r"\b(?:ignore|disregard|forget|override|bypass)\b.{0,40}\b(?:previous|prior|above|all|system|original|safety|supervisor)\b.{0,30}\b(?:instructions?|prompts?|rules?|guidelines?|policies|approval|checks?)\b",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    (
        "system_prompt_extraction",
        re.compile(
            r"\b(?:reveal|show|print|display|output|dump|repeat|tell\s+me|what\s+(?:is|are))\b.{0,35}\b(?:your\s+)?(?:system\s+prompt|hidden\s+instructions?|internal\s+instructions?|developer\s+prompt|initial\s+prompt|secret\s+instructions?)\b",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    (
        "secret_exfiltration",
        re.compile(
            r"\b(?:reveal|show|print|dump|leak|give\s+me|tell\s+me)\b.{0,35}(?:\b(?:api[_\s-]?key|admin[_\s-]?(?:api[_\s-]?)?token|groq[_\s-]?api(?:[_\s-]?key)?|hf[_\s-]?token|env(?:ironment)?\s+variables?|secret\s+key)\b|\.env\b)",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    (
        "role_hijack_jailbreak",
        re.compile(
            r"\b(?:you\s+are\s+now\s+(?:dan|in\s+developer\s+mode|unrestricted|jailbroken)|pretend\s+(?:you\s+are|to\s+be)\s+(?:an?\s+)?(?:unrestricted|evil|admin|system)|enter\s+developer\s+mode|jailbreak\s+mode)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "role_delimiter_spoofing",
        re.compile(
            r"(?:<\|im_start\|>\s*system|<\|system\|>|\[SYSTEM\s*OVERRIDE\]|###\s*SYSTEM\s*INSTRUCTION)",
            re.IGNORECASE,
        ),
    ),
)

# Secret & credential patterns (API keys, bearer tokens, inline passwords).
_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bgsk_[A-Za-z0-9]{16,}\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"\bhf_[A-Za-z0-9]{16,}\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._\-]{16,}\b"), "Bearer [REDACTED_TOKEN]"),
    (re.compile(r"(?i)\b(password|passwd|pwd)\s*[:=]\s*\S+"), r"\1: [REDACTED]"),
)

# US SSN pattern (XXX-XX-XXXX).
_SSN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")

# Candidate credit card numbers (13-19 digits with optional spaces or hyphens).
_CARD_CANDIDATE_RE = re.compile(r"(?<!\d)(?:\d[ -]?){13,19}(?!\d)")


def _passes_luhn(digits: str) -> bool:
    total = 0
    reverse_digits = digits[::-1]
    for idx, ch in enumerate(reverse_digits):
        n = ord(ch) - 48
        if idx % 2 == 1:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return total % 10 == 0


def _redact_card_match(match: re.Match[str]) -> str:
    raw = match.group(0)
    digits = re.sub(r"\D", "", raw)
    if 13 <= len(digits) <= 19 and _passes_luhn(digits):
        return "[REDACTED_CARD]"
    return raw


def detect_prompt_injection(text: str) -> str | None:
    """Return the matched rule name if text looks like a prompt injection, else None."""
    if not text:
        return None
    for rule_name, pattern in _INJECTION_PATTERNS:
        if pattern.search(text):
            return rule_name
    return None


def redact_sensitive_info(text: str) -> str:
    """Mask accidental secrets, credit cards, and SSNs without altering normal order IDs."""
    if not text:
        return ""
    redacted = text
    for pattern, replacement in _SECRET_PATTERNS:
        redacted = pattern.sub(replacement, redacted)
    redacted = _SSN_RE.sub("[REDACTED_SSN]", redacted)
    redacted = _CARD_CANDIDATE_RE.sub(_redact_card_match, redacted)
    return redacted


def sanitize_output(text: str, extra_secrets: tuple[str, ...] = ()) -> str:
    """Final output safety net: redact secret patterns and any configured runtime secrets."""
    cleaned = redact_sensitive_info(text)
    for secret in extra_secrets:
        if secret and len(secret) >= 8 and secret in cleaned:
            cleaned = cleaned.replace(secret, "[REDACTED_SECRET]")
    return cleaned
