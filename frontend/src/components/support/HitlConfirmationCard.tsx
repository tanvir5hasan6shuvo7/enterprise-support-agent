"use client";

import React from "react";
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatActionLabel, type InterruptPayload } from "@/lib/api";

interface HitlConfirmationCardProps {
  pendingInterrupt: InterruptPayload;
  reviewerNote: string;
  resuming: boolean;
  adminAuthMode: string;
  hasAdminToken: boolean;
  authBlocked: boolean;
  onReviewerNoteChange: (note: string) => void;
  onDecision: (approved: boolean) => void;
  onOpenAdminAuth: () => void;
}

export function HitlConfirmationCard({
  pendingInterrupt,
  reviewerNote,
  resuming,
  adminAuthMode,
  hasAdminToken,
  authBlocked,
  onReviewerNoteChange,
  onDecision,
  onOpenAdminAuth,
}: HitlConfirmationCardProps) {
  const summaryReason =
    typeof pendingInterrupt.payload?.reason === "string" &&
    pendingInterrupt.payload.reason.trim().length > 0
      ? pendingInterrupt.payload.reason
      : pendingInterrupt.message || "";

  const isLockedTokenMode = adminAuthMode === "token" && !hasAdminToken;

  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-4 shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
          <ShieldCheck className="h-4 w-4" />
          <span>Supervisor Confirmation Required</span>
        </div>
        <div className="flex items-center gap-1.5">
          {isLockedTokenMode && (
            <Badge
              variant="outline"
              className="border-amber-500/40 bg-zinc-950/80 text-[10px] text-amber-300"
            >
              <Lock className="mr-1 h-2.5 w-2.5" />
              X-Admin-Token
            </Badge>
          )}
          <Badge className="bg-amber-500/20 text-[10px] text-amber-300">
            {formatActionLabel(pendingInterrupt.action_type)}
          </Badge>
        </div>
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
          onChange={(e) => onReviewerNoteChange(e.target.value)}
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
          onClick={() => onDecision(true)}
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
          onClick={() => onDecision(false)}
          className="text-xs"
        >
          <XCircle className="mr-1.5 h-3.5 w-3.5" />
          Reject Request
        </Button>
      </div>

      {/* Shown ONLY after a real HTTP 401 rejection from the backend */}
      {authBlocked && isLockedTokenMode && (
        <div className="mt-3 rounded-lg border border-red-500/40 bg-red-950/35 p-3 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-red-300">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>HTTP 401 Unauthorized — Supervisor Auth Required</span>
          </div>
          <p className="mt-1 leading-relaxed text-[11px] text-zinc-300">
            The backend blocked this unauthenticated Approve/Reject action
            because no valid <code className="text-zinc-100">X-Admin-Token</code>{" "}
            was sent. Only an authenticated supervisor can approve or reject
            sensitive requests.
          </p>
          <Button
            type="button"
            size="sm"
            onClick={onOpenAdminAuth}
            className="mt-2.5 h-7 bg-zinc-100 px-3 text-[11px] font-semibold text-zinc-950 hover:bg-white"
          >
            Authenticate as Supervisor
            <ArrowRight className="ml-1.5 h-3 w-3" />
          </Button>
        </div>
      )}
    </div>
  );
}
