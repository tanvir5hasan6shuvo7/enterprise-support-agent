export interface RetrievedSource {
  id: string;
  text: string;
  source: string;
  category: string;
  rerank_score: number;
  rrf_score: number;
}

export interface InterruptPayload {
  thread_id: string;
  action_type: string;
  payload: Record<string, unknown>;
  message: string;
}

export interface ChatApiResponse {
  thread_id: string;
  status: "completed" | "pending_approval" | "awaiting_customer" | "rejected" | string;
  response: string | null;
  citations: string[];
  retrieved_sources: RetrievedSource[];
  interrupt_payload: InterruptPayload | null;
  automation?: Record<string, unknown>;
  api_calls_used?: number;
  cached?: boolean;
  request_id?: string;
  ticket_id?: string | null;
  order_id?: string | null;
  refund_amount?: number | null;
  resolution_type?: string;
  resolution_amount?: number;
  reject_reason?: string;
  supervisor_note?: string;
  handled_by_name?: string | null;
  info_request_message?: string;
  cod_payout_ticket_id?: string | null;
  cod_payout_amount?: number | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  citations?: string[];
  status?: string;
  latencyMs?: number;
  cached?: boolean;
  requestId?: string;
  streaming?: boolean;
  timestamp: string;
}

export interface AuditEvent {
  id: string;
  event: string;
  actionType: string;
  status: "dispatched" | "resolved" | "rejected" | "paused" | "verified" | string;
  timestamp: string;
  detail: string;
  requestId?: string;
}

export interface PendingHitlItem {
  thread_id: string;
  action_type: string;
  payload: Record<string, unknown>;
  status: string;
  reviewer_note: string;
  created_at: string;
  updated_at: string;
}

export interface PendingQueueResult {
  items: PendingHitlItem[];
  unauthorized: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: string;
  messages: ChatMessage[];
  sources: RetrievedSource[];
  citations: string[];
  pendingInterrupt: InterruptPayload | null;
  auditEvents: AuditEvent[];
}

export interface EvalReport {
  has_offline_report?: boolean;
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
  avg_faithfulness?: number | null;
  grounded_rate_pct?: number | null;
}

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/$/, "");

export const MAX_PROJECT_CALLS = Number(
  process.env.NEXT_PUBLIC_MAX_CALLS_PER_PROJECT || "5"
);

export const SANDBOX_DEMO_TOKEN = (
  process.env.NEXT_PUBLIC_SANDBOX_DEMO_TOKEN || ""
).trim();

const CALLS_STORAGE_KEY = "enterprise_support_agent_calls_used";
const CLIENT_ID_STORAGE_KEY = "enterprise_support_agent_client_id_v1";
const SESSIONS_KEY = "enterprise_support_agent_sessions_v1";
const ADMIN_TOKEN_KEY = "enterprise_support_agent_admin_token";

export function formatActionLabel(actionType: string): string {
  if (!actionType) return "Sensitive Action";
  return actionType
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getAdminToken(): string {
  if (typeof window === "undefined") return "";
  return window.sessionStorage.getItem(ADMIN_TOKEN_KEY) || "";
}

export function setAdminToken(token: string): void {
  if (typeof window === "undefined") return;
  const trimmed = token.trim();
  if (trimmed) {
    window.sessionStorage.setItem(ADMIN_TOKEN_KEY, trimmed);
  } else {
    window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  }
}

function adminHeaders(): Record<string, string> {
  const token = getAdminToken();
  return token ? { "X-Admin-Token": token } : {};
}

export function getOrCreateClientId(): string {
  if (typeof window === "undefined") return "server-client";
  let cid = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
  if (!cid) {
    cid = `cid-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, cid);
  }
  return cid;
}

export function getClientCallsUsed(): number {
  if (typeof window === "undefined") return 0;
  const raw = window.localStorage.getItem(CALLS_STORAGE_KEY);
  const parsed = Number(raw || "0");
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function setClientCallsUsed(count: number): void {
  if (typeof window === "undefined") return;
  const safeCount = Math.max(0, Math.min(MAX_PROJECT_CALLS, count));
  window.localStorage.setItem(CALLS_STORAGE_KEY, String(safeCount));
}

export function loadSavedSessions(): ChatSession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function passesLuhn(digits: string): boolean {
  let total = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let n = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    total += n;
  }
  return total % 10 === 0;
}

export function redactSensitiveInfo(text: string): string {
  if (!text) return "";
  return text
    .replace(/\bgsk_[A-Za-z0-9]{16,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\bhf_[A-Za-z0-9]{16,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._\-]{16,}\b/gi, "Bearer [REDACTED_TOKEN]")
    .replace(/\b(password|passwd|pwd)\s*[:=]\s*\S+/gi, "$1: [REDACTED]")
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[REDACTED_SSN]")
    .replace(/(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g, (match) => {
      const digits = match.replace(/\D/g, "");
      return digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)
        ? "[REDACTED_CARD]"
        : match;
    });
}

export function saveSessions(sessions: ChatSession[]): void {
  if (typeof window === "undefined") return;
  try {
    const sanitized = sessions.map((session) => ({
      ...session,
      title: redactSensitiveInfo(session.title),
      messages: session.messages.map((msg) => ({
        ...msg,
        content: redactSensitiveInfo(msg.content),
      })),
    }));
    window.localStorage.setItem(SESSIONS_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}

export function generateSessionTitle(prompt: string): string {
  const cleaned = prompt.trim().replace(/\s+/g, " ");
  if (cleaned.length <= 36) return cleaned;
  return `${cleaned.slice(0, 36)}...`;
}

function extractErrorMessage(errText: string, status: number): string {
  if (!errText) return `Request failed (${status})`;
  try {
    const parsed = JSON.parse(errText);
    if (typeof parsed?.detail === "string") return parsed.detail;
  } catch {
    // Fallback to raw text
  }
  return errText;
}

export async function sendChatMessage(
  threadId: string,
  message: string
): Promise<ChatApiResponse> {
  const res = await fetch(`${API_BASE_URL}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Client-ID": getOrCreateClientId(),
    },
    body: JSON.stringify({ thread_id: threadId, message }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(extractErrorMessage(errText, res.status));
  }

  return res.json();
}

export interface StreamMetaPayload {
  thread_id: string;
  request_id?: string;
  citations: string[];
  retrieved_sources: RetrievedSource[];
  api_calls_used?: number;
  cached?: boolean;
}

export interface ChatStreamHandlers {
  onMeta?: (meta: StreamMetaPayload) => void;
  onToken?: (delta: string) => void;
}

export interface ChatExtraMetadata {
  order_id?: string;
  customer_id?: string;
  customer_name?: string;
  refund_amount?: number;
  payment_method?: "CARD" | "COD" | "B2B_BANK";
  delivery_status?: "DELIVERED" | "IN_TRANSIT";
  evidence_urls?: Array<{ type: string; url: string; label?: string }>;
}

export async function sendChatMessageStream(
  threadId: string,
  message: string,
  handlers: ChatStreamHandlers = {},
  extra: ChatExtraMetadata = {}
): Promise<ChatApiResponse> {
  const res = await fetch(`${API_BASE_URL}/api/chat/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "X-Client-ID": getOrCreateClientId(),
    },
    body: JSON.stringify({ thread_id: threadId, message, ...extra }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(extractErrorMessage(errText, res.status));
  }

  if (!res.body) {
    return sendChatMessage(threadId, message);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResponse: ChatApiResponse | null = null;

  const processBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const rawJson = dataLines.join("\n");
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return;
    }

    if (eventName === "meta") {
      handlers.onMeta?.(parsed as unknown as StreamMetaPayload);
    } else if (eventName === "token") {
      const delta = typeof parsed.delta === "string" ? parsed.delta : "";
      if (delta) handlers.onToken?.(delta);
    } else if (eventName === "done" || eventName === "pending_approval") {
      finalResponse = parsed as unknown as ChatApiResponse;
    } else if (eventName === "error") {
      const detail =
        typeof parsed.detail === "string"
          ? parsed.detail
          : "Streaming response failed.";
      throw new Error(detail);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: !done });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() || "";
      for (const block of parts) {
        if (block.trim()) processBlock(block);
      }
    }
    if (done) {
      if (buffer.trim()) processBlock(buffer);
      break;
    }
  }

  if (!finalResponse) {
    throw new Error("Stream ended before receiving a final response.");
  }
  return finalResponse;
}

export async function resumeHitlAction(
  threadId: string,
  approved: boolean,
  reviewerNote: string
): Promise<ChatApiResponse> {
  const res = await fetch(`${API_BASE_URL}/api/hitl/resume`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Client-ID": getOrCreateClientId(),
      ...adminHeaders(),
    },
    body: JSON.stringify({
      thread_id: threadId,
      approved,
      reviewer_note: reviewerNote,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(extractErrorMessage(errText, res.status));
  }

  return res.json();
}

export async function fetchHealthStatus(): Promise<{ admin_auth?: string } | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/health`);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function verifyAdminToken(
  token: string
): Promise<{ ok: boolean; status: number; detail?: string }> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/hitl/pending`, {
      headers: token.trim() ? { "X-Admin-Token": token.trim() } : {},
    });
    if (res.ok) {
      return { ok: true, status: res.status };
    }
    const errText = await res.text();
    return {
      ok: false,
      status: res.status,
      detail: extractErrorMessage(errText, res.status),
    };
  } catch {
    return { ok: false, status: 0, detail: "Unable to reach backend." };
  }
}

export async function fetchEvalReport(): Promise<EvalReport | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/eval-report`);
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data.total_cases === "number" ? data : null;
  } catch {
    return null;
  }
}

export async function fetchNextOrderId(): Promise<number | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/next-order-id`);
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data.next_order_id === "number" ? data.next_order_id : null;
  } catch {
    return null;
  }
}

export async function fetchNextOrderIds(): Promise<number[]> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/next-order-id`);
    if (!res.ok) return [];
    const data = await res.json();
    if (Array.isArray(data?.next_order_ids) && data.next_order_ids.length >= 2) {
      return data.next_order_ids.filter((n: unknown): n is number => typeof n === "number");
    }
    if (typeof data?.next_order_id === "number") {
      return [data.next_order_id, data.next_order_id + 1];
    }
    return [];
  } catch {
    return [];
  }
}

interface RawAuditLogEntry {
  table?: string;
  data?: Record<string, string>;
}

export interface AuditLogResult {
  events: AuditEvent[];
  unauthorized: boolean;
}

export async function fetchThreadStatus(
  threadId: string
): Promise<ChatApiResponse | null> {
  try {
    const res = await fetch(
      `${API_BASE_URL}/api/chat/status/${encodeURIComponent(threadId)}`
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function fetchPendingHitlQueue(): Promise<PendingQueueResult> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/hitl/pending`, {
      headers: { ...adminHeaders() },
    });
    if (res.status === 401 || res.status === 403 || res.status === 503) {
      return { items: [], unauthorized: true };
    }
    if (!res.ok) return { items: [], unauthorized: false };
    const data = await res.json();
    const items = Array.isArray(data?.items)
      ? (data.items as PendingHitlItem[])
      : [];
    return { items, unauthorized: false };
  } catch {
    return { items: [], unauthorized: false };
  }
}

export async function fetchAuditLog(): Promise<AuditLogResult> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/audit-log`, {
      headers: { ...adminHeaders() },
    });
    if (res.status === 401 || res.status === 403 || res.status === 503) {
      return { events: [], unauthorized: true };
    }
    if (!res.ok) return { events: [], unauthorized: false };
    const data = await res.json();
    if (!data || !Array.isArray(data.logs)) {
      return { events: [], unauthorized: false };
    }
    const events = (data.logs as RawAuditLogEntry[]).map((entry, idx) => {
      if (entry?.table === "audit_events") {
        return {
          id: `db-audit-${entry?.data?.id || idx}`,
          event: entry?.data?.event || "hitl.event",
          status: entry?.data?.status || "resolved",
          detail: entry?.data?.detail || "",
          actionType: entry?.data?.action_type || "action",
          timestamp: entry?.data?.created_at || "",
          requestId: entry?.data?.request_id || "",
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
    return { events, unauthorized: false };
  } catch {
    return { events: [], unauthorized: false };
  }
}

export async function resetDemoQuotaForLocalhost(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await fetch(`${API_BASE_URL}/api/dev/reset-quota`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Client-ID": getOrCreateClientId(),
      },
    });
  } catch {
    // Ignore network errors during local reset
  }
  window.localStorage.clear();
}
