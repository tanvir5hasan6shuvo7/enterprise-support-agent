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
  status: "completed" | "pending_approval" | "rejected" | string;
  response: string | null;
  citations: string[];
  retrieved_sources: RetrievedSource[];
  interrupt_payload: InterruptPayload | null;
  automation?: Record<string, unknown>;
  api_calls_used?: number;
  cached?: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  citations?: string[];
  status?: string;
  latencyMs?: number;
  cached?: boolean;
  timestamp: string;
}

export interface AuditEvent {
  id: string;
  event: string;
  actionType: string;
  status: "dispatched" | "resolved" | "rejected";
  timestamp: string;
  detail: string;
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

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";

export const MAX_PROJECT_CALLS = Number(
  process.env.NEXT_PUBLIC_MAX_CALLS_PER_PROJECT || "5"
);

const CALLS_STORAGE_KEY = "enterprise_support_agent_calls_used";
const CLIENT_ID_STORAGE_KEY = "enterprise_support_agent_client_id_v1";
const SESSIONS_KEY = "enterprise_support_agent_sessions_v1";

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

export function clearLocalDemoStateForDev(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(CALLS_STORAGE_KEY);
  window.localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
  window.localStorage.removeItem(SESSIONS_KEY);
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

export function saveSessions(sessions: ChatSession[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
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
