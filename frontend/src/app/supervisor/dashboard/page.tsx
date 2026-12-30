"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Film,
  Gift,
  Image as ImageIcon,
  KeyRound,
  Lock,
  LogOut,
  MessageSquareMore,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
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
  requestMoreInfoTicket,
  resolveMediaUrl,
  setSupervisorJwt,
  verifySupervisorPassword,
  type ApprovalTicket,
  type EvidenceItem,
  type SupervisorAuditLog,
  type SupervisorProfile,
  type TicketCounts,
} from "@/lib/supervisorApi";

const REJECT_REASON_OPTIONS = [
  "Insufficient or unclear proof (Photo/Video)",
  "Outside 30-day return/refund window",
  "Non-returnable or final-sale item",
  "Order details mismatch / Fraud flag",
  "Other (Custom reason)",
] as const;

const REQUEST_INFO_TEMPLATES = [
  "Clearer photo of the damaged area in good lighting",
  "Photo of the shipping label and packing slip",
  "Short 5–10 second video showing the defect clearly",
  "Photo of the product serial number / barcode on the box or base",
] as const;

function composeInfoRequestMessage(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return `Please provide: ${items[0]}.`;
  return `Please provide: ${items.map((item, i) => `(${i + 1}) ${item}`).join("; ")}.`;
}

export default function SupervisorDashboardPage() {
  const router = useRouter();
  const [supervisor, setSupervisor] = useState<SupervisorProfile | null>(null);
  const [tickets, setTickets] = useState<ApprovalTicket[]>([]);
  const [ticketCounts, setTicketCounts] = useState<TicketCounts>({
    PENDING: 0,
    AWAITING_CUSTOMER: 0,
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

  // Side-by-Side Proof Comparison Lightbox (supports flipping through multiple customer photos/videos)
  const [lightboxMedia, setLightboxMedia] = useState<{
    items: EvidenceItem[];
    activeIndex: number;
    officialImageUrl: string;
    productTitle: string;
    orderId: string;
  } | null>(null);

  // Revenue-Retention Approval Modal (Full / Partial / Store Credit +10%)
  const [approveModalTicket, setApproveModalTicket] =
    useState<ApprovalTicket | null>(null);
  const [resolutionType, setResolutionType] = useState<
    "FULL_REFUND" | "PARTIAL_REFUND" | "STORE_CREDIT_BONUS"
  >("FULL_REFUND");
  const [partialAmountInput, setPartialAmountInput] = useState("");
  const [resolutionNoteInput, setResolutionNoteInput] = useState("");
  const [approveModalError, setApproveModalError] = useState<string | null>(null);

  // Structured Reject Reason Modal
  const [rejectModalTicket, setRejectModalTicket] =
    useState<ApprovalTicket | null>(null);
  const [selectedRejectReason, setSelectedRejectReason] = useState<string>(
    REJECT_REASON_OPTIONS[0]
  );
  const [customRejectReason, setCustomRejectReason] = useState("");
  const [rejectModalError, setRejectModalError] = useState<string | null>(null);

  // 3rd Action: Request More Info Modal (AWAITING_CUSTOMER)
  const [infoModalTicket, setInfoModalTicket] = useState<ApprovalTicket | null>(
    null
  );
  const [selectedInfoItems, setSelectedInfoItems] = useState<string[]>([
    REQUEST_INFO_TEMPLATES[0],
  ]);
  const [infoMessageInput, setInfoMessageInput] = useState<string>(
    composeInfoRequestMessage([REQUEST_INFO_TEMPLATES[0]])
  );
  const [infoModalError, setInfoModalError] = useState<string | null>(null);

  // Per-tab, per-supervisor first-action password verification modal
  const [pendingAction, setPendingAction] = useState<{
    ticket: ApprovalTicket;
    intent: "approve" | "reject" | "request_info";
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

  async function executeDecision(params: {
    ticket: ApprovalTicket;
    approved: boolean;
    note?: string;
    resolutionType?: "FULL_REFUND" | "PARTIAL_REFUND" | "STORE_CREDIT_BONUS";
    resolutionAmount?: number;
    rejectReason?: string;
  }) {
    const { ticket, approved } = params;
    setBannerError(null);
    setBannerSuccess(null);
    setBusyTicketId(ticket.id);

    const note = (params.note ?? notesByTicket[ticket.id] ?? "").trim();
    const result = await decideSupervisorTicket({
      ticketId: ticket.id,
      approved,
      note,
      resolutionType: params.resolutionType || "FULL_REFUND",
      resolutionAmount: params.resolutionAmount,
      rejectReason: params.rejectReason || "",
    });
    setBusyTicketId(null);

    if (!result.ok) {
      setBannerError(`HTTP ${result.status}: ${result.detail}`);
      await loadData(true);
      return false;
    }

    const resLabel = !approved
      ? `REJECTED (${params.rejectReason || "Declined"})`
      : params.resolutionType === "STORE_CREDIT_BONUS"
      ? `APPROVED · Store Credit +10% ($${(
          result.ticket.resolution_amount || ticket.refund_amount * 1.1
        ).toFixed(2)})`
      : params.resolutionType === "PARTIAL_REFUND"
      ? `APPROVED · Partial Refund ($${(
          result.ticket.resolution_amount || params.resolutionAmount || 0
        ).toFixed(2)})`
      : "APPROVED · Full Refund";

    setBannerSuccess(
      `${ticket.id} (${ticket.order_id}) ${resLabel} — synced to customer chat.`
    );
    await loadData(true);
    return true;
  }

  function openActionFlow(
    ticket: ApprovalTicket,
    intent: "approve" | "reject" | "request_info"
  ) {
    if (intent === "approve") {
      if (ticket.refund_amount <= 0) {
        void executeDecision({ ticket, approved: true });
        return;
      }
      setResolutionType("FULL_REFUND");
      setPartialAmountInput(
        Math.min(
          ticket.refund_amount,
          Math.max(10, Math.round(ticket.refund_amount * 0.5))
        ).toString()
      );
      setResolutionNoteInput(notesByTicket[ticket.id] || "");
      setApproveModalError(null);
      setApproveModalTicket(ticket);
    } else if (intent === "reject") {
      setSelectedRejectReason(REJECT_REASON_OPTIONS[0]);
      setCustomRejectReason("");
      setRejectModalError(null);
      setRejectModalTicket(ticket);
    } else {
      const defaults = [REQUEST_INFO_TEMPLATES[0]];
      setSelectedInfoItems(defaults);
      setInfoMessageInput(composeInfoRequestMessage(defaults));
      setInfoModalError(null);
      setInfoModalTicket(ticket);
    }
  }

  function requestDecision(
    ticket: ApprovalTicket,
    intent: "approve" | "reject" | "request_info"
  ) {
    if (supervisor && !isSupervisorVerifiedInTab(supervisor.id)) {
      setVerifyPasswordInput("");
      setVerifyError(null);
      setPendingAction({ ticket, intent });
      return;
    }
    openActionFlow(ticket, intent);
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
    openActionFlow(action.ticket, action.intent);
  }

  async function handleSubmitApproveModal(e: React.FormEvent) {
    e.preventDefault();
    if (!approveModalTicket) return;
    setApproveModalError(null);
    let parsedPartial: number | undefined;
    if (resolutionType === "PARTIAL_REFUND") {
      parsedPartial = Number(partialAmountInput);
      if (
        !Number.isFinite(parsedPartial) ||
        parsedPartial <= 0 ||
        parsedPartial > approveModalTicket.refund_amount
      ) {
        setApproveModalError(
          `Enter a partial amount between $1 and $${approveModalTicket.refund_amount.toFixed(2)}.`
        );
        return;
      }
      if (supervisor && parsedPartial > supervisor.max_refund_limit) {
        setApproveModalError(
          `$${parsedPartial.toFixed(2)} exceeds your ${supervisor.role.replace("_", " ")} limit ($${supervisor.max_refund_limit.toLocaleString()}).`
        );
        return;
      }
    } else if (
      supervisor &&
      approveModalTicket.refund_amount > supervisor.max_refund_limit
    ) {
      setApproveModalError(
        `Full order amount ($${approveModalTicket.refund_amount.toLocaleString()}) exceeds your ${supervisor.role.replace("_", " ")} limit ($${supervisor.max_refund_limit.toLocaleString()}). Choose a Partial Refund within your limit or escalate to Finance Manager.`
      );
      return;
    }

    const ok = await executeDecision({
      ticket: approveModalTicket,
      approved: true,
      note: resolutionNoteInput,
      resolutionType,
      resolutionAmount: parsedPartial,
    });
    if (ok) setApproveModalTicket(null);
  }

  async function handleSubmitRejectModal(e: React.FormEvent) {
    e.preventDefault();
    if (!rejectModalTicket) return;
    setRejectModalError(null);
    const isOther = selectedRejectReason === "Other (Custom reason)";
    const finalReason = isOther
      ? customRejectReason.trim()
      : selectedRejectReason;
    if (!finalReason) {
      setRejectModalError("Please provide a custom rejection reason.");
      return;
    }
    const ok = await executeDecision({
      ticket: rejectModalTicket,
      approved: false,
      note: notesByTicket[rejectModalTicket.id] || "",
      rejectReason: finalReason,
    });
    if (ok) setRejectModalTicket(null);
  }

  async function handleSubmitRequestInfo(e: React.FormEvent) {
    e.preventDefault();
    if (!infoModalTicket) return;
    setInfoModalError(null);
    const cleanMsg = infoMessageInput.trim();
    if (cleanMsg.length < 3) {
      setInfoModalError("Please enter a clear message for the customer.");
      return;
    }
    setBusyTicketId(infoModalTicket.id);
    const res = await requestMoreInfoTicket({
      ticketId: infoModalTicket.id,
      message: cleanMsg,
    });
    setBusyTicketId(null);
    if (!res.ok) {
      setInfoModalError(`HTTP ${res.status}: ${res.detail}`);
      return;
    }
    setBannerSuccess(
      `Requested additional info for ${infoModalTicket.id} — status moved to AWAITING_CUSTOMER and pushed to Customer UI.`
    );
    setInfoModalTicket(null);
    await loadData(true);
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
      {/* Top Supervisor Console Header (scrolls naturally on mobile, sticky on desktop) */}
      <header className="relative z-20 border-b border-zinc-800 bg-zinc-950/95 backdrop-blur lg:sticky lg:top-0">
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
                {(
                  [
                    { key: "PENDING", label: "PENDING" },
                    { key: "AWAITING_CUSTOMER", label: "AWAITING INFO" },
                    { key: "APPROVED", label: "APPROVED" },
                    { key: "REJECTED", label: "REJECTED" },
                    { key: "ALL", label: "ALL" },
                  ] as const
                ).map(({ key: tab, label }) => {
                  const count = ticketCounts[tab] ?? 0;
                  const awaitingReplied = ticketCounts.AWAITING_REPLIED ?? 0;
                  const alertPending =
                    tab === "PENDING" && statusFilter !== "PENDING" && count > 0;
                  const alertAwaitingReplied =
                    tab === "AWAITING_CUSTOMER" && awaitingReplied > 0;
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
                          : alertAwaitingReplied
                          ? "border-emerald-400/70 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                          : alertPending
                          ? "border-amber-500/60 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                          : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600 hover:bg-zinc-800 hover:text-zinc-100"
                      }`}
                    >
                      {alertPending && (
                        <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
                      )}
                      {alertAwaitingReplied && (
                        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                      )}
                      <span>{label}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          alertPending
                            ? "bg-amber-500/25 text-amber-100"
                            : statusFilter === tab || alertAwaitingReplied
                            ? "bg-emerald-500/25 text-emerald-100"
                            : "bg-zinc-800 text-zinc-300"
                        }`}
                      >
                        {count}
                      </span>
                      {alertAwaitingReplied && (
                        <span className="rounded-full bg-emerald-400/25 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200">
                          {awaitingReplied} replied
                        </span>
                      )}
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
                  const isAwaitingCustomer = ticket.status === "AWAITING_CUSTOMER";
                  const isActionable = isPending || isAwaitingCustomer;
                  const lockedByOther =
                    Boolean(ticket.locked_by) &&
                    ticket.locked_by !== supervisor?.id;
                  const snap = ticket.order_snapshot;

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
                        {/* 1. Auto-Hydrated Order & Policy Snapshot + Customer LTV Strip */}
                        {snap && (
                          <div className="space-y-2.5 rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-3">
                            {/* Top Strip: Customer LTV & Risk */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {snap.customer_tier === "HIGH_RISK" ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-red-500/45 bg-red-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-red-200">
                                    <AlertTriangle className="h-3 w-3 text-red-400" />
                                    High Risk · Total Spent: $
                                    {snap.customer_ltv.toLocaleString()} ·{" "}
                                    {snap.past_refunds_60d} Refunds in 60d
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-semibold text-amber-200">
                                    <Star className="h-3 w-3 fill-amber-300 text-amber-300" />
                                    VIP Customer · Total Spent: $
                                    {snap.customer_ltv.toLocaleString()} · Past
                                    Refunds: {snap.past_refunds_60d}
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] font-medium text-zinc-500">
                                Shopify Admin API · Hydrated
                              </span>
                            </div>

                            {/* Compact Horizontal Product Row */}
                            <div className="flex items-start gap-3">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={resolveMediaUrl(
                                  snap.product_image_url ||
                                    "/samples/product-grinder.svg"
                                )}
                                alt={snap.product_title}
                                className="h-14 w-14 shrink-0 rounded-lg border border-zinc-800 bg-zinc-900 object-cover"
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <div className="font-semibold text-zinc-100">
                                    {snap.product_title}
                                  </div>
                                  <Badge
                                    variant="outline"
                                    className={`text-[10px] ${
                                      snap.return_policy_tag
                                        .toLowerCase()
                                        .includes("final")
                                        ? "border-red-500/45 bg-red-500/10 text-red-300"
                                        : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                                    }`}
                                  >
                                    {snap.return_policy_tag}
                                  </Badge>
                                </div>
                                <div className="text-[11px] text-zinc-400">
                                  {snap.product_variant} ·{" "}
                                  <span className="text-zinc-300">
                                    {snap.delivered_at}
                                  </span>
                                </div>

                                {/* Deterministic Pre-Check Badges */}
                                {Array.isArray(snap.pre_checks) &&
                                  snap.pre_checks.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 pt-1">
                                      {snap.pre_checks.map((chk, i) => (
                                        <span
                                          key={`${chk.label}-${i}`}
                                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-medium ${
                                            chk.status === "pass"
                                              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                              : chk.status === "fail"
                                              ? "border-red-500/45 bg-red-500/10 text-red-300"
                                              : "border-amber-500/45 bg-amber-500/10 text-amber-200"
                                          }`}
                                        >
                                          {chk.status === "pass"
                                            ? "✓"
                                            : chk.status === "fail"
                                            ? "✕"
                                            : "⚠"}{" "}
                                          {chk.label}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                              </div>
                            </div>
                          </div>
                        )}

                        {isAwaitingCustomer && ticket.info_request_message ? (
                          <div className="flex items-start gap-2 rounded-lg border border-amber-500/45 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                            <MessageSquareMore className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                            <div>
                              <span className="font-semibold text-amber-200">
                                Awaiting Customer Info:
                              </span>{" "}
                              &ldquo;{ticket.info_request_message}&rdquo;
                            </div>
                          </div>
                        ) : isAwaitingCustomer ? (
                          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                            <span>
                              <strong>Customer Replied · New Proof / Follow-Up Received!</strong>{" "}
                              Review the updated reason &amp; attached proof below, then Approve or Reject.
                            </span>
                          </div>
                        ) : null}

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

                        {/* Evidence Proof Thumbnails (Side-by-Side Comparison Lightbox Trigger) */}
                        {ticket.evidence_urls.length > 0 && (
                          <div>
                            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                              Attached Customer Proof ({ticket.evidence_urls.length}) · Click for Side-by-Side SKU Comparison
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {ticket.evidence_urls.map((ev, idx) => (
                                <button
                                  key={`${ev.url}-${idx}`}
                                  type="button"
                                  onClick={() =>
                                    setLightboxMedia({
                                      items: ticket.evidence_urls,
                                      activeIndex: idx,
                                      officialImageUrl:
                                        snap?.product_image_url ||
                                        "/samples/product-grinder.svg",
                                      productTitle:
                                        snap?.product_title ||
                                        "Official Shopify Product",
                                      orderId: ticket.order_id,
                                    })
                                  }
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
                        {isActionable && exceedsLimit && (
                          <div className="flex items-center gap-2 rounded-lg border border-amber-500/45 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />
                            <span>
                              <strong>Tiered Limit Notice:</strong> Full refund (${ticket.refund_amount.toLocaleString()}) exceeds your{" "}
                              {supervisor?.role.replace("_", " ")} limit ($
                              {supervisor?.max_refund_limit.toLocaleString()}).{" "}
                              <strong>Requires Finance Manager (Marcus Vance) Approval</strong> (or you can issue a Partial Refund within your limit).
                            </span>
                          </div>
                        )}

                        {/* Decision Controls */}
                        {isActionable ? (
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
                                  disabled={busyTicketId === ticket.id || lockedByOther || isAwaitingCustomer}
                                  onClick={() => handleClaim(ticket.id)}
                                  className={`h-8 text-xs ${
                                    busyTicketId === ticket.id || lockedByOther || isAwaitingCustomer
                                      ? "cursor-not-allowed border-zinc-800 bg-zinc-950/60 text-zinc-500"
                                      : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800"
                                  }`}
                                >
                                  <Lock className="mr-1.5 h-3 w-3 text-amber-300" />
                                  {lockedByOther
                                    ? `Locked by ${ticket.locked_by_name}`
                                    : isAwaitingCustomer
                                    ? "Waiting on Customer"
                                    : "Claim / Soft-Lock"}
                                </Button>
                              )}

                              <div className="flex flex-wrap items-center gap-2">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busyTicketId === ticket.id}
                                  onClick={() => requestDecision(ticket, "request_info")}
                                  className="h-8 border-amber-500/45 bg-amber-500/10 text-xs text-amber-200 hover:bg-amber-500/20"
                                >
                                  <MessageSquareMore className="mr-1.5 h-3.5 w-3.5" />
                                  Request Info
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busyTicketId === ticket.id}
                                  onClick={() => requestDecision(ticket, "reject")}
                                  className="h-8 border-red-500/45 bg-red-500/10 text-xs text-red-300 hover:bg-red-500/20"
                                >
                                  <XCircle className="mr-1.5 h-3.5 w-3.5" />
                                  Reject
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={busyTicketId === ticket.id}
                                  onClick={() => requestDecision(ticket, "approve")}
                                  className={`h-8 text-xs font-semibold ${
                                    busyTicketId === ticket.id
                                      ? "cursor-not-allowed bg-zinc-800 text-zinc-500"
                                      : "bg-emerald-600 text-white hover:bg-emerald-500"
                                  }`}
                                >
                                  <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                                  {ticket.refund_amount > 0
                                    ? "Approve / Resolve"
                                    : "Approve Request"}
                                </Button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-[11px] text-zinc-400">
                            <div className="flex flex-wrap items-center justify-between gap-2">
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
                              {ticket.status === "APPROVED" && ticket.resolution_type && (
                                <Badge
                                  variant="outline"
                                  className="border-emerald-500/40 bg-emerald-500/10 text-[10px] text-emerald-300"
                                >
                                  {ticket.resolution_type === "GDPR_ERASED"
                                    ? "GDPR Erasure Approved"
                                    : ticket.resolution_type === "STORE_CREDIT_BONUS"
                                    ? `Store Credit +10% ($${(
                                        ticket.resolution_amount || ticket.refund_amount * 1.1
                                      ).toFixed(2)})`
                                    : ticket.resolution_type === "PARTIAL_REFUND"
                                    ? `Partial Refund ($${(
                                        ticket.resolution_amount || ticket.refund_amount
                                      ).toFixed(2)})`
                                    : `Full Refund ($${(
                                        ticket.resolution_amount || ticket.refund_amount
                                      ).toFixed(2)})`}
                                </Badge>
                              )}
                            </div>
                            {ticket.status === "REJECTED" && ticket.reject_reason && (
                              <div className="rounded-md border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
                                <strong>Declined Reason:</strong> {ticket.reject_reason}
                              </div>
                            )}
                            {ticket.status === "APPROVED" &&
                              ticket.resolution_type === "STORE_CREDIT_BONUS" && (
                                <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-emerald-300">
                                  <Gift className="h-3.5 w-3.5" />
                                  Instant Store Credit (+10% Revenue Retained) — Issued directly to customer account
                                </div>
                              )}
                            {ticket.status === "APPROVED" &&
                              ticket.refund_amount > 0 &&
                              ticket.resolution_type !== "STORE_CREDIT_BONUS" &&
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

      {/* Side-by-Side Proof Comparison Lightbox Dialog */}
      <Dialog
        open={Boolean(lightboxMedia)}
        onOpenChange={(open) => {
          if (!open) setLightboxMedia(null);
        }}
      >
        <DialogContent className="border-zinc-800 bg-zinc-950 text-zinc-100 sm:max-w-4xl">
          <DialogHeader className="pr-8">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Eye className="h-4 w-4 text-emerald-400" />
              Side-by-Side Fraud Verification · {lightboxMedia?.orderId}
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-400">
              Compare the official Shopify product catalog image against the customer&apos;s submitted proof photo/video.
            </DialogDescription>
          </DialogHeader>
          {lightboxMedia && (() => {
            const activeItem =
              lightboxMedia.items[lightboxMedia.activeIndex] ||
              lightboxMedia.items[0];
            const totalItems = lightboxMedia.items.length;
            if (!activeItem) return null;
            return (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-300">
                      <span>Official Shopify Product SKU</span>
                      <Badge
                        variant="outline"
                        className="border-zinc-700 text-[10px] text-zinc-400"
                      >
                        Catalog Reference
                      </Badge>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={resolveMediaUrl(lightboxMedia.officialImageUrl)}
                        alt={lightboxMedia.productTitle}
                        className="h-44 w-full object-contain sm:h-[300px]"
                      />
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      {lightboxMedia.productTitle}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-emerald-300">
                      <span>Customer Uploaded Proof</span>
                      <div className="flex items-center gap-1.5">
                        {totalItems > 1 && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxMedia((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        activeIndex:
                                          (prev.activeIndex - 1 + totalItems) %
                                          totalItems,
                                      }
                                    : null
                                )
                              }
                              className="cursor-pointer rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-emerald-500/50 hover:text-white"
                            >
                              ← Prev
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxMedia((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        activeIndex:
                                          (prev.activeIndex + 1) % totalItems,
                                      }
                                    : null
                                )
                              }
                              className="cursor-pointer rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-emerald-500/50 hover:text-white"
                            >
                              Next →
                            </button>
                          </>
                        )}
                        <Badge
                          variant="outline"
                          className="border-emerald-500/40 bg-emerald-500/10 font-mono text-[10px] text-emerald-300"
                        >
                          {lightboxMedia.activeIndex + 1}/{totalItems}
                        </Badge>
                      </div>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-emerald-500/35 bg-zinc-900 p-2">
                      {activeItem.type === "video" &&
                      !activeItem.url.endsWith(".svg") ? (
                        <video
                          key={activeItem.url}
                          src={resolveMediaUrl(activeItem.url)}
                          controls
                          className="h-44 w-full sm:h-[300px]"
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={resolveMediaUrl(activeItem.url)}
                          alt={activeItem.label || "Customer evidence"}
                          className="h-44 w-full object-contain sm:h-[300px]"
                        />
                      )}
                    </div>
                    <p className="truncate text-[11px] text-zinc-400">
                      {activeItem.label || "Customer attachment"}
                    </p>
                  </div>
                </div>

                {totalItems > 1 && (
                  <div className="flex items-center gap-2 overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900/70 p-2">
                    {lightboxMedia.items.map((ev, i) => (
                      <button
                        key={`${ev.url}-${i}`}
                        type="button"
                        onClick={() =>
                          setLightboxMedia((prev) =>
                            prev ? { ...prev, activeIndex: i } : null
                          )
                        }
                        className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition ${
                          i === lightboxMedia.activeIndex
                            ? "border-emerald-400 bg-emerald-500/20 font-semibold text-emerald-100"
                            : "border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
                        }`}
                      >
                        {ev.type === "video" ? (
                          <Film className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <ImageIcon className="h-3 w-3 text-emerald-400" />
                        )}
                        <span className="max-w-[130px] truncate">
                          {ev.label || `Proof #${i + 1}`}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex justify-end border-t border-zinc-800 pt-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setLightboxMedia(null)}
                    className="h-8 border-zinc-700 bg-zinc-900 text-xs text-zinc-200 hover:bg-zinc-800"
                  >
                    <X className="mr-1.5 h-3.5 w-3.5" />
                    Close Viewer
                  </Button>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Revenue-Retention Approval Modal (Full Refund / Partial Refund / Store Credit +10%) */}
      <Dialog
        open={Boolean(approveModalTicket)}
        onOpenChange={(open) => {
          if (!open) {
            setApproveModalTicket(null);
            setApproveModalError(null);
          }
        }}
      >
        <DialogContent className="border-zinc-800 bg-zinc-900 text-zinc-100 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              Resolution Options · {approveModalTicket?.id} (
              {approveModalTicket?.order_id})
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-400">
              Choose the best resolution for{" "}
              <strong className="text-zinc-200">
                {approveModalTicket?.customer_name}
              </strong>{" "}
              (Original order: $
              {approveModalTicket?.refund_amount.toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
              ). Store Credit +10% retains revenue instantly.
            </DialogDescription>
          </DialogHeader>

          {approveModalTicket && (
            <form onSubmit={handleSubmitApproveModal} className="space-y-3 pt-1 text-xs">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => {
                    setResolutionType("FULL_REFUND");
                    setApproveModalError(null);
                  }}
                  className={`cursor-pointer rounded-xl border p-3 text-left transition-colors ${
                    resolutionType === "FULL_REFUND"
                      ? "border-emerald-400 bg-emerald-500/15 text-emerald-100"
                      : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600"
                  }`}
                >
                  <div className="font-semibold">Full Refund</div>
                  <div className="mt-1 font-mono text-sm font-bold text-emerald-300">
                    $
                    {approveModalTicket.refund_amount.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                  <div className="mt-1 text-[10px] text-zinc-400">
                    Standard cash/payout flow
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setResolutionType("PARTIAL_REFUND");
                    setApproveModalError(null);
                  }}
                  className={`cursor-pointer rounded-xl border p-3 text-left transition-colors ${
                    resolutionType === "PARTIAL_REFUND"
                      ? "border-sky-400 bg-sky-500/15 text-sky-100"
                      : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600"
                  }`}
                >
                  <div className="font-semibold">Partial Refund</div>
                  <div className="mt-1 font-mono text-sm font-bold text-sky-300">
                    Custom $
                  </div>
                  <div className="mt-1 text-[10px] text-zinc-400">
                    Keep item · partial credit
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setResolutionType("STORE_CREDIT_BONUS");
                    setApproveModalError(null);
                  }}
                  className={`cursor-pointer rounded-xl border p-3 text-left transition-colors ${
                    resolutionType === "STORE_CREDIT_BONUS"
                      ? "border-amber-400 bg-amber-500/15 text-amber-100"
                      : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600"
                  }`}
                >
                  <div className="flex items-center gap-1 font-semibold">
                    <Gift className="h-3.5 w-3.5 text-amber-300" />
                    Credit +10%
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-amber-300">
                    $
                    {(approveModalTicket.refund_amount * 1.1).toLocaleString(
                      undefined,
                      {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      }
                    )}
                  </div>
                  <div className="mt-1 text-[10px] text-zinc-400">
                    Retains 100% revenue
                  </div>
                </button>
              </div>

              {resolutionType === "PARTIAL_REFUND" && (
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Partial Refund Amount (USD · Max $
                    {Math.min(
                      approveModalTicket.refund_amount,
                      supervisor?.max_refund_limit ?? approveModalTicket.refund_amount
                    ).toLocaleString()}
                    )
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min="1"
                    max={approveModalTicket.refund_amount}
                    required
                    value={partialAmountInput}
                    onChange={(e) => setPartialAmountInput(e.target.value)}
                    placeholder="e.g. 95.00"
                    className="border-zinc-700 bg-zinc-950 font-mono text-xs text-zinc-100"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Customer-Facing Resolution Note (Optional)
                </label>
                <Input
                  value={resolutionNoteInput}
                  onChange={(e) => setResolutionNoteInput(e.target.value)}
                  placeholder={
                    resolutionType === "PARTIAL_REFUND"
                      ? "e.g. Minor cosmetic scratch adjustment — keep the item!"
                      : resolutionType === "STORE_CREDIT_BONUS"
                      ? "e.g. +10% VIP loyalty bonus credit issued immediately!"
                      : "e.g. Verified damage photo, approved full refund."
                  }
                  className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                />
              </div>

              {approveModalError && (
                <div className="flex items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-xs text-red-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{approveModalError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setApproveModalTicket(null)}
                  className="border-zinc-700 bg-zinc-950 text-xs text-zinc-300"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={busyTicketId === approveModalTicket.id}
                  className="bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  {busyTicketId === approveModalTicket.id
                    ? "Approving..."
                    : resolutionType === "STORE_CREDIT_BONUS"
                    ? "Issue Store Credit (+10%)"
                    : resolutionType === "PARTIAL_REFUND"
                    ? "Approve Partial Refund"
                    : "Approve Full Refund"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Structured Reject Reason Modal */}
      <Dialog
        open={Boolean(rejectModalTicket)}
        onOpenChange={(open) => {
          if (!open) {
            setRejectModalTicket(null);
            setRejectModalError(null);
          }
        }}
      >
        <DialogContent className="border-zinc-800 bg-zinc-900 text-zinc-100 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm text-red-300">
              <XCircle className="h-4 w-4 text-red-400" />
              Select Decline Reason · {rejectModalTicket?.id}
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-400">
              This reason will be recorded in the Immutable Audit Trail and displayed politely in the customer&apos;s Declined Status Card.
            </DialogDescription>
          </DialogHeader>

          {rejectModalTicket && (
            <form onSubmit={handleSubmitRejectModal} className="space-y-2.5 pt-1 text-xs">
              <div className="space-y-1.5">
                {REJECT_REASON_OPTIONS.map((opt) => (
                  <label
                    key={opt}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 transition-colors ${
                      selectedRejectReason === opt
                        ? "border-red-500/60 bg-red-500/15 text-red-100"
                        : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700"
                    }`}
                  >
                    <input
                      type="radio"
                      name="rejectReason"
                      value={opt}
                      checked={selectedRejectReason === opt}
                      onChange={() => {
                        setSelectedRejectReason(opt);
                        setRejectModalError(null);
                      }}
                      className="accent-red-500"
                    />
                    <span>{opt}</span>
                  </label>
                ))}
              </div>

              {selectedRejectReason === "Other (Custom reason)" && (
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Custom Reason (Required)
                  </label>
                  <Input
                    required
                    value={customRejectReason}
                    onChange={(e) => setCustomRejectReason(e.target.value)}
                    placeholder="Explain clearly why this refund cannot be approved..."
                    className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                  />
                </div>
              )}

              {rejectModalError && (
                <div className="flex items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-xs text-red-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{rejectModalError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setRejectModalTicket(null)}
                  className="border-zinc-700 bg-zinc-950 text-xs text-zinc-300"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={busyTicketId === rejectModalTicket.id}
                  className="bg-red-600 text-xs font-semibold text-white hover:bg-red-500"
                >
                  {busyTicketId === rejectModalTicket.id
                    ? "Declining..."
                    : "Confirm Decline"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* 3rd Action Modal: Request More Info (AWAITING_CUSTOMER) */}
      <Dialog
        open={Boolean(infoModalTicket)}
        onOpenChange={(open) => {
          if (!open) {
            setInfoModalTicket(null);
            setInfoModalError(null);
          }
        }}
      >
        <DialogContent className="border-zinc-800 bg-zinc-900 text-zinc-100 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm text-amber-200">
              <MessageSquareMore className="h-4 w-4 text-amber-300" />
              Request More Info · {infoModalTicket?.id}
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-400">
              Moves this ticket to <strong className="text-amber-200">AWAITING_CUSTOMER</strong> and sends a structured Action-Required card directly to the customer&apos;s chat.
            </DialogDescription>
          </DialogHeader>

          {infoModalTicket && (
            <form onSubmit={handleSubmitRequestInfo} className="space-y-3 pt-1 text-xs">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-zinc-400">
                  <span>Select 1 or More Proof Items (Multi-Select)</span>
                  <span className="font-mono text-[10px] text-amber-300">
                    {selectedInfoItems.length} selected
                  </span>
                </div>
                {REQUEST_INFO_TEMPLATES.map((tpl) => {
                  const checked = selectedInfoItems.includes(tpl);
                  return (
                    <label
                      key={tpl}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[11px] transition-colors ${
                        checked
                          ? "border-amber-400/60 bg-amber-500/15 text-amber-100"
                          : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const next = checked
                            ? selectedInfoItems.filter((x) => x !== tpl)
                            : [...selectedInfoItems, tpl];
                          setSelectedInfoItems(next);
                          setInfoMessageInput(composeInfoRequestMessage(next));
                          setInfoModalError(null);
                        }}
                        className="accent-amber-500"
                      />
                      <span>{tpl}</span>
                    </label>
                  );
                })}
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Message to Customer
                </label>
                <Input
                  required
                  value={infoMessageInput}
                  onChange={(e) => setInfoMessageInput(e.target.value)}
                  placeholder="Write what additional photo or detail is needed..."
                  className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                />
              </div>

              {infoModalError && (
                <div className="flex items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-xs text-red-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{infoModalError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setInfoModalTicket(null)}
                  className="border-zinc-700 bg-zinc-950 text-xs text-zinc-300"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={busyTicketId === infoModalTicket.id}
                  className="bg-amber-500 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
                >
                  {busyTicketId === infoModalTicket.id
                    ? "Sending..."
                    : "Send Info Request"}
                </Button>
              </div>
            </form>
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
                    $
                    {(
                      confirmPaidAction.ticket.resolution_amount ||
                      confirmPaidAction.ticket.refund_amount
                    ).toLocaleString(undefined, {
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
