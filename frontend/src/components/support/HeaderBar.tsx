"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bot,
  KeyRound,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  MAX_PROJECT_CALLS,
  SANDBOX_DEMO_TOKEN,
  verifyAdminToken,
  type EvalReport,
} from "@/lib/api";
import { ArchitectureModal } from "./ArchitectureModal";

interface HeaderBarProps {
  evalReport: EvalReport | null;
  callsUsed: number;
  limitReached: boolean;
  isLocalhost: boolean;
  adminAuthMode: string;
  hasAdminToken: boolean;
  tokenDialogOpen: boolean;
  onTokenDialogOpenChange: (open: boolean) => void;
  onSaveAdminToken: (token: string) => void;
  onDevReset: () => void;
}

export function HeaderBar({
  evalReport,
  callsUsed,
  limitReached,
  isLocalhost,
  adminAuthMode,
  hasAdminToken,
  tokenDialogOpen,
  onTokenDialogOpenChange,
  onSaveAdminToken,
  onDevReset,
}: HeaderBarProps) {
  const [tokenDraft, setTokenDraft] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  async function handleVerifyAndUnlock(e: React.FormEvent) {
    e.preventDefault();
    const candidate = tokenDraft.trim();
    if (!candidate) {
      setAuthError("Please enter a supervisor token to verify.");
      return;
    }

    setVerifying(true);
    setAuthError(null);
    const result = await verifyAdminToken(candidate);
    setVerifying(false);

    if (!result.ok) {
      setAuthError(
        `HTTP ${result.status || "Error"}: ${result.detail || "Invalid admin token."}`
      );
      return;
    }

    onSaveAdminToken(candidate);
    onTokenDialogOpenChange(false);
  }

  function handleClear() {
    setTokenDraft("");
    setAuthError(null);
    onSaveAdminToken("");
    onTokenDialogOpenChange(false);
  }

  return (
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
              Hybrid RAG | Cross-Encoder Reranking | LangGraph HITL | n8n Automation
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20"
          >
            Storefront
          </Link>
          <Link
            href="/supervisor/login"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white transition hover:bg-emerald-500"
          >
            Supervisor Console
          </Link>
          <a
            href="https://github.com/tanvir5hasan6shuvo7/enterprise-support-agent"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
          >
            <svg
              className="h-3.5 w-3.5 fill-current"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
              />
            </svg>
            GitHub
          </a>

          <a
            href="https://www.linkedin.com/in/md-tanvir-hasan-shuvo"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[#0A66C2]/50 bg-[#0A66C2]/15 px-3 text-xs font-medium text-[#70b5f9] transition hover:border-[#0A66C2]/80 hover:bg-[#0A66C2]/25 hover:text-white"
          >
            <svg
              className="h-3.5 w-3.5 fill-current"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
            </svg>
            LinkedIn
          </a>

          <ArchitectureModal evalReport={evalReport} />

          {/* Single Supervisor Auth Dialog */}
          <Dialog
            open={tokenDialogOpen}
            onOpenChange={(open) => {
              setAuthError(null);
              onTokenDialogOpenChange(open);
            }}
          >
            <DialogTrigger
              className={`inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition ${
                hasAdminToken
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                  : adminAuthMode === "token"
                  ? "border-amber-500/45 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                  : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
              }`}
            >
              {hasAdminToken ? (
                <Unlock className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              <span>
                {hasAdminToken ? "Supervisor Active" : "Supervisor Locked"}
              </span>
            </DialogTrigger>
            <DialogContent className="border-zinc-800 bg-zinc-900 text-zinc-100 sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-sm">
                  <KeyRound className="h-4 w-4 text-emerald-400" />
                  Supervisor Authentication
                </DialogTitle>
                <DialogDescription className="text-xs text-zinc-400">
                  Backend auth mode:{" "}
                  <span className="font-mono text-zinc-200">
                    {adminAuthMode || "checking..."}
                  </span>
                  . Verified live against{" "}
                  <code className="text-zinc-200">X-Admin-Token</code> and kept
                  only in this tab&apos;s <code className="text-zinc-200">sessionStorage</code>.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleVerifyAndUnlock} className="space-y-3 pt-1">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-zinc-400">
                    Admin Token (<code className="text-zinc-300">X-Admin-Token</code>)
                  </label>
                  <Input
                    type="password"
                    value={tokenDraft}
                    onChange={(e) => {
                      setTokenDraft(e.target.value);
                      setAuthError(null);
                    }}
                    placeholder="Enter supervisor token..."
                    className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                  />
                </div>

                {authError && (
                  <div className="flex items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[11px] text-red-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{authError}</span>
                  </div>
                )}

                {SANDBOX_DEMO_TOKEN && (
                  <div className="rounded-lg border border-zinc-800 bg-zinc-950/90 p-2.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-300">
                        Sandbox Evaluator Credentials
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setTokenDraft(SANDBOX_DEMO_TOKEN);
                          setAuthError(null);
                        }}
                        className="cursor-pointer rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 transition hover:bg-emerald-500/20"
                      >
                        Fill Token
                      </button>
                    </div>
                    <p className="mt-1 leading-relaxed text-zinc-500">
                      In production, <code className="text-zinc-300">ADMIN_API_TOKEN</code> is strictly server-side and never exposed. Provided here so evaluators can verify the{" "}
                      <code className="text-zinc-300">401</code> block and then authenticate as Supervisor.
                    </p>
                    <div className="mt-1.5 font-mono text-[11px] text-emerald-400/90">
                      {SANDBOX_DEMO_TOKEN}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleClear}
                    className="border-zinc-700 bg-zinc-950 text-xs text-zinc-300 hover:bg-zinc-800"
                  >
                    Lock / Clear
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={verifying}
                    className="bg-emerald-600 text-xs text-white hover:bg-emerald-500"
                  >
                    {verifying ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Verify &amp; Unlock
                  </Button>
                </div>
              </form>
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
            Demo Quota: {Math.max(0, MAX_PROJECT_CALLS - callsUsed)} of{" "}
            {MAX_PROJECT_CALLS} calls left
          </Badge>

          {isLocalhost && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onDevReset}
              className="h-8 border-zinc-700 bg-zinc-900 px-2.5 text-xs text-zinc-200 hover:bg-zinc-800"
            >
              <RotateCcw className="mr-1 h-3.5 w-3.5 text-emerald-400" />
              Reset
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
