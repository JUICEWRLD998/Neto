import { useCallback, useEffect, useState } from "react";
import type {
  FmcsaRecord,
  LoadRecord,
  PassportData,
  SystemSnapshot,
  TreasuryResponse,
  VerifiedOnChainPodCell,
  WebhookRecord,
} from "@/types";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
    throw new Error(
      typeof data.error === "string"
        ? data.error
        : `API request failed (${res.status}) — verify the Neto server is running on port 4000`
    );
  }
  return data as T;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`);
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `Request failed (${res.status})`);
  return data as T;
}

export const netoApi = {
  getFmcsa: (dot: string) => getJson<FmcsaRecord>(`/api/fmcsa/${encodeURIComponent(dot.trim())}`),
  getPassport: (dot: string) => getJson<PassportData>(`/api/passport/${encodeURIComponent(dot.trim())}`),
  listWebhooks: async () => (await getJson<{ webhooks: WebhookRecord[] }>("/api/webhooks")).webhooks,
  createWebhook: (url: string) => postJson<WebhookRecord>("/api/webhooks", { url }),
  deleteWebhook: async (id: string) => {
    const res = await fetch(`${API_BASE}/api/webhooks/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) throw new Error(`Could not delete webhook (${res.status})`);
  },
  testWebhook: (id: string) => postJson<WebhookRecord>(`/api/webhooks/${encodeURIComponent(id)}/test`),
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
  /** paymentHash is H = SHA256(R) from the dock's device. The server never receives R here. */
  dispatchLoad: (id: string, paymentHash: string) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/dispatch`, {
      paymentHash,
    }),
  carrierCheck: (id: string, dot: string) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/carrier-check`, { dot }),
  simulateBrokerAttack: (id: string) =>
    postJson<{ rejected: true; error: string; state: SystemSnapshot }>(
      `/api/loads/${id}/attack-broker`
    ),
  arriveAtDock: (id: string) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/arrive-dock`),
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
  rejectLoad: (id: string, rejection?: { reason?: string; inspectorName?: string }) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/reject-load`, rejection),
  resetLoad: (id: string) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/reset`),
  rebalanceChannels: () => postJson<{ state: SystemSnapshot }>("/api/channels/rebalance"),
  createLoad: (payload: {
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
    carrierNetCkb: number;
    brokerFeeBps: number;
    freeTimeSec?: number;
    detentionRateCkbPerTick?: number;
    dispatchImmediately?: boolean;
    paymentHash?: string;
    carrierAddress?: string;
    detentionFreeHours?: number;
    detentionRateCkbPerHour?: number;
  }) => postJson<{ load: LoadRecord; state: SystemSnapshot }>("/api/loads", payload),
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

    // Auto-recover every 4s if initial connection failed while backend was starting
    pollTimer = setInterval(() => {
      if (!active) return;
      setSnapshot((cur) => {
        if (!cur) void loadOnce();
        return cur;
      });
    }, 4000);

    return () => {
      active = false;
      if (pollTimer) clearInterval(pollTimer);
      source?.close();
    };
  }, []);

  return { snapshot, setSnapshot, connected, error, refresh };
}
