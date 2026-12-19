"use client";

import React, { useState } from "react";
import {
  Activity,
  CheckCircle2,
  Database,
  FileText,
  GitBranch,
  Inbox,
  Loader2,
  Lock,
  RefreshCw,
  Webhook,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  formatActionLabel,
  type AuditEvent,
  type EvalReport,
  type InterruptPayload,
  type PendingHitlItem,
  type RetrievedSource,
} from "@/lib/api";

interface ObservabilityPanelProps {
  evalReport: EvalReport | null;
  pendingInterrupt: InterruptPayload | null;
  sources: RetrievedSource[];
  citations: string[];
  auditEvents: AuditEvent[];
  auditUnauthorized: boolean;
  pendingQueue: PendingHitlItem[];
  queueUnauthorized: boolean;
  queueResolvingThreadId: string | null;
  queueRefreshing: boolean;
  onRefreshQueue: () => void;
  onResolveQueueItem: (
    threadId: string,
    approved: boolean,
    reviewerNote: string
  ) => void;
}

function fmtMs(ms: number | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function formatShortTime(iso: string): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function rerankToPercent(logit: number): string {
  if (!Number.isFinite(logit)) return "0%";
  const prob = 1 / (1 + Math.exp(-logit));
  return `${(prob * 100).toFixed(1)}%`;
}

function rrfToPercent(rrf: number): string {
  if (!Number.isFinite(rrf) || rrf <= 0) return "0%";
  const maxRrf = 2 / 61;
  const pct = Math.min(100, (rrf / maxRrf) * 100);
  return `${Math.round(pct)}%`;
}

export function ObservabilityPanel({
  evalReport,
  pendingInterrupt,
  sources,
  citations,
  auditEvents,
  auditUnauthorized,
  pendingQueue,
  queueUnauthorized,
  queueResolvingThreadId,
  queueRefreshing,
  onRefreshQueue,
  onResolveQueueItem,
}: ObservabilityPanelProps) {
  const [queueNotes, setQueueNotes] = useState<Record<string, string>>({});

  const coldMs =
    evalReport?.combined_cold_avg_latency_ms ?? evalReport?.cold_avg_latency_ms;
  const warmMs =
    evalReport?.combined_warm_avg_latency_ms ?? evalReport?.warm_avg_latency_ms;
  const coldP50 = evalReport?.cold_p50_latency_ms ?? coldMs;
  const coldP95 = evalReport?.cold_p95_latency_ms ?? coldMs;
  const warmP50 = evalReport?.warm_p50_latency_ms ?? warmMs;
  const warmP95 = evalReport?.warm_p95_latency_ms ?? warmMs;
  const evalHitPct =
    evalReport?.combined_cache_hit_rate_pct ?? evalReport?.cache_hit_rate_pct ?? 0;
  const hitsCount =
    evalReport?.combined_cache_hits ?? evalReport?.cache_hits ?? 0;
  const totalCount =
    evalReport?.combined_total_calls ?? evalReport?.total_cases ?? 0;

  const baseTotal = evalReport?.total_cases ?? 0;
  const basePassed = evalReport?.passed ?? 0;
  const liveTotal = evalReport?.live_total ?? 0;
  const livePassed = evalReport?.live_passed ?? 0;
  const combinedTotal = baseTotal + liveTotal;
  const combinedPassed = basePassed + livePassed;
  const combinedPct =
    combinedTotal > 0
      ? ((combinedPassed / combinedTotal) * 100).toFixed(1)
      : "—";

  return (
    <aside className="lg:col-span-4">
      <Card className="flex min-h-[520px] lg:h-[calc(100vh-116px)] flex-col gap-0 py-0 border-zinc-800/90 bg-zinc-900/50 text-zinc-100">
        <CardHeader className="px-4 pt-3 pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 text-emerald-400" />
            Live Observability &amp; Governance
          </CardTitle>
          <CardDescription className="text-xs text-zinc-400">
            Retrieval scores, supervisor inbox, and compliance audit logs
          </CardDescription>

          <div className="mt-2.5 grid grid-cols-3 gap-2">
            <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/90 px-2.5 py-2">
              <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                Cold RAG
              </div>
              <div className="mt-0.5 tabular-nums text-xs font-semibold text-emerald-400">
                {fmtMs(coldMs)}
              </div>
              <div className="mt-0.5 tabular-nums text-[10px] text-zinc-500">
                p50 {fmtMs(coldP50)} · p95 {fmtMs(coldP95)}
              </div>
            </div>
            <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/90 px-2.5 py-2">
              <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                Warm Cache
              </div>
              <div className="mt-0.5 tabular-nums text-xs font-semibold text-emerald-400">
                {fmtMs(warmMs)}
              </div>
              <div className="mt-0.5 tabular-nums text-[10px] text-zinc-500">
                p50 {fmtMs(warmP50)} · p95 {fmtMs(warmP95)}
              </div>
            </div>
            <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/90 px-2.5 py-2">
              <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                Cache Hits
              </div>
              <div className="mt-0.5 tabular-nums text-xs font-semibold text-emerald-400">
                {totalCount > 0 ? `${evalHitPct}%` : "—"}{" "}
                <span className="text-[10px] font-normal text-zinc-500">
                  ({hitsCount}/{totalCount})
                </span>
              </div>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-950/90 px-2.5 py-2">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <div>
                <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                  Live Evals
                </div>
                <div className="text-[10px] text-zinc-400">
                  Total Calls:{" "}
                  <span className="tabular-nums font-semibold text-zinc-200">
                    {combinedTotal}
                  </span>
                </div>
              </div>
            </div>
            <div className="text-right">
              <div className="tabular-nums text-xs font-semibold text-emerald-400">
                {combinedTotal > 0 ? `${combinedPct}% Pass` : "Loading..."}
              </div>
              <div className="tabular-nums text-[10px] text-zinc-500">
                {combinedPassed}/{combinedTotal} passed
                {typeof evalReport?.avg_faithfulness === "number" && (
                  <> · Judge {evalReport.avg_faithfulness.toFixed(2)}</>
                )}
              </div>
            </div>
          </div>

          <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 p-2 text-[10px]">
            <div className="flex items-center gap-1.5 text-zinc-300">
              <Database className="h-3.5 w-3.5 text-emerald-400" />
              <span>Hybrid RAG</span>
            </div>
            <div className="flex items-center gap-1.5 text-zinc-300">
              <GitBranch className="h-3.5 w-3.5 text-emerald-400" />
              <span>{pendingInterrupt ? "HITL Paused" : "Graph Ready"}</span>
            </div>
            <div className="flex items-center gap-1.5 text-zinc-300">
              <Webhook className="h-3.5 w-3.5 text-sky-400" />
              <span>n8n ({auditEvents.length})</span>
            </div>
          </div>
        </CardHeader>

        <Separator className="bg-zinc-800" />

        <CardContent className="flex min-h-0 flex-1 flex-col overflow-hidden pt-3 pb-3">
          <Tabs defaultValue="evidence" className="flex min-h-0 flex-1 flex-col">
            <TabsList className="grid w-full grid-cols-3 bg-zinc-950">
              <TabsTrigger value="evidence" className="px-1.5 text-[11px]">
                <FileText className="mr-1 h-3 w-3 shrink-0" />
                Sources ({sources.length})
              </TabsTrigger>
              <TabsTrigger value="queue" className="px-1.5 text-[11px]">
                <Inbox className="mr-1 h-3 w-3 shrink-0" />
                Queue ({pendingQueue.length})
                {pendingQueue.length > 0 && (
                  <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-400" />
                )}
              </TabsTrigger>
              <TabsTrigger value="automation" className="px-1.5 text-[11px]">
                <Webhook className="mr-1 h-3 w-3 shrink-0" />
                Audit ({auditEvents.length})
              </TabsTrigger>
            </TabsList>

            {/* Tab 1: Hybrid RAG Sources */}
            <TabsContent
              value="evidence"
              className="mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto pr-2 pb-4"
            >
              {citations.length > 0 && (
                <div className="mb-3">
                  <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
                    Verified Policy Citations
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {citations.map((c) => (
                      <Badge
                        key={c}
                        className="bg-emerald-500/15 text-[10px] text-emerald-300"
                      >
                        {c}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {sources.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                  Send a message in this conversation to inspect ranked
                  knowledge chunks and Cross-Encoder scores.
                </div>
              ) : (
                <div className="pr-1">
                  <div className="space-y-2.5">
                    {sources.map((src) => (
                      <div
                        key={src.id}
                        className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="font-semibold text-emerald-300">
                            {src.source}
                          </span>
                          <Badge
                            variant="outline"
                            className="border-zinc-700 text-[10px] text-zinc-400"
                          >
                            {src.category}
                          </Badge>
                        </div>
                        <p className="mb-2 leading-relaxed text-zinc-300">
                          {src.text}
                        </p>
                        <div className="flex items-center gap-3 text-[11px] text-zinc-500">
                          <span title={`Cross-Encoder raw logit: ${src.rerank_score.toFixed(4)}`}>
                            Rerank:{" "}
                            <span className="font-medium text-emerald-400">
                              {rerankToPercent(src.rerank_score)}
                            </span>
                          </span>
                          <span>&bull;</span>
                          <span title={`Raw RRF score: ${src.rrf_score.toFixed(4)}`}>
                            Hybrid RRF: {rrfToPercent(src.rrf_score)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </TabsContent>

            {/* Tab 2: Pending Supervisor Queue (Cross-Thread HITL Inbox) */}
            <TabsContent
              value="queue"
              className="mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto pr-2 pb-4"
            >
              {queueUnauthorized ? (
                <div className="rounded-lg border border-amber-500/30 bg-zinc-950 p-5 text-center text-xs">
                  <div className="mx-auto mb-2 flex h-8 w-8 items-center justify-center rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-300">
                    <Lock className="h-4 w-4" />
                  </div>
                  <div className="font-semibold text-zinc-200">
                    Supervisor Inbox Restricted (401)
                  </div>
                  <p className="mt-1.5 leading-relaxed text-zinc-400">
                    Cross-thread HITL approvals require supervisor authentication
                    (<code className="text-zinc-200">X-Admin-Token</code>). Trigger a
                    refund to test the security block, or unlock via{" "}
                    <span className="text-amber-300">Supervisor Locked</span> in
                    the header.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 pr-1">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Pending approvals across all threads</span>
                    <button
                      type="button"
                      onClick={onRefreshQueue}
                      disabled={queueRefreshing}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-2.5 w-2.5 ${
                          queueRefreshing ? "animate-spin" : ""
                        }`}
                      />
                      Refresh
                    </button>
                  </div>

                  {pendingQueue.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                      No pending supervisor approvals right now. Open another
                      tab as a customer and request a refund or GDPR deletion to
                      watch it arrive here live.
                    </div>
                  ) : (
                    pendingQueue.map((item) => {
                      const isBusy = queueResolvingThreadId === item.thread_id;
                      const orderId =
                        typeof item.payload?.order_id === "string" ||
                        typeof item.payload?.order_id === "number"
                          ? String(item.payload.order_id)
                          : null;
                      const queryText =
                        typeof item.payload?.query === "string"
                          ? item.payload.query
                          : "";
                      const reasonText =
                        typeof item.payload?.reason === "string"
                          ? item.payload.reason
                          : "";
                      const noteVal =
                        queueNotes[item.thread_id] ??
                        "Approved from Supervisor Inbox.";

                      return (
                        <div
                          key={item.thread_id}
                          className="rounded-lg border border-amber-500/35 bg-zinc-950 p-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <Badge className="bg-amber-500/20 text-[10px] text-amber-300">
                                {formatActionLabel(item.action_type)}
                              </Badge>
                              {orderId && (
                                <span className="font-mono text-[11px] font-semibold text-zinc-200">
                                  #{orderId}
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-zinc-500">
                              {formatShortTime(item.created_at)}
                            </span>
                          </div>

                          {queryText && (
                            <p className="mt-2 rounded border border-zinc-800/80 bg-zinc-900/70 px-2 py-1.5 text-[11px] text-zinc-200">
                              &ldquo;{queryText}&rdquo;
                            </p>
                          )}
                          {reasonText && (
                            <p className="mt-1.5 text-[11px] text-zinc-400">
                              {reasonText}
                            </p>
                          )}

                          <div className="mt-1.5 font-mono text-[10px] text-zinc-500 truncate">
                            Thread: {item.thread_id}
                          </div>

                          <Input
                            value={noteVal}
                            onChange={(e) =>
                              setQueueNotes((prev) => ({
                                ...prev,
                                [item.thread_id]: e.target.value,
                              }))
                            }
                            placeholder="Supervisor note..."
                            className="mt-2 h-7 border-zinc-800 bg-zinc-900 text-[11px] text-zinc-200"
                          />

                          <div className="mt-2.5 flex items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={isBusy}
                              onClick={() =>
                                onResolveQueueItem(item.thread_id, true, noteVal)
                              }
                              className="h-7 flex-1 bg-emerald-600 text-[11px] text-white hover:bg-emerald-500"
                            >
                              {isBusy ? (
                                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                              ) : (
                                <CheckCircle2 className="mr-1 h-3 w-3" />
                              )}
                              Approve
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              disabled={isBusy}
                              onClick={() =>
                                onResolveQueueItem(item.thread_id, false, noteVal)
                              }
                              className="h-7 flex-1 text-[11px]"
                            >
                              <XCircle className="mr-1 h-3 w-3" />
                              Reject
                            </Button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </TabsContent>

            {/* Tab 3: n8n Webhook & Audit Log */}
            <TabsContent
              value="automation"
              className="mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto pr-2 pb-4"
            >
              {auditUnauthorized ? (
                <div className="rounded-lg border border-amber-500/30 bg-zinc-950 p-5 text-center text-xs">
                  <div className="mx-auto mb-2 flex h-8 w-8 items-center justify-center rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-300">
                    <Lock className="h-4 w-4" />
                  </div>
                  <div className="font-semibold text-zinc-200">
                    Compliance Audit Restricted (401)
                  </div>
                  <p className="mt-1.5 leading-relaxed text-zinc-400">
                    Persistent SQLite &amp; n8n webhook logs require supervisor
                    authentication (<code className="text-zinc-200">X-Admin-Token</code>).
                    Trigger a HITL refund or use{" "}
                    <span className="text-amber-300">Supervisor Locked</span> in
                    the header to verify token auth.
                  </p>
                </div>
              ) : auditEvents.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                  No HITL webhook events triggered in this chat yet. Try
                  requesting a refund or account deletion.
                </div>
              ) : (
                <div className="pr-1">
                  <div className="space-y-2.5">
                    {auditEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sky-300">
                            {ev.event}
                          </span>
                          <Badge
                            variant="outline"
                            className={
                              ev.status === "rejected"
                                ? "border-red-500/40 text-[10px] text-red-300"
                                : "border-emerald-500/40 text-[10px] text-emerald-300"
                            }
                          >
                            {ev.status}
                          </Badge>
                        </div>
                        <p className="mt-1.5 text-zinc-300">{ev.detail}</p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-500">
                          <span>Action: {formatActionLabel(ev.actionType)}</span>
                          <div className="flex items-center gap-2">
                            {ev.requestId && ev.requestId !== "-" && (
                              <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[9.5px] text-zinc-400">
                                {ev.requestId}
                              </span>
                            )}
                            <span>{ev.timestamp}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </aside>
  );
}
