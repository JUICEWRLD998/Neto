import { ccc } from "@ckb-ccc/core";
import fs from "node:fs";
import path from "node:path";
import { PUDGE_RPC_FALLBACK, PUDGE_RPC_PRIMARY } from "./pod-cell.js";

export interface WalletTreasuryInfo {
  role: "shipper" | "broker" | "carrier";
  name: string;
  address: string;
  onChainCkb: number;
  /** Exact balance in shannons as a decimal string; onChainCkb is rounded to 2 decimals. */
  onChainShannons: string;
  explorerUrl: string;
}

export interface ChainTreasurySnapshot {
  tipBlockNumber: number | null;
  rpcEndpoint: string;
  wallets: WalletTreasuryInfo[];
  fetchedAt: string;
}

export interface SavedWalletEntry {
  id: "shipper" | "broker" | "carrier";
  name: string;
  address: string;
  lockScript: {
    codeHash: string;
    hashType: "type" | "data" | "data1" | "data2";
    args: string;
  };
}

export function loadLocalWallets(): SavedWalletEntry[] {
  for (const p of [
    path.resolve(process.cwd(), ".neto-nodes/wallets.json"),
    path.resolve(process.cwd(), "../.neto-nodes/wallets.json"),
  ]) {
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, "utf8")) as SavedWalletEntry[];
      } catch {
        return [];
      }
    }
  }
  return [];
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

async function fetchTipBlockNumber(): Promise<{ tip: number | null; endpoint: string }> {
  for (const endpoint of [PUDGE_RPC_PRIMARY, PUDGE_RPC_FALLBACK]) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "get_tip_block_number",
          params: [],
        }),
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { result?: string };
      if (json.result) {
        return { tip: Number(BigInt(json.result)), endpoint };
      }
    } catch {
      // try fallback
    }
  }
  return { tip: null, endpoint: PUDGE_RPC_PRIMARY };
}

let cachedSnapshot: { data: ChainTreasurySnapshot; expiresAt: number } | null = null;

export async function fetchChainTreasury(force = false): Promise<ChainTreasurySnapshot> {
  if (!force && cachedSnapshot && Date.now() < cachedSnapshot.expiresAt) {
    return cachedSnapshot.data;
  }

  try {
    const [{ tip, endpoint }, savedWallets] = await Promise.all([
      fetchTipBlockNumber(),
      Promise.resolve(loadLocalWallets()),
    ]);

    const wallets: WalletTreasuryInfo[] = [];

    if (savedWallets.length > 0) {
      let client: ccc.ClientPublicTestnet | null = null;
      try {
        client = new ccc.ClientPublicTestnet();
      } catch {
        client = null;
      }

      const balances = await Promise.all(
        savedWallets.map(async (w) => {
          if (!client) return 0n;
          try {
            const bal = await withTimeout(
              client.getBalance([
                ccc.Script.from({
                  codeHash: w.lockScript.codeHash,
                  hashType: w.lockScript.hashType,
                  args: w.lockScript.args,
                }),
              ]),
              7000,
              0n
            );
            return bal;
          } catch {
            return 0n;
          }
        })
      );

      savedWallets.forEach((w, idx) => {
        wallets.push({
          role: w.id,
          name: `${w.id.charAt(0).toUpperCase()}${w.id.slice(1)} node wallet`,
          address: w.address,
          onChainCkb: Number((Number(balances[idx]) / 1e8).toFixed(2)),
          onChainShannons: balances[idx].toString(),
          explorerUrl: `https://pudge.explorer.nervos.org/address/${w.address}`,
        });
      });
    }

    const data: ChainTreasurySnapshot = {
      tipBlockNumber: tip,
      rpcEndpoint: endpoint,
      wallets,
      fetchedAt: new Date().toISOString(),
    };

    cachedSnapshot = {
      data,
      expiresAt: Date.now() + 20_000,
    };
    return data;
  } catch {
    if (cachedSnapshot) return cachedSnapshot.data;
    return {
      tipBlockNumber: null,
      rpcEndpoint: PUDGE_RPC_PRIMARY,
      wallets: [],
      fetchedAt: new Date().toISOString(),
    };
  }
}
