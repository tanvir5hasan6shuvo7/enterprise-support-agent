"use client";

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Bot,
  Camera,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Film,
  Loader2,
  MessageSquareMore,
  Package,
  Paperclip,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  User,
  X,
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
  fetchEvalReport,
  fetchNextOrderIds,
  fetchThreadStatus,
  getClientCallsUsed,
  MAX_PROJECT_CALLS,
  redactSensitiveInfo,
  resetDemoQuotaForLocalhost,
  sendChatMessageStream,
  setClientCallsUsed,
  type ChatMessage,
  type EvalReport,
  type InterruptPayload,
} from "@/lib/api";
import {
  fetchCustomerPayoutStatus,
  resolveMediaUrl,
  submitCodPayoutPreference,
  submitCustomerInfoReply,
  uploadCustomerEvidence,
  type EvidenceItem,
} from "@/lib/supervisorApi";

interface DemoOrder {
  orderId: string;
  customerId: string;
  customerName: string;
  itemName: string;
  amount: number;
  status: string;
  tierHint: string;
  paymentMethod: "CARD" | "COD" | "B2B_BANK";
  deliveryStatus: "DELIVERED" | "IN_TRANSIT";
  isGdpr?: boolean;
  isPolicyQa?: boolean;
  isCodFraudDemo?: boolean;
  samplePrompt: string;
}

function buildFreshOrders(o1: number, o2: number): DemoOrder[] {
  return [
    {
      orderId: `ORD-${o1}`,
      customerId: "CUST-418",
      customerName: "Elena Rostova",
      itemName: "Ceramic Burr Espresso Grinder (COD · Delivered)",
      amount: 185,
      status: "Delivered",
      tierHint: "COD · Support Lead ($500)",
      paymentMethod: "COD",
      deliveryStatus: "DELIVERED",
      samplePrompt: `I want a refund for order #${o1} ($185) — the ceramic hopper arrived cracked.`,
    },
    {
      orderId: `ORD-${o2}`,
      customerId: "CUST-902",
      customerName: "Daniel Mercer",
      itemName: "Commercial Espresso Machine (B2B Bank · Delivered)",
      amount: 1240,
      status: "Delivered",
      tierHint: "B2B Bank · Finance Manager ($500+)",
      paymentMethod: "B2B_BANK",
      deliveryStatus: "DELIVERED",
      samplePrompt: `Please process a refund for order #${o2} ($1,240) — pressure gauge is defective on arrival.`,
    },
    {
      orderId: "COD-TRANSIT",
      customerId: "CUST-512",
      customerName: "Guest COD Buyer",
      itemName: "COD Order Not Yet Delivered (Fraud Guard Test)",
      amount: 210,
      status: "In-Transit",
      tierHint: "COD Fraud Guard · Cancel Only",
      paymentMethod: "COD",
      deliveryStatus: "IN_TRANSIT",
      isCodFraudDemo: true,
      samplePrompt:
        "I want a cash refund for my COD order #8099 ($210) even though it has not been delivered yet.",
    },
    {
      orderId: "POLICY-QA",
      customerId: "CUST-204",
      customerName: "Storefront Visitor",
      itemName: "Refund Policy & $500+ Approval Rules",
      amount: 0,
      status: "Knowledge Base Q&A",
      tierHint: "Policy Q&A (No HITL)",
      paymentMethod: "CARD",
      deliveryStatus: "DELIVERED",
      isPolicyQa: true,
      samplePrompt: "What is your refund policy for orders over $500?",
    },
    {
      orderId: "GDPR-ACCT",
      customerId: "CUST-418",
      customerName: "Elena Rostova",
      itemName: "GDPR Account & Personal Data Deletion",
      amount: 0,
      status: "Privacy Compliance Request",
      tierHint: "HIGH RISK · Supervisor HITL",
      paymentMethod: "CARD",
      deliveryStatus: "DELIVERED",
      isGdpr: true,
      samplePrompt:
        "Please permanently delete my account and erase all my personal data under GDPR.",
    },
  ];
}

const SAMPLE_PROOFS: EvidenceItem[] = [
  {
    type: "image",
    url: "/samples/broken-item-proof.svg",
    label: "Broken Item Photo",
  },
  {
    type: "video",
    url: "/samples/unboxing-proof.svg",
    label: "Unboxing Video",
  },
];

const STORE_CHAT_STORAGE_KEY = "esa_storefront_chat_v1";

interface CustomerStatusCard {
  kind: "approved" | "rejected" | "awaiting_customer";
  ticketId: string;
  threadId?: string;
  orderId?: string;
  resolutionType?: string;
  resolutionAmount?: number;
  rejectReason?: string;
  supervisorNote?: string;
  handledByName?: string;
  infoRequestMessage?: string;
}

interface PersistedStoreChat {
  threadId: string;
  messages: ChatMessage[];
  pendingInterrupt: InterruptPayload | null;
  pendingTicketId: string | null;
  codPayoutPrompt?: { ticketId: string; amount: number } | null;
  awaitingPayoutTicketId?: string | null;
  statusCard?: CustomerStatusCard | null;
}

const DEFAULT_WELCOME_MESSAGE: ChatMessage = {
  id: "welcome-store",
  role: "assistant",
  content:
    "Welcome to Artisan Brew Co. Support! Ask any policy question, or click a fresh Shopify order (or GDPR Deletion) on the left, attach photo/video proof, and send to test live Multi-Supervisor HITL approval.",
  timestamp: "Just now",
};

function loadPersistedStoreChat(): PersistedStoreChat | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORE_CHAT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedStoreChat>;
    if (!Array.isArray(parsed.messages) || parsed.messages.length === 0) {
      return null;
    }
    return {
      threadId: typeof parsed.threadId === "string" ? parsed.threadId : "",
      messages: parsed.messages.map((m) => ({
        ...m,
        streaming: false,
        content: redactSensitiveInfo(String(m.content || "")),
      })),
      pendingInterrupt: parsed.pendingInterrupt ?? null,
      pendingTicketId:
        typeof parsed.pendingTicketId === "string"
          ? parsed.pendingTicketId
          : null,
      codPayoutPrompt: parsed.codPayoutPrompt ?? null,
      awaitingPayoutTicketId:
        typeof parsed.awaitingPayoutTicketId === "string"
          ? parsed.awaitingPayoutTicketId
          : null,
      statusCard: parsed.statusCard ?? null,
    };
  } catch {
    return null;
  }
}

function savePersistedStoreChat(state: PersistedStoreChat): void {
  if (typeof window === "undefined") return;
  try {
    const sanitized: PersistedStoreChat = {
      threadId: state.threadId,
      pendingInterrupt: state.pendingInterrupt,
      pendingTicketId: state.pendingTicketId,
      codPayoutPrompt: state.codPayoutPrompt ?? null,
      awaitingPayoutTicketId: state.awaitingPayoutTicketId ?? null,
      statusCard: state.statusCard ?? null,
      messages: state.messages.map((m) => ({
        ...m,
        streaming: false,
        content: redactSensitiveInfo(m.content),
      })),
    };
    window.localStorage.setItem(
      STORE_CHAT_STORAGE_KEY,
      JSON.stringify(sanitized)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function createThreadId(): string {
  return `store-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

async function compressImageIfNeeded(file: File): Promise<File> {
  if (
    !file.type.startsWith("image/") ||
    file.type === "image/gif" ||
    file.type === "image/svg+xml" ||
    file.size <= 600 * 1024
  ) {
    return file;
  }
  try {
    const imgUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = imgUrl;
    });
    URL.revokeObjectURL(imgUrl);

    const maxDim = 1400;
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.82)
    );
    if (!blob) return file;
    const baseName = file.name.replace(/\.[^.]+$/, "") || "photo";
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

function renderMessageText(content: string) {
  return content
    .replace(/[ \t]*\*?\[[^\]\n]*\(Sec\s*[\d.]+\)\]\*?/gi, "")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/[ \t]+([.,;:])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .split(/(\*\*[^*\n]+\*\*)/g)
    .map((part, idx) =>
      part.startsWith("**") && part.endsWith("**") ? (
        <strong key={idx} className="font-semibold text-zinc-100">
          {part.slice(2, -2)}
        </strong>
      ) : (
        part.replace(/\*\*/g, "")
      )
    );
}

export function StorefrontClient() {
  const [orders, setOrders] = useState<DemoOrder[]>(() =>
    buildFreshOrders(7741, 7742)
  );
  const [selectedOrder, setSelectedOrder] = useState<DemoOrder>(
    () => buildFreshOrders(7741, 7742)[0]
  );

  const [threadId, setThreadId] = useState<string>("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    DEFAULT_WELCOME_MESSAGE,
  ]);
  const [hydratedChat, setHydratedChat] = useState(false);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<EvidenceItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingInterrupt, setPendingInterrupt] =
    useState<InterruptPayload | null>(null);
  const [pendingTicketId, setPendingTicketId] = useState<string | null>(null);
  const [codPayoutPrompt, setCodPayoutPrompt] = useState<{
    ticketId: string;
    amount: number;
  } | null>(null);
  const [awaitingPayoutTicketId, setAwaitingPayoutTicketId] = useState<
    string | null
  >(null);
  const [statusCard, setStatusCard] = useState<CustomerStatusCard | null>(null);
  const [infoReplyText, setInfoReplyText] = useState("");
  const [infoReplyProofs, setInfoReplyProofs] = useState<EvidenceItem[]>([]);
  const [infoReplyUploading, setInfoReplyUploading] = useState(false);
  const [infoReplySubmitting, setInfoReplySubmitting] = useState(false);
  const [infoReplyValidationErr, setInfoReplyValidationErr] = useState<
    string | null
  >(null);
  const [previewMedia, setPreviewMedia] = useState<EvidenceItem | null>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const replyFileInputRef = useRef<HTMLInputElement | null>(null);
  const [codMethod, setCodMethod] = useState<
    "" | "STORE_CREDIT" | "BANK_TRANSFER" | "STRIPE_PAYOUT" | "PAYPAL"
  >("");
  const [codAccountDetail, setCodAccountDetail] = useState("");
  const [codSubmitting, setCodSubmitting] = useState(false);
  const [callsUsed, setCallsUsed] = useState<number>(() => getClientCallsUsed());
  const [evalReport, setEvalReport] = useState<EvalReport | null>(null);
  const isLocalhost = useSyncExternalStore(
    () => () => {},
    () =>
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1",
    () => false
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const limitReached = callsUsed >= MAX_PROJECT_CALLS;

  const refreshFreshOrders = useCallback(async () => {
    const ids = await fetchNextOrderIds();
    const o1 = ids[0] ?? 7741;
    const o2 = ids[1] ?? o1 + 1;
    const fresh = buildFreshOrders(o1, o2);
    setOrders(fresh);
    setSelectedOrder(fresh[0]);
  }, []);

  useEffect(() => {
    let active = true;
    const restoreTimer = window.setTimeout(() => {
      if (!active) return;
      const saved = loadPersistedStoreChat();
      if (saved) {
        setThreadId(saved.threadId);
        setMessages(saved.messages);
        setPendingInterrupt(saved.pendingInterrupt);
        setPendingTicketId(saved.pendingTicketId);
        if (saved.codPayoutPrompt) {
          setCodPayoutPrompt(saved.codPayoutPrompt);
        }
        if (saved.awaitingPayoutTicketId) {
          setAwaitingPayoutTicketId(saved.awaitingPayoutTicketId);
        }
        if (saved.statusCard) {
          setStatusCard(saved.statusCard);
        }
      }
      setHydratedChat(true);
    }, 0);
    fetchNextOrderIds()
      .then((ids) => {
        if (!active) return;
        const o1 = ids[0] ?? 7741;
        const o2 = ids[1] ?? o1 + 1;
        const fresh = buildFreshOrders(o1, o2);
        setOrders(fresh);
        setSelectedOrder(fresh[0]);
      })
      .catch(() => null);
    fetchEvalReport()
      .then((r) => {
        if (active) setEvalReport(r);
      })
      .catch(() => null);
    return () => {
      active = false;
      window.clearTimeout(restoreTimer);
    };
  }, []);

  useEffect(() => {
    if (!hydratedChat) return;
    savePersistedStoreChat({
      threadId,
      messages,
      pendingInterrupt,
      pendingTicketId,
      codPayoutPrompt,
      awaitingPayoutTicketId,
      statusCard,
    });
  }, [
    hydratedChat,
    threadId,
    messages,
    pendingInterrupt,
    pendingTicketId,
    codPayoutPrompt,
    awaitingPayoutTicketId,
    statusCard,
  ]);

  useEffect(() => {
    if (!attachMenuOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      if (
        attachMenuRef.current &&
        !attachMenuRef.current.contains(ev.target as Node)
      ) {
        setAttachMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [attachMenuOpen]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, pendingInterrupt, loading]);

  // Live 3-second polling while awaiting supervisor decision so customer chat updates automatically
  useEffect(() => {
    if (!pendingInterrupt || !threadId) return;
    let cancelled = false;
    const pollStatus = async () => {
      const status = await fetchThreadStatus(threadId);
      if (cancelled || !status) return;
      if (status.status === "unknown") {
        // Stale pending state from an old session — unlock the chat safely
        setPendingInterrupt(null);
        setPendingTicketId(null);
        setThreadId(createThreadId());
        return;
      }
      if (status.status === "awaiting_customer" && status.ticket_id) {
        setStatusCard({
          kind: "awaiting_customer",
          ticketId: status.ticket_id,
          orderId: status.order_id || undefined,
          infoRequestMessage:
            status.info_request_message ||
            "Please share clearer photo proof so our team can complete your review.",
        });
        return;
      }
      if (status.status === "pending_approval") {
        setStatusCard((prev) =>
          prev?.kind === "awaiting_customer" ? null : prev
        );
        return;
      }
      if (
        (status.status === "completed" || status.status === "rejected") &&
        (status.response || status.reject_reason || status.resolution_type)
      ) {
        setPendingInterrupt(null);
        setPendingTicketId(null);
        // Rotate threadId so a brand-new refund/GDPR request gets a clean LangGraph checkpoint
        setThreadId(createThreadId());
        if (status.status === "rejected") {
          setStatusCard(null);
          const orderRef = status.order_id || status.ticket_id || "your order";
          const declReason =
            status.reject_reason ||
            status.supervisor_note ||
            "Your request did not meet our return eligibility requirements.";
          const reviewer = status.handled_by_name
            ? ` (Reviewed by **${status.handled_by_name}**)`
            : "";
          setMessages((prev) => [
            ...prev,
            {
              id: `sup-rej-${Date.now()}`,
              role: "assistant",
              content: `**Refund Request Declined** for **${orderRef}**${reviewer}.\n\n- **Reason:** ${declReason}\n- **Next Step:** If you have any questions about this policy decision, feel free to ask here.`,
              timestamp: new Date().toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
            },
          ]);
        } else {
          setStatusCard(null);
          const amt = Number(
            status.resolution_amount || status.refund_amount || 0
          );
          const amtFmt = `$${amt.toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`;
          const approver = status.handled_by_name
            ? ` by **${status.handled_by_name}**`
            : "";
          const noteLine = status.supervisor_note
            ? `\n\n- **Supervisor Note:** ${status.supervisor_note}`
            : "";
          const orderRef = status.order_id || status.ticket_id || "your order";
          let replyText =
            status.response ||
            `Your request for **${orderRef}** has been approved${approver}.`;
          if (status.resolution_type === "STORE_CREDIT_BONUS") {
            replyText = `**Store Credit (+10% Bonus) Issued — ${amtFmt}** for **${orderRef}**!\n\nApproved${approver}. Your instant store credit has been applied directly to your Artisan Brew Co. account — no bank or payout details needed.${noteLine}`;
          } else if (status.resolution_type === "PARTIAL_REFUND") {
            replyText = `**Partial Refund Approved — ${amtFmt}** for **${orderRef}** (Approved${approver}).${
              status.cod_payout_ticket_id
                ? " Please select your preferred payout rail below to receive your funds."
                : " Your partial refund is being processed back to your original payment method."
            }${noteLine}`;
          } else if (amt > 0) {
            replyText = `**Full Refund Approved — ${amtFmt}** for **${orderRef}** (Approved${approver}).${
              status.cod_payout_ticket_id
                ? " Please select your preferred payout rail below to receive your funds."
                : " Your refund is being processed automatically to your original payment method."
            }${noteLine}`;
          }
          setMessages((prev) => [
            ...prev,
            {
              id: `sup-app-${Date.now()}`,
              role: "assistant",
              content: replyText,
              timestamp: new Date().toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
            },
          ]);
        }
        if (
          status.status === "completed" &&
          status.cod_payout_ticket_id &&
          Number(status.cod_payout_amount || 0) > 0
        ) {
          setCodPayoutPrompt({
            ticketId: status.cod_payout_ticket_id,
            amount: Number(status.cod_payout_amount || 0),
          });
          setCodMethod("");
          setCodAccountDetail("");
        }
        // Refresh fresh unrefunded order IDs immediately after a decision completes
        void refreshFreshOrders();
      }
    };
    // Check immediately on mount/reopen (don't make user wait 3s after F5 or new tab)
    void pollStatus();
    const interval = window.setInterval(() => {
      void pollStatus();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [pendingInterrupt, pendingTicketId, threadId, refreshFreshOrders]);

  // Live 3-second polling after customer submits payout rail so they get notified the instant Finance clicks Send Payout
  useEffect(() => {
    if (!awaitingPayoutTicketId) return;
    let cancelled = false;
    const checkPayout = async () => {
      const info = await fetchCustomerPayoutStatus(awaitingPayoutTicketId);
      if (cancelled || !info) return;
      if (info.payout_status === "UNKNOWN") {
        setAwaitingPayoutTicketId(null);
        return;
      }
      if (info.payout_status === "PAID") {
        setAwaitingPayoutTicketId(null);
        const amtStr =
          typeof info.refund_amount === "number"
            ? `$${info.refund_amount.toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}`
            : "your refund";
        setMessages((prev) => [
          ...prev,
          {
            id: `payout-paid-${Date.now()}`,
            role: "assistant",
            content: `Your refund of **${amtStr}** for **${
              info.order_id || info.ticket_id
            }** has been successfully sent!\n\n- **Gateway & Reference:** ${
              info.payout_reference || "Dispatched"
            }\n- **Destination:** ${
              info.payout_preference || "Verified Tokenized Rail"
            }\n- **Status:** Settled${info.paid_at ? ` (${info.paid_at})` : ""}`,
            timestamp: new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
          },
        ]);
      }
    };
    void checkPayout();
    const timer = window.setInterval(() => {
      void checkPayout();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [awaitingPayoutTicketId]);

  async function handleReplyFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const inputEl = e.currentTarget;
    const files = Array.from(inputEl.files || []);
    if (files.length === 0) return;
    setError(null);
    setInfoReplyUploading(true);
    const failedNames: string[] = [];
    try {
      for (const rawFile of files) {
        try {
          const readyFile = await compressImageIfNeeded(rawFile);
          const uploaded = await uploadCustomerEvidence(readyFile);
          setInfoReplyProofs((prev) => [...prev, uploaded]);
          setInfoReplyValidationErr(null);
        } catch {
          failedNames.push(rawFile.name);
        }
      }
      if (failedNames.length > 0) {
        setError(
          `Could not upload: ${failedNames.join(", ")}. Allowed: JPG, PNG, WEBP, GIF, MP4, WEBM (max 10 MB).`
        );
      }
    } finally {
      setInfoReplyUploading(false);
      inputEl.value = "";
    }
  }

  async function handleSubmitInfoReply(e: React.FormEvent) {
    e.preventDefault();
    if (!statusCard || statusCard.kind !== "awaiting_customer") {
      return;
    }
    setError(null);
    setInfoReplyValidationErr(null);

    const promptLower = (statusCard.infoRequestMessage || "").toLowerCase();
    const requiresMediaProof =
      /(photo|picture|image|video|label|barcode|serial|proof|clip)/i.test(
        promptLower
      );
    if (requiresMediaProof && infoReplyProofs.length === 0) {
      setInfoReplyValidationErr(
        "Please upload or attach the requested photo/video proof before sending."
      );
      return;
    }
    if (infoReplyProofs.length === 0 && infoReplyText.trim().length < 3) {
      setInfoReplyValidationErr(
        "Please attach a photo/video proof or write a brief response before sending."
      );
      return;
    }

    setInfoReplySubmitting(true);
    try {
      await submitCustomerInfoReply({
        ticketId: statusCard.ticketId,
        message:
          infoReplyText.trim() ||
          `Attached ${infoReplyProofs.length} requested proof file(s): ${infoReplyProofs
            .map((p) => p.label || "Proof")
            .join(", ")}.`,
        evidenceUrls: infoReplyProofs,
      });
      setStatusCard(null);
      setInfoReplyText("");
      setInfoReplyProofs([]);
      setInfoReplyValidationErr(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `info-reply-${Date.now()}`,
          role: "user",
          content: `Follow-up submitted for ${statusCard.ticketId}: ${
            infoReplyText.trim() || "Attached clearer proof photo/video."
          }`,
          timestamp: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
        },
        {
          id: `info-ack-${Date.now() + 1}`,
          role: "assistant",
          content: `Thanks! Your new proof has been sent directly to the **Supervisor Console (AWAITING INFO tab)** under **${statusCard.ticketId}** (bypassing the LLM). You will receive the final decision here automatically.`,
          timestamp: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
        },
      ]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to submit follow-up info."
      );
    } finally {
      setInfoReplySubmitting(false);
    }
  }

  async function handleCodPayoutSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!codPayoutPrompt || !codMethod) return;
    setError(null);
    setCodSubmitting(true);
    try {
      const res = await submitCodPayoutPreference({
        ticketId: codPayoutPrompt.ticketId,
        payoutMethod: codMethod,
        accountDetail: codAccountDetail,
      });
      const submittedTicketId = codPayoutPrompt.ticketId;
      setCodPayoutPrompt(null);
      setCodAccountDetail("");
      setAwaitingPayoutTicketId(submittedTicketId);
      setMessages((prev) => [
        ...prev,
        {
          id: `cod-ok-${Date.now()}`,
          role: "system",
          content: `Secure Payout Rail Saved (${submittedTicketId}): ${res.payout_preference}. Sent directly to Finance Queue — you will receive a live confirmation here the moment your payout is dispatched.`,
          timestamp: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
        },
      ]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save payout method."
      );
    } finally {
      setCodSubmitting(false);
    }
  }

  function handleSelectOrder(order: DemoOrder) {
    setSelectedOrder(order);
    void handleSend(order.samplePrompt, order);
  }

  function handleAttachSample(sample: EvidenceItem) {
    setAttachments((prev) =>
      prev.some((p) => p.url === sample.url) ? prev : [...prev, sample]
    );
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const inputEl = e.currentTarget;
    const files = Array.from(inputEl.files || []);
    if (files.length === 0) return;
    setError(null);
    setUploading(true);
    const failedNames: string[] = [];
    try {
      for (const rawFile of files) {
        try {
          const readyFile = await compressImageIfNeeded(rawFile);
          const uploaded = await uploadCustomerEvidence(readyFile);
          setAttachments((prev) => [...prev, uploaded]);
        } catch {
          failedNames.push(rawFile.name);
        }
      }
      if (failedNames.length > 0) {
        setError(
          `Could not upload: ${failedNames.join(", ")}. Allowed: JPG, PNG, WEBP, GIF, MP4, WEBM (max 10 MB).`
        );
      }
    } finally {
      setUploading(false);
      inputEl.value = "";
    }
  }

  async function handleSend(customPrompt?: string, orderOverride?: DemoOrder) {
    const rawText = (customPrompt ?? input).trim();
    if (!rawText || loading || Boolean(pendingInterrupt) || limitReached) return;
    const safeText = redactSensitiveInfo(rawText);
    const activeOrder = orderOverride ?? selectedOrder;

    setError(null);
    setLoading(true);
    if (!customPrompt) setInput("");

    const now = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    const sentAttachments = [...attachments];
    setAttachments([]);

    const userBubbleText =
      sentAttachments.length > 0
        ? `${safeText}\n\n[Attached ${sentAttachments.length} proof file(s): ${sentAttachments
            .map((a) => a.label || a.type)
            .join(", ")}]`
        : safeText;

    setMessages((prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        role: "user",
        content: userBubbleText,
        timestamp: now,
      },
    ]);

    const activeThreadId = threadId || createThreadId();
    if (!threadId) setThreadId(activeThreadId);

    const streamMsgId = `a-${Date.now()}`;
    const startTime = performance.now();

    try {
      const res = await sendChatMessageStream(
        activeThreadId,
        safeText,
        {
          onToken: (delta) => {
            setMessages((prev) => {
              const exists = prev.some((m) => m.id === streamMsgId);
              if (exists) {
                return prev.map((m) =>
                  m.id === streamMsgId
                    ? { ...m, content: `${m.content}${delta}`, streaming: true }
                    : m
                );
              }
              return [
                ...prev,
                {
                  id: streamMsgId,
                  role: "assistant",
                  content: delta,
                  timestamp: now,
                  streaming: true,
                },
              ];
            });
          },
        },
        {
          order_id:
            activeOrder.isGdpr || activeOrder.isPolicyQa
              ? undefined
              : activeOrder.orderId,
          customer_id: activeOrder.customerId,
          customer_name: activeOrder.customerName,
          refund_amount:
            activeOrder.amount > 0 ? activeOrder.amount : undefined,
          payment_method: activeOrder.paymentMethod,
          delivery_status: activeOrder.deliveryStatus,
          evidence_urls: sentAttachments,
        }
      );

      const latencyMs = Math.round(performance.now() - startTime);
      if (typeof res.api_calls_used === "number") {
        setClientCallsUsed(res.api_calls_used);
        setCallsUsed(res.api_calls_used);
      }

      if (res.status === "pending_approval" && res.interrupt_payload) {
        const ip = res.interrupt_payload as unknown as Record<string, unknown>;
        const ticketIds = Array.isArray(ip?.ticket_ids)
          ? (ip.ticket_ids as string[])
          : ip?.ticket_id
          ? [String(ip.ticket_id)]
          : [];
        const orderIds = Array.isArray(ip?.order_ids)
          ? (ip.order_ids as string[])
          : [];
        const ticketLabel = ticketIds.join(", ");
        setPendingInterrupt(res.interrupt_payload);
        setPendingTicketId(ticketLabel || null);
        setMessages((prev) => [
          ...prev.filter((m) => m.id !== streamMsgId),
          {
            id: `sys-${Date.now()}`,
            role: "system",
            content:
              ticketIds.length > 1
                ? `Created ${ticketIds.length} separate supervisor approval tickets (${ticketLabel}) for orders ${orderIds.join(", ")}. Each order can be reviewed and approved independently in the Multi-Supervisor Console.`
                : `Sensitive request paused for human supervisor verification${
                    ticketLabel ? ` (Ticket ${ticketLabel})` : ""
                  }. Open the Multi-Supervisor Console to review proof and approve or reject in real time.`,
            timestamp: now,
            latencyMs,
          },
        ]);
      } else {
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === streamMsgId);
          if (exists) {
            return prev.map((m) =>
              m.id === streamMsgId
                ? {
                    ...m,
                    content: res.response || m.content,
                    streaming: false,
                    latencyMs,
                    cached: Boolean(res.cached),
                  }
                : m
            );
          }
          return [
            ...prev,
            {
              id: streamMsgId,
              role: "assistant",
              content: res.response || "No response returned.",
              timestamp: now,
              latencyMs,
              cached: Boolean(res.cached),
            },
          ];
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-zinc-950 text-zinc-100">
      {/* Top SaaS Navigation Bar (scrolls naturally on mobile for full chat height, sticky on desktop) */}
      <header className="relative z-20 border-b border-zinc-800/90 bg-zinc-950/90 backdrop-blur lg:sticky lg:top-0">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
              <ShoppingBag className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-zinc-100 sm:text-base">
                  Artisan Brew Co.
                </h1>
                <Badge
                  variant="outline"
                  className="border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-300"
                >
                  Shopify AI Support Demo
                </Badge>
              </div>
              <p className="text-[11px] text-zinc-400">
                White-Label Autonomous Support · Hybrid RAG + Multi-Supervisor HITL
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/supervisor/login"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white transition hover:bg-emerald-500"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Supervisor Console
              <ExternalLink className="h-3 w-3 opacity-80" />
            </Link>

            <Link
              href="/telemetry"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition hover:border-emerald-500/40 hover:bg-zinc-800"
            >
              <Activity className="h-3.5 w-3.5 text-emerald-400" />
              Live Telemetry &amp; Evals
              {evalReport?.combined_total_calls ? (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                  {evalReport.combined_total_calls} calls
                </span>
              ) : null}
            </Link>

            <a
              href="https://github.com/tanvir5hasan6shuvo7/enterprise-support-agent"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
            >
              GitHub
            </a>

            <a
              href="https://www.linkedin.com/in/md-tanvir-hasan-shuvo"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#0A66C2]/50 bg-[#0A66C2]/15 px-2.5 text-xs font-medium text-[#70b5f9] transition hover:bg-[#0A66C2]/25 hover:text-white"
            >
              LinkedIn
            </a>

            <div className="flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-300">
              <span>
                Quota: {Math.max(0, MAX_PROJECT_CALLS - callsUsed)}/
                {MAX_PROJECT_CALLS}
              </span>
              {isLocalhost && (
                <button
                  type="button"
                  onClick={async () => {
                    await resetDemoQuotaForLocalhost();
                    setClientCallsUsed(0);
                    setCallsUsed(0);
                  }}
                  className="ml-1 cursor-pointer rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-emerald-300 hover:bg-zinc-700"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Dual-Column Storefront + Embedded AI Support Chat */}
      <main className="mx-auto grid max-w-[1400px] grid-cols-1 gap-5 px-4 py-5 sm:px-6 lg:grid-cols-12">
        {/* Left: Fresh Unrefunded Shopify Orders & GDPR Account Deletion */}
        <div className="min-w-0 max-w-full space-y-4 lg:col-span-5">
          <Card className="w-full max-w-full border-zinc-800 bg-zinc-900/60 text-zinc-100">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Package className="h-4 w-4 text-emerald-400" />
                  Recent Shopify Orders (Unrefunded)
                </CardTitle>
                <Badge
                  variant="outline"
                  className="border-zinc-700 text-[10px] text-zinc-400"
                >
                  1-Click Scenarios
                </Badge>
              </div>
              <p className="text-xs text-zinc-400">
                Every order ID below is dynamically fetched as unused from the idempotency ledger. Click any card to send immediately.
              </p>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {orders.map((order) => {
                const isCardBlocked =
                  loading || Boolean(pendingInterrupt) || limitReached;
                return (
                  <button
                    key={order.orderId}
                    type="button"
                    disabled={isCardBlocked}
                    onClick={() => handleSelectOrder(order)}
                    className={`w-full rounded-xl border p-3 text-left transition-colors ${
                      isCardBlocked
                        ? "cursor-not-allowed border-zinc-800 bg-zinc-950/60 text-zinc-500"
                        : "cursor-pointer border-emerald-500/35 bg-zinc-900/95 text-zinc-100 opacity-100 hover:border-emerald-400/70 hover:bg-emerald-500/10"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-300">
                        {order.isGdpr && (
                          <ShieldAlert className="h-3.5 w-3.5 text-red-400" />
                        )}
                        {order.orderId}
                      </span>
                      {order.amount > 0 ? (
                        <span className="text-xs font-semibold text-zinc-100">
                          ${order.amount.toLocaleString()}
                        </span>
                      ) : order.isPolicyQa ? (
                        <span className="text-[11px] font-semibold text-emerald-300">
                          Instant RAG
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-red-300">
                          GDPR Action
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs font-medium text-zinc-200">
                      {order.itemName}
                    </div>
                    <div className="mt-1.5 flex items-center justify-end">
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${
                          order.isGdpr
                            ? "border-red-500/40 bg-red-500/10 text-red-300"
                            : order.amount >= 500
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                            : "border-zinc-700 text-zinc-300"
                        }`}
                      >
                        {order.tierHint}
                      </Badge>
                    </div>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          {/* Two-Tab Enterprise Walkthrough Guide */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 text-xs text-zinc-400">
            <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-zinc-200">
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              How to Demo Multi-Supervisor Control (30 sec)
            </div>
            <ol className="list-decimal space-y-1.5 pl-4 leading-relaxed">
              <li>
                Click the <strong className="text-zinc-200">$1,240 Espresso Machine</strong> order above, click{" "}
                <strong className="text-zinc-200">Attach Broken Item Photo</strong>, and send.
              </li>
              <li>
                Open{" "}
                <Link
                  href="/supervisor/login"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-emerald-300 underline underline-offset-2"
                >
                  Supervisor Console
                </Link>{" "}
                in Tab 2 as <strong className="text-zinc-200">Sarah ($500 limit)</strong> to see the tiered block, then Tab 3 as <strong className="text-zinc-200">Marcus ($5,000 limit)</strong> to lock, inspect proof &amp; approve with password confirmation.
              </li>
              <li>
                Return to this tab — the customer chat updates automatically in real time!
              </li>
            </ol>
          </div>
        </div>

        {/* Right: Embedded AI Customer Chat Widget */}
        <div className="min-w-0 max-w-full lg:col-span-7">
          <Card className="flex h-[calc(100dvh-20px)] min-h-[540px] w-full max-w-full flex-col gap-0 border-zinc-800 bg-zinc-900/60 py-0 text-zinc-100 lg:h-[calc(100vh-110px)]">
            <CardHeader className="flex flex-row items-center justify-between border-b border-zinc-800 px-3 py-2 sm:px-4 sm:py-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-400">
                  <Bot className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <CardTitle className="text-xs font-semibold sm:text-sm">
                    AI Customer Support Assistant
                  </CardTitle>
                  <p className="hidden text-[11px] text-zinc-400 sm:block">
                    PII Redaction Active · Prompt Injection Guard · Live SSE
                  </p>
                </div>
              </div>
              <Badge
                variant="outline"
                className="border-emerald-500/35 bg-emerald-500/10 text-[10px] text-emerald-300 sm:hidden"
              >
                Live AI
              </Badge>
            </CardHeader>

            <CardContent className="flex min-h-0 flex-1 flex-col p-3 sm:p-4">
              {/* Message Feed */}
              <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto pr-1">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex gap-2.5 ${
                      msg.role === "user" ? "justify-end" : "justify-start"
                    }`}
                  >
                    {msg.role !== "user" && (
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-950 text-emerald-400">
                        {msg.role === "system" ? (
                          <ShieldCheck className="h-3.5 w-3.5 text-amber-300" />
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
                          ? "border border-amber-500/40 bg-amber-500/10 text-amber-100"
                          : "border border-zinc-800 bg-zinc-950 text-zinc-200"
                      }`}
                    >
                      <div className="whitespace-pre-wrap">
                        {renderMessageText(msg.content)}
                        {msg.streaming && (
                          <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-xs bg-emerald-400 align-middle" />
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center gap-2 text-[10px] opacity-70">
                        <span>{msg.timestamp}</span>
                        {typeof msg.latencyMs === "number" && (
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="h-2.5 w-2.5" />
                            {msg.latencyMs}ms
                          </span>
                        )}
                        {msg.cached && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300">
                            Cache Hit
                          </span>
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

                {loading && !messages.some((m) => m.streaming) && (
                  <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-xs text-zinc-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                    Checking policy context &amp; risk rules...
                  </div>
                )}

                <input
                  ref={replyFileInputRef}
                  type="file"
                  multiple
                  accept="image/*,video/*"
                  onChange={handleReplyFileUpload}
                  className="hidden"
                />

                {statusCard && statusCard.kind === "awaiting_customer" && (
                  <form
                    onSubmit={handleSubmitInfoReply}
                    className="space-y-2.5 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-amber-200">
                        <MessageSquareMore className="h-4 w-4 text-amber-300" />
                        Action Required · {statusCard.ticketId}
                        {statusCard.orderId ? ` (${statusCard.orderId})` : ""}
                      </div>
                      <Badge
                        variant="outline"
                        className="border-amber-500/45 bg-amber-500/15 text-[10px] text-amber-200"
                      >
                        AWAITING YOUR INFO
                      </Badge>
                    </div>
                    <p className="rounded-lg border border-amber-500/25 bg-zinc-950/70 p-2.5 text-amber-100">
                      &ldquo;{statusCard.infoRequestMessage}&rdquo;
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={infoReplyUploading}
                        onClick={() => replyFileInputRef.current?.click()}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-amber-400"
                      >
                        <Paperclip className="h-3.5 w-3.5 text-amber-300" />
                        {infoReplyUploading
                          ? "Uploading..."
                          : "Upload Photo / Video (Multi)"}
                      </button>
                      {SAMPLE_PROOFS.map((sp) => {
                        const already = infoReplyProofs.some(
                          (p) => p.url === sp.url
                        );
                        return (
                          <button
                            key={sp.url}
                            type="button"
                            onClick={() => {
                              if (!already) {
                                setInfoReplyProofs((prev) => [...prev, sp]);
                              }
                              setInfoReplyValidationErr(null);
                            }}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                              already
                                ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                                : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-amber-400"
                            }`}
                          >
                            {sp.type === "video" ? (
                              <Film className="h-3.5 w-3.5" />
                            ) : (
                              <Camera className="h-3.5 w-3.5" />
                            )}
                            {already ? `✓ ${sp.label}` : `+ ${sp.label}`}
                          </button>
                        );
                      })}
                    </div>
                    {infoReplyProofs.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {infoReplyProofs.map((proof, idx) => (
                          <span
                            key={`${proof.url}-${idx}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] text-emerald-200"
                          >
                            <span className="max-w-[140px] truncate">
                              {proof.label || `File #${idx + 1}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => setPreviewMedia(proof)}
                              className="cursor-pointer underline opacity-85 hover:text-white"
                            >
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setInfoReplyProofs((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              className="cursor-pointer hover:text-white"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    {infoReplyValidationErr && (
                      <div className="flex items-center gap-1.5 rounded-md border border-red-500/45 bg-red-500/15 px-2.5 py-1.5 text-[11px] text-red-200">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-300" />
                        <span>{infoReplyValidationErr}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Input
                        value={infoReplyText}
                        onChange={(e) => {
                          setInfoReplyText(e.target.value);
                          setInfoReplyValidationErr(null);
                        }}
                        placeholder="Add a brief note for the supervisor..."
                        className="h-8 flex-1 border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={infoReplySubmitting || infoReplyUploading}
                        className="h-8 bg-amber-500 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
                      >
                        {infoReplySubmitting
                          ? "Sending..."
                          : "Send to Supervisor"}
                      </Button>
                    </div>
                  </form>
                )}

                {pendingInterrupt &&
                  statusCard?.kind !== "awaiting_customer" && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-amber-200">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-300" />
                        Awaiting Supervisor Decision
                        {pendingTicketId ? ` · ${pendingTicketId}` : ""}
                      </div>
                      <Link
                        href="/supervisor/login"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 transition hover:bg-amber-400"
                      >
                        Open Supervisor Console
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    </div>
                    <p className="mt-1.5 text-amber-100/80">
                      This chat is live-synced. Once Sarah or Marcus approves or rejects the ticket in the Supervisor Console, the final confirmation will appear here automatically.
                    </p>
                  </div>
                )}

                {codPayoutPrompt && (
                  <form
                    onSubmit={handleCodPayoutSubmit}
                    className="space-y-2.5 rounded-xl border border-emerald-500/45 bg-emerald-500/10 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-emerald-200">
                        Refund Approved ({codPayoutPrompt.ticketId} · $
                        {codPayoutPrompt.amount.toLocaleString()}) — Tokenized Payout Gateway
                      </span>
                      <Badge
                        variant="outline"
                        className="border-emerald-500/40 text-[10px] text-emerald-300"
                      >
                        Direct API Vault (Bypasses LLM)
                      </Badge>
                    </div>
                    <p className="text-[11px] text-zinc-300">
                      Select your automated payout rail below. Submitted directly to the tokenized payment gateway — never sent to the AI/LLM, and masked to last-4 digits for supervisors.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { key: "BANK_TRANSFER", label: "Wise Business API (Bank / IBAN)" },
                        { key: "STRIPE_PAYOUT", label: "Stripe Payouts API (Bank / Debit)" },
                        { key: "PAYPAL", label: "PayPal Payouts API (Email / Wallet)" },
                        { key: "STORE_CREDIT", label: "Shopify Admin API (Store Credit)" },
                      ].map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            setCodMethod(
                              opt.key as
                                | "STORE_CREDIT"
                                | "BANK_TRANSFER"
                                | "STRIPE_PAYOUT"
                                | "PAYPAL"
                            );
                            setCodAccountDetail("");
                          }}
                          className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            codMethod === opt.key
                              ? "border-emerald-400 bg-emerald-500/25 text-emerald-100 hover:bg-emerald-500/35"
                              : "border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-emerald-500/60 hover:bg-zinc-900 hover:text-zinc-100"
                          }`}
                        >
                          {codMethod === opt.key ? "✓ " : ""}
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    {codMethod ? (
                      <>
                        <Input
                          type={codMethod === "STORE_CREDIT" ? "email" : "text"}
                          value={codAccountDetail}
                          onChange={(e) => setCodAccountDetail(e.target.value)}
                          required
                          placeholder={
                            codMethod === "STORE_CREDIT"
                              ? "Enter your Shopify account email for Store Credit (e.g. buyer@company.com)..."
                              : codMethod === "PAYPAL"
                              ? "PayPal email or wallet ID (tokenized via PayPal Payouts API)..."
                              : codMethod === "STRIPE_PAYOUT"
                              ? "Bank / Debit routing details (tokenized via Stripe Payouts API)..."
                              : "Bank Account / IBAN (tokenized via Wise Business API)..."
                          }
                          className="h-8 border-zinc-700 bg-zinc-950 text-xs text-zinc-100"
                        />
                        <div className="flex justify-end">
                          <Button
                            type="submit"
                            size="sm"
                            disabled={codSubmitting}
                            className="h-7 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                          >
                            {codSubmitting
                              ? "Tokenizing..."
                              : "Save Tokenized Payout Rail"}
                          </Button>
                        </div>
                      </>
                    ) : (
                      <p className="text-[11px] text-emerald-300/80">
                        Click any payout gateway above to enter your destination details.
                      </p>
                    )}
                  </form>
                )}

                <div ref={bottomRef} />
              </div>

              {/* Error Banner */}
              {error && (
                <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Demo Quota Exhausted CTA */}
              {limitReached && (
                <div className="mt-3 rounded-xl border border-emerald-500/40 bg-gradient-to-r from-emerald-500/15 via-emerald-950/40 to-zinc-900/90 p-3.5 text-xs">
                  <p className="leading-relaxed text-zinc-200">
                    <span className="font-semibold text-emerald-300">
                      Demo quota reached ({MAX_PROJECT_CALLS}/{MAX_PROJECT_CALLS}).
                    </span>{" "}
                    Want to see this running on your client&apos;s Shopify, CRM, or internal data?
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <a
                      href="https://cal.com/shuvoxai/partner-intro"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      Book a 10-min walkthrough &rarr;
                    </a>
                    <span className="text-zinc-400">
                      or email{" "}
                      <a
                        href="mailto:tanvir@shuvoxai.xyz"
                        className="font-medium text-emerald-300 underline underline-offset-2"
                      >
                        tanvir@shuvoxai.xyz
                      </a>
                    </span>
                  </div>
                </div>
              )}

              {/* Compact Gemini-Style "+" Add Context Bar & Input */}
              <div className="mt-2 border-t border-zinc-800 pt-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,video/*"
                  onChange={handleFileUpload}
                  className="hidden"
                />

                {attachments.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {attachments.map((att, idx) => (
                      <div
                        key={`${att.url}-${idx}`}
                        className="flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-200"
                      >
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                        <span className="max-w-[140px] truncate">
                          {att.label || att.type}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPreviewMedia(att)}
                          className="cursor-pointer text-[10px] underline opacity-85 hover:text-white"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="cursor-pointer rounded p-0.5 hover:bg-zinc-800"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSend();
                  }}
                  className="flex items-center gap-2"
                >
                  {/* Gemini-style "+" Add Context Popover Button */}
                  <div ref={attachMenuRef} className="relative shrink-0">
                    <button
                      type="button"
                      disabled={uploading || limitReached}
                      onClick={() => setAttachMenuOpen((prev) => !prev)}
                      title="Add context (Upload Photo / Video or Sample Proof)"
                      aria-label="Add context"
                      className={`group relative flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
                        uploading || limitReached
                          ? "cursor-not-allowed border-zinc-800 bg-zinc-950/60 text-zinc-500"
                          : attachMenuOpen
                          ? "cursor-pointer border-emerald-400 bg-emerald-500/20 text-emerald-300"
                          : "cursor-pointer border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-emerald-500/60 hover:bg-zinc-900 hover:text-emerald-300"
                      }`}
                    >
                      {uploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Plus
                          className={`h-4 w-4 transition-transform ${
                            attachMenuOpen ? "rotate-45" : ""
                          }`}
                        />
                      )}
                      <span className="pointer-events-none absolute bottom-full left-0 mb-2 hidden whitespace-nowrap rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] font-medium text-zinc-200 shadow-lg sm:group-hover:block">
                        Add context
                      </span>
                    </button>

                    {attachMenuOpen && (
                      <div className="absolute bottom-full left-0 z-30 mb-2 w-56 rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 shadow-xl">
                        <button
                          type="button"
                          onClick={() => {
                            setAttachMenuOpen(false);
                            fileInputRef.current?.click();
                          }}
                          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 hover:text-emerald-300"
                        >
                          <Paperclip className="h-3.5 w-3.5 text-emerald-400" />
                          <span>Upload Photo / Video</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleAttachSample(SAMPLE_PROOFS[0]);
                            setAttachMenuOpen(false);
                          }}
                          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-zinc-300 transition hover:bg-zinc-800 hover:text-emerald-300"
                        >
                          <Camera className="h-3.5 w-3.5 text-emerald-400" />
                          <span>Attach Broken Item Photo</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleAttachSample(SAMPLE_PROOFS[1]);
                            setAttachMenuOpen(false);
                          }}
                          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-zinc-300 transition hover:bg-zinc-800 hover:text-emerald-300"
                        >
                          <Film className="h-3.5 w-3.5 text-emerald-400" />
                          <span>Attach Unboxing Video</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <Input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      pendingInterrupt
                        ? "Waiting for supervisor decision in Supervisor Console..."
                        : limitReached
                        ? `Demo quota reached (${MAX_PROJECT_CALLS}/${MAX_PROJECT_CALLS})`
                        : "Ask a policy question or click a fresh order on the left..."
                    }
                    disabled={loading || Boolean(pendingInterrupt) || limitReached}
                    className="border-zinc-700 bg-zinc-950 text-xs text-zinc-100 placeholder:text-zinc-500"
                  />
                  <Button
                    type="submit"
                    size="icon"
                    disabled={
                      loading ||
                      Boolean(pendingInterrupt) ||
                      limitReached ||
                      !input.trim()
                    }
                    className="bg-emerald-600 text-white hover:bg-emerald-500"
                  >
                    <Send className="h-4 w-4" />
                  </Button>
                </form>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>

      {/* In-App Customer Proof Preview Modal (stays inside Customer UI — never opens a broken tab) */}
      <Dialog
        open={Boolean(previewMedia)}
        onOpenChange={(open) => {
          if (!open) setPreviewMedia(null);
        }}
      >
        <DialogContent className="border-zinc-800 bg-zinc-950 text-zinc-100 sm:max-w-lg">
          <DialogHeader className="pr-8">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Eye className="h-4 w-4 text-emerald-400" />
              {previewMedia?.label || "Attached Proof Preview"}
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-400">
              Preview your attached photo or video before sending it to support.
            </DialogDescription>
          </DialogHeader>
          {previewMedia && (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 p-2">
                {previewMedia.type === "video" &&
                !previewMedia.url.endsWith(".svg") ? (
                  <video
                    src={resolveMediaUrl(previewMedia.url)}
                    controls
                    className="max-h-[55dvh] w-full"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={resolveMediaUrl(previewMedia.url)}
                    alt={previewMedia.label || "Attached proof"}
                    className="max-h-[55dvh] w-full object-contain"
                  />
                )}
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPreviewMedia(null)}
                  className="h-8 border-zinc-700 bg-zinc-900 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <X className="mr-1.5 h-3.5 w-3.5" />
                  Close Preview
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
