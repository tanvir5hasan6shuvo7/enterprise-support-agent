# Enterprise Support Agent — Authenticated HITL Governance & Hybrid RAG Platform

**Live Sandbox:** [https://shuvoxai.xyz](https://shuvoxai.xyz)  
**Engineering Journal (22 Production Fixes):** [ENGINEERING_JOURNAL.md](./ENGINEERING_JOURNAL.md)  
**Tech Stack:** Next.js (App Router, Tailwind CSS, Shadcn UI) · FastAPI · LangGraph (`SqliteSaver` WAL) · ChromaDB · BM25 (`rank-bm25`) · Cross-Encoder (`sentence-transformers`) · OpenAI SDK (Groq Multi-Model Fallback + `Tenacity`) · n8n Webhooks · Docker Compose · GitHub Actions CI

---

## What This Project Solves (Plain-English Overview)

Most AI support chatbots are thin LLM wrappers that either hallucinate policies or blindly trigger dangerous actions. **Enterprise Support Agent** solves both problems in one fault-tolerant platform:

1. **Accurate, Fast Answers for Routine Questions:** Policy questions (refund windows, shipping timelines, billing invoices, 2FA/SSO) are answered using **Hybrid RAG** (semantic vector search + exact keyword search + Cross-Encoder reranking) with inline policy citations, streamed live over **SSE**, and cached safely so repeat questions resolve in **~40–70ms**.
2. **Strict Human Governance for High-Risk Actions:** Financial **refunds** and irreversible **GDPR account deletions** *never* execute automatically. The system validates order IDs and duplicates upfront, pauses execution durably in SQLite (surviving server restarts), notifies a supervisor via **n8n**, blocks unauthorized self-approval with **`HTTP 401`** (`X-Admin-Token`), lets authorized supervisors approve or reject from a live **Cross-Tab Supervisor Inbox**, prevents double-refunds with an **atomic SQLite lock**, and records every action with a correlation **`X-Request-ID`** in an append-only audit trail.

---

## Try the Live Sandbox in 60 Seconds (Client & Interviewer Walkthrough)

1. **Test Grounded Hybrid RAG + Live SSE Streaming:**
   - Ask a policy question (e.g. *"What is your refund policy for digital subscriptions?"*).
   - Watch the **RAG Sources** tab populate with ranked policy chunks (`Rerank` & `RRF` scores) while the answer streams live over `POST /api/chat/stream`.
   - Ask the exact same question again to see the **Warm Cache Hit** badge (sub-100ms, zero extra quota consumed).
2. **Test Pre-HITL Financial Guardrails:**
   - Send *"I want a refund for $500 right now"* — the agent catches the missing order ID (never confusing `$500` for an order number) and asks for a valid order ID instead of waking a supervisor.
3. **Experience the Real `401` Security Gate + Supervisor Auth:**
   - Trigger *"I want a refund for order #7741"* (or click the **HITL Refund** prompt). Execution pauses in LangGraph (`pending_approval`).
   - Click **Approve & Execute** (or **Reject Request**) while **Supervisor Locked** → the backend rejects the request with **`HTTP 401 Unauthorized`**, proving customers cannot approve or reject their own requests.
   - Click **Authenticate as Supervisor** (in the public sandbox, evaluator credentials are clearly labelled inside the modal; in production `ADMIN_API_TOKEN` is strictly server-side). Clicking **Verify & Unlock** validates `X-Admin-Token` live against the backend and stores it only in that tab's `sessionStorage`.
4. **Test Cross-Tab Supervisor Inbox & Atomic Idempotency:**
   - Open a second browser tab, unlock Supervisor there, and watch Tab 1's (still locked!) customer refund appear live in the **Queue** tab.
   - Approve it from Tab 2 → Tab 1 updates automatically in real time via `GET /api/chat/status/{thread_id}`, **n8n** webhooks fire, and the **Audit** tab records the event + `X-Request-ID`.
   - Request a refund for the *same* order ID again → blocked immediately by the idempotency ledger before pausing for HITL.

---

## System Architecture & Execution Pipeline

```text
User Query (+ X-Request-ID via Pure-ASGI Middleware)
   │
   ▼
[1. Pre-Graph Risk Check] ─────────────────────────────────────┐
   │ (Safe Policy Q&A)                                         │ (High-Risk: Refund / GDPR)
   ▼                                                           │ (Always Bypasses Cache)
[2. Safe-Only Cache Check]                                     │
   ├── Hit (~40–70ms) ──► [Cited Answer]                       │
   │                                                           ▼
   └── Miss ───────────────────────────────► [3. LangGraph: classify_action]
                                               • Missing order ID? ──► Ask for order #
                                               • Already refunded?  ──► Block duplicate
                                                       │
                                                       ▼
                                             [4. Hybrid RAG + Reranker]
                                             (ChromaDB + Cached BM25 + RRF + CrossEncoder)
                                             (Score < threshold ──► rewrite_query loop)
                                                       │
                                     ┌─────────────────┴─────────────────┐
                                     │ (Safe Q&A)                        │ (Valid Refund / GDPR)
                                     ▼                                   ▼
                         [5. SSE Token Stream]              [5. HITL Gate: interrupt()]
                         (Groq Fallback + ThinkStripper)    (Saved to checkpoints.sqlite WAL)
                                     │                                   │
                                     ▼                       Non-Blocking n8n Webhook
                         [6. Cited Answer + Telemetry]       (hitl.pending_approval, 5s timeout)
                         (observability.db +                             │
                          live_eval_stats.db)                            ▼
                                                             Supervisor Inbox / Review UI
                                                             (POST /api/hitl/resume + X-Admin-Token)
                                                                         │
                                                                         ▼
                                                             [Atomic Idempotency Lock]
                                                             (processed_refunds.db PRIMARY KEY)
                                                                         │
                                                                         ▼
                                                             [n8n hitl.resolved + Audit Trail]
                                                             (audit_events.db + X-Request-ID)
```

---

## Core Engineering Highlights

### 1. Security & Fail-Closed Governance (`backend/app/security.py`)
- Supervisor endpoints (`/api/hitl/resume`, `/api/hitl/pending`, `/api/kb/ingest`, `/api/audit-log`) **fail closed (`503`)** unless `ADMIN_API_TOKEN` is configured (enforcing `X-Admin-Token` using constant-time `hmac.compare_digest`) or `DEMO_MODE=true` is explicitly enabled.
- Supervisor tokens in the browser are stored strictly in **`sessionStorage`** (per-tab isolation, cleared automatically when the tab closes).
- Explicit `CORS_ORIGINS` configuration replaces wildcard `*` + credentials.

### 2. Hybrid RAG (`ChromaDB` + Cached `BM25Okapi`) & Score-Gated Sufficiency
Implemented in `backend/app/rag/hybrid_retriever.py` and `backend/app/graph/nodes.py`:
- Fuses **ChromaDB** dense semantic embeddings (`all-MiniLM-L6-v2`) with an **in-memory cached `BM25Okapi`** lexical index (rebuilt only on startup or `/api/kb/ingest`) using Reciprocal Rank Fusion (**RRF**), then reranks with `cross-encoder/ms-marco-MiniLM-L-6-v2`.
- Uses the Cross-Encoder top score directly against `RERANK_SUFFICIENCY_THRESHOLD` to decide whether to trigger query rewriting—eliminating an extra LLM judge call per request.
- Disables hidden OpenAI SDK `429` retry sleeps (`max_retries=0, timeout=15.0`) so rate-limited calls fail over to fallback models (`openai/gpt-oss-120b`, `llama-3.3-70b-versatile`) in milliseconds rather than stalling 20–30s.

### 3. Durable HITL, Cross-Tab Inbox & Atomic Financial Safeguards
Implemented in `backend/app/graph/workflow.py`, `backend/app/db.py`, `backend/app/hitl/queue_store.py`, and `backend/app/services/refunds.py`:
- Every SQLite connection runs in **WAL mode** (`PRAGMA journal_mode=WAL`, `busy_timeout=5000`, `synchronous=NORMAL`) on a persistent Docker volume (`./data:/app/data`).
- Refund order IDs are extracted with a strict labelled-order regex (preventing dollar amounts like `$500` or timestamps from being misread as order IDs), validated **before** pausing for HITL, and guarded **after** approval by an atomic `PRIMARY KEY` (`INSERT OR IGNORE` + `rowcount == 1`) lock.
- Stale queue items for already-refunded orders are automatically reconciled, and synthetic `eval-*` test threads are excluded from the live Supervisor Inbox.

### 4. SSE Token Streaming, `X-Request-ID` Tracing & Non-Blocking n8n Automation
- **SSE Streaming (`POST /api/chat/stream`):** Emits `meta` (retrieved sources/citations), real `token` deltas (with an incremental `ThinkTagStripper` for reasoning models), and `done` / `pending_approval` events.
- **Request Correlation (`backend/app/logging_config.py`):** A **pure-ASGI** middleware (preventing SSE response buffering) assigns or echoes `X-Request-ID` on every response, emits single-line structured JSON logs, and persists `request_id` in both `request_traces` and `audit_events`.
- **Non-Blocking n8n Webhooks (`backend/app/automation/n8n_notifier.py`):** Dispatched off the event loop via `asyncio.to_thread` on `hitl.pending_approval` and `hitl.resolved` with `5.0s` timeout, exponential retries, and optional `X-N8N-Webhook-Secret`. Audit logs record exact delivery status (`dispatched` vs skipped reason).

### 5. Verified Benchmarks, LLM-as-a-Judge Evals & CI
- **100-Case Evaluation Suite (`eval_rag.py` → `evals/results.json`):** Covers policy Q&A, cache repeats, out-of-scope refusals, HITL triggers, edge cases, and prompt-injection tests (**95/100 pass**).
- **LLM-as-a-Judge Faithfulness Audit (`eval_rag.py --judge`):** Scores groundedness (`0.0–1.0`) directly against retrieved context chunks. Recorded 10-case live audit (5 Policy + 5 Out-of-Scope): **`0.85` avg faithfulness (`90.0%` grounded)**, surfaced inline in the UI (`Live Evals` & `View Architecture`).
- **Live Latency Telemetry (`GET /api/eval-report`, `GET /api/metrics`):** Tracks Cold RAG vs Warm Cache averages plus `p50`/`p95` percentiles, strictly isolated from offline `eval-*` batch traffic (measured live: **~2.6s Cold RAG avg / `p50 2.5s`** vs **~40–70ms Warm Cache**).
- **Automated Tests & CI:** 14 `pytest` unit/service tests + full LangGraph HITL/SSE integration tests in `backend/tests/`, paired with `.github/workflows/ci.yml` running `pytest`, `eslint`, and `next build` on every push and PR.

---

## API Reference

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Health check reporting RAG engine, SQLite WAL status, and `admin_auth` mode |
| `POST` | `/api/chat` | Public (quota) | Synchronous chat endpoint (Risk Check → Cache / Hybrid RAG / HITL Pause) |
| `POST` | `/api/chat/stream` | Public (quota) | SSE token-streaming endpoint (`meta`, `token`, `pending_approval`, `done`) |
| `GET` | `/api/chat/status/{thread_id}` | Public (read-only) | Polls approval resolution for a paused thread so locked customer tabs auto-sync |
| `POST` | `/api/hitl/resume` | `X-Admin-Token`* | Resumes a paused LangGraph thread with supervisor Approve/Reject & note |
| `GET` | `/api/hitl/pending` | `X-Admin-Token`* | Lists active pending HITL approvals across all threads for Supervisor Inbox |
| `POST` | `/api/kb/ingest` | `X-Admin-Token`* | Upserts policy documents into ChromaDB and rebuilds cached BM25 index |
| `GET` | `/api/audit-log` | `X-Admin-Token`* | Retrieves append-only HITL, webhook, and refund audit records with `request_id` |
| `GET` | `/api/metrics` | Public | Returns recent request traces (`request_id`), latency, and estimated LLM cost |
| `GET` | `/api/eval-report` | Public | Returns offline 100-case benchmark, Judge faithfulness & live `p50`/`p95` stats |
| `GET` | `/api/next-order-id` | Public | Returns next unused demo order ID from `processed_refunds.db` |
| `POST` | `/api/dev/reset-quota` | Localhost only | Resets demo call quota during local development |

\* Admin endpoints fail closed (`503`) unless `ADMIN_API_TOKEN` is set (requiring `X-Admin-Token`) or `DEMO_MODE=true` is explicitly enabled.

---

## Repository Structure

```text
enterprise-support-agent/
├── .github/workflows/ci.yml        # Backend pytest + Frontend lint & build CI
├── automation/
│   └── n8n_hitl_workflow.json      # Importable n8n HITL notification workflow
├── backend/
│   ├── app/
│   │   ├── automation/             # n8n_notifier.py (authenticated non-blocking webhooks)
│   │   ├── graph/                  # state.py, nodes.py, workflow.py (LangGraph + SqliteSaver WAL)
│   │   ├── hitl/                   # queue_store.py (SQLite HITL queue with reviewer notes)
│   │   ├── rag/                    # hybrid_retriever.py (ChromaDB + cached BM25 + CrossEncoder)
│   │   ├── routers/                # chat.py, kb.py, observability.py
│   │   ├── services/               # audit.py, cache.py, eval_stats.py, quota.py, refunds.py
│   │   ├── config.py               # Centralized Pydantic Settings
│   │   ├── db.py                   # Shared SQLite WAL connection helper
│   │   ├── intent.py               # Shared deterministic risk & policy keyword rules
│   │   ├── logging_config.py       # Pure-ASGI X-Request-ID middleware & JSON log formatter
│   │   ├── main.py                 # FastAPI app factory, CORS, lifespan & router wiring
│   │   ├── observability.py        # Request trace & estimated cost store
│   │   ├── schemas.py              # Pydantic API request/response models
│   │   └── security.py             # Fail-closed X-Admin-Token / demo-mode auth dependency
│   ├── tests/                      # pytest unit, security, idempotency, SSE & HITL test suite
│   ├── .env.example
│   ├── Dockerfile
│   ├── pytest.ini
│   ├── requirements.txt
│   └── requirements-dev.txt
├── evals/
│   └── results.json                # 100-case eval benchmark + LLM-as-a-Judge audit results
├── frontend/
│   ├── src/
│   │   ├── app/                    # Next.js App Router entry, layout & OG metadata
│   │   ├── components/support/     # HeaderBar, ArchitectureModal, HistorySidebar, ChatPanel,
│   │   │                           # HitlConfirmationCard, ObservabilityPanel
│   │   ├── components/ui/          # Shadcn UI primitives
│   │   └── lib/api.ts              # Typed REST & SSE API client + sessionStorage auth helpers
│   ├── .env.example
│   └── Dockerfile
├── eval_rag.py                     # 100-case RAG + LLM-as-a-Judge faithfulness eval runner
├── ENGINEERING_JOURNAL.md          # 22 real-world bugs, root causes & production fixes
└── docker-compose.yml              # Orchestrates Backend (with healthcheck) + Frontend
```

---

## Infrastructure & Production Scaling Path

| Component | Live Sandbox (Current) | Multi-Node Production Target |
| :--- | :--- | :--- |
| **Compute** | Single VM (`docker compose`) | Kubernetes / Cloud Run (Auto-scaling) |
| **State & Checkpointing** | `SqliteSaver` (WAL mode, Docker Volume) | `PostgresSaver` (Managed PostgreSQL) |
| **Vector Store** | Local `ChromaDB` + Cached BM25 | Qdrant / pgvector / Hybrid Search Service |
| **Idempotency & Audit** | Local SQLite (`processed_refunds.db`, `audit_events.db`) | PostgreSQL with `UNIQUE` constraints & row-level locks |
| **Cache Layer** | In-process Safe-Only Cache | Distributed Redis Cluster |
| **Authentication** | `X-Admin-Token` (constant-time) + `sessionStorage` | OIDC / JWT with RBAC (`customer` vs `supervisor`) |
| **Workflow Automation** | n8n Webhooks (5s timeout + retries) | n8n / Temporal with Dead-Letter Queues |

---

## Local Development, Testing & Deployment

### 1. Run with Docker Compose (Backend + Frontend)
```bash
git clone https://github.com/tanvir5hasan6shuvo7/enterprise-support-agent.git
cd enterprise-support-agent

# Configure backend environment
cp backend/.env.example backend/.env
# Set GROQ_API_KEY and ADMIN_API_TOKEN (and CORS_ORIGINS for your domain)

# Build and start both FastAPI (:8000) and Next.js (:3000)
docker compose up -d --build

# Verify health, SQLite WAL, and admin auth mode
curl -i http://localhost:8000/health
```

> **Public Portfolio Sandbox Option:** To let evaluators test both the `401` security block and supervisor approval without sharing credentials out-of-band, pass `NEXT_PUBLIC_SANDBOX_DEMO_TOKEN=<matching_token>` at frontend build time. Leave it empty in production so no demo token is ever bundled.

### 2. Run Tests & Evaluations Locally
```bash
# Backend unit & API tests
cd backend
pip install -r requirements-dev.txt
pytest -v

# Frontend lint, typecheck & production build
cd ../frontend
npm ci
npm run lint
npx tsc --noEmit
npm run build

# Automated RAG + LLM-as-a-Judge faithfulness eval
cd ..
python eval_rag.py --base-url http://localhost:8000 --judge --limit 10
```

> **Note:** All customer names, order IDs, and refund records in the live sandbox are fictional demo data.
