import { useEffect, useState } from "react";
import type { LoadRecord, SystemSnapshot, TreasuryResponse, VerifiedOnChainPodCell } from "@/types";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : "{}",
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const netoApi = {
  getState: async (): Promise<SystemSnapshot> => {
    const res = await fetch(`${API_BASE}/api/state`);
    if (!res.ok) throw new Error(`Failed to fetch state (${res.status})`);
    return (await res.json()) as SystemSnapshot;
  },
  getTreasury: async (refresh = false): Promise<TreasuryResponse> => {
    const res = await fetch(`${API_BASE}/api/treasury${refresh ? "?refresh=1" : ""}`);
    if (!res.ok) throw new Error(`Failed to fetch treasury (${res.status})`);
    return (await res.json()) as TreasuryResponse;
  },
  verifyPodCell: async (txHash: string): Promise<VerifiedOnChainPodCell> => {
    const res = await fetch(`${API_BASE}/api/receipts/verify/${encodeURIComponent(txHash.trim())}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? `Verification failed (${res.status})`);
    return data as VerifiedOnChainPodCell;
  },
  dispatchLoad: (id: string) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/dispatch`),
  simulateBrokerAttack: (id: string) =>
    postJson<{ rejected: true; error: string; state: SystemSnapshot }>(
      `/api/loads/${id}/attack-broker`
    ),
  arriveAtDock: (id: string) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/arrive-dock`),
  revealPod: (
    id: string,
    inspection?: { sealNumber?: string; reeferTempF?: string; inspectorName?: string; notes?: string }
  ) =>
    postJson<{ load: LoadRecord; state: SystemSnapshot }>(`/api/loads/${id}/reveal-pod`, inspection),
  releaseKeyOnly: (id: string) =>
    postJson<{
      handoff: {
        loadId: string;
        paymentHash: string;
        preimage: string;
        carrierNetCkb: number;
        cliCommand: string;
      };
      state: SystemSnapshot;
    }>(`/api/loads/${id}/release-key-only`),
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
    shipperName?: string;
    brokerName?: string;
    carrierName?: string;
    dockName?: string;
    carrierNetCkb: number;
    brokerFeeBps: number;
    freeTimeSec?: number;
    detentionRateCkbPerTick?: number;
    dispatchImmediately?: boolean;
  }) => postJson<{ load: LoadRecord; state: SystemSnapshot }>("/api/loads", payload),
};

export function useNetoStream() {
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let source: EventSource | null = null;

    netoApi
      .getState()
      .then((s) => {
        if (active) {
          setSnapshot(s);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError((err as Error).message);
      });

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
      if (active) setConnected(true);
    };
    source.onerror = () => {
      if (active) setConnected(false);
    };

    return () => {
      active = false;
      source?.close();
    };
  }, []);

  return { snapshot, setSnapshot, connected, error };
}
