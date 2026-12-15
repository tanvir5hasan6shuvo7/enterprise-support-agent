"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { ChatPanel, type SamplePrompt } from "@/components/support/ChatPanel";
import { HeaderBar } from "@/components/support/HeaderBar";
import { HistorySidebar } from "@/components/support/HistorySidebar";
import { ObservabilityPanel } from "@/components/support/ObservabilityPanel";
import {
  fetchAuditLog,
  fetchEvalReport,
  fetchHealthStatus,
  fetchNextOrderId,
  fetchPendingHitlQueue,
  fetchThreadStatus,
  formatActionLabel,
  generateSessionTitle,
  getAdminToken,
  getClientCallsUsed,
  loadSavedSessions,
  MAX_PROJECT_CALLS,
  resetDemoQuotaForLocalhost,
  resumeHitlAction,
  saveSessions,
  sendChatMessageStream,
  setAdminToken,
  setClientCallsUsed,
  type AuditEvent,
  type ChatApiResponse,
  type ChatMessage,
  type ChatSession,
  type EvalReport,
  type PendingHitlItem,
} from "@/lib/api";

const HYBRID_RAG_PROMPTS = [
  "What is your refund policy for digital subscriptions?",
  "How long do approved refunds take to process?",
  "How do Two-Factor Authentication (2FA) and SSO SAML 2.0 work?",
  "What happens to my data when I permanently delete my account?",
];

const INITIAL_SAMPLE_PROMPTS: SamplePrompt[] = [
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

export default function EnterpriseSupportDashboard() {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [evalReport, setEvalReport] = useState<EvalReport | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [input, setInput] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [resuming, setResuming] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewerNote, setReviewerNote] = useState<string>(
    "Verified customer eligibility and policy compliance."
  );
  const [callsUsed, setCallsUsed] = useState<number>(0);
  const [showPromptsOverride, setShowPromptsOverride] = useState<boolean | null>(
    null
  );
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);
  const [samplePrompts, setSamplePrompts] = useState<SamplePrompt[]>(
    INITIAL_SAMPLE_PROMPTS
  );
  const [dbAuditEvents, setDbAuditEvents] = useState<AuditEvent[]>([]);
  const [auditUnauthorized, setAuditUnauthorized] = useState<boolean>(false);
  const [pendingQueue, setPendingQueue] = useState<PendingHitlItem[]>([]);
  const [queueUnauthorized, setQueueUnauthorized] = useState<boolean>(false);
  const [queueResolvingThreadId, setQueueResolvingThreadId] = useState<
    string | null
  >(null);
  const [queueRefreshing, setQueueRefreshing] = useState<boolean>(false);
  const [adminAuthMode, setAdminAuthMode] = useState<string>("");
  const [hasAdminToken, setHasAdminToken] = useState<boolean>(false);
  const [tokenDialogOpen, setTokenDialogOpen] = useState<boolean>(false);
  const [hitlAuthBlocked, setHitlAuthBlocked] = useState<boolean>(false);
  const [hitlAuthBlockedSeq, setHitlAuthBlockedSeq] = useState<number>(0);

  const isLocalhost = useSyncExternalStore(
    () => () => {},
    () => {
      const host = window.location.hostname;
      return host === "localhost" || host === "127.0.0.1";
    },
    () => false
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );

  const showPrompts =
    showPromptsOverride ?? (activeSession?.messages?.length ?? 0) <= 1;

  const refreshEvalReport = useCallback(() => {
    fetchEvalReport().then((data) => {
      if (data) setEvalReport(data);
    });
  }, []);

  const refreshAuditLog = useCallback(() => {
    fetchAuditLog().then(({ events, unauthorized }) => {
      setDbAuditEvents(events);
      setAuditUnauthorized(unauthorized);
    });
  }, []);

  const refreshPendingQueue = useCallback(() => {
    return fetchPendingHitlQueue().then(({ items, unauthorized }) => {
      setPendingQueue(items);
      setQueueUnauthorized(unauthorized);
    });
  }, []);

  function handleManualRefreshQueue() {
    setQueueRefreshing(true);
    refreshPendingQueue().finally(() => {
      setQueueRefreshing(false);
    });
  }

  useEffect(() => {
    refreshEvalReport();
    refreshAuditLog();
    refreshPendingQueue();
    fetchHealthStatus().then((h) => {
      if (h?.admin_auth) setAdminAuthMode(h.admin_auth);
    });
  }, [refreshEvalReport, refreshAuditLog, refreshPendingQueue]);

  useEffect(() => {
    let cancelled = false;

    Promise.resolve().then(() => {
      if (cancelled) return;
      setHasAdminToken(Boolean(getAdminToken()));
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
      try {
        const saved = window.localStorage.getItem("esa_sample_prompts_v2");
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setSamplePrompts(parsed);
          }
        }
      } catch {
        // Ignore storage errors
      }
    });

    fetchNextOrderId().then((freshNum) => {
      if (cancelled || freshNum === null) return;
      setSamplePrompts((prev) => {
        const nextPrompt: SamplePrompt = {
          tag: "HITL Refund",
          text: `I want a refund for order #${freshNum}`,
        };
        const refundIdx = prev.findIndex(
          (p) => /refund/i.test(p.text) && /#\d+/.test(p.text)
        );
        const updated =
          refundIdx >= 0
            ? prev.map((item, idx) => (idx === refundIdx ? nextPrompt : item))
            : [...prev, nextPrompt];
        try {
          window.localStorage.setItem(
            "esa_sample_prompts_v2",
            JSON.stringify(updated)
          );
        } catch {
          // Ignore storage errors
        }
        return updated;
      });
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (sessions.length > 0) {
      saveSessions(sessions);
    }
  }, [sessions]);

  const updateSession = useCallback(
    (sessionId: string, updater: (prev: ChatSession) => ChatSession) => {
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? updater(s) : s))
      );
    },
    []
  );

  const applyApiResult = useCallback(
    (
      sessionId: string,
      data: ChatApiResponse,
      latencyMs: number,
      replaceMessageId?: string,
      options?: { onlyIfPending?: boolean }
    ) => {
      const now = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });

      updateSession(sessionId, (prev) => {
        if (options?.onlyIfPending && !prev.pendingInterrupt) {
          return prev;
        }
        const baseMessages = replaceMessageId
          ? prev.messages.filter((m) => m.id !== replaceMessageId)
          : prev.messages;
        const nextSources =
          data.retrieved_sources && data.retrieved_sources.length > 0
            ? data.retrieved_sources
            : prev.sources;
        const nextCitations =
          data.citations && data.citations.length > 0
            ? data.citations
            : prev.citations;

        if (data.status === "pending_approval" && data.interrupt_payload) {
          const dispatched = Boolean(data.automation?.dispatched);
          const auditEntry: AuditEvent = {
            id: `audit-${Date.now()}`,
            event: "hitl.pending_approval",
            actionType: data.interrupt_payload.action_type,
            status: dispatched ? "dispatched" : "paused",
            timestamp: now,
            detail: dispatched
              ? "Paused execution and notified supervisor via n8n webhook."
              : "Paused execution for supervisor confirmation.",
            requestId: data.request_id,
          };

          const sysMsg: ChatMessage = {
            id: `interrupt-${Date.now()}`,
            role: "system",
            content: `Execution paused for supervisor confirmation (${formatActionLabel(
              data.interrupt_payload.action_type
            )}). Use the confirmation controls below to proceed.`,
            status: "pending_approval",
            latencyMs: latencyMs > 0 ? latencyMs : undefined,
            cached: Boolean(data.cached),
            requestId: data.request_id,
            timestamp: now,
          };

          return {
            ...prev,
            updatedAt: now,
            sources: nextSources,
            citations: nextCitations,
            pendingInterrupt: data.interrupt_payload,
            messages: [...baseMessages, sysMsg],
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
                    : "Supervisor approved action.",
                requestId: data.request_id,
              },
              ...prev.auditEvents,
            ]
          : prev.auditEvents;

        const lastBaseMsg = baseMessages[baseMessages.length - 1];
        const isDuplicateReply =
          Boolean(data.response) &&
          lastBaseMsg?.role === "assistant" &&
          lastBaseMsg.content.trim() === String(data.response).trim();

        const assistantMsg: ChatMessage | null =
          data.response && !isDuplicateReply
            ? {
                id: replaceMessageId || `assistant-${Date.now()}`,
                role: "assistant",
                content: data.response,
                citations: nextCitations,
                status: data.status,
                latencyMs: latencyMs > 0 ? latencyMs : undefined,
                cached: Boolean(data.cached),
                requestId: data.request_id,
                streaming: false,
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
            ? [...baseMessages, assistantMsg]
            : baseMessages,
          auditEvents: resolvedEvents,
        };
      });
    },
    [updateSession]
  );

  const activePendingInterrupt = activeSession?.pendingInterrupt;

  // Cross-tab Customer auto-sync: while this thread awaits supervisor approval,
  // poll the read-only thread status so an approval in another tab updates here live.
  useEffect(() => {
    const threadId = activeSession?.id;
    if (!threadId || !activePendingInterrupt || resuming) return;

    let cancelled = false;
    let inFlight = false;

    const interval = setInterval(() => {
      if (cancelled || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      fetchThreadStatus(threadId)
        .then((data) => {
          if (cancelled || !data) return;
          if (data.status === "completed" || data.status === "rejected") {
            setHitlAuthBlocked(false);
            applyApiResult(threadId, data, 0, undefined, { onlyIfPending: true });
            refreshEvalReport();
            refreshAuditLog();
            refreshPendingQueue();
          }
        })
        .finally(() => {
          inFlight = false;
        });
    }, 3000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    activeSession?.id,
    activePendingInterrupt,
    resuming,
    applyApiResult,
    refreshEvalReport,
    refreshAuditLog,
    refreshPendingQueue,
  ]);

  // Cross-tab Supervisor auto-sync: when Supervisor is unlocked (or demo_mode),
  // auto-refresh the Pending Queue every 4s so new customer requests arrive live.
  useEffect(() => {
    const canViewQueue = hasAdminToken || adminAuthMode === "demo_mode";
    if (!canViewQueue) return;

    const interval = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      refreshPendingQueue();
    }, 4000);

    return () => clearInterval(interval);
  }, [hasAdminToken, adminAuthMode, refreshPendingQueue]);

  const remainingCalls = Math.max(0, MAX_PROJECT_CALLS - callsUsed);
  const limitReached = remainingCalls <= 0;

  function advanceRefundSamplePrompt(usedOrderId?: number) {
    setSamplePrompts((prev) => {
      const existingNums = prev
        .map((p) => {
          const m = p.text.match(/#(\d+)/);
          return m ? parseInt(m[1], 10) : 0;
        })
        .filter((n) => n >= 1000 && n <= 999999);
      const safeUsed =
        usedOrderId && usedOrderId >= 1000 && usedOrderId <= 999999
          ? usedOrderId
          : 0;
      const nextNum = Math.max(7741, safeUsed, ...existingNums) + 1;
      const nextPrompt: SamplePrompt = {
        tag: "HITL Refund",
        text: `I want a refund for order #${nextNum}`,
      };
      const refundIdx = prev.findIndex(
        (p) => /refund/i.test(p.text) && /#\d+/.test(p.text)
      );
      const updated =
        refundIdx >= 0
          ? prev.map((item, idx) => (idx === refundIdx ? nextPrompt : item))
          : [...prev, nextPrompt];
      try {
        window.localStorage.setItem(
          "esa_sample_prompts_v2",
          JSON.stringify(updated)
        );
      } catch {
        // Ignore storage errors
      }
      return updated;
    });
  }

  async function handleSend(customPrompt?: string) {
    if (!activeSession) return;
    const text = (customPrompt ?? input).trim();
    if (!text || loading || resuming || activeSession.pendingInterrupt || limitReached) {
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
    const streamMsgId = `stream-${Date.now()}`;
    let tokenBuffer = "";
    let streamDone = false;
    let rafId: number | null = null;
    let resolveDrain: (() => void) | null = null;
    const drainComplete = new Promise<void>((resolve) => {
      resolveDrain = resolve;
    });

    const flushFrame = () => {
      if (tokenBuffer.length > 0) {
        // Reveal received SSE tokens smoothly at 60fps (~6-14 chars/frame)
        const step = Math.min(
          tokenBuffer.length,
          Math.max(5, Math.ceil(tokenBuffer.length / 10))
        );
        const piece = tokenBuffer.slice(0, step);
        tokenBuffer = tokenBuffer.slice(step);

        updateSession(targetSessionId, (prev) => {
          const exists = prev.messages.some((m) => m.id === streamMsgId);
          if (!exists) {
            const draftMsg: ChatMessage = {
              id: streamMsgId,
              role: "assistant",
              content: piece,
              streaming: true,
              timestamp: now,
            };
            return {
              ...prev,
              messages: [...prev.messages, draftMsg],
            };
          }
          return {
            ...prev,
            messages: prev.messages.map((m) =>
              m.id === streamMsgId
                ? { ...m, content: `${m.content}${piece}` }
                : m
            ),
          };
        });
      }

      if (tokenBuffer.length > 0 || !streamDone) {
        rafId = window.requestAnimationFrame(flushFrame);
      } else {
        rafId = null;
        resolveDrain?.();
      }
    };

    try {
      const data = await sendChatMessageStream(targetSessionId, text, {
        onMeta: (meta) => {
          if (typeof meta.api_calls_used === "number") {
            setClientCallsUsed(meta.api_calls_used);
            setCallsUsed(meta.api_calls_used);
          }
          updateSession(targetSessionId, (prev) => ({
            ...prev,
            sources:
              meta.retrieved_sources && meta.retrieved_sources.length > 0
                ? meta.retrieved_sources
                : prev.sources,
            citations:
              meta.citations && meta.citations.length > 0
                ? meta.citations
                : prev.citations,
          }));
        },
        onToken: (delta) => {
          tokenBuffer += delta;
          if (rafId === null) {
            rafId = window.requestAnimationFrame(flushFrame);
          }
        },
      });
      const latencyMs = Math.round(performance.now() - startTime);
      streamDone = true;
      if (rafId !== null) {
        await drainComplete;
      }
      if (typeof data.api_calls_used === "number") {
        setClientCallsUsed(data.api_calls_used);
        setCallsUsed(data.api_calls_used);
      }
      applyApiResult(targetSessionId, data, latencyMs, streamMsgId);
      refreshEvalReport();
      refreshAuditLog();
      refreshPendingQueue();
    } catch (err) {
      streamDone = true;
      tokenBuffer = "";
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      updateSession(targetSessionId, (prev) => ({
        ...prev,
        messages: prev.messages.filter((m) => m.id !== streamMsgId),
      }));
      setError(err instanceof Error ? err.message : "Failed to reach backend.");
    } finally {
      setLoading(false);
    }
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

      if (approved && activeSession.pendingInterrupt.action_type === "refund") {
        const rawOrderId = activeSession.pendingInterrupt.payload?.order_id;
        const parsedOrder =
          typeof rawOrderId === "string" || typeof rawOrderId === "number"
            ? parseInt(String(rawOrderId), 10)
            : NaN;
        advanceRefundSamplePrompt(
          Number.isFinite(parsedOrder) ? parsedOrder : undefined
        );
      }

      if (typeof data.api_calls_used === "number") {
        setClientCallsUsed(data.api_calls_used);
        setCallsUsed(data.api_calls_used);
      }
      const latencyMs = Math.round(performance.now() - startTime);
      setHitlAuthBlocked(false);
      applyApiResult(targetSessionId, data, latencyMs);
      refreshEvalReport();
      refreshAuditLog();
      refreshPendingQueue();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to resume workflow.";
      if (/admin token|401|unauthorized/i.test(msg)) {
        setHitlAuthBlocked(true);
        setHitlAuthBlockedSeq((n) => n + 1);
      } else {
        setError(msg);
      }
    } finally {
      setResuming(false);
    }
  }

  function handlePickSamplePrompt(item: SamplePrompt) {
    setShowPromptsOverride(false);
    if (item.tag === "Hybrid RAG") {
      setSamplePrompts((prev) =>
        prev.map((p) => {
          if (p.tag !== "Hybrid RAG") return p;
          const idx = HYBRID_RAG_PROMPTS.indexOf(p.text);
          return {
            ...p,
            text: HYBRID_RAG_PROMPTS[(idx + 1) % HYBRID_RAG_PROMPTS.length],
          };
        })
      );
    }
    handleSend(item.text);
  }

  function handleNewChat() {
    const fresh = createEmptySession();
    setSessions((prev) => [fresh, ...prev]);
    setActiveSessionId(fresh.id);
    setShowPromptsOverride(null);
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

  async function handleDevReset() {
    await resetDemoQuotaForLocalhost();
    setCallsUsed(0);
    setError(null);
    const fresh = createEmptySession();
    setSessions([fresh]);
    setActiveSessionId(fresh.id);
  }

  function handleSaveAdminToken(token: string) {
    setAdminToken(token);
    const unlocked = Boolean(token.trim());
    setHasAdminToken(unlocked);
    if (unlocked) setHitlAuthBlocked(false);
    setError(null);
    refreshAuditLog();
    refreshPendingQueue();
  }

  async function handleResolveQueueItem(
    threadId: string,
    approved: boolean,
    note: string
  ) {
    if (queueResolvingThreadId) return;
    setError(null);
    setQueueResolvingThreadId(threadId);
    const startTime = performance.now();
    try {
      const targetItem = pendingQueue.find((i) => i.thread_id === threadId);
      const data = await resumeHitlAction(threadId, approved, note);
      if (approved && targetItem?.action_type === "refund") {
        const rawOrderId = targetItem.payload?.order_id;
        const parsedOrder =
          typeof rawOrderId === "string" || typeof rawOrderId === "number"
            ? parseInt(String(rawOrderId), 10)
            : NaN;
        advanceRefundSamplePrompt(
          Number.isFinite(parsedOrder) ? parsedOrder : undefined
        );
      }
      const latencyMs = Math.round(performance.now() - startTime);
      applyApiResult(threadId, data, latencyMs);
      refreshEvalReport();
      refreshAuditLog();
      refreshPendingQueue();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to resolve pending item."
      );
    } finally {
      setQueueResolvingThreadId(null);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <HeaderBar
        evalReport={evalReport}
        callsUsed={callsUsed}
        limitReached={limitReached}
        isLocalhost={isLocalhost}
        adminAuthMode={adminAuthMode}
        hasAdminToken={hasAdminToken}
        tokenDialogOpen={tokenDialogOpen}
        onTokenDialogOpenChange={setTokenDialogOpen}
        onSaveAdminToken={handleSaveAdminToken}
        onDevReset={handleDevReset}
      />

      <main className="mx-auto grid max-w-[1440px] grid-cols-1 gap-4 px-3.5 py-3.5 sm:gap-5 sm:px-5 sm:py-5 lg:grid-cols-12">
        {isHistoryOpen && (
          <HistorySidebar
            sessions={sessions}
            activeSessionId={activeSession?.id}
            onSelect={(id) => {
              setActiveSessionId(id);
              setShowPromptsOverride(null);
              setHitlAuthBlocked(false);
              setError(null);
            }}
            onDelete={handleDeleteSession}
            onNewChat={handleNewChat}
            onHide={() => setIsHistoryOpen(false)}
          />
        )}

        <ChatPanel
          activeSession={activeSession}
          isHistoryOpen={isHistoryOpen}
          showPrompts={showPrompts}
          samplePrompts={samplePrompts}
          input={input}
          loading={loading}
          resuming={resuming}
          limitReached={limitReached}
          error={error}
          pendingInterrupt={activeSession?.pendingInterrupt || null}
          reviewerNote={reviewerNote}
          adminAuthMode={adminAuthMode}
          hasAdminToken={hasAdminToken}
          hitlAuthBlocked={hitlAuthBlocked}
          hitlAuthBlockedSeq={hitlAuthBlockedSeq}
          onOpenHistory={() => setIsHistoryOpen(true)}
          onTogglePrompts={() => setShowPromptsOverride(!showPrompts)}
          onPickSamplePrompt={handlePickSamplePrompt}
          onInputChange={setInput}
          onSend={handleSend}
          onReviewerNoteChange={setReviewerNote}
          onHitlDecision={handleHitlDecision}
          onOpenAdminAuth={() => setTokenDialogOpen(true)}
        />

        <ObservabilityPanel
          evalReport={evalReport}
          pendingInterrupt={activeSession?.pendingInterrupt || null}
          sources={activeSession?.sources || []}
          citations={activeSession?.citations || []}
          auditEvents={dbAuditEvents}
          auditUnauthorized={auditUnauthorized}
          pendingQueue={pendingQueue}
          queueUnauthorized={queueUnauthorized}
          queueResolvingThreadId={queueResolvingThreadId}
          queueRefreshing={queueRefreshing}
          onRefreshQueue={handleManualRefreshQueue}
          onResolveQueueItem={handleResolveQueueItem}
        />
      </main>
    </div>
  );
}
