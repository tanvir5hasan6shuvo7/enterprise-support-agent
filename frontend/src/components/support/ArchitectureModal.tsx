"use client";

import React from "react";
import { Cpu } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { EvalReport } from "@/lib/api";

interface ArchitectureModalProps {
  evalReport: EvalReport | null;
}

export function ArchitectureModal({ evalReport }: ArchitectureModalProps) {
  const combinedTotal =
    evalReport ? evalReport.total_cases + (evalReport.live_total ?? 0) : 0;
  const combinedPassed =
    evalReport ? evalReport.passed + (evalReport.live_passed ?? 0) : 0;
  const liveWarmMs =
    evalReport?.combined_warm_avg_latency_ms ?? evalReport?.warm_avg_latency_ms;
  const warmCacheLabel =
    typeof liveWarmMs === "number" && Number.isFinite(liveWarmMs) && liveWarmMs > 0
      ? `Warm Cache Hit (~${
          liveWarmMs >= 1000
            ? `${(liveWarmMs / 1000).toFixed(1)}s`
            : `${Math.round(liveWarmMs)}ms`
        })`
      : "Warm Cache Hit";

  return (
    <Dialog>
      <DialogTrigger className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-emerald-500/50 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.2)] transition hover:bg-emerald-500/25">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400"></span>
        </span>
        View Architecture
      </DialogTrigger>
      <DialogContent className="!flex !flex-col gap-3 !w-[92vw] !max-w-[92vw] max-h-[85dvh] overflow-y-auto overflow-x-hidden border-zinc-800 bg-zinc-900 p-3.5 text-zinc-100 sm:!max-w-3xl sm:p-6">
        <DialogHeader className="min-w-0 pr-6 text-left">
          <DialogTitle className="flex flex-wrap items-center gap-1.5 text-sm sm:text-base break-words">
            <Cpu className="h-4 w-4 text-emerald-400" />
            System Architecture &amp; Execution Pipeline
            <Badge
              variant="outline"
              className="border-emerald-500/30 bg-emerald-500/10 text-[10px] font-medium text-emerald-300"
            >
              Live Architecture
            </Badge>
          </DialogTitle>
          <DialogDescription className="text-xs text-zinc-400 break-words whitespace-normal">
            Sandbox: Single-Node SQLite (WAL) • Production Target: PostgreSQL + Dedicated LLM Inference
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-zinc-300">
          <div className="mb-1 font-semibold text-emerald-300">
            What Problem This Solves
          </div>
          <p className="leading-relaxed text-zinc-300">
            Automates repetitive support queries with cited, policy-grounded answers. Refunds and GDPR deletions never execute automatically: they are validated for order IDs and duplicates upfront, pause for supervisor approval via LangGraph interrupts, dispatch non-blocking n8n webhooks, and write to an append-only audit trail.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 pt-1 text-xs sm:grid-cols-3">
          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5">
            <div className="text-[11px] text-zinc-400">HITL Governance</div>
            <div className="mt-0.5 text-sm font-bold text-emerald-300">
              Deterministic Gate
            </div>
            <div className="text-[10px] text-zinc-500">
              Admin-guarded Refunds &amp; GDPR
            </div>
          </div>
          <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-2.5">
            <div className="text-[11px] text-zinc-400">Observability</div>
            <div className="mt-0.5 text-sm font-bold tabular-nums text-sky-300">
              {combinedTotal > 0
                ? `${((combinedPassed / combinedTotal) * 100).toFixed(1)}% pass (${combinedPassed}/${combinedTotal})`
                : "Live Tracking"}
            </div>
            <div className="text-[10px] text-zinc-500">
              {typeof evalReport?.avg_faithfulness === "number"
                ? `p50/p95 · Judge ${evalReport.avg_faithfulness.toFixed(2)} faithfulness`
                : "Latency p50/p95, cache hits, traces"}
            </div>
          </div>
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-2.5">
            <div className="text-[11px] text-zinc-400">Safeguards</div>
            <div className="mt-0.5 text-sm font-bold text-amber-300">
              Rate Limit + Idempotent Refunds
            </div>
            <div className="text-[10px] text-zinc-500">
              Pre-HITL &amp; atomic SQLite lock
            </div>
          </div>
        </div>

        <div className="w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
          <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-zinc-400">
            <span>Execution Flow</span>
            <span className="text-[10px] text-zinc-500 sm:hidden">
              Swipe horizontally →
            </span>
          </div>
          <div className="w-full overflow-x-auto pb-1">
            <svg
              viewBox="0 0 780 205"
              className="h-auto w-full min-w-[620px] sm:min-w-0"
              role="img"
              aria-label="Agent Execution Pipeline Diagram"
            >
              <defs>
                <marker id="arrow-emerald" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#34d399" />
                </marker>
                <marker id="arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#fbbf24" />
                </marker>
                <marker id="arrow-sky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
                </marker>
                <marker id="arrow-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#fb7185" />
                </marker>
              </defs>

              <path d="M 290 36 L 290 14 L 690 14 L 690 32" fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="4 3" markerEnd="url(#arrow-sky)" />
              <text x="490" y="10" textAnchor="middle" fill="#7dd3fc" fontSize="9.5" fontWeight="600">
                {warmCacheLabel}
              </text>

              <rect x="8" y="36" width="84" height="40" rx="8" fill="#18181b" stroke="#3f3f46" strokeWidth="1.2" />
              <text x="50" y="53" textAnchor="middle" fill="#e4e4e7" fontSize="11" fontWeight="600">User Query</text>
              <text x="50" y="67" textAnchor="middle" fill="#a1a1aa" fontSize="8.5">+ X-Request-ID</text>

              <line x1="92" y1="56" x2="114" y2="56" stroke="#34d399" strokeWidth="1.5" markerEnd="url(#arrow-emerald)" />

              <rect x="118" y="36" width="96" height="40" rx="8" fill="#18181b" stroke="#10b981" strokeWidth="1.2" />
              <text x="166" y="53" textAnchor="middle" fill="#6ee7b7" fontSize="11" fontWeight="600">Intent Router</text>
              <text x="166" y="67" textAnchor="middle" fill="#a1a1aa" fontSize="9">Risk &amp; Precheck</text>

              <line x1="214" y1="56" x2="236" y2="56" stroke="#34d399" strokeWidth="1.5" markerEnd="url(#arrow-emerald)" />

              <rect x="240" y="36" width="100" height="40" rx="8" fill="#0c4a6e" stroke="#38bdf8" strokeWidth="1.2" />
              <text x="290" y="53" textAnchor="middle" fill="#e0f2fe" fontSize="11" fontWeight="600">Cache Check</text>
              <text x="290" y="67" textAnchor="middle" fill="#7dd3fc" fontSize="9">Safe Queries Only</text>

              <line x1="340" y1="56" x2="362" y2="56" stroke="#34d399" strokeWidth="1.5" markerEnd="url(#arrow-emerald)" />

              <rect x="366" y="36" width="108" height="40" rx="8" fill="#18181b" stroke="#3f3f46" strokeWidth="1.2" />
              <text x="420" y="53" textAnchor="middle" fill="#e4e4e7" fontSize="11" fontWeight="600">Hybrid RAG</text>
              <text x="420" y="67" textAnchor="middle" fill="#a1a1aa" fontSize="9">BM25 + ChromaDB</text>

              <line x1="474" y1="56" x2="496" y2="56" stroke="#34d399" strokeWidth="1.5" markerEnd="url(#arrow-emerald)" />

              <rect x="500" y="36" width="96" height="40" rx="8" fill="#18181b" stroke="#3f3f46" strokeWidth="1.2" />
              <text x="548" y="53" textAnchor="middle" fill="#e4e4e7" fontSize="11" fontWeight="600">Reranker</text>
              <text x="548" y="67" textAnchor="middle" fill="#a1a1aa" fontSize="9">Cross-Encoder</text>

              <line x1="596" y1="56" x2="618" y2="56" stroke="#34d399" strokeWidth="1.5" markerEnd="url(#arrow-emerald)" />

              <rect x="622" y="36" width="136" height="40" rx="8" fill="#064e3b" stroke="#10b981" strokeWidth="1.2" />
              <text x="690" y="53" textAnchor="middle" fill="#ecfdf5" fontSize="11" fontWeight="600">Answer</text>
              <text x="690" y="67" textAnchor="middle" fill="#a7f3d0" fontSize="8.5">SSE Stream + Citations</text>

              <path d="M 166 76 L 166 138 L 278 138" fill="none" stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="4 3" markerEnd="url(#arrow-amber)" />
              <text x="174" y="112" fill="#fcd34d" fontSize="9.5" fontWeight="600">High-Risk (Refund / GDPR)</text>

              <rect x="274" y="114" width="150" height="46" rx="8" fill="#451a03" stroke="#f59e0b" strokeWidth="1.2" />
              <text x="349" y="132" textAnchor="middle" fill="#fde68a" fontSize="11" fontWeight="600">HITL Approval Gate</text>
              <text x="349" y="145" textAnchor="middle" fill="#fcd34d" fontSize="8.5">SQLite WAL + X-Admin-Token</text>

              <line x1="424" y1="130" x2="486" y2="130" stroke="#34d399" strokeWidth="1.5" markerEnd="url(#arrow-emerald)" />
              <text x="455" y="122" textAnchor="middle" fill="#6ee7b7" fontSize="8.5" fontWeight="600">Auth Approve</text>

              <rect x="490" y="110" width="122" height="40" rx="8" fill="#0c4a6e" stroke="#38bdf8" strokeWidth="1.2" />
              <text x="551" y="127" textAnchor="middle" fill="#e0f2fe" fontSize="10.5" fontWeight="600">n8n Webhooks</text>
              <text x="551" y="141" textAnchor="middle" fill="#7dd3fc" fontSize="8.5">Email, Slack &amp; CRM</text>

              <line x1="612" y1="130" x2="646" y2="130" stroke="#38bdf8" strokeWidth="1.5" markerEnd="url(#arrow-sky)" />

              <rect x="650" y="108" width="118" height="44" rx="8" fill="#18181b" stroke="#a855f7" strokeWidth="1.2" />
              <text x="709" y="127" textAnchor="middle" fill="#e9d5ff" fontSize="10.5" fontWeight="600">Audit Trail</text>
              <text x="709" y="141" textAnchor="middle" fill="#c084fc" fontSize="8.5">SQLite + Request ID</text>

              <path d="M 424 148 L 456 148 L 456 184 L 709 184 L 709 156" fill="none" stroke="#fb7185" strokeWidth="1.5" strokeDasharray="4 3" markerEnd="url(#arrow-rose)" />
              <text x="560" y="178" textAnchor="middle" fill="#fda4af" fontSize="9" fontWeight="600">
                Auth Reject (Safe Abort &amp; Log)
              </text>
            </svg>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="mr-1 text-[11px] font-medium text-zinc-400">
            Tech Stack:
          </span>
          {["FastAPI", "LangGraph", "ChromaDB", "BM25", "Cross-Encoder", "n8n", "SQLite WAL", "Next.js", "Docker"].map(
            (tech) => (
              <span
                key={tech}
                className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] font-medium text-zinc-300"
              >
                {tech}
              </span>
            )
          )}
        </div>

        <div className="grid gap-3 py-1 text-xs">
          <div className="w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <div className="font-semibold text-emerald-300">
              1. Hybrid Retrieval + Reranking
            </div>
            <p className="mt-1 text-zinc-400">
              Combines ChromaDB dense vector search and a cached BM25 lexical index via Reciprocal Rank Fusion (RRF), refined by a Cross-Encoder reranker whose score drives retrieval sufficiency without extra LLM calls.
            </p>
          </div>
          <div className="w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <div className="font-semibold text-amber-300">
              2. Authenticated LangGraph HITL Gate &amp; Supervisor Inbox
            </div>
            <p className="mt-1 text-zinc-400">
              High-risk intents (refunds, GDPR deletion) are pre-validated for order IDs and duplicates, then pause in WAL-mode SQLite checkpoints. Resuming approvals, viewing the cross-tab Supervisor Queue, or reading audit logs fails closed behind <code className="text-zinc-200">X-Admin-Token</code> while locked customer tabs sync live.
            </p>
          </div>
          <div className="w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <div className="font-semibold text-sky-300">
              3. n8n Webhooks, Request Tracing &amp; Faithfulness Evals
            </div>
            <p className="mt-1 text-zinc-400">
              Dispatches authenticated, non-blocking n8n events (<code className="text-zinc-200">hitl.pending_approval</code> &amp; <code className="text-zinc-200">hitl.resolved</code>), correlates every request via <code className="text-zinc-200">X-Request-ID</code> JSON logs, and supports LLM-as-a-Judge faithfulness scoring in <code className="text-zinc-200">eval_rag.py</code>.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
