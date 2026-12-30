"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Gauge,
  Layers,
  Lock,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArchitectureModal } from "@/components/support/ArchitectureModal";
import { fetchEvalReport, type EvalReport } from "@/lib/api";

function fmtMs(ms: number | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export default function TelemetryPage() {
  const [evalReport, setEvalReport] = useState<EvalReport | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  async function loadTelemetry() {
    setRefreshing(true);
    try {
      const report = await fetchEvalReport();
      setEvalReport(report);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    let active = true;
    fetchEvalReport()
      .then((report) => {
        if (active) setEvalReport(report);
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, []);

  const totalCalls = evalReport?.combined_total_calls ?? 0;
  const offlinePassed = evalReport?.passed ?? 0;
  const livePassed = evalReport?.live_passed ?? 0;
  const totalPassed = offlinePassed + livePassed;
  const passPct =
    totalCalls > 0 ? ((totalPassed / totalCalls) * 100).toFixed(1) : "—";

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-zinc-950 text-zinc-100">
      <header className="relative z-20 border-b border-zinc-800/90 bg-zinc-950/95 backdrop-blur lg:sticky lg:top-0">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
              <Activity className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm font-semibold sm:text-base">
                  System Telemetry &amp; Live Evals
                </h1>
                <Badge
                  variant="outline"
                  className="border-emerald-500/35 bg-emerald-500/10 text-[10px] text-emerald-300"
                >
                  Production Observability
                </Badge>
              </div>
              <p className="text-[11px] text-zinc-400">
                Real-time RAG latency percentiles, semantic cache efficiency, LLM-as-a-Judge faithfulness &amp; architecture
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              <ShoppingBag className="h-3.5 w-3.5 text-emerald-400" />
              Customer Storefront
            </Link>
            <Link
              href="/supervisor/login"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Supervisor Console
            </Link>
            <ArchitectureModal evalReport={evalReport} />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={loadTelemetry}
              className="h-8 border-zinc-700 bg-zinc-900 text-xs text-zinc-200 hover:bg-zinc-800"
            >
              <RefreshCw
                className={`mr-1.5 h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1360px] space-y-6 px-4 py-6 sm:px-6">
        {/* KPI Row */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="border-zinc-800 bg-zinc-900/60 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-xs font-medium text-zinc-400">
                <span>Cold RAG Latency</span>
                <Gauge className="h-4 w-4 text-emerald-400" />
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="font-mono text-2xl font-bold text-zinc-100">
                {fmtMs(evalReport?.combined_cold_avg_latency_ms)}
              </div>
              <p className="mt-1 font-mono text-[11px] text-zinc-400">
                p50 {fmtMs(evalReport?.cold_p50_latency_ms)} · p95{" "}
                {fmtMs(evalReport?.cold_p95_latency_ms)}
              </p>
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900/60 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-xs font-medium text-zinc-400">
                <span>Warm Semantic Cache</span>
                <Zap className="h-4 w-4 text-emerald-400" />
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="font-mono text-2xl font-bold text-emerald-400">
                {fmtMs(evalReport?.combined_warm_avg_latency_ms)}
              </div>
              <p className="mt-1 font-mono text-[11px] text-zinc-400">
                p50 {fmtMs(evalReport?.warm_p50_latency_ms)} · p95{" "}
                {fmtMs(evalReport?.warm_p95_latency_ms)}
              </p>
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900/60 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-xs font-medium text-zinc-400">
                <span>Cache Hit Rate</span>
                <Database className="h-4 w-4 text-emerald-400" />
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="font-mono text-2xl font-bold text-zinc-100">
                {evalReport ? `${evalReport.combined_cache_hit_rate_pct ?? 0}%` : "—"}
              </div>
              <p className="mt-1 font-mono text-[11px] text-zinc-400">
                {evalReport?.combined_cache_hits ?? 0} / {totalCalls} cached responses
              </p>
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900/60 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-xs font-medium text-zinc-400">
                <span>Live Evals &amp; Judge</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="font-mono text-2xl font-bold text-emerald-400">
                {passPct === "—" ? "—" : `${passPct}% Pass`}
              </div>
              <p className="mt-1 font-mono text-[11px] text-zinc-400">
                {totalPassed}/{totalCalls} calls
                {typeof evalReport?.avg_faithfulness === "number"
                  ? ` · Judge ${evalReport.avg_faithfulness.toFixed(2)}`
                  : ""}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Production Architecture & Security Stack Breakdown */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Card className="border-zinc-800 bg-zinc-900/50 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Layers className="h-4 w-4 text-emerald-400" />
                1. Hybrid RAG + Cross-Encoder
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs leading-relaxed text-zinc-400">
              Combines ChromaDB dense vector search with a cached BM25 lexical index via Reciprocal Rank Fusion (RRF), refined by a Cross-Encoder reranker (`ms-marco-MiniLM-L-6-v2`) that gates query rewrites without extra LLM calls.
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900/50 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Lock className="h-4 w-4 text-amber-300" />
                2. Multi-Supervisor RBAC &amp; Atomic Locks
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs leading-relaxed text-zinc-400">
              HS256 JWT authentication, role-tiered refund limits ($500 Support Lead vs $5,000 Finance Manager), double-proof password confirmation on $500+ payouts, and SQLite WAL atomic locks (`409 Conflict`) preventing double refunds.
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900/50 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                3. Defense-in-Depth Guardrails
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs leading-relaxed text-zinc-400">
              Strict `role: system` vs `role: user` channel separation, &lt;1ms prompt-injection pre-filter, Luhn-verified credit card &amp; SSN redaction on both Frontend (`localStorage` safe) and Backend, plus secret output sanitization.
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900/50 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Cpu className="h-4 w-4 text-emerald-400" />
                4. Instant Multi-Model Failover
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs leading-relaxed text-zinc-400">
              Zero-retry OpenAI SDK client (`max_retries=0`) fails over immediately across `gpt-oss-20b`, `gpt-oss-120b`, and `llama-3.3-70b-versatile` on 429 rate limits, paired with real-time SSE token streaming.
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900/50 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                5. LLM-as-a-Judge Faithfulness
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs leading-relaxed text-zinc-400">
              Automated 100-case RAG evaluation suite plus LLM-as-a-Judge groundedness audit (`0.85` avg faithfulness, `90%` grounded) ensuring answers preserve exact policy numbers without hallucination.
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-zinc-900/50 text-zinc-100">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Database className="h-4 w-4 text-emerald-400" />
                6. Structured JSON Logs &amp; n8n Audit
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs leading-relaxed text-zinc-400">
              Every HTTP request carries a correlated `X-Request-ID` across structured JSON logs, SQLite audit trails, and non-blocking HMAC-signed n8n webhook notifications for enterprise Ops teams.
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
