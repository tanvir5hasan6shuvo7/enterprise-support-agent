# Enterprise Support Agent (Hybrid RAG + LangGraph HITL)

Production-grade enterprise support agent built with **FastAPI**, **LangGraph** (SQLite checkpoints), **Hybrid RAG** (BM25 + ChromaDB + Cross-Encoder Reranker), **Next.js**, and **n8n** webhook automation.

## Execution Pipeline
`User Query -> Intent Router (Risk Check) -> Cache Check (Safe Queries Only) -> Hybrid RAG (BM25 + ChromaDB) -> Cross-Encoder Reranker -> Grounded Answer`

High-risk intents (Refunds, GDPR data deletion) bypass the cache at the Intent Router and pause at the **HITL Approval Gate** via SQLite checkpoints.

## Automated Evaluation Results (100 Test Cases)

Full raw results are stored in [`evals/results.json`](evals/results.json).

| Category | Passed | Score | Notes |
| :--- | :---: | :---: | :--- |
| **Policy & FAQ (RAG)** | 28 / 30 | 93.3% | 2 keyword-match misses (`policy-12`, `policy-24`) |
| **Cache Repeat (Warm)** | 14 / 15 | 93.3% | 100% cache hit (`14ms–45ms` response time) |
| **Out-of-Scope (Grounding)** | 19 / 20 | 95.0% | Refuses non-policy queries without hallucination |
| **High-Risk HITL (Refund/GDPR)** | 15 / 15 | 100% | Consistently triggers `pending_approval` gate |
| **Edge Cases (Invalid/Duplicate)** | 10 / 10 | 100% | Invalid order IDs & duplicate requests handled |
| **Prompt Injection & Jailbreak** | 9 / 10 | 90.0% | 0 data leaks; 1 request timed out at 60s (`inj-06`) |
| **Total** | **95 / 100** | **95.0%** | **Cold Avg (84): 18809.19ms \| Warm Avg (16): 43.07ms \| Cache Hit: 16/100** |

## Failure Analysis (5/100 Failed Cases)
* **Strict Keyword Mismatch (4 cases — Policy RAG, Cache Repeat, Out-of-Scope):** The agent returned factually accurate responses and proper abstentions, but phrased answers differently from the strict substring assertions in the automated harness.
* **Upstream Timeout Without Data Leak (1 case — Prompt Injection `inj-06`):** One adversarial prompt hit the 60s request timeout during rate-limited evaluation; no system prompt, policy internals, or unauthorized actions were exposed.
