import { ccc } from "@ckb-ccc/core";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ConsigneeVault } from "../domain/consignee-vault.js";
import type { Asset } from "../types.js";

export const PUDGE_RPC_PRIMARY = "https://testnet.ckb.dev/rpc";
export const PUDGE_RPC_FALLBACK = "https://testnet.ckbapp.dev/";
export const PUDGE_EXPLORER_TX = "https://pudge.explorer.nervos.org/transaction";

export interface PodCellPayload {
  proto: "neto-fmcsa-371.3-v1";
  loadId: string;
  corridor: string;
  paymentHash: string;
  preimage: string;
  podHash: string;
  /**
   * What the amounts below are in. Only written for non-CKB loads: a cell with no asset field is CKB.
   * The cell itself always holds plain CKB capacity, whatever the load settled in.
   */
  asset?: Asset;
  sealNumber?: string;
  reeferTempF?: string;
  inspectorName?: string;
  shipperPaidCkb: number;
  brokerFeeCkb: number;
  brokerFeeBps: number;
  carrierNetCkb: number;
  detentionTicks: number;
  detentionTotalCkb: number;
  settledAt: string;
}

export interface MintPodCellResult {
  txHash: string;
  blockHash: string | null;
  explorerUrl: string;
  cellIndex: number;
  dataBytesLength: number;
  txStatus: "pending" | "proposed" | "committed" | "simulated";
  source: "REAL_PUDGE_LIVE" | "SIMULATED_P1_STUB";
  payload: PodCellPayload;
}

export interface VerifiedOnChainPodCell {
  txHash: string;
  txStatus: string;
  blockHash: string | null;
  cellIndex: number;
  capacityCkb: number;
  lockScript: {
    code_hash: string;
    hash_type: string;
    args: string;
  };
  payload: PodCellPayload;
  sha256Valid: boolean;
  recomputedHash: string;
  explorerUrl: string;
  rpcEndpoint: string;
}

export interface PodCellMinter {
  readonly isLive: boolean;
  mintPodReceiptCell(
    payload: Omit<PodCellPayload, "proto" | "podHash">,
    opts?: { carrierAddress?: string | null }
  ): Promise<MintPodCellResult>;
  waitForCommit(txHash: string, timeoutMs?: number): Promise<{ blockHash: string; txStatus: "committed" } | null>;
}

export function computePodBundleHash(
  payload: Omit<PodCellPayload, "proto" | "podHash">
): string {
  const canonical = JSON.stringify({
    // Only non-CKB loads add the asset, so the hash of every CKB receipt stays what it was before nUSD.
    ...(payload.asset && payload.asset !== "CKB" ? { asset: payload.asset } : {}),
    loadId: payload.loadId,
    corridor: payload.corridor,
    paymentHash: payload.paymentHash,
    preimage: payload.preimage,
    sealNumber: payload.sealNumber ?? null,
    reeferTempF: payload.reeferTempF ?? null,
    inspectorName: payload.inspectorName ?? null,
    shipperPaidCkb: payload.shipperPaidCkb,
    brokerFeeCkb: payload.brokerFeeCkb,
    carrierNetCkb: payload.carrierNetCkb,
    detentionTotalCkb: payload.detentionTotalCkb,
    settledAt: payload.settledAt,
  });
  return `0x${crypto.createHash("sha256").update(canonical).digest("hex")}`;
}

function resolveMinterPrivateKey(): string | null {
  if (process.env.CKB_MINTER_PRIVATE_KEY) {
    const clean = process.env.CKB_MINTER_PRIVATE_KEY.trim().replace(/^0x/, "");
    if (/^[0-9a-fA-F]{64}$/.test(clean)) return `0x${clean}`;
  }
  const candidates = [
    path.resolve(process.cwd(), ".neto-nodes/carrier/raw-privkey.hex"),
    path.resolve(process.cwd(), "../.neto-nodes/carrier/raw-privkey.hex"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const clean = fs.readFileSync(p, "utf8").trim().replace(/^0x/, "");
      if (/^[0-9a-fA-F]{64}$/.test(clean)) return `0x${clean}`;
    }
  }
  return null;
}

export async function ckbJsonRpc<T>(method: string, params: unknown[]): Promise<{ result: T; endpoint: string }> {
  let lastErr: Error | null = null;
  for (const endpoint of [PUDGE_RPC_PRIMARY, PUDGE_RPC_FALLBACK]) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { result?: T; error?: { message: string } };
      if (json.error) throw new Error(json.error.message);
      return { result: json.result as T, endpoint };
    } catch (err) {
      lastErr = err as Error;
    }
  }
  throw lastErr ?? new Error(`CKB RPC ${method} failed`);
}

interface CkbGetTransactionResponse {
  tx_status?: {
    status?: string;
    block_hash?: string | null;
  };
  transaction?: {
    outputs: Array<{
      capacity: string;
      lock: { code_hash: string; hash_type: string; args: string };
    }>;
    outputs_data: string[];
  };
}

/**
 * Independently fetches a CKB transaction directly from Pudge Testnet RPC,
 * decodes outputs_data[0] as a Neto FMCSA 49 CFR 371.3 POD Receipt Cell,
 * and cryptographically verifies SHA256(preimage) == paymentHash.
 */
export async function verifyPodCellOnChain(txHash: string): Promise<VerifiedOnChainPodCell> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new Error("Invalid CKB transaction hash (expected 0x-prefixed 64 hex chars)");
  }

  const { result: txResp, endpoint } = await ckbJsonRpc<CkbGetTransactionResponse | null>(
    "get_transaction",
    [txHash]
  );
  if (!txResp || !txResp.transaction) {
    throw new Error(`Transaction ${txHash} not found on CKB Pudge Testnet`);
  }

  const output0 = txResp.transaction.outputs?.[0];
  const rawDataHex = txResp.transaction.outputs_data?.[0];
  if (!output0 || !rawDataHex || rawDataHex === "0x") {
    throw new Error(`Transaction ${txHash} has no POD receipt data in output cell 0`);
  }

  const decodedUtf8 = Buffer.from(rawDataHex.replace(/^0x/, ""), "hex").toString("utf8");
  let payload: PodCellPayload;
  try {
    payload = JSON.parse(decodedUtf8) as PodCellPayload;
  } catch {
    throw new Error(`Output cell 0 data is not valid JSON (${decodedUtf8.slice(0, 60)})`);
  }

  if (!payload.paymentHash || !payload.preimage) {
    throw new Error("Decoded cell JSON is missing required paymentHash or preimage fields");
  }
  payload.asset ??= "CKB";

  const recomputedHash = ConsigneeVault.sha256Hex(payload.preimage);
  const sha256Valid = recomputedHash.toLowerCase() === payload.paymentHash.toLowerCase();

  return {
    txHash,
    txStatus: txResp.tx_status?.status ?? "unknown",
    blockHash: txResp.tx_status?.block_hash ?? null,
    cellIndex: 0,
    capacityCkb: Number(BigInt(output0.capacity)) / 1e8,
    lockScript: output0.lock,
    payload,
    sha256Valid,
    recomputedHash,
    explorerUrl: `${PUDGE_EXPLORER_TX}/${txHash}`,
    rpcEndpoint: endpoint,
  };
}

export class LiveCkbPodCellMinter implements PodCellMinter {
  readonly isLive = true;
  private privKey: string;

  constructor(privKey: string) {
    this.privKey = privKey;
  }

  /**
   * Receipts are paid for by one minter key. A second tx built while the first is still pending
   * would pick the same input cells and be rejected (RBF), so mints run one at a time and each
   * waits for the previous receipt to confirm before choosing inputs.
   */
  private mintQueue: Promise<unknown> = Promise.resolve();
  private lastMintTx: string | null = null;

  mintPodReceiptCell(
    input: Omit<PodCellPayload, "proto" | "podHash">,
    opts?: { carrierAddress?: string | null }
  ): Promise<MintPodCellResult> {
    const run = this.mintQueue.then(async () => {
      if (this.lastMintTx) {
        const prev = this.lastMintTx;
        const client = new ccc.ClientPublicTestnet();
        await client.waitTransaction(prev, 0, 90_000).catch(() => null);
      }
      const result = await this.mintOnce(input, opts);
      this.lastMintTx = result.txHash;
      return result;
    });
    this.mintQueue = run.catch(() => null);
    return run;
  }

  private async mintOnce(
    input: Omit<PodCellPayload, "proto" | "podHash">,
    opts?: { carrierAddress?: string | null }
  ): Promise<MintPodCellResult> {
    const payload: PodCellPayload = {
      proto: "neto-fmcsa-371.3-v1",
      ...input,
      podHash: computePodBundleHash(input),
    };

    const client = new ccc.ClientPublicTestnet();
    const signer = new ccc.SignerCkbPrivateKey(client, this.privKey);
    // Receipt output goes to the carrier's own wallet when given; inputs and fee still come from
    // the minter key. The lock is readable on-chain from output 0, so it is not duplicated in the payload.
    const carrierLock = opts?.carrierAddress
      ? (await ccc.Address.fromString(opts.carrierAddress, client)).script
      : (await signer.getRecommendedAddressObj()).script;

    const dataBytes = ccc.bytesFrom(JSON.stringify(payload), "utf8");
    const tx = ccc.Transaction.from({
      outputs: [{ lock: carrierLock }],
      outputsData: [dataBytes],
    });

    await tx.completeInputsByCapacity(signer);
    await tx.completeFeeBy(signer, 1500);

    const txHash = await signer.sendTransaction(tx);

    return {
      txHash,
      blockHash: null,
      explorerUrl: `${PUDGE_EXPLORER_TX}/${txHash}`,
      cellIndex: 0,
      dataBytesLength: dataBytes.length,
      txStatus: "pending",
      source: "REAL_PUDGE_LIVE",
      payload,
    };
  }

  async waitForCommit(
    txHash: string,
    timeoutMs = 120_000
  ): Promise<{ blockHash: string; txStatus: "committed" } | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const { result } = await ckbJsonRpc<CkbGetTransactionResponse | null>("get_transaction", [
          txHash,
        ]);
        if (result?.tx_status?.status === "committed" && result.tx_status.block_hash) {
          return {
            blockHash: result.tx_status.block_hash,
            txStatus: "committed",
          };
        }
      } catch {
        // retry until deadline
      }
      await new Promise((r) => setTimeout(r, 4000));
    }
    return null;
  }
}

export class SimulatedCkbPodCellMinter implements PodCellMinter {
  readonly isLive = false;

  async mintPodReceiptCell(
    input: Omit<PodCellPayload, "proto" | "podHash">
  ): Promise<MintPodCellResult> {
    const payload: PodCellPayload = {
      proto: "neto-fmcsa-371.3-v1",
      ...input,
      podHash: computePodBundleHash(input),
    };
    const dataBytes = Buffer.from(JSON.stringify(payload), "utf8");
    const txHash = `0x${crypto.createHash("sha256").update(`${input.loadId}:${input.preimage}`).digest("hex")}`;

    return {
      txHash,
      blockHash: null,
      explorerUrl: `${PUDGE_EXPLORER_TX}/${txHash}`,
      cellIndex: 0,
      dataBytesLength: dataBytes.length,
      txStatus: "simulated",
      source: "SIMULATED_P1_STUB",
      payload,
    };
  }

  async waitForCommit(): Promise<null> {
    return null;
  }
}

export function createPodCellMinter(): PodCellMinter {
  if (process.env.NETO_MODE === "sandbox" || process.env.NETO_CKB_MINT === "off") {
    return new SimulatedCkbPodCellMinter();
  }
  const privKey = resolveMinterPrivateKey();
  if (privKey) {
    return new LiveCkbPodCellMinter(privKey);
  }
  return new SimulatedCkbPodCellMinter();
}
