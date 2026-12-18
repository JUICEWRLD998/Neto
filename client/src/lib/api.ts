import { useCallback, useEffect, useState } from "react";
import type {
  AssistantStatus,
  AssistantTurn,
  Asset,
  EvidenceItem,
  FmcsaRecord,
  FundingMode,
  LoadRecord,
  LoadTokens,
  PassportData,
  SystemSnapshot,
  TokenRole,
  TreasuryResponse,
  VerifiedOnChainPodCell,
  WebhookRecord,
} from "@/types";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

/* ---------- role tokens ---------- */

const tokenKey = (loadId: string) => `neto.tokens.${loadId}`;

export function getTokens(loadId: string): Partial<LoadTokens> {
  try {
    const raw = localStorage.getItem(tokenKey(loadId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<LoadTokens>;
    return {
      owner: typeof parsed.owner === "string" ? parsed.owner : undefined,
      dock: typeof parsed.dock === "string" ? parsed.dock : undefined,
      carrier: typeof parsed.carrier === "string" ? parsed.carrier : undefined,
    };
  } catch {
    return {};
  }
}

export function getToken(loadId: string, role: TokenRole): string | null {
  return getTokens(loadId)[role] ?? null;
}

export function setTokens(loadId: string, tokens: Partial<LoadTokens>): void {
  const next = { ...getTokens(loadId), ...tokens };
  localStorage.setItem(tokenKey(loadId), JSON.stringify(next));
}

/** Link a dispatcher shares with the receiving dock. The token rides in the fragment, which browsers never send. */
export function dockInviteUrl(loadId: string): string | null {
  const token = getToken(loadId, "dock");
  if (!token) return null;
  return `${window.location.origin}/dock/${encodeURIComponent(loadId)}#t=${token}`;
}

/** Link a dispatcher shares with the carrier, so the carrier can say where it gets paid. The token rides in the fragment. */
export function carrierInviteUrl(loadId: string): string | null {
  const token = getToken(loadId, "carrier");
  if (!token) return null;
  return `${window.location.origin}/carrier/${encodeURIComponent(loadId)}#t=${token}`;
}

/** Link that opens this load on another device with owner access. The token rides in the fragment. */
export function ownerRecoveryUrl(loadId: string): string | null {
  const token = getToken(loadId, "owner");
  if (!token) return null;
  return `${window.location.origin}/live?load=${encodeURIComponent(loadId)}#o=${token}`;
}

/**
 * Read #o=<owner token> from the address bar, keep it for this load, then strip the fragment.
 * Same pattern as the dock invite. Returns true when a token was stored.
 */
export function ingestOwnerRecovery(loadId: string): boolean {
  const m = window.location.hash.match(/(?:^#|&)o=([0-9a-fA-F]{16,128})/);
  if (!m) return false;
  setTokens(loadId, { owner: m[1].toLowerCase() });
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return true;
}

/**
 * Read #t=<token> from the address bar, keep it for this load, then strip the fragment.
 * Safe to call more than once: after the first call the fragment is gone.
 */
const pendingClaims = new Map<string, Promise<void>>();

export function ingestDockInvite(loadId: string): Promise<void> | null {
  const m = window.location.hash.match(/(?:^#|&)t=([0-9a-fA-F]{16,128})/);
  if (!m) return pendingClaims.get(loadId) ?? null;
  setTokens(loadId, { dock: m[1].toLowerCase() });
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  // Swap the invite token for a fresh one so the link the dispatcher holds stops working.
  // If the swap fails the invite token stays, and the page still works until the next error.
  const claim = fetch(`${API_BASE}/api/loads/${encodeURIComponent(loadId)}/dock-claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Neto-Token": m[1].toLowerCase() },
    body: "{}",
  })
    .then(async (res) => {
      if (!res.ok) return;
      const data = (await res.json()) as { dockToken?: string };
      if (data.dockToken) setTokens(loadId, { dock: data.dockToken });
    })
    .catch(() => undefined);
  pendingClaims.set(loadId, claim);
  return claim;
}

const pendingCarrierClaims = new Map<string, Promise<void>>();
const refusedCarrierClaims = new Set<string>();

/**
 * True when the server refused to swap this device's carrier invite token, which means the link had already been
 * opened somewhere else. If the carrier did not do that, someone else holds the carrier role for this load.
 */
export function carrierLinkWasAlreadyUsed(loadId: string): boolean {
  return refusedCarrierClaims.has(loadId);
}

/** Same pattern as the dock invite: keep #t=<token>, strip the fragment, swap it for a fresh token on the server. */
export function ingestCarrierInvite(loadId: string): Promise<void> | null {
  const m = window.location.hash.match(/(?:^#|&)t=([0-9a-fA-F]{16,128})/);
  if (!m) return pendingCarrierClaims.get(loadId) ?? null;
  setTokens(loadId, { carrier: m[1].toLowerCase() });
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  const claim = fetch(`${API_BASE}/api/loads/${encodeURIComponent(loadId)}/carrier-claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Neto-Token": m[1].toLowerCase() },
    body: "{}",
  })
    .then(async (res) => {
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) refusedCarrierClaims.add(loadId);
        return;
      }
      const data = (await res.json()) as { carrierToken?: string };
      if (data.carrierToken) setTokens(loadId, { carrier: data.carrierToken });
    })
    .catch(() => undefined);
  pendingCarrierClaims.set(loadId, claim);
  return claim;
}

/* ---------- operator key for server-wide settings (webhooks) ---------- */

const ADMIN_KEY = "neto.adminKey";
export const getAdminKey = (): string => localStorage.getItem(ADMIN_KEY) ?? "";
export const setAdminKey = (key: string): void => {
  if (key) localStorage.setItem(ADMIN_KEY, key);
  else localStorage.removeItem(ADMIN_KEY);
};
const adminHeaders = (): Record<string, string> => {
  const k = getAdminKey();
  return k ? { "X-Neto-Admin": k } : {};
};

/* ---------- errors ---------- */

const CODE_MESSAGES: Record<string, string> = {
  TOKEN_REQUIRED:
    "This device has no access for that step. Open the invite link for this load on this device.",
  TOKEN_INVALID:
    "This device's access is not valid for that step. Ask whoever created the load for a fresh invite link.",
  DOCK_HASH_MISSING: "The dock has not registered its release key yet.",
  DEMO_TOOLS_DISABLED: "Test tools are switched off on this server.",
  ADMIN_DISABLED: "Webhooks are switched off on this server. The operator turns them on with an admin key.",
  ADMIN_REQUIRED: "Enter this server's admin key to manage webhooks.",
  RATE_LIMITED: "Too many loads were created from this network in the last hour. Try again later.",
  FUNDING_REQUIRED: "Fund this load first. Escrow can only be locked after Neto has verified the deposit.",
  DEPOSIT_AMOUNT_MISMATCH:
    "That transaction did not send the exact amount for this load. Send the exact amount shown, as one transfer. It belongs to this load only.",
  DEPOSIT_NOT_FOUND:
    "That transaction did not send CKB to Neto's deposit address. Check the hash and the address you paid.",
  DEPOSIT_ALREADY_USED: "That transaction already funds another load. Send a new deposit for this one.",
  FUNDER_UNKNOWN:
    "Neto could not tell which address paid, so it could not refund this deposit if the load is rejected. Send from a standard wallet address.",
  CARRIER_ADDRESS_REQUIRED:
    "Add the carrier's payout address (starts with ckt1). Neto pays the carrier there on chain when the load settles.",
  POOL_FUNDING_DISABLED:
    "Pool funding is switched off on this server. Create the load with wallet funding.",
  CARRIER_ADDRESS_UNCONFIRMED:
    "The carrier has not confirmed where it gets paid yet. Send it the carrier link and wait for it to confirm.",
  CARRIER_ADDRESS_LOCKED: "The payout address can only be changed before escrow is locked.",
  INVALID_ADDRESS: "That is not a CKB testnet address. It starts with ckt1.",
  NOT_CONTESTABLE: "This rejection can no longer be contested.",
  NOTE_REQUIRED: "Write a few words, at least 3 characters.",
  INVALID_IMAGE: "That file is not a photo Neto can keep. Use a png, jpeg or webp image.",
  IMAGE_TOO_LARGE: "That photo is too large even after shrinking. Pick a smaller one.",
  NOT_UNDER_REVIEW: "Evidence can be added only while a rejection is under review or contested.",
  EVIDENCE_LIMIT: "You added the most items allowed for this load.",
  NOT_IN_DISPUTE: "This load has no rejection waiting for a decision.",
  INVALID_SPLIT: "That split is not allowed. The carrier share must be at least 100 CKB and less than its agreed pay, and the shipper must keep at least 63 CKB.",
  INVALID_OUTCOME: "Pick refund, pay the carrier, or split.",
  ASSISTANT_DISABLED: "The assistant is not switched on for this server.",
  ASSISTANT_UPSTREAM: "The assistant could not get an answer just now. Try again in a moment.",
};

/** For these codes the server's own sentence is more specific than ours (it names the exact amount). */
const SERVER_TEXT_FIRST = new Set(["DEPOSIT_AMOUNT_MISMATCH"]);

const ASSISTANT_RATE_LIMITED = "You have asked a lot of questions. Wait a few minutes and ask again.";

export class NetoApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "NetoApiError";
    this.status = status;
    this.code = code;
  }
}

interface PostOptions {
  /** Send the operator's admin key as X-Neto-Admin. */
  admin?: boolean;
  /** Send the stored token for this load and role as X-Neto-Token. */
  auth?: { loadId: string; role: TokenRole };
}

async function postRaw(
  url: string,
  body?: unknown,
  opts: PostOptions = {}
): Promise<{ status: number; data: Record<string, unknown> }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.auth) {
    const token = getToken(opts.auth.loadId, opts.auth.role);
    if (token) headers["X-Neto-Token"] = token;
  }
  if (opts.admin) Object.assign(headers, adminHeaders());
  const res = await fetch(`${API_BASE}${url}`, {
    method: "POST",
    headers,
    body: body ? JSON.stringify(body) : "{}",
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // non-json proxy error
  }
  if (!res.ok) {
    const code = typeof data.code === "string" ? data.code : null;
    const serverText = typeof data.error === "string" && data.error ? data.error : null;
    const message =
      (code && SERVER_TEXT_FIRST.has(code) && serverText) ||
      (code && CODE_MESSAGES[code]) ||
      serverText ||
      `API request failed (${res.status}). Check that the Neto server is running.`;
    throw new NetoApiError(message, res.status, code);
  }
  return { status: res.status, data };
}

async function postJson<T>(url: string, body?: unknown, opts: PostOptions = {}): Promise<T> {
  return (await postRaw(url, body, opts)).data as T;
}

async function getJson<T>(url: string, admin = false): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, { headers: admin ? adminHeaders() : {} });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = typeof data.code === "string" ? data.code : null;
    throw new Error(
      (code && CODE_MESSAGES[code]) || (typeof data.error === "string" ? data.error : `Request failed (${res.status})`)
    );
  }
  return data as T;
}

type LoadResponse = { load: LoadRecord; state: SystemSnapshot };

/** The server answers 202 while the deposit transaction is still pending on chain. Ask again. */
export type FundingResult = ({ pending: false } & LoadResponse) | { pending: true };

const ownerAuth = (id: string) => ({ auth: { loadId: id, role: "owner" as const } });

export const netoApi = {
  getFmcsa: (dot: string) => getJson<FmcsaRecord>(`/api/fmcsa/${encodeURIComponent(dot.trim())}`),
  getPassport: (dot: string) => getJson<PassportData>(`/api/passport/${encodeURIComponent(dot.trim())}`),
  listWebhooks: async () => (await getJson<{ webhooks: WebhookRecord[] }>("/api/webhooks", true)).webhooks,
  createWebhook: (url: string) => postJson<WebhookRecord>("/api/webhooks", { url }, { admin: true }),
  deleteWebhook: async (id: string) => {
    const res = await fetch(`${API_BASE}/api/webhooks/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    if (!res.ok) throw new Error(`Could not delete webhook (${res.status})`);
  },
  testWebhook: (id: string) =>
    postJson<WebhookRecord>(`/api/webhooks/${encodeURIComponent(id)}/test`, undefined, { admin: true }),
  getState: async (): Promise<SystemSnapshot> => {
    const res = await fetch(`${API_BASE}/api/state`);
    if (!res.ok) {
      throw new Error(
        `Unable to reach Neto API (${res.status}). Ensure the backend server is running on port 4000.`
      );
    }
    return (await res.json()) as SystemSnapshot;
  },
  getTreasury: async (refresh = false): Promise<TreasuryResponse> => {
    const res = await fetch(`${API_BASE}/api/treasury${refresh ? "?refresh=1" : ""}`);
    if (!res.ok) {
      throw new Error(
        `Unable to fetch treasury (${res.status}). Ensure the Neto API server is running on port 4000.`
      );
    }
    return (await res.json()) as TreasuryResponse;
  },
  verifyPodCell: async (txHash: string): Promise<VerifiedOnChainPodCell> => {
    const res = await fetch(`${API_BASE}/api/receipts/verify/${encodeURIComponent(txHash.trim())}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? `Verification failed (${res.status})`);
    return data as VerifiedOnChainPodCell;
  },
  /** Dock device registers only H = SHA256(R). Dock token. */
  dockHash: (id: string, paymentHash: string) =>
    postJson<LoadResponse>(`/api/loads/${id}/dock-hash`, { paymentHash }, { auth: { loadId: id, role: "dock" } }),
  /** Carrier token. The carrier says where it gets paid. */
  confirmCarrierAddress: (id: string, address: string) =>
    postJson<LoadResponse>(`/api/loads/${id}/carrier-address`, { address }, { auth: { loadId: id, role: "carrier" } }),
  /** Carrier token. The carrier contests a rejection while its review window is open. */
  contestRejection: (id: string, note: string) =>
    postJson<LoadResponse>(`/api/loads/${id}/contest`, { note }, { auth: { loadId: id, role: "carrier" } }),
  /** Dock or carrier token. Adds a note and an optional small photo while a rejection is under review. */
  addEvidence: (id: string, role: "dock" | "carrier", note: string, image?: string) =>
    postJson<LoadResponse>(`/api/loads/${id}/evidence`, { note, image }, { auth: { loadId: id, role } }),
  /** Anyone on the load (their token) or the operator (admin key) can read the evidence. */
  listEvidence: async (id: string, as: TokenRole | "operator"): Promise<EvidenceItem[]> => {
    const headers: Record<string, string> = as === "operator" ? adminHeaders() : {};
    if (as !== "operator") {
      const token = getToken(id, as);
      if (token) headers["X-Neto-Token"] = token;
    }
    const res = await fetch(`${API_BASE}/api/loads/${id}/evidence`, { headers });
    if (!res.ok) return [];
    return ((await res.json()) as { items: EvidenceItem[] }).items;
  },
  /** Operator key. Decides a contested rejection. */
  resolveDispute: (id: string, body: { outcome: string; carrierPayCkb?: number; note?: string }) =>
    postJson<LoadResponse>(`/api/loads/${id}/resolve-dispute`, body, { admin: true }),
  /** Owner token. Locks escrow to the hash the dock registered. */
  dispatchLoad: (id: string) =>
    postJson<LoadResponse>(`/api/loads/${id}/dispatch`, {}, { auth: { loadId: id, role: "owner" } }),
  carrierCheck: (id: string, dot: string) =>
    postJson<LoadResponse>(`/api/loads/${id}/carrier-check`, { dot }, { auth: { loadId: id, role: "dock" } }),
  simulateBrokerAttack: (id: string) =>
    postJson<{ rejected: true; error: string; state: SystemSnapshot }>(
      `/api/loads/${id}/attack-broker`
    ),
  arriveAtDock: (id: string) =>
    postJson<LoadResponse>(`/api/loads/${id}/arrive-dock`, undefined, { auth: { loadId: id, role: "dock" } }),
  /** The dock (or the driver who scanned its QR) presents R; Neto's hosted carrier node settles. */
  revealPod: (
    id: string,
    preimage: string,
    inspection?: { sealNumber?: string; reeferTempF?: string; inspectorName?: string; notes?: string }
  ) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/reveal-pod`, {
      preimage,
      ...inspection,
    }),
  /** The carrier already settled on its own node; Neto checks R and records the receipt. */
  settledOwnNode: (id: string, preimage: string) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/settled-own-node`, {
      preimage,
    }),
  /** Owner token. Hand Neto the hash of the deposit transaction so it can verify it on chain. */
  submitFunding: async (id: string, txHash: string): Promise<FundingResult> => {
    const { status, data } = await postRaw(`/api/loads/${id}/funding`, { txHash }, ownerAuth(id));
    if (status === 202) return { pending: true };
    return { pending: false, ...(data as LoadResponse) };
  },
  getAssistantStatus: () => getJson<AssistantStatus>("/api/assistant/status"),
  /** Read-only assistant. Sends at most the last 6 turns. It cannot act on a load. */
  askAssistant: async (message: string, history: AssistantTurn[], loadId?: string): Promise<string> => {
    try {
      const res = await postJson<{ reply: string }>("/api/assistant", {
        message,
        history: history.slice(-6),
        ...(loadId ? { loadId } : {}),
      });
      return res.reply;
    } catch (err) {
      if (err instanceof NetoApiError && err.code === "RATE_LIMITED") {
        throw new NetoApiError(ASSISTANT_RATE_LIMITED, err.status, err.code);
      }
      throw err;
    }
  },
  /** Owner token. Cancels a draft; a funded one is refunded on chain to the address that paid. */
  cancelLoad: (id: string) => postJson<LoadResponse>(`/api/loads/${id}/cancel`, {}, ownerAuth(id)),
  /** Owner token. Tries the on-chain payout to the carrier again after it failed. */
  retryPayout: (id: string) => postJson<LoadResponse>(`/api/loads/${id}/payout-retry`, {}, ownerAuth(id)),
  /** Owner token. Tries the on-chain refund to the shipper again after it failed. */
  retryRefund: (id: string) => postJson<LoadResponse>(`/api/loads/${id}/refund-retry`, {}, ownerAuth(id)),
  rejectLoad: (id: string, rejection?: { reason?: string; inspectorName?: string }) =>
    postJson<LoadResponse>(`/api/loads/${id}/reject-load`, rejection, { auth: { loadId: id, role: "dock" } }),
  rebalanceChannels: () => postJson<{ state: SystemSnapshot }>("/api/channels/rebalance"),
  createLoad: async (payload: {
    reference?: string;
    origin: string;
    destination: string;
    equipment: string;
    shipperName: string;
    brokerName: string;
    carrierName: string;
    /** USDOT of the payee carrier; the server adds it to carrierName. */
    carrierDot?: string;
    dockName: string;
    /** "CKB" when left out. Every amount below is in whole units of it. */
    asset?: Asset;
    carrierNetCkb: number;
    brokerFeeBps: number;
    freeTimeSec?: number;
    detentionRateCkbPerTick?: number;
    /** Where Neto pays the carrier on chain (ckt1...). Required for wallet-funded loads. */
    carrierAddress?: string;
    fundingMode?: FundingMode;
    detentionFreeHours?: number;
    detentionRateCkbPerHour?: number;
  }) => {
    const res = await postJson<LoadResponse & { tokens?: LoadTokens }>("/api/loads", payload);
    if (res.tokens) setTokens(res.load.id, res.tokens);
    return { load: res.load, state: res.state };
  },
};

export function useNetoStream() {
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await netoApi.getState();
      setSnapshot(s);
      setConnected(true);
      setError(null);
    } catch (err) {
      setConnected(false);
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let source: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    // Some tunnels (Cloudflare quick tunnels among them) buffer text/event-stream, so no event ever arrives.
    // The server sends a snapshot as soon as the stream opens: if none arrives in 5 s, poll instead.
    let streamWorks = false;
    const startedAt = Date.now();

    const loadOnce = async () => {
      try {
        const s = await netoApi.getState();
        if (!active) return;
        setSnapshot(s);
        setConnected(true);
        setError(null);
      } catch (err) {
        if (!active) return;
        setConnected(false);
        setError((err as Error).message);
      }
    };

    void loadOnce();

    source = new EventSource(`${API_BASE}/api/stream`);
    source.addEventListener("state", (event) => {
      if (!active) return;
      try {
        const parsed = JSON.parse((event as MessageEvent).data) as SystemSnapshot;
        streamWorks = true;
        setSnapshot(parsed);
        setConnected(true);
        setError(null);
      } catch {
        // ignore malformed chunk
      }
    });
    source.onopen = () => {
      if (!active) return;
      setConnected(true);
      setError(null);
      void loadOnce();
    };
    source.onerror = () => {
      if (!active) return;
      setConnected(false);
    };

    // Poll every 2 s while the stream delivers nothing. This also recovers when the API was still starting.
    pollTimer = setInterval(() => {
      if (!active || streamWorks) return;
      if (Date.now() - startedAt < 5000) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void loadOnce();
    }, 2000);

    return () => {
      active = false;
      if (pollTimer) clearInterval(pollTimer);
      source?.close();
    };
  }, []);

  return { snapshot, setSnapshot, connected, error, refresh };
}

/** Custody check: what Neto owes depositors against what its own nodes hold. Public, read only. */
export async function getCustody(refresh = false): Promise<import("@/types").CustodyReport> {
  const res = await fetch(`${API_BASE}/api/custody${refresh ? "?refresh=1" : ""}`);
  if (!res.ok) throw new Error(`The custody check did not answer (${res.status}).`);
  return (await res.json()) as import("@/types").CustodyReport;
}
