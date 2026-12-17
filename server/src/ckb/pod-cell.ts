import { ccc } from "@ckb-ccc/core";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ASSET_UNITS, fromRaw, toRaw } from "../assets.js";
import { ConsigneeVault } from "../domain/consignee-vault.js";
import type { Asset } from "../types.js";

export const PUDGE_RPC_PRIMARY = "https://testnet.ckb.dev/rpc";
export const PUDGE_RPC_FALLBACK = "https://testnet.ckbapp.dev/";
export const PUDGE_EXPLORER_TX = "https://pudge.explorer.nervos.org/transaction";

export const POD_PROTO_V1 = "neto-fmcsa-371.3-v1";
export const POD_PROTO_V2 = "neto-fmcsa-371.3-v2";

/** What the engine hands to the minter: the full settlement record, including the inspection text. */
export interface PodCellInput {
  loadId: string;
  corridor: string;
  paymentHash: string;
  preimage: string;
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

/**
 * A receipt as read back from a cell, or as returned by a mint.
 * The compact version 2 cell carries no corridor, seal number, temperature, inspector or tick count:
 * those come back as null ("Not on chain"). The podHash still commits to them.
 */
export interface PodCellPayload {
  proto: typeof POD_PROTO_V1 | typeof POD_PROTO_V2;
  loadId: string;
  corridor: string | null;
  paymentHash: string;
  preimage: string;
  podHash: string;
  /** A cell with no asset field is CKB. */
  asset?: Asset;
  sealNumber?: string | null;
  reeferTempF?: string | null;
  inspectorName?: string | null;
  shipperPaidCkb: number;
  brokerFeeCkb: number;
  brokerFeeBps: number;
  carrierNetCkb: number;
  detentionTicks: number | null;
  detentionTotalCkb: number;
  settledAt: string;
}

/** What a mint returns: the full in-memory record (corridor included), even though the cell stores less. */
export type MintedPodPayload = Omit<PodCellPayload, "corridor"> & { corridor: string };

export interface MintPodCellResult {
  txHash: string;
  blockHash: string | null;
  explorerUrl: string;
  cellIndex: number;
  dataBytesLength: number;
  txStatus: "pending" | "proposed" | "committed" | "simulated";
  source: "REAL_PUDGE_LIVE" | "SIMULATED_P1_STUB";
  payload: MintedPodPayload;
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
    payload: PodCellInput,
    opts?: { carrierAddress?: string | null }
  ): Promise<MintPodCellResult>;
  waitForCommit(txHash: string, timeoutMs?: number): Promise<{ blockHash: string; txStatus: "committed" } | null>;
}

export function computePodBundleHash(payload: PodCellInput): string {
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

// ---------------------------------------------------------------------------------------------
// Receipt cell data, version 2 (compact, binary). All integers are big-endian.
//
//   offset  size  field
//   0       1     version, always 0x02 (an old JSON receipt starts with "{" = 0x7b)
//   1       1     asset: 0 = CKB, 1 = nUSD
//   2       1     n = byte length of the load id (UTF-8)
//   3       n     load id
//   3+n     32    podHash   SHA256 over the full record (seal, temperature, inspector included)
//   35+n    32    H         the payment hash
//   67+n    32    R         the preimage; anyone checks SHA256(R) = H
//   99+n    8     carrier net, in the asset's smallest unit (shannons, or nUSD * 10^6)
//   107+n   8     broker fee, same unit
//   115+n   8     detention total, same unit
//   123+n   4     settled at, unix seconds
//
// Total 127 + n bytes (134 for a load id like "NT-3592").
// ---------------------------------------------------------------------------------------------

export const POD_V2_VERSION = 2;
const POD_V2_FIXED_BYTES = 127;
const ASSET_CODES: Asset[] = ["CKB", "nUSD"];
const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const U64_MAX = (1n << 64n) - 1n;
const SHANNONS_PER_CKB = 100_000_000n;

function hex32Bytes(label: string, value: string): Buffer {
  if (!HEX32.test(value)) throw new Error(`${label} must be 0x-prefixed 32 byte hex to fit the compact receipt`);
  return Buffer.from(value.slice(2), "hex");
}

function rawAmount(label: string, asset: Asset, amount: number): bigint {
  if (!Number.isFinite(amount) || amount < 0) throw new Error(`${label} must be a non-negative number`);
  const raw = toRaw(asset, amount);
  if (raw > U64_MAX) throw new Error(`${label} is too large for the compact receipt`);
  return raw;
}

/** Encodes the compact version 2 cell data. Throws when the load cannot be represented. */
export function encodePodCellDataV2(input: PodCellInput & { podHash: string }): Buffer {
  const asset: Asset = input.asset ?? "CKB";
  const assetCode = ASSET_CODES.indexOf(asset);
  if (assetCode < 0) throw new Error(`Unknown asset ${String(asset)}`);
  const id = Buffer.from(input.loadId, "utf8");
  if (id.length < 1 || id.length > 255) throw new Error("loadId must be 1 to 255 bytes");
  const settledMs = Date.parse(input.settledAt);
  if (!Number.isFinite(settledMs)) throw new Error("settledAt is not a valid date");
  const settledSec = Math.floor(settledMs / 1000);
  if (settledSec < 0 || settledSec > 0xffffffff) throw new Error("settledAt is outside the supported range");

  const buf = Buffer.alloc(POD_V2_FIXED_BYTES + id.length);
  let o = 0;
  buf[o++] = POD_V2_VERSION;
  buf[o++] = assetCode;
  buf[o++] = id.length;
  o += id.copy(buf, o);
  o += hex32Bytes("podHash", input.podHash).copy(buf, o);
  o += hex32Bytes("paymentHash", input.paymentHash).copy(buf, o);
  o += hex32Bytes("preimage", input.preimage).copy(buf, o);
  buf.writeBigUInt64BE(rawAmount("carrierNet", asset, input.carrierNetCkb), o);
  o += 8;
  buf.writeBigUInt64BE(rawAmount("brokerFee", asset, input.brokerFeeCkb), o);
  o += 8;
  buf.writeBigUInt64BE(rawAmount("detentionTotal", asset, input.detentionTotalCkb), o);
  o += 8;
  buf.writeUInt32BE(settledSec, o);
  return buf;
}

function decodePodCellDataV2(buf: Buffer): PodCellPayload {
  if (buf.length < POD_V2_FIXED_BYTES + 1) throw new Error("Version 2 receipt data is too short");
  const asset = ASSET_CODES[buf[1]];
  if (!asset) throw new Error(`Version 2 receipt has unknown asset code ${buf[1]}`);
  const n = buf[2];
  if (buf.length !== POD_V2_FIXED_BYTES + n) {
    throw new Error(`Version 2 receipt data has ${buf.length} bytes, expected ${POD_V2_FIXED_BYTES + n}`);
  }
  let o = 3;
  const loadId = buf.subarray(o, o + n).toString("utf8");
  o += n;
  const hex = (len: number) => {
    const v = `0x${buf.subarray(o, o + len).toString("hex")}`;
    o += len;
    return v;
  };
  const podHash = hex(32);
  const paymentHash = hex(32);
  const preimage = hex(32);
  const net = buf.readBigUInt64BE(o);
  const fee = buf.readBigUInt64BE(o + 8);
  const detention = buf.readBigUInt64BE(o + 16);
  const settledSec = buf.readUInt32BE(o + 24);
  const full = ASSET_UNITS[asset].decimals;
  return {
    proto: POD_PROTO_V2,
    loadId,
    corridor: null,
    paymentHash,
    preimage,
    podHash,
    asset,
    sealNumber: null,
    reeferTempF: null,
    inspectorName: null,
    shipperPaidCkb: fromRaw(asset, net + fee, full),
    brokerFeeCkb: fromRaw(asset, fee, full),
    // The fee rate is the fee over the net, so it is exact whenever the engine's own rounding was.
    brokerFeeBps: net > 0n ? Number(((Number(fee) / Number(net)) * 10000).toFixed(2)) : 0,
    carrierNetCkb: fromRaw(asset, net, full),
    detentionTicks: null,
    detentionTotalCkb: fromRaw(asset, detention, full),
    settledAt: new Date(settledSec * 1000).toISOString(),
  };
}

/**
 * Reads the data of a receipt cell in either format: the compact version 2 binary, or the older
 * 583 byte JSON (with or without the asset field). Does not check SHA256(R) = H; the caller does.
 */
export function decodePodCellData(data: Uint8Array | string): PodCellPayload {
  const buf = typeof data === "string" ? Buffer.from(data.replace(/^0x/, ""), "hex") : Buffer.from(data);
  if (buf.length === 0) throw new Error("Receipt cell data is empty");
  if (buf[0] === POD_V2_VERSION) return decodePodCellDataV2(buf);
  const text = buf.toString("utf8");
  let parsed: PodCellPayload;
  try {
    parsed = JSON.parse(text) as PodCellPayload;
  } catch {
    throw new Error(`Output cell 0 data is neither a version 2 receipt nor valid JSON (${text.slice(0, 60)})`);
  }
  if (!parsed || typeof parsed !== "object" || !parsed.paymentHash || !parsed.preimage) {
    throw new Error("Decoded cell JSON is missing required paymentHash or preimage fields");
  }
  parsed.asset ??= "CKB";
  return parsed;
}

/**
 * Smallest capacity a cell can have: 8 bytes of capacity field, the lock (32 code hash + 1 hash type +
 * args), no type script, plus the data. One byte costs one CKB. Same rule ccc applies when capacity is 0.
 */
export function podCellCapacityShannons(lock: { args: string }, dataLength: number): bigint {
  const argsBytes = Buffer.from(lock.args.replace(/^0x/, ""), "hex").length;
  return BigInt(8 + 33 + argsBytes + dataLength) * SHANNONS_PER_CKB;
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

  const payload = decodePodCellData(rawDataHex);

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
    input: PodCellInput,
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
    input: PodCellInput,
    opts?: { carrierAddress?: string | null }
  ): Promise<MintPodCellResult> {
    const podHash = computePodBundleHash(input);
    const payload: MintedPodPayload = { ...input, proto: POD_PROTO_V2, podHash };
    const dataBytes = encodePodCellDataV2({ ...input, podHash });

    const client = new ccc.ClientPublicTestnet();
    const signer = new ccc.SignerCkbPrivateKey(client, this.privKey);
    // Receipt output goes to the carrier's own wallet when given; inputs and fee still come from
    // the minter key. The lock is readable on-chain from output 0, so it is not duplicated in the payload.
    const carrierLock = opts?.carrierAddress
      ? (await ccc.Address.fromString(opts.carrierAddress, client)).script
      : (await signer.getRecommendedAddressObj()).script;

    const tx = ccc.Transaction.from({
      outputs: [{ lock: carrierLock, capacity: podCellCapacityShannons(carrierLock, dataBytes.length) }],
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
    input: PodCellInput
  ): Promise<MintPodCellResult> {
    const podHash = computePodBundleHash(input);
    const payload: MintedPodPayload = { ...input, proto: POD_PROTO_V2, podHash };
    const dataBytes = encodePodCellDataV2({ ...input, podHash });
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
