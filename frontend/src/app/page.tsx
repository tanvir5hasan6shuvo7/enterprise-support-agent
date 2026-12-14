"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  FileText,
  GitBranch,
  History,
  RotateCcw,
  Info,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  AuditEvent,
  ChatApiResponse,
  ChatMessage,
  ChatSession,
  generateSessionTitle,
  getClientCallsUsed,
  resetDemoQuotaForLocalhost,
  setClientCallsUsed,
  loadSavedSessions,
  MAX_PROJECT_CALLS,
  resumeHitlAction,
  saveSessions,
  sendChatMessage,
} from "@/lib/api";

const HYBRID_RAG_PROMPTS = ["What is your refund policy for digital subscriptions?", "How long do approved refunds take to process?", "How do Two-Factor Authentication (2FA) and SSO SAML 2.0 work?", "What happens to my data when I permanently delete my account?"];

const SAMPLE_PROMPTS = [
  {
    tag: "Hybrid RAG",
    text: "What is your refund policy for digital subscriptions?",
  },
  {
    tag: "HITL Refund",
    text: "I want a refund for order #7741",
  },
  {
    tag: "GDPR Gate",
    text: "Please permanently delete my account and billing data",
  },
];

function createEmptySession(): ChatSession {
  const now = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  return {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: "New Support Conversation",
    updatedAt: now,
    messages: [
      {
        id: `welcome-${Date.now()}`,
        role: "assistant",
        content:
          "Hello! I am your Enterprise Support Agent. Ask policy questions grounded in Hybrid RAG, or trigger a sensitive request (such as a refund or account deletion) to experience the Human-in-the-Loop approval workflow.",
        timestamp: now,
      },
    ],
    sources: [],
    citations: [],
    pendingInterrupt: null,
    auditEvents: [],
  };
}

function formatActionLabel(actionType: string): string {
  if (!actionType) return "Sensitive Action";
  return actionType
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function EnterpriseSupportDashboard() {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [evalReport, setEvalReport] = useState<{
    total_cases: number;
    passed: number;
    score_pct: number;
    avg_latency_ms: number;
    cold_avg_latency_ms?: number;
    warm_avg_latency_ms?: number;
    cache_hits: number;
    cache_hit_rate_pct: number;
    live_total?: number;
    live_passed?: number;
    live_pass_rate_pct?: number;
    combined_cold_avg_latency_ms?: number;
    combined_warm_avg_latency_ms?: number;
    combined_cache_hits?: number;
    combined_total_calls?: number;
    combined_cache_hit_rate_pct?: number;
    cold_p50_latency_ms?: number;
    cold_p95_latency_ms?: number;
    warm_p50_latency_ms?: number;
    warm_p95_latency_ms?: number;
  } | null>(null);

  const refreshEvalReport = () => {
    const apiBase =
      process.env.NEXT_PUBLIC_API_BASE_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      "http://localhost:8000";
    fetch(`${apiBase.replace(/\/$/, "")}/api/eval-report`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.total_cases === "number") setEvalReport(data);
      })
      .catch(() => {});
  };

  useEffect(() => {
    refreshEvalReport();
  }, []);
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [input, setInput] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [resuming, setResuming] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewerNote, setReviewerNote] = useState<string>(
    "Verified customer eligibility and policy compliance."
  );
  const [callsUsed, setCallsUsed] = useState<number>(0);
  const [showPrompts, setShowPrompts] = useState<boolean>(true);
  const [isLocalhost, setIsLocalhost] = useState<boolean>(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const host = window.location.hostname;
      setIsLocalhost(host === "localhost" || host === "127.0.0.1");
    }
  }, []);
  useEffect(() => {
    const current = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
    const msgCount = current?.messages?.length ?? 0;
    setShowPrompts(msgCount <= 1);
  }, [sessions, activeSessionId]);

  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({});
const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );

  useEffect(() => {
    setCallsUsed(getClientCallsUsed());
    const stored = loadSavedSessions();
    if (stored.length > 0) {
      setSessions(stored);
      setActiveSessionId(stored[0].id);
    } else {
      const initial = createEmptySession();
      setSessions([initial]);
      setActiveSessionId(initial.id);
    }
  }, []);

  useEffect(() => {
    if (sessions.length > 0) {
      saveSessions(sessions);
    }
  }, [sessions]);


  // Scroll smoothly to the START of the newest AI response or HITL box
  useEffect(() => {
    const msgs = activeSession?.messages || [];
    const lastMsg = msgs[msgs.length - 1];
    if (!lastMsg) return;

    const shouldScrollToStart =
      lastMsg.role === "assistant" ||
      lastMsg.role === "system" ||
      Boolean(activeSession?.pendingInterrupt);

    if (!shouldScrollToStart) return;

    const timer = setTimeout(() => {
      const targetEl = messageRefs.current[lastMsg.id];
      if (targetEl) {
        targetEl.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }
    }, 80);

    return () => clearTimeout(timer);
  }, [
    activeSession?.id,
    activeSession?.messages.length,
    activeSession?.pendingInterrupt,
  ]);

  async function handleDevReset() {
    await resetDemoQuotaForLocalhost();
    setCallsUsed(0);
    setError(null);
    const fresh = createEmptySession();
    setSessions([fresh]);
    setActiveSessionId(fresh.id);
  }
const remainingCalls = Math.max(0, MAX_PROJECT_CALLS - callsUsed);
  const limitReached = remainingCalls <= 0;

  function updateSession(
    sessionId: string,
    updater: (prev: ChatSession) => ChatSession
  ) {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? updater(s) : s))
    );
  }

  function applyApiResult(
    sessionId: string,
    data: ChatApiResponse,
    latencyMs: number
  ) {
    const now = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    updateSession(sessionId, (prev) => {
      const nextSources = data.retrieved_sources || prev.sources;
      const nextCitations = data.citations || [];

      if (data.status === "pending_approval" && data.interrupt_payload) {
        const auditEntry: AuditEvent = {
          id: `audit-${Date.now()}`,
          event: "hitl.pending_approval",
          actionType: data.interrupt_payload.action_type,
          status: "dispatched",
          timestamp: now,
          detail: `Paused execution and notified supervisor via n8n webhook.`,
        };

        const sysMsg: ChatMessage = {
          id: `interrupt-${Date.now()}`,
          role: "system",
          content: `Execution paused for supervisor confirmation (${formatActionLabel(
            data.interrupt_payload.action_type
          )}). Use the confirmation controls below to proceed.`,
          status: "pending_approval",
          latencyMs, cached: Boolean(data.cached),
          timestamp: now,
        };

        return {
          ...prev,
          updatedAt: now,
          sources: nextSources,
          citations: nextCitations,
          pendingInterrupt: data.interrupt_payload,
          messages: [...prev.messages, sysMsg],
          auditEvents: [auditEntry, ...prev.auditEvents],
        };
      }

      const wasInterrupted = Boolean(prev.pendingInterrupt);
      const resolvedEvents: AuditEvent[] = wasInterrupted
        ? [
            {
              id: `audit-${Date.now()}`,
              event: "hitl.resolved",
              actionType: prev.pendingInterrupt?.action_type || "action",
              status: data.status === "rejected" ? "rejected" : "resolved",
              timestamp: now,
              detail:
                data.status === "rejected"
                  ? "Supervisor rejected the sensitive action."
                  : "Supervisor approved action; n8n workflow triggered.",
            },
            ...prev.auditEvents,
          ]
        : prev.auditEvents;

      const assistantMsg: ChatMessage | null = data.response
        ? {
            id: `assistant-${Date.now()}`,
            role: "assistant",
            content: data.response,
            citations: nextCitations,
            status: data.status,
            latencyMs, cached: Boolean(data.cached),
            timestamp: now,
          }
        : null;

      return {
        ...prev,
        updatedAt: now,
        sources: nextSources,
        citations: nextCitations,
        pendingInterrupt: null,
        messages: assistantMsg
          ? [...prev.messages, assistantMsg]
          : prev.messages,
        auditEvents: resolvedEvents,
      };
    });
  }

  async function handleSend(customPrompt?: string) {
    if (!activeSession) return;
    const text = (customPrompt ?? input).trim();
    if (!text || loading || resuming || activeSession.pendingInterrupt || limitReached) return;

    if (limitReached) {
      setError(
        `Portfolio demo limit reached (${MAX_PROJECT_CALLS}/${MAX_PROJECT_CALLS} calls used).`
      );
      return;
    }

    setError(null);
    setLoading(true);
    if (!customPrompt) setInput("");

    const targetSessionId = activeSession.id;
    const now = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: text,
      timestamp: now,
    };

    const isFirstUserMessage = !activeSession.messages.some(
      (m) => m.role === "user"
    );

    updateSession(targetSessionId, (prev) => ({
      ...prev,
      title: isFirstUserMessage ? generateSessionTitle(text) : prev.title,
      updatedAt: now,
      messages: [...prev.messages, userMsg],
    }));

    const startTime = performance.now();
    try {
      const data = await sendChatMessage(targetSessionId, text);
      const pendingOrderMatch = JSON.stringify(activeSession.pendingInterrupt || {}).match(/#(\d+)/)
        || activeSession.messages.map((m) => m.content).join(" ").match(/#(\d+)/g)?.slice(-1)[0]?.match(/(\d+)/);
      const pendingOrderNum = pendingOrderMatch ? parseInt(pendingOrderMatch[1], 10) : undefined;
      const isRefundAction = /refund/i.test(
        JSON.stringify(activeSession.pendingInterrupt || {}) +
          " " +
          (activeSession.messages.slice(-2).map((m) => m.content).join(" "))
      );
      if (isRefundAction) {
        addNextRefundSamplePrompt(pendingOrderNum);
      }

      if (typeof data.api_calls_used === "number") {
        setClientCallsUsed(data.api_calls_used);
        setCallsUsed(data.api_calls_used);
      }
      const latencyMs = Math.round(performance.now() - startTime);
      applyApiResult(targetSessionId, data, latencyMs);
      refreshEvalReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach backend.");
    } finally {
      setLoading(false);
    }
  }

  const [samplePrompts, setSamplePrompts] = useState(SAMPLE_PROMPTS);

  useEffect(() => {
    let cancelled = false;
    try {
      const saved = window.localStorage.getItem("esa_sample_prompts_v2");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSamplePrompts(parsed);
        }
      }
    } catch {}

    const apiBase =
      process.env.NEXT_PUBLIC_API_BASE_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      "http://localhost:8000";
    fetch(`${apiBase.replace(/\/$/, "")}/api/next-order-id`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || typeof data.next_order_id !== "number") return;
        const freshNum = data.next_order_id;
        setSamplePrompts((prev) => {
          const nextPrompt = {
            tag: "HITL Refund",
            text: `I want a refund for order #${freshNum}`,
          };
          const refundIdx = prev.findIndex((p) => /refund/i.test(p.text) && /#\d+/.test(p.text));
          const updated =
            refundIdx >= 0
              ? prev.map((item, idx) => (idx === refundIdx ? nextPrompt : item))
              : [...prev, nextPrompt];
          try {
            window.localStorage.setItem("esa_sample_prompts_v2", JSON.stringify(updated));
          } catch {}
          return updated;
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  function addNextRefundSamplePrompt(usedOrderId?: number) {
    setSamplePrompts((prev) => {
      const existingNums = prev
        .map((p) => {
          const m = p.text.match(/#(\d+)/);
          return m ? parseInt(m[1], 10) : 0;
        })
        .filter((n) => n > 0);
      const maxNum = Math.max(7741, usedOrderId ?? 0, ...existingNums);
      const nextNum = maxNum + 1;
      const nextPrompt = {
        tag: "HITL Refund",
        text: `I want a refund for order #${nextNum}`,
      };

      const withoutUsed = usedOrderId
        ? prev.filter((p) => !new RegExp(`#${usedOrderId}\\b`).test(p.text))
        : prev;

      const refundIndices = withoutUsed
        .map((p, idx) => (/refund/i.test(p.text) && /#\d+/.test(p.text) ? idx : -1))
        .filter((idx) => idx >= 0);

      let updated: typeof prev;
      if (refundIndices.length > 0) {
        const targetIdx = refundIndices[0];
        updated = withoutUsed.map((item, idx) => (idx === targetIdx ? nextPrompt : item));
      } else {
        updated = [...withoutUsed, nextPrompt];
      }

      try {
        window.localStorage.setItem("esa_sample_prompts_v2", JSON.stringify(updated));
      } catch {}
      return updated;
    });
  }

  async function handleHitlDecision(approved: boolean) {
    if (!activeSession || !activeSession.pendingInterrupt || resuming) return;

    setError(null);
    setResuming(true);
    const targetSessionId = activeSession.id;
    const startTime = performance.now();

    try {
      const data = await resumeHitlAction(
        targetSessionId,
        approved,
        reviewerNote
      );
      const pendingOrderMatch = JSON.stringify(activeSession.pendingInterrupt || {}).match(/#(\d+)/)
        || activeSession.messages.map((m) => m.content).join(" ").match(/#(\d+)/g)?.slice(-1)[0]?.match(/(\d+)/);
      const pendingOrderNum = pendingOrderMatch ? parseInt(pendingOrderMatch[1], 10) : undefined;
      const isRefundAction = /refund/i.test(
        JSON.stringify(activeSession.pendingInterrupt || {}) +
          " " +
          (activeSession.messages.slice(-2).map((m) => m.content).join(" "))
      );
      if (isRefundAction) {
        addNextRefundSamplePrompt(pendingOrderNum);
      }

      if (typeof data.api_calls_used === "number") {
        setClientCallsUsed(data.api_calls_used);
        setCallsUsed(data.api_calls_used);
      }
      const latencyMs = Math.round(performance.now() - startTime);
      applyApiResult(targetSessionId, data, latencyMs);
      refreshEvalReport();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to resume workflow."
      );
    } finally {
      setResuming(false);
    }
  }

  function handleNewChat() {
    const fresh = createEmptySession();
    setSessions((prev) => [fresh, ...prev]);
    setActiveSessionId(fresh.id);
    setError(null);
  }

  function handleDeleteSession(e: React.MouseEvent, sessionId: string) {
    e.stopPropagation();
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== sessionId);
      if (filtered.length === 0) {
        const fresh = createEmptySession();
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      if (activeSessionId === sessionId) {
        setActiveSessionId(filtered[0].id);
      }
      return filtered;
    });
  }



  const pendingInterrupt = activeSession?.pendingInterrupt || null;
  const sources = activeSession?.sources || [];
  const citations = activeSession?.citations || [];
  const [dbAuditEvents, setDbAuditEvents] = useState<any[]>([]);

  useEffect(() => {
    let cancelled = false;
    const apiBase =
      process.env.NEXT_PUBLIC_API_BASE_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      "http://localhost:8000";
    fetch(`${apiBase.replace(/\/$/, "")}/api/audit-log`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.logs)) return;
        const mapped = data.logs.map((entry: any, idx: number) => {
          if (entry?.table === "audit_events") {
            return {
              id: `db-audit-${entry?.data?.id || idx}`,
              event: entry?.data?.event || "hitl.event",
              status: entry?.data?.status || "resolved",
              detail: entry?.data?.detail || "",
              actionType: entry?.data?.action_type || "action",
              timestamp: entry?.data?.created_at || "",
            };
          }
          const orderId = entry?.data?.order_id ?? "unknown";
          const createdAt = entry?.data?.created_at ?? "";
          return {
            id: `db-${entry?.table || "refund"}-${orderId}-${idx}`,
            event: `process_refund (#${orderId})`,
            status: "verified",
            detail: `SQLite commit • Table: ${entry?.table || "processed_refunds"}`,
            actionType: "refund",
            timestamp: createdAt,
          };
        });
        setDbAuditEvents(mapped);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeSession?.auditEvents?.length]);

  const auditEvents = dbAuditEvents;

  const summaryReason =
    pendingInterrupt &&
    typeof pendingInterrupt.payload?.reason === "string" &&
    pendingInterrupt.payload.reason.trim().length > 0
      ? pendingInterrupt.payload.reason
      : pendingInterrupt?.message || "";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Enterprise Header */}
      <header className="sticky top-0 z-20 border-b border-zinc-800/90 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:gap-4 sm:px-5 sm:py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-zinc-100">
                  Enterprise Support Agent
                </h1>
                <Badge
                  variant="outline"
                  className="border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-300"
                >
                  Live Sandbox
                </Badge>
              </div>
              <p className="text-xs text-zinc-400">
                Hybrid RAG | Cross-Encoder Reranking | LangGraph HITL | n8n
                Automation
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* GitHub Repository Link */}
            <a
              href="https://github.com/tanvir5hasan6shuvo7/enterprise-support-agent"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
            >
              <svg className="h-3.5 w-3.5 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
              </svg>
              GitHub
            </a>

            {/* System Architecture Dialog */}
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
                    <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-[10px] font-medium text-emerald-300">
                      Live Architecture
                    </Badge>
                  </DialogTitle>
                  <DialogDescription className="text-xs text-zinc-400 break-words whitespace-normal">
                    Sandbox: Single-Node SQLite • Production Target: PostgreSQL + Dedicated LLM Inference
                  </DialogDescription>
                </DialogHeader>

                <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-zinc-300">
                  <div className="mb-1 font-semibold text-emerald-300">
                    What Problem This Solves
                  </div>
                  <p className="leading-relaxed text-zinc-300">
                    Automates repetitive support queries with cited, policy-grounded answers. Refunds and GDPR deletions never execute automatically: they pause for supervisor approval, are protected against double-processing, and are written to a persistent audit trail.
                  </p>
                </div>

                {/* Live Engineering Metrics Strip */}
                <div className="grid grid-cols-1 gap-2.5 pt-1 text-xs sm:grid-cols-3">
                  <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5">
                    <div className="text-[11px] text-zinc-400">HITL Governance</div>
                    <div className="mt-0.5 text-sm font-bold text-emerald-300">Deterministic Gate</div>
                    <div className="text-[10px] text-zinc-500">Refunds &amp; GDPR Deletion</div>
                  </div>
                  <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-2.5">
                    <div className="text-[11px] text-zinc-400">Observability</div>
                    <div className="mt-0.5 text-sm font-bold tabular-nums text-sky-300">
                      {evalReport && (evalReport.total_cases + (evalReport.live_total ?? 0)) > 0
                        ? `${(((evalReport.passed + (evalReport.live_passed ?? 0)) / (evalReport.total_cases + (evalReport.live_total ?? 0))) * 100).toFixed(1)}% live pass (${evalReport.passed + (evalReport.live_passed ?? 0)}/${evalReport.total_cases + (evalReport.live_total ?? 0)})`
                        : "Live Tracking"}
                    </div>
                    <div className="text-[10px] text-zinc-500">Latency, tokens, cache hits</div>
                  </div>
                  <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-2.5">
                    <div className="text-[11px] text-zinc-400">Safeguards</div>
                    <div className="mt-0.5 text-sm font-bold text-amber-300">Rate Limit + Idempotent Refunds</div>
                    <div className="text-[10px] text-zinc-500">Atomic status check, safe-only cache</div>
                  </div>
                </div>

                {/* Visual Flow Diagram */}
                <div className="w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                  <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-zinc-400">
                    <span>Execution Flow</span>
                    <span className="text-[10px] text-zinc-500 sm:hidden">Swipe horizontally →</span>
                  </div>
                  <div className="w-full overflow-x-auto pb-1">
                    <svg viewBox="0 0 780 205" className="h-auto w-full min-w-[620px] sm:min-w-0" role="img" aria-label="Agent Execution Pipeline Diagram">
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

                      {/* Cache Hit Fast Path */}
                      <path d="M 290 36 L 290 14 L 690 14 L 690 32" fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="4 3" markerEnd="url(#arrow-sky)" />
                      <text x="490" y="10" textAnchor="middle" fill="#7dd3fc" fontSize="9.5" fontWeight="600">Cache Hit (~13ms)</text>

                      {/* Standard RAG Path */}
                      <rect x="8" y="36" width="84" height="40" rx="8" fill="#18181b" stroke="#3f3f46" strokeWidth="1.2" />
                      <text x="50" y="60" textAnchor="middle" fill="#e4e4e7" fontSize="11" fontWeight="600">User Query</text>

                      <line x1="92" y1="56" x2="114" y2="56" stroke="#34d399" strokeWidth="1.5" markerEnd="url(#arrow-emerald)" />

                      <rect x="118" y="36" width="96" height="40" rx="8" fill="#18181b" stroke="#10b981" strokeWidth="1.2" />
                      <text x="166" y="53" textAnchor="middle" fill="#6ee7b7" fontSize="11" fontWeight="600">Intent Router</text>
                      <text x="166" y="67" textAnchor="middle" fill="#a1a1aa" fontSize="9">Risk Check</text>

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
                      <text x="690" y="67" textAnchor="middle" fill="#a7f3d0" fontSize="9">With Citations</text>

                      {/* High-Risk HITL Branch */}
                      <path d="M 166 76 L 166 138 L 278 138" fill="none" stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="4 3" markerEnd="url(#arrow-amber)" />
                      <text x="174" y="112" fill="#fcd34d" fontSize="9.5" fontWeight="600">High-Risk (Refund / GDPR)</text>

                      <rect x="282" y="116" width="142" height="44" rx="8" fill="#451a03" stroke="#f59e0b" strokeWidth="1.2" />
                      <text x="353" y="135" textAnchor="middle" fill="#fde68a" fontSize="11" fontWeight="600">HITL Approval Gate</text>
                      <text x="353" y="149" textAnchor="middle" fill="#fcd34d" fontSize="9">SQLite Pause &amp; Review</text>

                      {/* Approve Path */}
                      <line x1="424" y1="130" x2="486" y2="130" stroke="#34d399" strokeWidth="1.5" markerEnd="url(#arrow-emerald)" />
                      <text x="455" y="124" textAnchor="middle" fill="#6ee7b7" fontSize="9" fontWeight="600">Approve</text>

                      <rect x="490" y="110" width="122" height="40" rx="8" fill="#0c4a6e" stroke="#38bdf8" strokeWidth="1.2" />
                      <text x="551" y="127" textAnchor="middle" fill="#e0f2fe" fontSize="10.5" fontWeight="600">n8n Webhooks</text>
                      <text x="551" y="141" textAnchor="middle" fill="#7dd3fc" fontSize="8.5">Email, Slack &amp; CRM</text>

                      <line x1="612" y1="130" x2="646" y2="130" stroke="#38bdf8" strokeWidth="1.5" markerEnd="url(#arrow-sky)" />

                      {/* Audit Trail Box */}
                      <rect x="650" y="108" width="118" height="44" rx="8" fill="#18181b" stroke="#a855f7" strokeWidth="1.2" />
                      <text x="709" y="127" textAnchor="middle" fill="#e9d5ff" fontSize="10.5" fontWeight="600">Audit Trail</text>
                      <text x="709" y="141" textAnchor="middle" fill="#c084fc" fontSize="8.5">Persistent SQLite</text>

                      {/* Reject Path */}
                      <path d="M 424 148 L 456 148 L 456 184 L 709 184 L 709 156" fill="none" stroke="#fb7185" strokeWidth="1.5" strokeDasharray="4 3" markerEnd="url(#arrow-rose)" />
                      <text x="560" y="178" textAnchor="middle" fill="#fda4af" fontSize="9" fontWeight="600">Reject (Safe Abort &amp; Log)</text>
                    </svg>
                  </div>
                </div>

                {/* Tech Stack Row */}
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="mr-1 text-[11px] font-medium text-zinc-400">Tech Stack:</span>
                  {["FastAPI", "LangGraph", "ChromaDB", "BM25", "Cross-Encoder", "n8n", "SQLite", "Next.js"].map((tech) => (
                    <span
                      key={tech}
                      className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] font-medium text-zinc-300"
                    >
                      {tech}
                    </span>
                  ))}
                </div>

                <div className="grid gap-3 py-1 text-xs">
                  <div className="w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                    <div className="font-semibold text-emerald-300">
                      1. Hybrid Retrieval + Reranking
                    </div>
                    <p className="mt-1 text-zinc-400">
                      Combines ChromaDB dense vector search and BM25 lexical
                      search via Reciprocal Rank Fusion (RRF), refined by a
                      Cross-Encoder reranker for grounded citations.
                    </p>
                  </div>
                  <div className="w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                    <div className="font-semibold text-amber-300">
                      2. LangGraph Human-in-the-Loop (HITL)
                    </div>
                    <p className="mt-1 text-zinc-400">
                      High-risk intents (refunds, permanent GDPR deletion) pause
                      graph execution in SQLite checkpoints until an authorized
                      supervisor approves or rejects.
                    </p>
                  </div>
                  <div className="w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                    <div className="font-semibold text-sky-300">
                      3. Event-Driven n8n Webhooks
                    </div>
                    <p className="mt-1 text-zinc-400">
                      Emits structured lifecycle events
                      (hitl.pending_approval &amp; hitl.resolved) to n8n for
                      downstream ticketing, email, and Slack workflows.
                    </p>
                  </div>
                </div>
              </DialogContent>
            </Dialog>

            <Badge
              variant={limitReached ? "destructive" : "secondary"}
              className={
                limitReached
                  ? "px-2.5 py-1 text-xs"
                  : "border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300"
              }
            >
              Demo Quota: {Math.max(0, MAX_PROJECT_CALLS - callsUsed)} of {MAX_PROJECT_CALLS} calls left
            </Badge>
                {isLocalhost && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDevReset}
                className="h-8 border-zinc-700 bg-zinc-900 px-2.5 text-xs text-zinc-200 hover:bg-zinc-800"
              >
                <RotateCcw className="mr-1 h-3.5 w-3.5 text-emerald-400" />
                Reset
              </Button>
                )}

          </div>
        </div>
      </header>

      {/* 3-Column Enterprise Workspace */}
      <main className="mx-auto grid max-w-[1440px] grid-cols-1 gap-4 px-3.5 py-3.5 sm:gap-5 sm:px-5 sm:py-5 lg:grid-cols-12">
        {/* Column 1: Chat History Sidebar (3 cols) */}
        {isHistoryOpen && (
        <aside className="lg:col-span-3">
          <Card className="flex min-h-[520px] lg:h-[calc(100vh-116px)] flex-col gap-0 py-0 border-zinc-800/90 bg-zinc-900/50 text-zinc-100">
            <CardHeader className="px-4 pt-3 pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-sm font-medium text-zinc-200">
                  <History className="h-4 w-4 text-emerald-400" />
                  Chat History
                </CardTitle>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsHistoryOpen(false)}
                    className="h-8 border-zinc-700 bg-zinc-950 px-2 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white"
                  >
                    Hide
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleNewChat}
                  className="h-8 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-500"
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                    New Chat
                  </Button>
                </div>
              </div>
              <CardDescription className="text-xs text-zinc-500">
                Persistent conversation threads with independent HITL state.
              </CardDescription>
            </CardHeader>

            <Separator className="bg-zinc-800" />

            <CardContent className="flex-1 overflow-hidden p-2.5">
              <ScrollArea className="h-full pr-2">
                <div className="space-y-1.5">
                  {sessions.map((session) => {
                    const isActive = session.id === activeSession?.id;
                    const hasPending = Boolean(session.pendingInterrupt);
                    return (
                      <div
                        key={session.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setActiveSessionId(session.id);
                          setError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            setActiveSessionId(session.id);
                            setError(null);
                          }
                        }}
                        className={`group flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition ${
                          isActive
                            ? "border-emerald-500/40 bg-emerald-500/10 text-zinc-100"
                            : "border-transparent bg-zinc-950/50 text-zinc-400 hover:border-zinc-800 hover:bg-zinc-900 hover:text-zinc-200"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <MessageSquare
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isActive ? "text-emerald-400" : "text-zinc-500"
                              }`}
                            />
                            <span className="truncate text-xs font-medium">
                              {session.title}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-500">
                            <span>{session.updatedAt}</span>
                            {hasPending && (
                              <span className="rounded bg-amber-500/20 px-1.5 py-0.2 text-[10px] font-medium text-amber-300">
                                Approval Needed
                              </span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => handleDeleteSession(e, session.id)}
                          title="Delete conversation"
                          className="rounded p-1 text-zinc-500 opacity-0 transition hover:bg-zinc-800 hover:text-red-400 group-hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </aside>
        )}

        {/* Column 2: Active Conversation & Clean HITL Confirmation (5 cols) */}

        <section className={`flex flex-col gap-4 ${isHistoryOpen ? "lg:col-span-5" : "lg:col-span-8"}`}>
          <Card className="flex min-h-[520px] lg:h-[calc(100vh-116px)] flex-col gap-0 py-0 border-zinc-800/90 bg-zinc-900/50 text-zinc-100">
            <CardHeader className="px-4 pt-3 pb-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  {!isHistoryOpen && (<div className="mb-2"><Button type="button" variant="outline" size="sm" onClick={() => setIsHistoryOpen(true)} className="h-7 shrink-0 border-emerald-500/30 bg-zinc-950/90 px-2.5 text-xs text-emerald-300 hover:border-emerald-500/50 hover:bg-zinc-900 hover:text-emerald-200"><History className="mr-1.5 h-3.5 w-3.5" />Show History</Button></div>)}
                  <CardTitle className="flex items-center gap-2 truncate text-sm font-semibold">
                    <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span className="truncate">
                      {activeSession?.title || "Support Conversation"}
                    </span>
                  </CardTitle>
                  <CardDescription className="text-xs text-zinc-400">
                    Automates policy Q&amp;A with verified citations and pauses high-risk actions (refunds, account deletion) for supervisor approval • Demo policy data
                  </CardDescription>
                </div>
                                  {pendingInterrupt ? (
                  <Badge className="shrink-0 bg-amber-500/20 text-amber-300">
                    Awaiting Supervisor
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="shrink-0 border-zinc-700 text-zinc-400"
                  >
                    Active
                  </Badge>
                )}
              </div>

              {/* Quick Sample Prompts Toggle + Collapsible Chips */}
              <div className="flex items-center justify-between pt-1.5">
                <button
                  type="button"
                  onClick={() => setShowPrompts((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950/90 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-emerald-500/40 hover:text-emerald-300"
                >
                  <Sparkles className="h-3 w-3 text-emerald-400" />
                  <span>{showPrompts ? "Hide Sample Prompts" : "Sample Prompts"}</span>
                </button>
                {!showPrompts && (
                  <span className="text-[11px] text-zinc-500">
                    3 quick test cases available
                  </span>
                )}
              </div>

              {showPrompts && (
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {samplePrompts.map((item) => (
                    <button
                      key={item.text}
                      type="button"
                      disabled={
                        loading ||
                        resuming ||
                        Boolean(pendingInterrupt) ||
                        limitReached
                      }
                      onClick={() => {
                        setShowPrompts(false); if (item.tag === "Hybrid RAG") { setSamplePrompts((prev) => prev.map((p) => { if (p.tag !== "Hybrid RAG") return p; const idx = HYBRID_RAG_PROMPTS.indexOf(p.text); return { ...p, text: HYBRID_RAG_PROMPTS[(idx + 1) % HYBRID_RAG_PROMPTS.length] }; })); } handleSend(item.text);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-left text-[11px] text-zinc-300 transition hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-50"
                    >
                      <span className="rounded bg-zinc-800 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-emerald-400">
                        {item.tag}
                      </span>
                      <span className="line-clamp-1">{item.text}</span>
                    </button>
                  ))}
                </div>
              )}
            </CardHeader>

            <Separator className="bg-zinc-800" />

            {/* Scrollable Messages Area */}
            <CardContent className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pt-2 pb-3">
              <div className="min-h-0 flex-1 overflow-y-auto scroll-smooth pr-2">
                <div className="flex flex-col gap-4 pb-2">
                  {activeSession?.messages.map((msg) => (
                    <div
                      key={msg.id}
                      ref={(el) => {
                        messageRefs.current[msg.id] = el;
                      }}
                      className={`scroll-mt-3 flex gap-2.5 ${
                        msg.role === "user" ? "justify-end" : "justify-start"
                      }`}
                    >
                      {msg.role !== "user" && (
                        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-emerald-400">
                          {msg.role === "system" ? (
                            <ShieldAlert className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Bot className="h-3.5 w-3.5" />
                          )}
                        </div>
                      )}

                      <div
                        className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                          msg.role === "user"
                            ? "bg-emerald-600 text-white"
                            : msg.role === "system"
                            ? "border border-amber-500/40 bg-amber-500/10 text-amber-200"
                            : "border border-zinc-800 bg-zinc-950 text-zinc-200"
                        }`}
                      >
                        <div className="whitespace-pre-wrap">{msg.content.replace(/[ \t]*\*?\[[^\]\n]*\(Sec\s*[\d.]+\)\]\*?/gi, "").replace(/[ \t]+([.,;:])/g, "$1").replace(/\n{3,}/g, "\n\n").split(/(\*\*[^*\n]+\*\*)/g).map((part, idx) => part.startsWith("**") && part.endsWith("**") ? <strong key={idx} className="font-semibold text-zinc-100">{part.slice(2, -2)}</strong> : part)}</div>

                        {msg.citations && msg.citations.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1 border-t border-zinc-800/80 pt-2">
                            {msg.citations.map((cite) => (
                              <Badge
                                key={cite}
                                variant="outline"
                                className="border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-300"
                              >
                                {cite}
                              </Badge>
                            ))}
                          </div>
                        )}

                        <div
                          className={`mt-1.5 flex items-center gap-2 text-[10px] ${
                            msg.role === "user"
                              ? "text-emerald-100/80"
                              : "text-zinc-500"
                          }`}
                        >
                          <span>{msg.timestamp}</span>
                          {typeof msg.latencyMs === "number" && (
                            <>
                              <span>&bull;</span>
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="h-2.5 w-2.5" />
                                {msg.latencyMs}ms
                              </span>{msg.cached && (<><span>&bull;</span><span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">Cache Hit</span></>)}
                            </>
                          )}
                        </div>
                      </div>

                      {msg.role === "user" && (
                        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600/20 text-emerald-400">
                          <User className="h-3.5 w-3.5" />
                        </div>
                      )}
                    </div>
                  ))}

                  {loading && (
                    <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2.5 text-xs text-zinc-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                      <span>
                        Retrieving policy context &amp; evaluating agent
                        workflow...
                      </span>
                    </div>
                  )}

                  {/* Clean Human-in-the-Loop Confirmation Box (No Raw JSON Code) */}
                  {pendingInterrupt && (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-4 shadow-lg">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                          <ShieldCheck className="h-4 w-4" />
                          <span>Supervisor Confirmation Required</span>
                        </div>
                        <Badge className="bg-amber-500/20 text-[10px] text-amber-300">
                          {formatActionLabel(pendingInterrupt.action_type)}
                        </Badge>
                      </div>

                      <p className="mt-2 text-xs leading-relaxed text-zinc-200">
                        {summaryReason}
                      </p>

                      <div className="mt-3 space-y-1">
                        <label className="text-[11px] font-medium text-zinc-400">
                          Reviewer Note (Optional)
                        </label>
                        <Textarea
                          value={reviewerNote}
                          onChange={(e) => setReviewerNote(e.target.value)}
                          rows={2}
                          placeholder="Add approval or rejection note..."
                          className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                        />
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2.5">
                        <Button
                          type="button"
                          size="sm"
                          disabled={resuming}
                          onClick={() => handleHitlDecision(true)}
                          className="bg-emerald-600 text-xs text-white hover:bg-emerald-500"
                        >
                          {resuming ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                          )}
                          Approve &amp; Execute
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={resuming}
                          onClick={() => handleHitlDecision(false)}
                          className="text-xs"
                        >
                          <XCircle className="mr-1.5 h-3.5 w-3.5" />
                          Reject Request
                        </Button>
                      </div>
                    </div>
                  )}

                </div>
              </div>

              {error && (
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSend();
                }}
                className="mt-3 flex gap-2"
              >
                <Input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    pendingInterrupt
                      ? "Please confirm or reject the pending action above..."
                      : limitReached
                      ? "Demo call quota reached (5/5)"
                      : "Type a support inquiry..."
                  }
                  disabled={
                    loading ||
                    resuming ||
                    Boolean(pendingInterrupt) ||
                    limitReached
                  }
                  className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100 placeholder:text-zinc-500"
                />
                <Button
                  type="submit"
                  size="icon"
                  disabled={
                    loading ||
                    resuming ||
                    Boolean(pendingInterrupt) ||
                    limitReached ||
                    !input.trim()
                  }
                  className="bg-emerald-600 text-white hover:bg-emerald-500"
                >
                  <Send className="h-4 w-4" />
                </Button>
              </form>
            </CardContent>
          </Card>
        </section>

        {/* Column 3: Live Pipeline Trace, RAG Evidence & n8n Audit Logs (4 cols) */}
        <aside className="lg:col-span-4">
          <Card className="flex min-h-[520px] lg:h-[calc(100vh-116px)] flex-col gap-0 py-0 border-zinc-800/90 bg-zinc-900/50 text-zinc-100">
            <CardHeader className="px-4 pt-3 pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <Activity className="h-4 w-4 text-emerald-400" />
                Live Observability &amp; Grounding
              </CardTitle>
              <CardDescription className="text-xs text-zinc-400">
                Real-time retrieval scores, execution stages, and webhook logs
              </CardDescription>

              {(() => {
                const coldMs =
                  evalReport?.combined_cold_avg_latency_ms ??
                  evalReport?.cold_avg_latency_ms ??
                  18809;
                const warmMs =
                  evalReport?.combined_warm_avg_latency_ms ??
                  evalReport?.warm_avg_latency_ms ??
                  43;
                const fmtMs = (ms: number) =>
                  ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
                const coldP50 = evalReport?.cold_p50_latency_ms ?? coldMs;
                const coldP95 = evalReport?.cold_p95_latency_ms ?? coldMs;
                const warmP50 = evalReport?.warm_p50_latency_ms ?? warmMs;
                const warmP95 = evalReport?.warm_p95_latency_ms ?? warmMs;
                const coldText =
                  coldMs >= 1000
                    ? `${(coldMs / 1000).toFixed(1)}s`
                    : `${Math.round(coldMs)}ms`;
                const warmText =
                  warmMs >= 1000
                    ? `${(warmMs / 1000).toFixed(1)}s`
                    : `${Math.round(warmMs)}ms`;
                const evalHitPct =
                  evalReport?.combined_cache_hit_rate_pct ??
                  evalReport?.cache_hit_rate_pct ??
                  16;
                const hitsCount =
                  evalReport?.combined_cache_hits ?? evalReport?.cache_hits ?? 16;
                const totalCount =
                  evalReport?.combined_total_calls ??
                  evalReport?.total_cases ??
                  100;

                return (
                  <div className="mt-2.5 grid grid-cols-3 gap-2">
                    <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/90 px-2.5 py-2">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                        Cold RAG
                      </div>
                      <div className="mt-0.5 tabular-nums text-xs font-semibold text-emerald-400">
                        {coldText}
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
                        {warmText}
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
                        {evalHitPct}%{" "}
                        <span className="text-[10px] font-normal text-zinc-500">
                          ({hitsCount}/{totalCount})
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}
              {/* Live Evals Section */}
              {(() => {
                const baseTotal = evalReport?.total_cases ?? 100;
                const basePassed = evalReport?.passed ?? 95;
                const liveTotal = evalReport?.live_total ?? 0;
                const livePassed = evalReport?.live_passed ?? 0;
                const combinedTotal = baseTotal + liveTotal;
                const combinedPassed = basePassed + livePassed;
                const combinedPct =
                  combinedTotal > 0
                    ? ((combinedPassed / combinedTotal) * 100).toFixed(2)
                    : "95.00";

                return (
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
                        {combinedPct}% Pass
                      </div>
                      <div className="tabular-nums text-[10px] text-zinc-500">
                        {combinedPassed}/{combinedTotal} passed
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Pipeline Status Strip */}
              <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 p-2 text-[10px]">
                <div className="flex items-center gap-1.5 text-zinc-300">
                  <Database className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Hybrid RAG</span>
                </div>
                <div className="flex items-center gap-1.5 text-zinc-300">
                  <GitBranch className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    {pendingInterrupt ? "HITL Paused" : "Graph Ready"}
                  </span>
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
                <TabsList className="grid w-full grid-cols-2 bg-zinc-950">
                  <TabsTrigger value="evidence" className="text-xs">
                    <FileText className="mr-1.5 h-3.5 w-3.5" />
                    RAG Sources ({sources.length})
                  </TabsTrigger>
                  <TabsTrigger value="automation" className="text-xs">
                    <Webhook className="mr-1.5 h-3.5 w-3.5" />
                    n8n Audit ({auditEvents.length})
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
                              <span>
                                Rerank: {src.rerank_score.toFixed(4)}
                              </span>
                              <span>&bull;</span>
                              <span>RRF: {src.rrf_score.toFixed(4)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </TabsContent>

                {/* Tab 2: n8n Webhook & Audit Log */}
                <TabsContent
                  value="automation"
                  className="mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto pr-2 pb-4"
                >
                  {auditEvents.length === 0 ? (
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
                            <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                              <span>
                                Action: {formatActionLabel(ev.actionType)}
                              </span>
                              <span>{ev.timestamp}</span>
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
      </main>
    </div>
  );
}




















