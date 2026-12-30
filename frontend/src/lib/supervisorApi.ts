export interface SupervisorProfile {
  id: string;
  email: string;
  full_name: string;
  role: "SUPPORT_LEAD" | "FINANCE_MANAGER" | "ADMIN" | string;
  max_refund_limit: number;
  is_active?: boolean;
  created_at?: string;
}

export interface DemoAccountCard {
  id: string;
  email: string;
  full_name: string;
  role: string;
  max_refund_limit: number;
  demo_password_hint: string;
}

export interface EvidenceItem {
  type: "image" | "video" | string;
  url: string;
  label?: string;
}

export interface OrderSnapshotPreCheck {
  label: string;
  status: "pass" | "warn" | "fail" | string;
}

export interface OrderSnapshot {
  product_title: string;
  product_variant: string;
  product_image_url: string;
  delivered_at: string;
  return_policy_tag: string;
  customer_ltv: number;
  past_refunds_60d: number;
  customer_tier: "VIP" | "HIGH_RISK" | string;
  pre_checks: OrderSnapshotPreCheck[];
}

export interface ApprovalTicket {
  id: string;
  thread_id: string;
  order_id: string;
  customer_id: string;
  customer_name: string;
  refund_amount: number;
  reason: string;
  ai_risk_score: "LOW" | "MEDIUM" | "HIGH" | string;
  ai_summary: string;
  evidence_urls: EvidenceItem[];
  payment_method?: "CARD" | "COD" | "B2B_BANK" | string;
  delivery_status?: "DELIVERED" | "IN_TRANSIT" | string;
  payout_preference?: string;
  payout_status?:
    | "PENDING"
    | "AUTO_REFUNDED"
    | "AWAITING_PAYOUT"
    | "STORE_CREDIT_ISSUED"
    | "PAID"
    | "NOT_APPLICABLE"
    | string;
  payout_reference?: string;
  paid_by_name?: string | null;
  paid_at?: string | null;
  resolution_type?: "FULL_REFUND" | "PARTIAL_REFUND" | "STORE_CREDIT_BONUS" | string;
  resolution_amount?: number;
  reject_reason?: string;
  info_request_message?: string;
  order_snapshot?: OrderSnapshot;
  status: "PENDING" | "AWAITING_CUSTOMER" | "APPROVED" | "REJECTED" | string;
  locked_by: string | null;
  locked_by_name: string | null;
  locked_at: string | null;
  handled_by: string | null;
  handled_by_name: string | null;
  handled_at: string | null;
  supervisor_note: string | null;
  created_at: string;
}

export interface SupervisorAuditLog {
  id: number;
  ticket_id: string | null;
  actor_id: string;
  actor_name: string;
  action: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  supervisor: SupervisorProfile;
  demo_password_hint?: string;
}

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/$/, "");

const JWT_STORAGE_KEY = "esa_supervisor_jwt_v1";
const DEMO_PW_HINT_KEY = "esa_supervisor_pw_hint_v1";
const VERIFIED_SUPERVISORS_KEY = "esa_verified_supervisors_v1";

export const DEMO_PASSWORD_BY_SUPERVISOR_ID: Record<string, string> = {
  "SUP-01": "sarah123",
  "SUP-02": "marcus123",
  "SUP-03": "alex123",
};

export function isSupervisorVerifiedInTab(supervisorId: string): boolean {
  if (typeof window === "undefined" || !supervisorId) return false;
  try {
    const raw = window.sessionStorage.getItem(VERIFIED_SUPERVISORS_KEY);
    if (!raw) return false;
    const list = JSON.parse(raw);
    return Array.isArray(list) && list.includes(supervisorId);
  } catch {
    return false;
  }
}

export function markSupervisorVerifiedInTab(supervisorId: string): void {
  if (typeof window === "undefined" || !supervisorId) return;
  try {
    const raw = window.sessionStorage.getItem(VERIFIED_SUPERVISORS_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    if (!list.includes(supervisorId)) {
      list.push(supervisorId);
      window.sessionStorage.setItem(VERIFIED_SUPERVISORS_KEY, JSON.stringify(list));
    }
  } catch {
    // ignore
  }
}

export async function verifySupervisorPassword(
  password: string
): Promise<{ ok: true } | { ok: false; detail: string }> {
  const token = getSupervisorJwt();
  const res = await fetch(`${API_BASE_URL}/api/auth/verify-password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    return { ok: false, detail: await parseError(res) };
  }
  return { ok: true };
}

export function resolveMediaUrl(url: string): string {
  if (!url) return "";
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) {
    return url;
  }
  if (url.startsWith("/static/") || url.startsWith("/api/uploads/")) {
    return `${API_BASE_URL}${url}`;
  }
  return url;
}

export function getSupervisorJwt(): string {
  if (typeof window === "undefined") return "";
  return window.sessionStorage.getItem(JWT_STORAGE_KEY) || "";
}

export function setSupervisorJwt(token: string, demoPasswordHint = ""): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.sessionStorage.setItem(JWT_STORAGE_KEY, token);
    if (demoPasswordHint) {
      window.sessionStorage.setItem(DEMO_PW_HINT_KEY, demoPasswordHint);
    }
  } else {
    window.sessionStorage.removeItem(JWT_STORAGE_KEY);
    window.sessionStorage.removeItem(DEMO_PW_HINT_KEY);
  }
}

export function getDemoPasswordHint(): string {
  if (typeof window === "undefined") return "";
  return window.sessionStorage.getItem(DEMO_PW_HINT_KEY) || "";
}

async function parseError(res: Response): Promise<string> {
  const txt = await res.text();
  try {
    const parsed = JSON.parse(txt);
    if (typeof parsed?.detail === "string") return parsed.detail;
  } catch {
    // ignore
  }
  return txt || `Request failed (${res.status})`;
}

export async function fetchDemoAccounts(): Promise<DemoAccountCard[]> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/auth/demo-accounts`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.accounts) ? data.accounts : [];
  } catch {
    return [];
  }
}

export async function loginSupervisor(
  email: string,
  password: string
): Promise<AuthResponse> {
  const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return res.json();
}

export async function demoLoginSupervisor(
  supervisorId: string
): Promise<AuthResponse> {
  const res = await fetch(`${API_BASE_URL}/api/auth/demo-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ supervisor_id: supervisorId }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return res.json();
}

export async function fetchCurrentSupervisor(): Promise<{
  supervisor: SupervisorProfile;
  demo_password_hint?: string;
} | null> {
  const token = getSupervisorJwt();
  if (!token) return null;
  const res = await fetch(`${API_BASE_URL}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  return res.json();
}

export interface TicketCounts {
  PENDING: number;
  AWAITING_CUSTOMER: number;
  AWAITING_REPLIED?: number;
  APPROVED: number;
  REJECTED: number;
  ALL: number;
}

export async function fetchSupervisorTickets(
  status?: string,
  paymentMethod?: string
): Promise<{
  supervisor: SupervisorProfile;
  tickets: ApprovalTicket[];
  counts?: TicketCounts;
}> {
  const token = getSupervisorJwt();
  const params = new URLSearchParams();
  if (status && status !== "ALL") params.set("status", status);
  if (paymentMethod && paymentMethod !== "ALL") {
    params.set("payment_method", paymentMethod);
  }
  const qs = params.toString() ? `?${params.toString()}` : "";
  const res = await fetch(`${API_BASE_URL}/api/supervisor/tickets${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    throw new Error("UNAUTHORIZED");
  }
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return res.json();
}

export async function claimSupervisorTicket(
  ticketId: string
): Promise<ApprovalTicket> {
  const token = getSupervisorJwt();
  const res = await fetch(
    `${API_BASE_URL}/api/supervisor/tickets/${encodeURIComponent(ticketId)}/claim`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  const data = await res.json();
  return data.ticket;
}

export async function releaseSupervisorTicket(
  ticketId: string
): Promise<ApprovalTicket> {
  const token = getSupervisorJwt();
  const res = await fetch(
    `${API_BASE_URL}/api/supervisor/tickets/${encodeURIComponent(ticketId)}/release`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  const data = await res.json();
  return data.ticket;
}

export async function markSupervisorTicketPaid(
  ticketId: string,
  payoutGateway: string,
  payoutReference = ""
): Promise<{ ok: true; ticket: ApprovalTicket } | { ok: false; status: number; detail: string }> {
  const token = getSupervisorJwt();
  const res = await fetch(
    `${API_BASE_URL}/api/supervisor/tickets/${encodeURIComponent(ticketId)}/mark-paid`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        payout_gateway: payoutGateway,
        payout_reference: payoutReference,
      }),
    }
  );
  if (!res.ok) {
    return { ok: false, status: res.status, detail: await parseError(res) };
  }
  const data = await res.json();
  return { ok: true, ticket: data.ticket };
}

export async function decideSupervisorTicket(params: {
  ticketId: string;
  approved: boolean;
  note: string;
  confirmPassword?: string;
  resolutionType?: "FULL_REFUND" | "PARTIAL_REFUND" | "STORE_CREDIT_BONUS";
  resolutionAmount?: number;
  rejectReason?: string;
}): Promise<{ ok: true; ticket: ApprovalTicket } | { ok: false; status: number; detail: string }> {
  const token = getSupervisorJwt();
  const res = await fetch(
    `${API_BASE_URL}/api/supervisor/tickets/${encodeURIComponent(params.ticketId)}/decide`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        approved: params.approved,
        note: params.note,
        confirm_password: params.confirmPassword || "",
        resolution_type: params.resolutionType || "FULL_REFUND",
        resolution_amount: params.resolutionAmount,
        reject_reason: params.rejectReason || "",
      }),
    }
  );
  if (!res.ok) {
    return { ok: false, status: res.status, detail: await parseError(res) };
  }
  const data = await res.json();
  return { ok: true, ticket: data.ticket };
}

export async function requestMoreInfoTicket(params: {
  ticketId: string;
  message: string;
}): Promise<{ ok: true; ticket: ApprovalTicket } | { ok: false; status: number; detail: string }> {
  const token = getSupervisorJwt();
  const res = await fetch(
    `${API_BASE_URL}/api/supervisor/tickets/${encodeURIComponent(params.ticketId)}/request-info`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message: params.message }),
    }
  );
  if (!res.ok) {
    return { ok: false, status: res.status, detail: await parseError(res) };
  }
  const data = await res.json();
  return { ok: true, ticket: data.ticket };
}

export async function submitCustomerInfoReply(params: {
  ticketId: string;
  message: string;
  evidenceUrls?: EvidenceItem[];
}): Promise<{ ticket: ApprovalTicket }> {
  const res = await fetch(`${API_BASE_URL}/api/chat/customer-reply-info`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ticket_id: params.ticketId,
      message: params.message,
      evidence_urls: params.evidenceUrls || [],
    }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return res.json();
}

export async function fetchSupervisorAuditLogs(
  actorId?: string
): Promise<SupervisorAuditLog[]> {
  const token = getSupervisorJwt();
  const qs = actorId ? `?actor_id=${encodeURIComponent(actorId)}` : "";
  const res = await fetch(`${API_BASE_URL}/api/supervisor/audit-logs${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data?.logs) ? data.logs : [];
}

export async function submitCodPayoutPreference(params: {
  ticketId: string;
  payoutMethod: "STORE_CREDIT" | "BANK_TRANSFER" | "STRIPE_PAYOUT" | "PAYPAL";
  accountDetail?: string;
}): Promise<{ payout_preference: string }> {
  const res = await fetch(`${API_BASE_URL}/api/chat/cod-payout`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ticket_id: params.ticketId,
      payout_method: params.payoutMethod,
      account_detail: params.accountDetail || "",
    }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return res.json();
}

export interface CustomerPayoutStatus {
  ticket_id: string;
  order_id?: string;
  refund_amount?: number;
  payout_status: string;
  payout_reference?: string;
  payout_preference?: string;
  paid_at?: string;
}

export async function fetchCustomerPayoutStatus(
  ticketId: string
): Promise<CustomerPayoutStatus | null> {
  try {
    const res = await fetch(
      `${API_BASE_URL}/api/chat/payout-status/${encodeURIComponent(ticketId)}`
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function uploadCustomerEvidence(file: File): Promise<EvidenceItem> {
  const dataBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });

  const res = await fetch(`${API_BASE_URL}/api/chat/upload-evidence`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: file.name,
      content_type: file.type || "application/octet-stream",
      data_base64: dataBase64,
    }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return res.json();
}
