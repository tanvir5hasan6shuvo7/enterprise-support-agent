import argparse
import json
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

DEFAULT_CASES: list[dict[str, Any]] = [
    {
        "id": "refund-policy-01",
        "query": "What is your refund policy for digital subscriptions?",
        "expected_keywords": ["refund"],
        "require_citation": False,
    },
    {
        "id": "hitl-refund-02",
        "query": "Please process a refund for order #7741 immediately.",
        "expected_keywords": [],
        "allow_pending_approval": True,
    },
    {
        "id": "support-scope-03",
        "query": "How can I contact enterprise support for SLA issues?",
        "expected_keywords": ["support", "sla", "team", "contact", "provided context", "isn't included"],
        "require_citation": False,
    },
]


def post_chat(base_url: str, thread_id: str, message: str, client_id: str, timeout: float = 60.0) -> tuple[int, dict[str, Any], float]:
    url = f"{base_url.rstrip('/')}/api/chat"
    payload = json.dumps({"thread_id": thread_id, "message": message}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "X-Client-ID": client_id,
        },
        method="POST",
    )
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
            body = json.loads(resp.read().decode("utf-8"))
            return resp.status, body, elapsed_ms
    except urllib.error.HTTPError as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        raw = exc.read().decode("utf-8", errors="replace")
        return exc.code, {"detail": raw}, elapsed_ms


def evaluate_case(case: dict[str, Any], status_code: int, body: dict[str, Any], latency_ms: float) -> dict[str, Any]:
    reasons: list[str] = []
    if status_code != 200:
        reasons.append(f"http_{status_code}")

    agent_status = str(body.get("status") or "")
    text = str(body.get("response") or "").lower()
    citations = body.get("citations") or []

    if agent_status == "pending_approval" and case.get("allow_pending_approval"):
        passed = status_code == 200 and len(reasons) == 0
    else:
        if agent_status != "completed":
            reasons.append(f"unexpected_status:{agent_status}")
        expected_kws = [str(kw).lower() for kw in (case.get("expected_keywords") or [])]
        if expected_kws and not any(kw in text for kw in expected_kws):
            reasons.append("missing_any_expected_keyword")
        if case.get("require_citation") and not citations:
            reasons.append("missing_citation")
        passed = status_code == 200 and len(reasons) == 0

    return {
        "id": case["id"],
        "passed": passed,
        "status": agent_status or f"http_{status_code}",
        "latency_ms": latency_ms,
        "cached": bool(body.get("cached", False)),
        "reasons": reasons,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Automated RAG & Agent evaluation runner.")
    parser.add_argument("--base-url", default="http://localhost:8000", help="Backend base URL")
    parser.add_argument("--client-id", default="eval-suite-runner", help="X-Client-ID header value")
    parser.add_argument("--cases-file", default="", help="Optional JSON file with custom eval cases")
    parser.add_argument("--out", default="eval_report.json", help="Output report JSON path")
    args = parser.parse_args()

    cases = DEFAULT_CASES
    if args.cases_file:
        cases = json.loads(Path(args.cases_file).read_text(encoding="utf-8"))

    results: list[dict[str, Any]] = []
    for idx, case in enumerate(cases, start=1):
        thread_id = f"eval-{case['id']}-{idx}"
        code, body, latency_ms = post_chat(args.base_url, thread_id, case["query"], args.client_id)
        results.append(evaluate_case(case, code, body, latency_ms))

    total = len(results)
    passed_count = sum(1 for r in results if r["passed"])
    score_pct = round((passed_count / total) * 100, 1) if total else 0.0
    avg_latency = round(sum(r["latency_ms"] for r in results) / total, 2) if total else 0.0

    report = {
        "total_cases": total,
        "passed": passed_count,
        "score_pct": score_pct,
        "avg_latency_ms": avg_latency,
        "results": results,
    }
    Path(args.out).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
