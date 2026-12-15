# Engineering Troubleshooting Journal — Enterprise Support Agent

This journal documents **22 real-world engineering bugs, security gaps, performance bottlenecks, and deployment issues** encountered and resolved while building, hardening, and deploying **Enterprise Support Agent (`shuvoxai.xyz`)**. Each entry captures the **Problem**, **Root Cause**, and **exact Stack / Solution**.

---

## Phase 1: Initial Build & Sandbox Deployment (Entries 1–11)

### 1. Mobile Modal Overflow & Clipped Text (`0b36cb9`, `d149a32`, `c0b6a18`)
* **Problem:** On mobile viewports, opening the `View Architecture` modal caused the title, description, and right-hand edges of the cards to clip off-screen.
* **Root Cause:** Shadcn UI's `DialogContent` defaults to a CSS Grid layout. A `620px`-wide SVG architecture diagram inside the modal forced all grid children to stretch beyond the viewport width despite setting `w-[95vw]`.
* **Stack / Solution:** **Tailwind CSS + Shadcn UI** — Overrode `DialogContent` to `!flex !flex-col`, added `min-w-0` to child wrappers so text wraps cleanly, and isolated the SVG diagram inside its own `overflow-x-auto` container.

### 2. Offline Eval Spikes Corrupting Live `p50`/`p95` Latency Metrics (`1187c5b`, `358bb4c`)
* **Problem:** Average latency hid tail-latency bottlenecks. After adding `p50` (median) and `p95` tracking, offline batch evaluation runs distorted the live dashboard.
* **Root Cause:** Offline evaluation metrics and live user traffic latency were aggregated without strict isolation.
* **Stack / Solution:** **FastAPI Telemetry + Next.js Observability UI** — Implemented dedicated `p50`/`p95` percentile calculations in the backend with a clean fallback to live averages. *(Further hardened in Entry #16 by excluding `eval-*` thread IDs from `live_eval_stats.db`.)*

### 3. SQLite State Drift Between Local Dev and GCP VPS (`6c15d90`, `5f8e1e0`)
* **Problem:** `processed_refunds.db` and `audit_events.db` diverged between the local development machine and the live GCP VM, and committing binary `.db` files polluted Git history.
* **Root Cause:** SQLite is a local file-based database and does not replicate state across environments; tracking `.db` files in Git is an anti-pattern.
* **Stack / Solution:** **Git Hygiene + Docker Volume Mounts** — Untracked `data/*.db` from Git (`git rm --cached`), added `data/*.db` and `data/*.sqlite*` to `.gitignore`, and kept runtime state strictly on persistent Docker volumes (`./data:/app/data`), with managed **PostgreSQL** documented as the multi-node production target.

### 4. High Cold RAG Latency & Retrieval Recall Gaps (`e5242d2`, `bb410a4`)
* **Problem:** Every policy query triggered a full RAG + LLM pass, which was slow and costly for repetitive questions, and pure vector search occasionally missed exact policy terms or identifiers.
* **Root Cause:** No caching layer existed for repeat policy inquiries, and single-mode vector retrieval lacked lexical precision.
* **Stack / Solution:** **Hybrid RAG (BM25 + ChromaDB Vector Search) + RRF + Cross-Encoder Reranking + Safe-Only Caching** — Combined lexical and dense retrieval with Cross-Encoder reranking for grounding, and introduced a safe-only response cache dropping repeat policy queries from ~2.6s (`Cold RAG`) down to **~40–70ms (`Warm Cache`)**.

### 5. High-Risk Actions Bypassing Governance via Premature Caching (`e5242d2`)
* **Problem:** Running `Cache Check` at the start of the pipeline risked serving stale cached responses for sensitive actions (refunds or GDPR deletions) or bypassing the HITL gate.
* **Root Cause:** Checking the cache before evaluating risk meant high-risk messages could accidentally hit cached answers.
* **Stack / Solution:** **Shared Deterministic Intent Rules (`backend/app/intent.py`)** — Reordered execution to **`Risk Check -> Safe-Only Cache -> LangGraph`** and restricted cache writes exclusively to completed `action_type == "none"` queries.

### 6. Duplicate Refunds from Double-Clicks or Network Retries (`427b1c1`, `5f8e1e0`)
* **Problem:** If a supervisor accidentally clicked "Approve" twice or a network retry re-sent `/api/hitl/resume`, the system risked issuing a duplicate refund for the same order.
* **Root Cause:** Financial action endpoints without idempotency tracking execute side effects on every request.
* **Stack / Solution:** **SQLite Idempotency Store (`processed_refunds.db`) + Append-Only Audit Trail (`audit_events.db`)** — Tracked refunded `order_id`s permanently and logged every approval/rejection event.

### 7. Race Conditions on Concurrent Refund Approvals (`bb410a4`)
* **Problem:** Two concurrent approval requests arriving within the same millisecond could both pass a `SELECT` check before either executed `INSERT`.
* **Root Cause:** Classic TOCTOU (Time-of-Check to Time-of-Use) race condition in check-then-act logic.
* **Stack / Solution:** **SQLite Atomic `PRIMARY KEY` Lock (`INSERT OR IGNORE`)** — Made `order_id` the `PRIMARY KEY` in `processed_refunds` and checked `cursor.rowcount == 1` to guarantee strictly once-only execution under concurrency.

### 8. LLM Encoding Glitches, Duplicate RAG Sources & Transient API Failures (`5716396`)
* **Problem:** LLM outputs occasionally contained mojibake/curly-quote artifacts or email sign-offs, Hybrid RAG returned duplicate source badges, and transient upstream errors crashed requests.
* **Root Cause:** Missing response sanitizer, un-deduplicated citations, and lack of retry/fallback logic.
* **Stack / Solution:** **Tenacity + Multi-Model Fallback + Output Sanitizer** — Added response sanitization, citation deduplication, and multi-model fallback across Groq-hosted models.

### 9. Frontend Runtime Crash from Undefined State Reference (`f948dbc`)
* **Problem:** Sending a chat message threw a runtime reference error on the frontend.
* **Root Cause:** A stale `approved` variable reference remained inside `sendChatMessage` after HITL refactoring.
* **Stack / Solution:** **TypeScript + Next.js** — Removed the stale reference and enforced strict `tsc --noEmit` checking.

### 10. Windows UTF-8 Encoding Corruption & Deployment Friction (`47d7307`)
* **Problem:** Editing `page.tsx` on Windows corrupted UTF-8 characters/icons, and running Node natively on the Linux VM caused version drift.
* **Root Cause:** Default Windows encodings conflicted with UTF-8, and host Node versions differed from dev.
* **Stack / Solution:** **UTF-8 Normalization + Multi-Stage Dockerfiles** — Standardized UTF-8 encoding and containerized both backend and frontend via `docker-compose.yml`.

### 11. Losing Pending HITL Approvals on Container Restart (`427b1c1`)
* **Problem:** Pausing a workflow between `/api/chat` and `/api/hitl/resume` meant any backend restart wiped in-memory state.
* **Root Cause:** HTTP is stateless, and RAM-backed graph state is volatile.
* **Stack / Solution:** **LangGraph (`SqliteSaver`, `interrupt()`, `Command(resume=...)`) + Docker Volumes** — Persisted every paused thread under a `thread_id` in `data/checkpoints.sqlite` mounted on a Docker volume.

---

## Phase 2: Production Hardening, Security Audit & Senior-Level Upgrades (Entries 12–22)

### 12. Unauthenticated Admin/HITL Endpoints & Insecure Wildcard CORS
* **Problem:** `/api/hitl/resume`, `/api/hitl/pending`, `/api/kb/ingest`, and `/api/audit-log` were publicly accessible, allowing any user to self-approve their own refund or poison the knowledge base. CORS also combined `allow_origins=["*"]` with `allow_credentials=True`.
* **Root Cause:** No authentication dependency guarded supervisor endpoints, and CORS defaults were left permissive from prototyping.
* **Stack / Solution:** **FastAPI `Depends(require_admin)` (`backend/app/security.py`) + Constant-Time Token Check + `sessionStorage` Isolation** — Admin routes now **fail closed (`503`)** by default unless `ADMIN_API_TOKEN` is configured (enforcing `X-Admin-Token` via `hmac.compare_digest` to prevent timing attacks) or `DEMO_MODE=true` is explicitly enabled. On the frontend, supervisor tokens live strictly in per-tab `sessionStorage` so unlocking a Supervisor tab never leaks credentials into a Customer tab, and `CORS_ORIGINS` is explicitly configured.

### 13. Missing `$500` Policy Threshold in Knowledge Base & Per-Query BM25 Rebuild
* **Problem:** The seeded refund policy read `"Refunds exceeding  require mandatory supervisor/admin approval"` (missing `$500`), causing incomplete policy answers. Additionally, `HybridRAGRetriever.search_and_rerank()` pulled the entire ChromaDB collection and rebuilt `BM25Okapi` on every single query.
* **Root Cause:** Shell variable expansion stripped `$500` during an earlier edit, and BM25 had no in-memory index cache.
* **Stack / Solution:** **ChromaDB Auto-Repair + Cached In-Memory BM25 (`backend/app/rag/hybrid_retriever.py`)** — Restored `$500` with automatic startup repair for existing volumes, and cached `BM25Okapi` + `doc_map` behind a `threading.Lock`, rebuilding only on startup or `/api/kb/ingest`.

### 14. False-Positive Order ID Regex & Wasted Supervisor Interrupts
* **Problem:** Asking `"I want a refund for $500"` matched `500` as an order ID; missing order IDs caused `_mark_refund_processed(None)` to return `True`; and duplicate refunds were only caught *after* waking a human supervisor.
* **Root Cause:** Overly permissive digit regex (`\d{3,}`), fail-open `None` handling in the refund lock, and running `classify_action` at the end of the graph.
* **Stack / Solution:** **Strict Labelled Order Regex + Pre-HITL Graph Validation (`backend/app/services/refunds.py`, `backend/app/graph/workflow.py`)** — Restricted order extraction to explicitly labelled order numbers (`order #7741`, `order id: 7741`, `#7741`), made `mark_refund_processed(None)` return `False`, and moved `classify_action` to the **first node** of LangGraph so missing order IDs and already-refunded orders are rejected immediately before invoking `interrupt()`.

### 15. Unwired `notify_n8n()`, Missing SQLite WAL Mode, Dropped Reviewer Notes & 774-Line `main.py` Monolith
* **Problem:** Code review revealed `notify_n8n` was imported in `main.py` but never called (while audit logs claimed webhooks were dispatched), SQLite WAL mode was never enabled, `reviewer_note` wasn't passed to `mark_resolved()`, `eval_report_endpoint` was defined twice (second copy had an undefined variable), `_format_graph_output` was monkey-patched mid-file, and `routers/chat.py` was 123 lines of dead code.
* **Root Cause:** Rapid iterative patching directly inside `main.py` without module boundaries or automated tests.
* **Stack / Solution:** **Modular FastAPI Architecture (`routers/`, `services/`, `db.py`)** — Slimmed `main.py` from 774 lines to 50 lines; centralized SQLite connections in `backend/app/db.py` with `PRAGMA journal_mode=WAL`, `busy_timeout=5000`, and `synchronous=NORMAL`; wired non-blocking `asyncio.to_thread(notify_n8n, ...)` on both `hitl.pending_approval` and `hitl.resolved` with truthful delivery status in `audit_events`; persisted `reviewer_note` in `hitl_queue`; and removed hardcoded fallback eval numbers.

### 16. 29-Second Cold RAG Tail Spikes from Hidden OpenAI SDK Retries & Eval Burst Pollution
* **Problem:** Live `Cold RAG` `p95` spiked to `29.2s` even though normal queries averaged `~2.3s`.
* **Root Cause:** Two compounding bugs: (1) the `openai` Python SDK defaults to `max_retries=2`, sleeping `6s + 12s` on Groq `429 Too Many Requests` *before* our fallback loop could switch to the next healthy model, and (2) running `eval_rag.py` against the live backend recorded batch `429` spikes into `live_eval_stats.db` and left 19 synthetic `eval-*` threads in `hitl_queue`.
* **Stack / Solution:** **Instant Model Failover (`max_retries=0`) + Score-Gated Sufficiency + `eval-*` Isolation** — Disabled hidden SDK retries (`OpenAI(..., max_retries=0, timeout=15.0)`) with verified fallback models (`openai/gpt-oss-120b`, `llama-3.3-70b-versatile`) so `429` failover happens in **~2ms** instead of 24s; replaced the extra LLM sufficiency judge call with a Cross-Encoder `rerank_score` threshold; and excluded `eval-*` threads from `live_eval_stats.db` and `GET /api/hitl/pending`, bringing live Cold RAG back to **`~2.6s` avg (`p50 2.5s`, `p95 4.9s`)**.

### 17. ChromaDB 0.5 → 1.0 Rust Binding Panic on Mounted Volume
* **Problem:** Rebuilding the backend container with `chromadb 1.0.x` crashed at startup with `pyo3_runtime.PanicException: range start index 10 out of range for slice of length 9`.
* **Root Cause:** Existing `data/chroma_db/` files on the mounted volume were created with an incompatible `chromadb 0.5.x` binary layout.
* **Stack / Solution:** **Clean Index Rebuild + Pinned Dependency Bounds + Docker Healthcheck** — Recreated `data/chroma_db/` cleanly on `1.0.x`, pinned upper/lower bounds across `backend/requirements.txt`, and increased `docker-compose.yml` healthcheck `start_period` to `90s` to accommodate first-run model loading.

### 18. 13-Digit Timestamp Misread as Demo Order ID
* **Problem:** Sample refund prompts suddenly suggested `order #1797335066515` instead of `#7794`, and `/api/next-order-id` recursively scanned every `.db` file under `/app` using f-string SQL.
* **Root Cause:** The frontend ran `/#?(\d{4,})/` on `JSON.stringify(pendingInterrupt)`, which matched the 13-digit `Date.now()` timestamp inside `thread_id` (`chat-1797335066513-...`).
* **Stack / Solution:** **Direct Structured Field Access + Scoped Query** — Replaced the disk-wide `rglob` endpoint with a single parameterized query against `processed_refunds.db` bounded to `1000–999999`, and read `pendingInterrupt.payload.order_id` directly in the frontend.

### 19. Cross-Tab Duplicate Replies & Stale Refund Items in Supervisor Queue
* **Problem:** Occasionally a resolved HITL thread rendered the assistant's confirmation message twice, and stale pending refund threads for already-refunded orders remained actionable in the Supervisor Queue.
* **Root Cause:** The 3-second cross-tab status poller (`GET /api/chat/status/{thread_id}`) raced with a manual `POST /api/hitl/resume` response in the same tab, and `GET /api/hitl/pending` did not cross-check `processed_refunds.db`.
* **Stack / Solution:** **Poll-vs-Resume Race Guard + Queue Auto-Reconciliation** — Paused polling while `resuming` is active, added `onlyIfPending` + duplicate-content guards in `applyApiResult`, and updated `GET /api/hitl/pending` to automatically close and hide any pending refund whose `order_id` is already refunded.

### 20. SSE Streaming Buffering, Split `<think>` Tags & Scroll Tracking
* **Problem:** Adding token streaming introduced three subtle issues: Starlette's `BaseHTTPMiddleware` buffers streaming responses, reasoning models can split `<think>...</think>` tags across chunk boundaries, and `scrollIntoView({ block: "start" })` failed to follow streamed text downward or reveal the `HTTP 401` HITL alert box.
* **Root Cause:** Buffered middleware, stateless regex stripping, and static scroll targeting.
* **Stack / Solution:** **Pure-ASGI `RequestIdMiddleware` + Stateful `ThinkTagStripper` + Smart Auto-Scroll** — Implemented pure-ASGI `X-Request-ID` & structured JSON logging (`backend/app/logging_config.py`) with zero SSE buffering, built an incremental `ThinkTagStripper` for `/api/chat/stream`, added a 60fps `requestAnimationFrame` token renderer on the frontend, and tracked scroll-near-bottom state so live streaming and `HTTP 401` HITL blocks automatically scroll into view.

### 21. LLM-as-a-Judge Eval Failures (Windows BOM, Cloudflare 403 & Reasoning Token Cutoff)
* **Problem:** Running `eval_rag.py --judge` failed three ways: `GROQ_API_KEY` wasn't detected from `backend/.env`, Groq returned `HTTP 403 Forbidden`, and reasoning models returned empty JSON (`Expecting value: line 1 column 1`).
* **Root Cause:** Windows PowerShell UTF-8 BOM (`\ufeff`), Cloudflare blocking default `Python-urllib` User-Agent, and `max_tokens=220` getting consumed by reasoning tokens before JSON output.
* **Stack / Solution:** **Resilient Judge Client (`eval_rag.py`)** — Switched `.env` parsing to `utf-8-sig`, added a clean `User-Agent` header, increased `max_tokens=600` with `response_format: {"type": "json_object"}`, and added multi-model fallback with `429` backoff—producing a verified live audit of **`0.85` avg faithfulness (`90.0%` grounded)**.

### 22. 1,564-Line Frontend Monolith, React 19 Lint Violations & Missing CI
* **Problem:** All UI state, modals, chat, history, and observability lived in a single 1,564-line `page.tsx`; React 19 ESLint flagged synchronous `setState`-in-`useEffect` anti-patterns; `docker-compose.yml` only ran the backend; and there were no unit tests or CI checks.
* **Root Cause:** Rapid feature additions without component decomposition or automated test gates.
* **Stack / Solution:** **Component Architecture + `pytest` Suite + GitHub Actions CI** — Split `page.tsx` into 6 modular components (`HeaderBar`, `ArchitectureModal`, `HistorySidebar`, `ChatPanel`, `HitlConfirmationCard`, `ObservabilityPanel`), replaced synchronous effect `setState` with `useSyncExternalStore` and derived state (`0` ESLint/TypeScript errors), wired both `backend` (with healthcheck) and `frontend` in `docker-compose.yml`, wrote a 14-test `pytest` suite covering security/idempotency/WAL/SSE/request-ID/faithfulness, and added `.github/workflows/ci.yml`.
