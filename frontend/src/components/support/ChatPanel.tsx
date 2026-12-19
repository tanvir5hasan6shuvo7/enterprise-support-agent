"use client";

import React, { useEffect, useRef } from "react";
import {
  AlertTriangle,
  Bot,
  Clock,
  History,
  Loader2,
  Send,
  ShieldAlert,
  Sparkles,
  User,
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
import {
  MAX_PROJECT_CALLS,
  type ChatSession,
  type InterruptPayload,
} from "@/lib/api";
import { HitlConfirmationCard } from "./HitlConfirmationCard";

export interface SamplePrompt {
  tag: string;
  text: string;
}

interface ChatPanelProps {
  activeSession?: ChatSession;
  isHistoryOpen: boolean;
  showPrompts: boolean;
  samplePrompts: SamplePrompt[];
  input: string;
  loading: boolean;
  resuming: boolean;
  limitReached: boolean;
  error: string | null;
  pendingInterrupt: InterruptPayload | null;
  reviewerNote: string;
  adminAuthMode: string;
  hasAdminToken: boolean;
  hitlAuthBlocked: boolean;
  hitlAuthBlockedSeq: number;
  onOpenHistory: () => void;
  onTogglePrompts: () => void;
  onPickSamplePrompt: (item: SamplePrompt) => void;
  onInputChange: (val: string) => void;
  onSend: (customPrompt?: string) => void;
  onReviewerNoteChange: (note: string) => void;
  onHitlDecision: (approved: boolean) => void;
  onOpenAdminAuth: () => void;
}

function renderMessageText(content: string) {
  return content
    .replace(/[ \t]*\*?\[[^\]\n]*\(Sec\s*[\d.]+\)\]\*?/gi, "")
    .replace(/[ \t]+([.,;:])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .split(/(\*\*[^*\n]+\*\*)/g)
    .map((part, idx) =>
      part.startsWith("**") && part.endsWith("**") ? (
        <strong key={idx} className="font-semibold text-zinc-100">
          {part.slice(2, -2)}
        </strong>
      ) : (
        part
      )
    );
}

export function ChatPanel({
  activeSession,
  isHistoryOpen,
  showPrompts,
  samplePrompts,
  input,
  loading,
  resuming,
  limitReached,
  error,
  pendingInterrupt,
  reviewerNote,
  adminAuthMode,
  hasAdminToken,
  hitlAuthBlocked,
  hitlAuthBlockedSeq,
  onOpenHistory,
  onTogglePrompts,
  onPickSamplePrompt,
  onInputChange,
  onSend,
  onReviewerNoteChange,
  onHitlDecision,
  onOpenAdminAuth,
}: ChatPanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomAnchorRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);

  const messages = activeSession?.messages;
  const lastMessage = messages?.[messages.length - 1];
  const lastContentLength = lastMessage?.content?.length ?? 0;
  const isStreaming = Boolean(lastMessage?.streaming);

  function handleScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 120;
  }

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    // Always snap back to bottom when the user sends a new message or hits a 401 HITL block
    if (lastMessage?.role === "user" || hitlAuthBlockedSeq > 0) {
      isNearBottomRef.current = true;
    }

    if (!isNearBottomRef.current) return;

    if (isStreaming) {
      // Direct scrollTop tracking keeps up with rapid SSE token deltas without jitter
      el.scrollTop = el.scrollHeight;
    } else {
      bottomAnchorRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "end",
      });
    }
  }, [
    activeSession?.id,
    messages?.length,
    lastMessage?.role,
    lastContentLength,
    isStreaming,
    loading,
    pendingInterrupt,
    hitlAuthBlocked,
    hitlAuthBlockedSeq,
    error,
  ]);
  return (
    <section
      className={`flex flex-col gap-4 ${
        isHistoryOpen ? "lg:col-span-5" : "lg:col-span-8"
      }`}
    >
      <Card className="flex min-h-[520px] lg:h-[calc(100vh-116px)] flex-col gap-0 py-0 border-zinc-800/90 bg-zinc-900/50 text-zinc-100">
        <CardHeader className="px-4 pt-3 pb-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              {!isHistoryOpen && (
                <div className="mb-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onOpenHistory}
                    className="h-7 shrink-0 border-emerald-500/30 bg-zinc-950/90 px-2.5 text-xs text-emerald-300 hover:border-emerald-500/50 hover:bg-zinc-900 hover:text-emerald-200"
                  >
                    <History className="mr-1.5 h-3.5 w-3.5" />
                    Show History
                  </Button>
                </div>
              )}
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

          <div className="flex items-center justify-between pt-1.5">
            <button
              type="button"
              onClick={onTogglePrompts}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950/90 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-emerald-500/40 hover:text-emerald-300"
            >
              <Sparkles className="h-3 w-3 text-emerald-400" />
              <span>{showPrompts ? "Hide Sample Prompts" : "Sample Prompts"}</span>
            </button>
            {!showPrompts && (
              <span className="text-[11px] text-zinc-500">
                {samplePrompts.length} quick test cases available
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
                    loading || resuming || Boolean(pendingInterrupt) || limitReached
                  }
                  onClick={() => onPickSamplePrompt(item)}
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

        <CardContent className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pt-2 pb-3">
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="min-h-0 flex-1 overflow-y-auto pr-2"
          >
            <div className="flex flex-col gap-4 pb-2">
              {activeSession?.messages.map((msg) => (
                <div
                  key={msg.id}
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
                    <div className="whitespace-pre-wrap">
                      {renderMessageText(msg.content)}
                      {msg.streaming && (
                        <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-xs bg-emerald-400 align-middle" />
                      )}
                    </div>

                    <div
                      className={`mt-1.5 flex flex-wrap items-center gap-2 text-[10px] ${
                        msg.role === "user" ? "text-emerald-100/80" : "text-zinc-500"
                      }`}
                    >
                      <span>{msg.timestamp}</span>
                      {msg.streaming && (
                        <>
                          <span>&bull;</span>
                          <span className="text-emerald-400">Streaming...</span>
                        </>
                      )}
                      {typeof msg.latencyMs === "number" && (
                        <>
                          <span>&bull;</span>
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="h-2.5 w-2.5" />
                            {msg.latencyMs}ms
                          </span>
                          {msg.cached && (
                            <>
                              <span>&bull;</span>
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                                Cache Hit
                              </span>
                            </>
                          )}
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

              {loading &&
                !activeSession?.messages.some((m) => m.streaming) && (
                  <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2.5 text-xs text-zinc-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                    <span>
                      Retrieving policy context &amp; evaluating agent workflow...
                    </span>
                  </div>
                )}

              {pendingInterrupt && (
                <HitlConfirmationCard
                  pendingInterrupt={pendingInterrupt}
                  reviewerNote={reviewerNote}
                  resuming={resuming}
                  adminAuthMode={adminAuthMode}
                  hasAdminToken={hasAdminToken}
                  authBlocked={hitlAuthBlocked}
                  onReviewerNoteChange={onReviewerNoteChange}
                  onDecision={onHitlDecision}
                  onOpenAdminAuth={onOpenAdminAuth}
                />
              )}
              <div ref={bottomAnchorRef} className="h-1 shrink-0" />
            </div>
          </div>

          {error && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {limitReached && (
            <div className="mt-3 rounded-xl border border-emerald-500/40 bg-gradient-to-r from-emerald-500/15 via-emerald-950/40 to-zinc-900/90 p-3.5 text-xs shadow-sm">
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="leading-relaxed text-zinc-200">
                    <span className="font-semibold text-emerald-300">
                      Demo quota reached ({MAX_PROJECT_CALLS}/{MAX_PROJECT_CALLS}).
                    </span>{" "}
                    Want to see this running on your client&apos;s Shopify, CRM, or internal data?
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <a
                      href="https://cal.com/shuvoxai/partner-intro"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                    >
                      Book a 10-min walkthrough &rarr;
                    </a>
                    <span className="text-zinc-400">
                      or email{" "}
                      <a
                        href="mailto:tanvir@shuvoxai.xyz"
                        className="font-medium text-emerald-300 underline decoration-emerald-500/50 underline-offset-2 transition hover:text-emerald-200"
                      >
                        tanvir@shuvoxai.xyz
                      </a>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSend();
            }}
            className="mt-3 flex gap-2"
          >
            <Input
              value={input}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder={
                pendingInterrupt
                  ? "Please confirm or reject the pending action above..."
                  : limitReached
                  ? `Demo call quota reached (${MAX_PROJECT_CALLS}/${MAX_PROJECT_CALLS})`
                  : "Type a support inquiry..."
              }
              disabled={
                loading || resuming || Boolean(pendingInterrupt) || limitReached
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
  );
}
