"use client";

import React from "react";
import { History, MessageSquare, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import type { ChatSession } from "@/lib/api";

interface HistorySidebarProps {
  sessions: ChatSession[];
  activeSessionId?: string;
  onSelect: (sessionId: string) => void;
  onDelete: (e: React.MouseEvent, sessionId: string) => void;
  onNewChat: () => void;
  onHide: () => void;
}

export function HistorySidebar({
  sessions,
  activeSessionId,
  onSelect,
  onDelete,
  onNewChat,
  onHide,
}: HistorySidebarProps) {
  return (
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
                onClick={onHide}
                className="h-8 border-zinc-700 bg-zinc-950 px-2 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white"
              >
                Hide
              </Button>
              <Button
                size="sm"
                onClick={onNewChat}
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
                const isActive = session.id === activeSessionId;
                const hasPending = Boolean(session.pendingInterrupt);
                return (
                  <div
                    key={session.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelect(session.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        onSelect(session.id);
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
                      onClick={(e) => onDelete(e, session.id)}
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
  );
}
