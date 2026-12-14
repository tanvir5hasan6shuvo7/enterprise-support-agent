# Engineering Troubleshooting Journal — Enterprise Support Agent

This journal documents the 11 real-world engineering bugs, architectural bottlenecks, and deployment issues encountered while building and deploying **Enterprise Support Agent (`shuvoxai.xyz`)**. Each entry focuses on the **Root Cause** and the **exact Stack/Tool** used to resolve it.

---

### 1. Mobile Modal Overflow & Clipped Text (`0b36cb9`, `d149a32`, `c0b6a18`)
* **Problem:** On mobile viewports, opening the `View Architecture` modal caused the title, description, and right-hand edges of the cards to clip off-screen.
* **Root Cause:** Shadcn UI's `DialogContent` defaults to a CSS Grid layout. A `620px`-wide SVG architecture diagram inside the modal forced all grid children to stretch beyond the viewport width despite setting `w-[95vw]`.
* **Stack / Solution:** **Tailwind CSS + Shadcn UI** — Overrode `DialogContent` to `!flex !flex-col`, added `min-w-0` to child wrappers so text could wrap cleanly, and isolated the SVG diagram inside its own `overflow-x-auto` container.

### 2. Offline Eval Spikes Corrupting Live `p50`/`p95` Latency Metrics (`1187c5b`, `358bb4c`)
* **Problem:** Average latency hid tail-latency bottlenecks. After adding `p50` (median) and `p95` tracking, offline batch evaluation runs injected artificial latency spikes into the live dashboard.
* **Root Cause:** Offline evaluation metrics and live user traffic latency were aggregated without strict isolation.
* **Stack / Solution:** **FastAPI Telemetry + Next.js Observability UI** — Implemented dedicated `p50`/`p95` percentile calculations in the backend with a clean fallback to live averages so offline eval spikes never distort real-time observability.

### 3. SQLite State Drift Between Local Dev and GCP VPS (`6c15d90`, `5f8e1e0`)
* **Problem:** `processed_refunds.db` and `audit_events.db` diverged between the local development machine and the live GCP VM.
* **Root Cause:** SQLite is a local file-based database and does not natively replicate state across environments or containers.
* **Stack / Solution:** **Git + Docker Volume Mounts** — Synced the sandbox database files to the VPS and mounted them on persistent Docker volumes. This also validated the architectural requirement to migrate to managed **PostgreSQL** for multi-node production deployments.

### 4. High Cold RAG Latency & Retrieval Recall Gaps (`e5242d2`, `bb410a4`)
* **Problem:** Every policy query triggered a full RAG pipeline averaging ~2.9s (`Cold RAG`), which was slow and costly for repetitive questions. Additionally, pure vector search occasionally missed exact identifiers like policy codes or order IDs.
* **Root Cause:** No caching layer existed for repeat policy inquiries, and single-mode vector retrieval lacked lexical precision.
* **Stack / Solution:** **Hybrid RAG (BM25 + Vector Search) + Cross-Encoder Reranking + Safe-Only Caching** — Combined lexical and dense retrieval with Cross-Encoder reranking for grounding, and introduced a safe-only cache that drops repeat query latency from ~2.9s to **~13ms (`Warm Cache`)**.

### 5. High-Risk Actions Bypassing Governance via Premature Caching (`e5242d2`)
* **Problem:** Running `Cache Check` at the very start of the pipeline risked serving stale cached responses for sensitive actions (like refunds or GDPR deletions) or bypassing the HITL gate.
* **Root Cause:** Incorrect node ordering (`Cache Check -> Intent Router`) meant the system couldn't distinguish safe policy Q&A from high-risk actions before checking the cache.
* **Stack / Solution:** **LangGraph Conditional Routing** — Reordered the pipeline to **`Intent Router -> Cache Check`**. Now only safe policy inquiries touch the cache, while high-risk actions route deterministically to the HITL approval gate.

### 6. Duplicate Refunds from Double-Clicks or Network Retries (`427b1c1`, `5f8e1e0`)
* **Problem:** If a supervisor accidentally clicked "Approve" twice or a network retry re-sent the `/resume` request, the system risked issuing a duplicate refund for the same order.
* **Root Cause:** Financial action endpoints without idempotency tracking execute side effects every time a request arrives.
* **Stack / Solution:** **SQLite Idempotency Store (`processed_refunds.db`) + Persistent Audit Trail (`audit_events.db`)** — Added a dedicated idempotency check per order ID before executing refunds and logged every approval/rejection permanently to an append-only audit trail.

### 7. Race Conditions on Concurrent Refund Approvals (`bb410a4`)
* **Problem:** Even with a basic idempotency check, two concurrent approval requests hitting the backend within the same millisecond could both pass a standard `SELECT` before either wrote an `INSERT`.
* **Root Cause:** Non-atomic check-then-act (`SELECT` followed by `INSERT`) creates a classic TOCTOU (Time-of-Check to Time-of-Use) race condition.
* **Stack / Solution:** **SQLite Atomic Refund Lock / Transaction** — Implemented an atomic status check and lock in `processed_refunds.db` to guarantee strictly once-only execution even under concurrent requests.

### 8. LLM Encoding Glitches, Duplicate RAG Sources & Transient API Failures (`5716396`)
* **Problem:** LLM outputs occasionally contained malformed brackets/encoding artifacts, Hybrid RAG returned duplicate citations, and transient LLM API rate-limits or timeouts crashed the entire request.
* **Root Cause:** Lack of output sanitization, overlapping chunks between BM25 and Vector Search results, and no retry policy on external API calls.
* **Stack / Solution:** **Python (`Tenacity`) + Custom Response Sanitizer** — Added exponential backoff retries via `Tenacity`, implemented source deduplication before rendering citations, and added a response sanitizer.

### 9. Frontend Runtime Crash from Undefined State Reference (`f948dbc`)
* **Problem:** Sending a chat message (`sendChatMessage`) threw a runtime reference error on the frontend.
* **Root Cause:** During HITL workflow refactoring, a stale `approved` variable reference was left behind inside `sendChatMessage`.
* **Stack / Solution:** **TypeScript + Next.js** — Removed the undefined reference and tightened TypeScript state checks across the chat handler.

### 10. Windows UTF-8 Encoding Corruption & Deployment Friction (`47d7307`)
* **Problem:** Editing `page.tsx` on Windows broke special characters/icons due to UTF-8 encoding mismatches, and running the frontend natively on the Linux GCP VM caused environment inconsistencies.
* **Root Cause:** Windows PowerShell/editor default encodings conflicted with standard UTF-8 (without BOM), and local Node.js versions differed from the server.
* **Stack / Solution:** **UTF-8 Normalization + Docker (`Dockerfile`)** — Normalized file encoding and containerized the Next.js frontend with a dedicated `Dockerfile` orchestrated via Docker Compose.

### 11. Losing Pending HITL Approvals on Container Restart (`427b1c1`)
* **Problem:** Pausing a workflow for supervisor approval across separate HTTP requests (`/chat` and `/resume`) meant any backend restart would wipe in-memory conversation state.
* **Root Cause:** HTTP is stateless, and storing LangGraph state in RAM is volatile.
* **Stack / Solution:** **LangGraph (`SqliteSaver`, `interrupt()`, `Command(resume=...)`) + Docker Volumes** — Mapped every session to a persistent `thread_id` in SQLite backed by a Docker volume so pending approvals survive restarts.