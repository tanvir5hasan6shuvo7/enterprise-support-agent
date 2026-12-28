"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Film,
  Image as ImageIcon,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  claimSupervisorTicket,
  decideSupervisorTicket,
  DEMO_PASSWORD_BY_SUPERVISOR_ID,
  fetchSupervisorAuditLogs,
  fetchSupervisorTickets,
  getSupervisorJwt,
  isSupervisorVerifiedInTab,
  markSupervisorTicketPaid,
  markSupervisorVerifiedInTab,
  releaseSupervisorTicket,
  resolveMediaUrl,
  setSupervisorJwt,
  verifySupervisorPassword,
  type ApprovalTicket,
  type EvidenceItem,
  type SupervisorAuditLog,
  type SupervisorProfile,
  type TicketCounts,
} from "@/lib/supervisorApi";

export default function SupervisorDashboardPage() {
  const router = useRouter();
  const [supervisor, setSupervisor] = useState<SupervisorProfile | null>(null);
  const [tickets, setTickets] = useState<ApprovalTicket[]>([]);
  const [ticketCounts, setTicketCounts] = useState<TicketCounts>({
    PENDING: 0,
    APPROVED: 0,
    REJECTED: 0,
    ALL: 0,
  });
  const [auditLogs, setAuditLogs] = useState<SupervisorAuditLog[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("PENDING");
  const [paymentFilter, setPaymentFilter] = useState<string>("ALL");
  const [actorFilter, setActorFilter] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [notesByTicket, setNotesByTicket] = useState<Record<string, string>>({});
  const [payoutGatewayByTicket, setPayoutGatewayByTicket] = useState<
    Record<string, string>
  >({});
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);

  // Lightbox viewer for image/video proof
  const [lightboxMedia, setLightboxMedia] = useState<EvidenceItem | null>(null);

  // Per-tab, per-supervisor first-action password verification modal
  const [pendingAction, setPendingAction] = useState<{
    ticket: ApprovalTicket;
    approved: boolean;
  } | null>(null);
  const [confirmPaidAction, setConfirmPaidAction] = useState<{
    ticket: ApprovalTicket;
    gatewayKey: string;
    gatewayLabel: string;
  } | null>(null);
  const [verifyPasswordInput, setVerifyPasswordInput] = useState("");
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyingPw, setVerifyingPw] = useState(false);

  const demoHint = supervisor?.id
    ? DEMO_PASSWORD_BY_SUPERVISOR_ID[supervisor.id] || ""
    : "";

  const loadData = useCallback(
    async (silent = false) => {
      if (!getSupervisorJwt()) {
        router.replace("/supervisor/login");
        return;
      }
      if (!silent) setLoading(true);
      try {
        const [ticketRes, logs] = await Promise.all([
          fetchSupervisorTickets(statusFilter, paymentFilter),
          fetchSupervisorAuditLogs(actorFilter || undefined),
        ]);
        setSupervisor(ticketRes.supervisor);
        setTickets(ticketRes.tickets);
        if (ticketRes.counts) {
          setTicketCounts(ticketRes.counts);
        }
        setAuditLogs(logs);
      } catch (err) {
        if (err instanceof Error && err.message === "UNAUTHORIZED") {
          setSupervisorJwt("");
          router.replace("/supervisor/login");
          return;
        }
        setBannerError(
          err instanceof Error ? err.message : "Failed to load supervisor queue."
        );
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [statusFilter, paymentFilter, actorFilter, router]
  );

  useEffect(() => {
    const initTimer = window.setTimeout(() => {
      void loadData(false);
    }, 0);
    const timer = window.setInterval(() => {
      void loadData(true);
    }, 3000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(timer);
    };
  }, [loadData]);

  async function handleClaim(ticketId: string) {
    setBannerError(null);
    setBannerSuccess(null);
    setBusyTicketId(ticketId);
    try {
      await claimSupervisorTicket(ticketId);
      setBannerSuccess(
        `Claimed ${ticketId} — locked exclusively to you until released or decided.`
      );
      await loadData(true);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to claim ticket.");
      await loadData(true);
    } finally {
      setBusyTicketId(null);
    }
  }

  async function handleRelease(ticketId: string) {
    setBannerError(null);
    setBannerSuccess(null);
    setBusyTicketId(ticketId);
    try {
      await releaseSupervisorTicket(ticketId);
      setBannerSuccess(`Released lock on ${ticketId} — other supervisors can now claim it.`);
      await loadData(true);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to release lock.");
    } finally {
      setBusyTicketId(null);
    }
  }

  async function executeDecision(ticket: ApprovalTicket, approved: boolean) {
    setBannerError(null);
    setBannerSuccess(null);
    setBusyTicketId(ticket.id);

    const note = notesByTicket[ticket.id] || "";
    const result = await decideSupervisorTicket({
      ticketId: ticket.id,
      approved,
      note,
    });
    setBusyTicketId(null);

    if (!result.ok) {
      setBannerError(`HTTP ${result.status}: ${result.detail}`);
      await loadData(true);
      return;
    }

    setBannerSuccess(
      `${ticket.id} (${ticket.order_id}) ${
        approved ? "APPROVED" : "REJECTED"
      } atomically and synced to customer chat.`
    );
    await loadData(true);
  }

  function requestDecision(ticket: ApprovalTicket, approved: boolean) {
    if (supervisor && !isSupervisorVerifiedInTab(supervisor.id)) {
      setVerifyPasswordInput("");
      setVerifyError(null);
      setPendingAction({ ticket, approved });
      return;
    }
    void executeDecision(ticket, approved);
  }

  async function handleConfirmTabPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingAction || !supervisor) return;
    setVerifyError(null);
    setVerifyingPw(true);
    const res = await verifySupervisorPassword(verifyPasswordInput);
    setVerifyingPw(false);
    if (!res.ok) {
      setVerifyError(res.detail);
      return;
    }
    markSupervisorVerifiedInTab(supervisor.id);
    const action = pendingAction;
    setPendingAction(null);
    setVerifyPasswordInput("");
    await executeDecision(action.ticket, action.approved);
  }

  const PAYOUT_GATEWAYS = [
    { key: "WISE_BUSINESS_API", label: "Wise Business API" },
    { key: "STRIPE_PAYOUTS_API", label: "Stripe Payouts API" },
    { key: "PAYPAL_PAYOUTS_API", label: "PayPal Payouts API" },
    { key: "SHOPIFY_ADMIN_API", label: "Shopify Admin Refunds API" },
  ];

  function resolveDefaultGateway(ticket: ApprovalTicket): string {
    const existing = payoutGatewayByTicket[ticket.id];
    if (existing) return existing;
    const pref = (ticket.payout_preference || "").toLowerCase();
    if (pref.includes("paypal")) return "PAYPAL_PAYOUTS_API";
    if (pref.includes("stripe")) return "STRIPE_PAYOUTS_API";
    if (pref.includes("shopify")) return "SHOPIFY_ADMIN_API";
    return "WISE_BUSINESS_API";
  }

  function requestMarkPaid(ticket: ApprovalTicket) {
    const gatewayKey = resolveDefaultGateway(ticket);
    const gatewayLabel =
      PAYOUT_GATEWAYS.find((g) => g.key === gatewayKey)?.label ||
      "Wise Business API";
    setBannerError(null);
    setConfirmPaidAction({ ticket, gatewayKey, gatewayLabel });
  }

  async function confirmMarkPaid() {
    if (!confirmPaidAction) return;
    const { ticket, gatewayKey, gatewayLabel } = confirmPaidAction;
    setBannerError(null);
    setBannerSuccess(null);
    setBusyTicketId(ticket.id);
    const res = await markSupervisorTicketPaid(ticket.id, gatewayKey);
    setBusyTicketId(null);
    setConfirmPaidAction(null);
    if (!res.ok) {
      setBannerError(`HTTP ${res.status}: ${res.detail}`);
      await loadData(true);
      return;
    }
    setBannerSuccess(
      `Payout dispatched via ${gatewayLabel} for ${ticket.id} (${ticket.order_id}) — Ref: ${res.ticket.payout_reference}.`
    );
    await loadData(true);
  }

  function handleSignOut() {
    setSupervisorJwt("");
    router.push("/supervisor/login");
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-zinc-950 text-zinc-100">
      {/* Top Supervisor Console Header */}
      <header className="sticky top-0 z-20 border-b border-zinc-800 bg-zinc-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm font-semibold text-zinc-100 sm:text-base">
                  Multi-Supervisor Approval Console
                </h1>
                <Badge
                  variant="outline"
                  className="border-emerald-500/35 bg-emerald-500/10 text-[10px] text-emerald-300"
                >
                  Live 3s Sync · WAL Atomic Locks
                </Badge>
              </div>
              {supervisor && (
                <p className="text-xs text-zinc-400">
                  Signed in as{" "}
                  <strong className="text-zinc-200">{supervisor.full_name}</strong> (
                  {supervisor.role.replace("_", " ")}) · Approval Limit:{" "}
                  <strong className="text-emerald-300">
                    ${supervisor.max_refund_limit.toLocaleString()}
                  </strong>
                </p>
              )}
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
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              <Users className="h-3.5 w-3.5 text-amber-300" />
              Switch Role
            </Link>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => loadData(false)}
              className="h-8 border-zinc-700 bg-zinc-900 text-xs text-zinc-200 hover:bg-zinc-800"
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Refresh
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSignOut}
              className="h-8 border-red-500/40 bg-red-500/10 text-xs text-red-300 hover:bg-red-500/20"
            >
              <LogOut className="mr-1.5 h-3.5 w-3.5" />
              Sign Out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
        {/* Status Alerts (409 Conflict / 403 Tiered Limit / Success) */}
        {bannerError && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-red-500/50 bg-red-500/15 px-4 py-3 text-xs text-red-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-300" />
              <span>{bannerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="cursor-pointer rounded p-1 hover:bg-red-500/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {bannerSuccess && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-4 py-3 text-xs text-emerald-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
              <span>{bannerSuccess}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerSuccess(null)}
              className="cursor-pointer rounded p-1 hover:bg-emerald-500/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left 8 cols: Approval Ticket Queue */}
          <div className="min-w-0 max-w-full space-y-4 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(["PENDING", "APPROVED", "REJECTED", "ALL"] as const).map((tab) => {
                  const count = ticketCounts[tab] ?? 0;
                  const alertPending =
                    tab === "PENDING" && statusFilter !== "PENDING" && count > 0;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => {
                        setStatusFilter(tab);
                        if (tab !== "APPROVED") setPaymentFilter("ALL");
                      }}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 ${
                        statusFilter === tab
                          ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-200 shadow-xs hover:border-emerald-400 hover:bg-emerald-500/25"
                          : alertPending
                          ? "border-amber-500/60 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                          : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600 hover:bg-zinc-800 hover:text-zinc-100"
                      }`}
                    >
                      {alertPending && (
                        <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
                      )}
                      <span>{tab}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          alertPending
                            ? "bg-amber-500/25 text-amber-100"
                            : statusFilter === tab
                            ? "bg-emerald-500/25 text-emerald-100"
                            : "bg-zinc-800 text-zinc-300"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
              {statusFilter === "APPROVED" ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { key: "ALL", label: "All Payouts" },
                    { key: "CARD", label: "Card (Auto)" },
                    { key: "COD", label: "COD Queue" },
                    { key: "B2B_BANK", label: "B2B Bank Transfer" },
                  ].map((pm) => (
                    <button
                      key={pm.key}
                      type="button"
                      onClick={() => setPaymentFilter(pm.key)}
                      className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50 ${
                        paymentFilter === pm.key
                          ? "border-amber-400/70 bg-amber-500/20 text-amber-200 hover:border-amber-400 hover:bg-amber-500/25"
                          : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600 hover:bg-zinc-800 hover:text-zinc-100"
                      }`}
                    >
                      {pm.label}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-xs text-zinc-500">
                  Showing {tickets.length} ticket(s)
                </span>
              )}
            </div>

            {loading ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-10 text-center text-xs text-zinc-400">
                Loading live approval queue...
              </div>
            ) : tickets.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-10 text-center text-xs text-zinc-400">
                No {statusFilter.toLowerCase()} tickets right now. Submit a refund request from the Customer Storefront to see it appear here live.
              </div>
            ) : (
              <div className="space-y-3.5">
                {tickets.map((ticket) => {
                  const exceedsLimit =
                    supervisor !== null &&
                    ticket.refund_amount > supervisor.max_refund_limit;
                  const isPending = ticket.status === "PENDING";
                  const lockedByOther =
                    Boolean(ticket.locked_by) &&
                    ticket.locked_by !== supervisor?.id;

                  return (
                    <Card
                      key={ticket.id}
                      className="border-zinc-800 bg-zinc-900/60 text-zinc-100"
                    >
                      <CardHeader className="pb-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-emerald-300">
                                {ticket.id}
                              </span>
                              <Badge
                                variant="outline"
                                className="border-zinc-700 font-mono text-[10px] text-zinc-300"
                              >
                                {ticket.order_id}
                              </Badge>
                              <Badge
                                variant="outline"
                                className={`text-[10px] ${
                                  ticket.payment_method === "B2B_BANK"
                                    ? "border-sky-500/45 bg-sky-500/10 text-sky-300"
                                    : ticket.payment_method === "COD"
                                    ? "border-purple-500/45 bg-purple-500/10 text-purple-300"
                                    : "border-zinc-700 bg-zinc-900 text-zinc-300"
                                }`}
                              >
                                {ticket.payment_method === "B2B_BANK"
                                  ? "B2B Bank Transfer"
                                  : ticket.payment_method === "COD"
                                  ? "COD Payout"
                                  : "Card (Auto)"}
                              </Badge>
                              <Badge
                                variant="outline"
                                className={`text-[10px] ${
                                  ticket.ai_risk_score === "HIGH"
                                    ? "border-red-500/45 bg-red-500/10 text-red-300"
                                    : ticket.ai_risk_score === "MEDIUM"
                                    ? "border-amber-500/45 bg-amber-500/10 text-amber-300"
                                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                                }`}
                              >
                                {ticket.ai_risk_score} RISK
                              </Badge>
                              <Badge
                                variant="outline"
                                className={`text-[10px] ${
                                  ticket.status === "APPROVED"
                                    ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
                                    : ticket.status === "REJECTED"
                                    ? "border-red-500/45 bg-red-500/15 text-red-300"
                                    : "border-amber-500/45 bg-amber-500/10 text-amber-300"
                                }`}
                              >
                                {ticket.status}
                              </Badge>
                            </div>
                            <p className="mt-1 text-xs text-zinc-400">
                              Customer:{" "}
                              <strong className="text-zinc-200">
                                {ticket.customer_name}
                              </strong>{" "}
                              ({ticket.customer_id}) · Created {ticket.created_at}
                            </p>
                          </div>

                          <div className="text-right">
                            <div className="font-mono text-lg font-bold text-zinc-100">
                              ${ticket.refund_amount.toLocaleString(undefined, {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </div>
                            {ticket.locked_by_name && isPending && (
                              <div
                                className={`mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                  lockedByOther
                                    ? "border-amber-500/50 bg-amber-500/15 text-amber-200"
                                    : "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
                                }`}
                              >
                                <Lock className="h-2.5 w-2.5" />
                                Reviewing: {ticket.locked_by_name}
                              </div>
                            )}
                          </div>
                        </div>
                      </CardHeader>

                      <CardContent className="space-y-3 text-xs">
                        <div className="rounded-lg border border-zinc-800 bg-zinc-950/90 p-3">
                          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                            Customer Reason &amp; AI Risk Summary
                          </div>
                          <p className="font-medium text-zinc-200">
                            {ticket.reason}
                          </p>
                          <p className="mt-1.5 leading-relaxed text-zinc-400">
                            {ticket.ai_summary}
                          </p>
                        </div>

                        {/* Evidence Proof Thumbnails (Lightbox Trigger) */}
                        {ticket.evidence_urls.length > 0 && (
                          <div>
                            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                              Attached Customer Proof ({ticket.evidence_urls.length})
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {ticket.evidence_urls.map((ev, idx) => (
                                <button
                                  key={`${ev.url}-${idx}`}
                                  type="button"
                                  onClick={() => setLightboxMedia(ev)}
                                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 transition hover:border-emerald-500/50 hover:text-emerald-300"
                                >
                                  {ev.type === "video" ? (
                                    <Film className="h-3.5 w-3.5 text-emerald-400" />
                                  ) : (
                                    <ImageIcon className="h-3.5 w-3.5 text-emerald-400" />
                                  )}
                                  <span>{ev.label || `Proof #${idx + 1}`}</span>
                                  <Eye className="h-3 w-3 opacity-70" />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Tiered Approval Limit Warning */}
                        {isPending && exceedsLimit && (
                          <div className="flex items-center gap-2 rounded-lg border border-amber-500/45 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />
                            <span>
                              <strong>Tiered Limit Blocked:</strong> ${ticket.refund_amount.toLocaleString()} exceeds your{" "}
                              {supervisor?.role.replace("_", " ")} limit ($
                              {supervisor?.max_refund_limit.toLocaleString()}).{" "}
                              <strong>Requires Finance Manager (Marcus Vance) Approval.</strong>
                            </span>
                          </div>
                        )}

                        {/* Decision Controls */}
                        {isPending ? (
                          <div className="space-y-2.5 border-t border-zinc-800 pt-3">
                            <Input
                              value={notesByTicket[ticket.id] || ""}
                              onChange={(e) =>
                                setNotesByTicket((prev) => ({
                                  ...prev,
                                  [ticket.id]: e.target.value,
                                }))
                              }
                              placeholder="Optional supervisor audit note (e.g. Verified crack photo, approved full refund)..."
                              className="h-8 border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              {ticket.locked_by === supervisor?.id ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busyTicketId === ticket.id}
                                  onClick={() => handleRelease(ticket.id)}
                                  className="h-8 border-emerald-500/45 bg-emerald-500/10 text-xs text-emerald-300 hover:bg-emerald-500/20"
                                >
                                  <Lock className="mr-1.5 h-3 w-3" />
                                  Release My Lock
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busyTicketId === ticket.id || lockedByOther}
                                  onClick={() => handleClaim(ticket.id)}
                                  className={`h-8 text-xs ${
                                    busyTicketId === ticket.id || lockedByOther
                                      ? "cursor-not-allowed border-zinc-800 bg-zinc-950/60 text-zinc-500"
                                      : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800"
                                  }`}
                                >
                                  <Lock className="mr-1.5 h-3 w-3 text-amber-300" />
                                  {lockedByOther
                                    ? `Locked by ${ticket.locked_by_name}`
                                    : "Claim / Soft-Lock"}
                                </Button>
                              )}

                              <div className="flex items-center gap-2">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busyTicketId === ticket.id}
                                  onClick={() => requestDecision(ticket, false)}
                                  className="h-8 border-red-500/45 bg-red-500/10 text-xs text-red-300 hover:bg-red-500/20"
                                >
                                  <XCircle className="mr-1.5 h-3.5 w-3.5" />
                                  Reject
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={
                                    busyTicketId === ticket.id || exceedsLimit
                                  }
                                  onClick={() => requestDecision(ticket, true)}
                                  className={`h-8 text-xs font-semibold ${
                                    busyTicketId === ticket.id || exceedsLimit
                                      ? "cursor-not-allowed bg-zinc-800 text-zinc-500"
                                      : "bg-emerald-600 text-white hover:bg-emerald-500"
                                  }`}
                                >
                                  <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                                  {ticket.refund_amount > 0
                                    ? "Approve Refund"
                                    : "Approve Request"}
                                </Button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-[11px] text-zinc-400">
                            <div>
                              Handled by{" "}
                              <strong className="text-zinc-200">
                                {ticket.handled_by_name || ticket.handled_by}
                              </strong>{" "}
                              at {ticket.handled_at}
                              {ticket.supervisor_note
                                ? ` · Note: "${ticket.supervisor_note}"`
                                : ""}
                            </div>
                            {ticket.status === "APPROVED" &&
                              ticket.refund_amount > 0 &&
                              (ticket.payment_method === "COD" ||
                                ticket.payment_method === "B2B_BANK") && (
                                <div className="mt-2 space-y-2 border-t border-zinc-800 pt-2">
                                  <div className="flex items-center gap-1.5 text-[11px]">
                                    <span className="font-semibold text-emerald-300">
                                      Tokenized Payout Destination:
                                    </span>
                                    <span className="font-mono text-zinc-200">
                                      {ticket.payout_preference ||
                                        "Awaiting customer payout rail submission..."}
                                    </span>
                                  </div>

                                  {ticket.payout_status === "PAID" ? (
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200">
                                      <span className="inline-flex items-center gap-1.5 font-semibold">
                                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                                        PAID · Ref:{" "}
                                        <code className="font-mono">
                                          {ticket.payout_reference}
                                        </code>
                                      </span>
                                      <span className="text-[10px] text-emerald-200/80">
                                        Settled by {ticket.paid_by_name || "Finance"} ·{" "}
                                        {ticket.paid_at}
                                      </span>
                                    </div>
                                  ) : (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Badge
                                        variant="outline"
                                        className={`text-[10px] ${
                                          ticket.payout_preference
                                            ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                                            : "border-amber-500/50 bg-amber-500/15 text-amber-200"
                                        }`}
                                      >
                                        {ticket.payout_preference
                                          ? "READY TO DISPATCH"
                                          : "AWAITING CUSTOMER RAIL"}
                                      </Badge>
                                      <select
                                        disabled={!ticket.payout_preference}
                                        value={resolveDefaultGateway(ticket)}
                                        onChange={(e) =>
                                          setPayoutGatewayByTicket((prev) => ({
                                            ...prev,
                                            [ticket.id]: e.target.value,
                                          }))
                                        }
                                        className="h-7 flex-1 min-w-[180px] rounded-md border border-zinc-700 bg-zinc-950 px-2 text-[11px] text-zinc-100 disabled:opacity-50"
                                      >
                                        {PAYOUT_GATEWAYS.map((gw) => (
                                          <option key={gw.key} value={gw.key}>
                                            {gw.label}
                                          </option>
                                        ))}
                                      </select>
                                      <Button
                                        type="button"
                                        size="sm"
                                        disabled={
                                          busyTicketId === ticket.id ||
                                          !ticket.payout_preference
                                        }
                                        onClick={() => requestMarkPaid(ticket)}
                                        className="h-7 bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                                      >
                                        Send Payout &rarr;
                                      </Button>
                                    </div>
                                  )}
                                </div>
                              )}
                            {ticket.status === "APPROVED" &&
                              ticket.refund_amount > 0 &&
                              ticket.payment_method === "CARD" && (
                                <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-emerald-300">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Auto-Refunded via Shopify / Stripe API (No manual transfer needed)
                                </div>
                              )}
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right 4 cols: Immutable Team Audit Trail */}
          <div className="min-w-0 max-w-full lg:col-span-4">
            <Card className="w-full max-w-full border-zinc-800 bg-zinc-900/60 text-zinc-100">
              <CardHeader className="pb-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm font-semibold">
                    Immutable Team Audit Trail
                  </CardTitle>
                  <select
                    value={actorFilter}
                    onChange={(e) => setActorFilter(e.target.value)}
                    className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200"
                  >
                    <option value="">All Actors</option>
                    <option value="AI_AGENT">AI Agent</option>
                    <option value="SUP-01">Sarah Jenkins</option>
                    <option value="SUP-02">Marcus Vance</option>
                    <option value="SUP-03">Alex Rivera</option>
                  </select>
                </div>
              </CardHeader>
              <CardContent className="max-h-[70vh] space-y-2 overflow-y-auto pr-1">
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-zinc-500">No audit events recorded yet.</p>
                ) : (
                  auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-lg border border-zinc-800 bg-zinc-950/90 p-2.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge
                          variant="outline"
                          className={`text-[9px] ${
                            log.action === "APPROVED" || log.action === "PAYOUT_SETTLED"
                              ? "border-emerald-500/45 text-emerald-300"
                              : log.action === "REJECTED"
                              ? "border-red-500/45 text-red-300"
                              : log.action === "COD_PAYOUT_SUBMITTED"
                              ? "border-sky-500/45 text-sky-300"
                              : log.action === "TICKET_LOCKED"
                              ? "border-amber-500/45 text-amber-300"
                              : "border-zinc-700 text-zinc-300"
                          }`}
                        >
                          {log.action}
                        </Badge>
                        <span className="font-mono text-[10px] text-zinc-500">
                          {log.ticket_id || "AUTH"}
                        </span>
                      </div>
                      <div className="mt-1 font-medium text-zinc-200">
                        {log.actor_name}{" "}
                        <span className="font-mono text-[10px] text-zinc-500">
                          ({log.actor_id})
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-zinc-500">
                        {log.created_at}
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </main>

      {/* Media Proof Lightbox Dialog */}
      <Dialog
        open={Boolean(lightboxMedia)}
        onOpenChange={(open) => {
          if (!open) setLightboxMedia(null);
        }}
      >
        <DialogContent className="border-zinc-800 bg-zinc-950 text-zinc-100 sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {lightboxMedia?.label || "Customer Media Proof"}
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-400">
              Verified attachment submitted with the refund ticket.
            </DialogDescription>
          </DialogHeader>
          {lightboxMedia && (
            <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
              {lightboxMedia.type === "video" &&
              !lightboxMedia.url.endsWith(".svg") ? (
                <video
                  src={resolveMediaUrl(lightboxMedia.url)}
                  controls
                  className="max-h-[420px] w-full"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resolveMediaUrl(lightboxMedia.url)}
                  alt={lightboxMedia.label || "Customer evidence"}
                  className="max-h-[460px] w-full object-contain"
                />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Once-per-tab, per-supervisor password verification modal */}
      <Dialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingAction(null);
            setVerifyError(null);
          }
        }}
      >
        <DialogContent className="border-zinc-800 bg-zinc-900 text-zinc-100 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <KeyRound className="h-4 w-4 text-emerald-400" />
              Verify Supervisor Session ({supervisor?.full_name})
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-400">
              Enter your personal password once for this browser tab. After verifying,{" "}
              <strong className="text-zinc-200">{supervisor?.full_name}</strong> can approve or reject all refunds and GDPR requests in this tab without re-entering a password until the tab is closed.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmTabPassword} className="space-y-3 pt-1">
            <div>
              <label className="mb-1 block text-xs text-zinc-400">
                Personal Password for {supervisor?.full_name}
              </label>
              <Input
                type="password"
                required
                value={verifyPasswordInput}
                onChange={(e) => {
                  setVerifyPasswordInput(e.target.value);
                  setVerifyError(null);
                }}
                placeholder="Enter your personal password..."
                className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
              />
              {demoHint && (
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                  <span>
                    Demo password for {supervisor?.full_name}:{" "}
                    <code className="text-emerald-300">{demoHint}</code>
                  </span>
                  <button
                    type="button"
                    onClick={() => setVerifyPasswordInput(demoHint)}
                    className="cursor-pointer rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300 hover:bg-emerald-500/20"
                  >
                    Fill Password
                  </button>
                </div>
              )}
            </div>

            {verifyError && (
              <div className="flex items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-xs text-red-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{verifyError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPendingAction(null)}
                className="border-zinc-700 bg-zinc-950 text-xs text-zinc-300"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={verifyingPw}
                className="bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                {verifyingPw ? "Verifying..." : "Verify & Continue"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* 2-Step Confirmation Modal before irreversibly marking a payout as PAID */}
      <Dialog
        open={Boolean(confirmPaidAction)}
        onOpenChange={(open) => {
          if (!open) setConfirmPaidAction(null);
        }}
      >
        <DialogContent className="border-zinc-800 bg-zinc-900 text-zinc-100 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <ShieldAlert className="h-4 w-4 text-amber-300" />
              Confirm Payout Settlement
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-400">
              Please double-check the transfer details below. Marking a payout as{" "}
              <strong className="text-zinc-200">PAID</strong> is permanent and logged to the immutable finance audit trail.
            </DialogDescription>
          </DialogHeader>

          {confirmPaidAction && (
            <div className="space-y-3 pt-1 text-xs">
              <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                <div className="flex justify-between">
                  <span className="text-zinc-400">Ticket / Order:</span>
                  <span className="font-mono font-semibold text-zinc-100">
                    {confirmPaidAction.ticket.id} · {confirmPaidAction.ticket.order_id}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Customer:</span>
                  <span className="text-zinc-200">
                    {confirmPaidAction.ticket.customer_name}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Refund Amount:</span>
                  <span className="font-mono font-bold text-emerald-300">
                    ${confirmPaidAction.ticket.refund_amount.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Payment Gateway Rail:</span>
                  <span className="font-mono font-semibold text-amber-200">
                    {confirmPaidAction.gatewayLabel}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Idempotency Key:</span>
                  <span className="font-mono text-zinc-300">
                    IDEMP-{confirmPaidAction.ticket.id}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmPaidAction(null)}
                  className="border-zinc-700 bg-zinc-950 text-xs text-zinc-300 hover:bg-zinc-800"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={busyTicketId === confirmPaidAction.ticket.id}
                  onClick={confirmMarkPaid}
                  className="bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  {busyTicketId === confirmPaidAction.ticket.id
                    ? "Dispatching..."
                    : "Confirm & Send Payout"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
