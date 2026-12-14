# Enterprise Support Agent — Production-Grade HITL & Hybrid RAG System

**Live Sandbox:** [https://shuvoxai.xyz](https://shuvoxai.xyz)  
**Stack:** Next.js (App Router, Tailwind CSS, Shadcn UI) · FastAPI · LangGraph (`SqliteSaver` WAL) · ChromaDB · BM25 (`rank-bm25`) · Cross-Encoder (`sentence-transformers`) · OpenAI SDK (Multi-Model Fallback + `Tenacity`) · n8n Webhooks · Docker Compose (GCP VM)

---

## Executive Summary

The **Enterprise Support Agent** is a fault-tolerant, human-in-the-loop (HITL) AI support platform engineered for high-stakes enterprise workflows. It automates repetitive policy inquiries with cited, grounded answers while enforcing **deterministic governance gates** for sensitive actions such as **financial refunds** and **GDPR account deletions**.

Unlike standard LLM wrappers, this system is built for **reliability, observability, and auditability**:
- **Zero-Hallucination Grounding:** Hybrid retrieval combining **ChromaDB** dense vector search and **BM25 (`BM25Okapi`)** lexical search, followed by **Cross-Encoder** reranking and inline source citations.
- **220x Faster Repeat Queries:** Safe-only caching reduces Cold RAG latency (~2.9s) down to **~13ms (Warm Cache)** while strictly excluding high-risk actions from the cache.
- **Crash-Resilient HITL Approvals:** Stateful **LangGraph** execution with durable **`SqliteSaver`** checkpointing (WAL mode) mounted on Docker volumes ensures pending supervisor approvals survive container restarts.
- **Financial Safeguards & Non-Blocking Automation:** Atomic refund locking (`processed_refunds.db`) prevents double-refunds under concurrent requests, paired with an append-only audit trail (`audit_events.db`) and authenticated, non-blocking **n8n** webhooks.

---

## System Architecture & Execution Pipeline

```text
User Query (POST /api/chat)
   │
   ▼
[1. Intent Router] ──────────────────────────────────────────┐
   │                                                         │
   │ (Safe Policy Q&A)                                       │ (High-Risk Action: Refund / GDPR)
   ▼                                                         ▼
[2. Safe-Only Cache Check]                           [Deterministic HITL Gate]
   ├── Hit (~13ms) ──► [Cited Answer]                        │
   │                                                 LangGraph interrupt()
   └── Miss (~2.9s)                                  (State saved to checkpoints.sqlite)
         │                                                   │
         ▼                                           Non-Blocking n8n Webhook
[3. Hybrid RAG Retrieval]                            (X-N8N-Webhook-Secret, 5s timeout)
   (ChromaDB Vector + BM25Okapi)                             │
         │                                                   ▼
         ▼                                           Supervisor Review UI
[4. Cross-Encoder Reranker]                          (POST /api/hitl/resume)
   (sentence-transformers)                                   │
         │                                                   ▼
         ▼                                           [Atomic Idempotency Check]
[5. LLM Synthesis + Sanitizer]                       (processed_refunds.db lock)
   (Multi-Model Fallback + Tenacity)                         │
         │                                                   ▼
         ▼                                           [n8n Execution + Audit Trail]
[6. Cited Answer + Telemetry]                        (audit_events.db)
   (live_eval_stats.db)
```

---

## Core Architectural Deep Dive (Interview & Client Walkthrough)

### 1. Intent-First Routing & Safe-Only Caching
Every incoming query hits the **Intent Router** *before* touching the cache.
- **Why this order matters:** Checking the cache first risks returning stale responses for sensitive actions or bypassing the HITL approval gate.
- **Performance Impact:** Safe policy inquiries resolve from the warm cache in **~13ms**, while uncached Cold RAG queries complete in **~2.9s** (monitored live via `p50` median and `p95` tail latency).

### 2. Hybrid RAG (`ChromaDB` + `BM25Okapi`) & Cross-Encoder Reranking
Implemented in `backend/app/rag/hybrid_retriever.py`:
- **Hybrid Retrieval:** Combines **ChromaDB** dense embeddings with **`BM25Okapi`** sparse keyword scoring so exact identifiers (order IDs, policy codes) are never missed alongside semantic meaning.
- **Cross-Encoder Reranking:** Re-scores top candidate chunks using `sentence-transformers` `CrossEncoder` to surface the most relevant context before synthesis.
- **Resilient LLM Synthesis (`backend/app/graph/nodes.py`):** Iterates through a configured `candidate_models` fallback list on rate-limits or empty responses, backed by **`Tenacity`** retries, source deduplication, and response sanitization.

### 3. Durable HITL Governance (`LangGraph` + `SqliteSaver`)
Implemented in `backend/app/graph/workflow.py` and `backend/app/graph/nodes.py`:
- **Pause (`interrupt()`):** When a refund or GDPR deletion is detected, the graph pauses execution via LangGraph's `interrupt()`, serializing the full state under a unique `thread_id` into `data/checkpoints.sqlite` (running in SQLite **WAL mode** for safe concurrent reads/writes).
- **Resume (`POST /api/hitl/resume`):** When a supervisor approves or rejects the action, FastAPI invokes the graph with `Command(resume=decision)` and the same `thread_id`, resuming from the exact paused node.
- **Crash Resilience:** Because `data/` is mounted on a **persistent Docker volume**, pending approvals survive backend container restarts.

### 4. Idempotency, Audit Trail & Non-Blocking n8n Automation
- **Atomic Refund Lock (`data/processed_refunds.db`):** Prevents duplicate refunds from double-clicks, network retries, or concurrent race conditions.
- **Persistent Audit Trail (`data/audit_events.db`):** Logs every approval, rejection, and workflow event permanently, exposed via `GET /api/audit-log`.
- **Non-Blocking Webhooks (`backend/app/automation/n8n_notifier.py`):** Dispatches events to n8n via `httpx` with a `5.0s` timeout and optional `X-N8N-Webhook-Secret` header authentication. If n8n is unreachable or unconfigured, it fails gracefully without blocking the user response.

### 5. Live Observability & Automated Evals
Implemented in `backend/app/observability.py` and `eval_rag.py`:
- **Real-Time Telemetry (`GET /api/metrics`):** Tracks Cold RAG vs. Warm Cache latency, `p50`/`p95` percentiles (isolated from offline eval spikes), and cache hit rates stored in `data/live_eval_stats.db`.
- **Automated Evaluation Suite (`GET /api/eval-report`):** Runs a 100-case RAG evaluation suite (`evals/results.json`, `data/eval_report.json`) alongside live pass-rate tracking (**96.99% live pass rate**).

---

## API Reference (`backend/app/main.py`)

| Method | Endpoint | Tag | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | System | Health check returning RAG & HITL queue status |
| `POST` | `/api/chat` | Support Agent | Main conversational endpoint (Intent → Cache/RAG or HITL Pause) |
| `POST` | `/api/hitl/resume` | HITL Admin | Resumes a paused LangGraph thread with supervisor decision |
| `GET` | `/api/hitl/pending` | HITL Admin | Lists pending high-risk actions awaiting supervisor review |
| `POST` | `/api/kb/ingest` | Knowledge Base | Ingests policy documents into ChromaDB & BM25 index |
| `GET` | `/api/audit-log` | Compliance | Retrieves immutable HITL approval/rejection audit records |
| `GET` | `/api/metrics` | Observability | Returns live Cold/Warm latency (`p50`/`p95`) and cache hit stats |
| `GET` | `/api/eval-report` | Observability | Returns automated RAG evaluation pass rates |
| `GET` | `/api/next-order-id` | Demo Helper | Generates sequential demo order IDs for sandbox testing |
| `POST` | `/api/dev/reset-quota` | Dev Tools | Resets demo rate-limit quota during testing |

---

## Repository Structure

```text
enterprise-support-agent/
├── automation/
│   └── n8n_hitl_workflow.json     # Importable n8n HITL notification workflow
├── backend/
│   ├── app/
│   │   ├── automation/            # n8n_notifier.py (authenticated non-blocking webhooks)
│   │   ├── graph/                 # workflow.py (LangGraph + SqliteSaver), nodes.py
│   │   ├── hitl/                  # HITL queue & atomic refund safeguards
│   │   ├── rag/                   # hybrid_retriever.py (ChromaDB + BM25 + CrossEncoder)
│   │   ├── routers/               # chat.py
│   │   ├── config.py              # Pydantic Settings
│   │   ├── main.py                # FastAPI app & API routes
│   │   └── observability.py       # p50/p95 latency & eval telemetry
│   ├── Dockerfile
│   └── requirements.txt
├── data/                          # Persistent Docker Volume (SQLite DBs & ChromaDB)
│   ├── chroma_db/
│   ├── checkpoints.sqlite         # LangGraph state checkpoints (WAL mode)
│   ├── processed_refunds.db       # Atomic idempotency store
│   ├── audit_events.db            # Immutable audit trail
│   └── live_eval_stats.db         # Real-time observability metrics
├── frontend/                      # Next.js App Router + Tailwind CSS + Shadcn UI
├── eval_rag.py                    # 100-case automated RAG evaluation script
├── ENGINEERING_JOURNAL.md         # 11 real-world bugs, root causes & stack solutions
└── docker-compose.yml             # Multi-container orchestration (GCP VM)
```

---

## Infrastructure & Production Scaling Path

| Component | Live Sandbox (Current) | Multi-Node Production Target |
| :--- | :--- | :--- |
| **Compute** | GCP VM (Docker Compose) | Kubernetes / Cloud Run (Auto-scaling) |
| **State & Checkpointing** | `SqliteSaver` (WAL mode, Docker Volume) | `PostgresSaver` (Managed PostgreSQL) |
| **Vector Store** | Local `ChromaDB` | Qdrant / pgvector / Pinecone |
| **Idempotency & Audit** | Local SQLite (`processed_refunds.db`, `audit_events.db`) | PostgreSQL with `UNIQUE` constraints & row-level locks |
| **Cache Layer** | In-process Safe-Only Cache | Distributed Redis Cluster |
| **Workflow Automation** | n8n Webhooks (5s non-blocking timeout) | n8n / Temporal with Dead-Letter Queues |

---

## Local Development & Deployment

```bash
# Clone the repository
git clone https://github.com/tanvir5hasan6shuvo7/enterprise-support-agent.git
cd enterprise-support-agent

# Build and run both Frontend (Next.js) and Backend (FastAPI) containers
docker compose up -d --build

# Verify container health
docker ps
curl http://localhost:8000/health
```

> **Note:** All customer names, order IDs, and refund records in the live sandbox are fictional demo data.