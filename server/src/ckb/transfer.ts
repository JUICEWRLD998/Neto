import { ccc } from "@ckb-ccc/core";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DepositInfo } from "../types.js";
import { ckbJsonRpc, PUDGE_EXPLORER_TX } from "./pod-cell.js";
import { loadLocalWallets } from "./treasury.js";

/** The two node wallets Neto moves money from: refunds leave the shipper's, payouts the carrier's. */
export type WalletRole = "shipper" | "carrier";

/** A CKB fee reserve kept out of every refund (flat, see CONTRACT2). */
export const FEE_RESERVE_SHANNONS = 100_000n;
const SHANNONS_PER_CKB = 100_000_000n;
/** Smallest carrier pay for a wallet-funded load (a plain cell needs at least 61 CKB). */
export const MIN_WALLET_CARRIER_NET_CKB = 100;

export const explorerTxUrl = (txHash: string) => `${PUDGE_EXPLORER_TX}/${txHash}`;

/** Exact decimal CKB string for a shannon amount: "108.5". */
export const shannonsToCkbString = (shannons: bigint) => ccc.fixedPointToString(shannons);
export const ckbStringToShannons = (ckb: string) => ccc.fixedPointFrom(ckb);

/** What the chain says about a deposit transaction. One look, no waiting. */
export interface ObservedDeposit {
  /** "unknown": the node has not seen it (yet). */
  status: "unknown" | "pending" | "committed" | "rejected";
  /** Capacity of each output locked to the deposit address, in shannons. Only read once committed. */
  depositOutputs: bigint[];
  /** True when an input belonged to the deposit wallet, i.e. this is Neto's own transaction, not a payment into it. */
  spendsFromDeposit: boolean;
  /** Address that owned the first input, the one a refund goes back to. Null when it cannot be derived. */
  funderAddress: string | null;
}

/** Everything the coordinator needs from CKB. A live implementation and a sandbox one stand behind it. */
export interface CkbChain {
  readonly live: boolean;
  deposit(): DepositInfo | null;
  fetchDeposit(txHash: string): Promise<ObservedDeposit>;
  /** Broadcasts and returns at once; it does not wait for a block. `amountCkb` is an exact decimal string. */
  sendCkb(from: WalletRole, toAddress: string, amountCkb: string): Promise<{ txHash: string }>;
  /** True once the transaction is in a block, false if it was not seen within the timeout. */
  waitForCommit(txHash: string, timeoutMs?: number): Promise<boolean>;
}

/** Smallest deposit Neto can ever ask for: the smallest allowed carrier pay at the smallest broker fee (1%), rounded up, plus 1 CKB. */
export const MIN_DEPOSIT_CKB = Math.ceil(MIN_WALLET_CARRIER_NET_CKB * 1.01) + 1;

// ---------------------------------------------------------------- live chain

interface RpcLock {
  code_hash: string;
  hash_type: string;
  args: string;
}
interface RpcTx {
  transaction?: {
    inputs: Array<{ previous_output: { tx_hash: string; index: string } }>;
    outputs: Array<{ capacity: string; lock: RpcLock }>;
  } | null;
  tx_status?: { status?: string };
}

const sameLock = (a: RpcLock, b: RpcLock) =>
  a.code_hash.toLowerCase() === b.code_hash.toLowerCase() &&
  a.hash_type === b.hash_type &&
  a.args.toLowerCase() === b.args.toLowerCase();

/** Key files sit next to wallets.json, found the same way the receipt minter finds its key. The key is never logged or returned. */
function readWalletKey(role: WalletRole): string {
  for (const p of [
    path.resolve(process.cwd(), `.neto-nodes/${role}/raw-privkey.hex`),
    path.resolve(process.cwd(), `../.neto-nodes/${role}/raw-privkey.hex`),
  ]) {
    if (!fs.existsSync(p)) continue;
    const clean = fs.readFileSync(p, "utf8").trim().replace(/^0x/, "");
    if (/^[0-9a-fA-F]{64}$/.test(clean)) return `0x${clean}`;
    throw new Error(`The ${role} wallet key file is not a 32-byte hex key`);
  }
  throw new Error(`No wallet key file for the ${role} node`);
}

export class LiveCkbChain implements CkbChain {
  readonly live = true;
  private client = new ccc.ClientPublicTestnet();
  private cachedDeposit: DepositInfo | null = null;

  /**
   * Transfers from one wallet run one at a time, each after the previous one is in a block.
   * A second transaction built while the first is pending would pick the same input cells and be rejected.
   */
  private queues = new Map<WalletRole, Promise<unknown>>();
  private lastTx = new Map<WalletRole, string>();

  deposit(): DepositInfo | null {
    if (this.cachedDeposit) return this.cachedDeposit;
    const shipper = loadLocalWallets().find((w) => w.id === "shipper");
    if (!shipper) return null;
    this.cachedDeposit = { address: shipper.address, minCkb: MIN_DEPOSIT_CKB, network: "pudge-testnet" };
    return this.cachedDeposit;
  }

  private depositLock(): RpcLock | null {
    const w = loadLocalWallets().find((x) => x.id === "shipper");
    return w ? { code_hash: w.lockScript.codeHash, hash_type: w.lockScript.hashType, args: w.lockScript.args } : null;
  }

  private async getTx(txHash: string): Promise<RpcTx | null> {
    const { result } = await ckbJsonRpc<RpcTx | null>("get_transaction", [txHash]);
    return result ?? null;
  }

  async fetchDeposit(txHash: string): Promise<ObservedDeposit> {
    const empty = { depositOutputs: [] as bigint[], spendsFromDeposit: false, funderAddress: null };
    const lock = this.depositLock();
    if (!lock) throw new Error("This server has no deposit wallet");
    const res = await this.getTx(txHash);
    const status = res?.tx_status?.status;
    if (!res || !res.transaction || status === "unknown") return { status: "unknown", ...empty };
    if (status === "rejected") return { status: "rejected", ...empty };
    if (status !== "committed") return { status: "pending", ...empty };

    const depositOutputs = res.transaction.outputs
      .filter((out) => sameLock(out.lock, lock))
      .map((out) => BigInt(out.capacity));

    // Look at every input's owner. A transaction that spends the deposit wallet's own cells is Neto's
    // (a payout, a refund, a channel change), so its change output must not count as someone's deposit.
    const prevHashes = [...new Set(res.transaction.inputs.map((i) => i.previous_output.tx_hash))];
    const prevTxs = new Map<string, RpcTx | null>();
    await Promise.all(prevHashes.map(async (h) => prevTxs.set(h, await this.getTx(h))));
    const lockOfInput = (i: number): RpcLock | null => {
      const prev = res.transaction!.inputs[i].previous_output;
      const out = prevTxs.get(prev.tx_hash)?.transaction?.outputs[Number(BigInt(prev.index))];
      return out?.lock ?? null;
    };
    const spendsFromDeposit = res.transaction.inputs.some((_, i) => {
      const l = lockOfInput(i);
      return l !== null && sameLock(l, lock);
    });

    const first = lockOfInput(0);
    const funderAddress = first
      ? ccc.Address.fromScript(
          ccc.Script.from({ codeHash: first.code_hash, hashType: first.hash_type as ccc.HashTypeLike, args: first.args }),
          this.client
        ).toString()
      : null;
    return { status: "committed", depositOutputs, spendsFromDeposit, funderAddress };
  }

  sendCkb(from: WalletRole, toAddress: string, amountCkb: string): Promise<{ txHash: string }> {
    const run = (this.queues.get(from) ?? Promise.resolve()).then(async () => {
      const prev = this.lastTx.get(from);
      if (prev) await this.client.waitTransaction(prev, 0, 90_000).catch(() => null);
      const txHash = await this.sendOnce(from, toAddress, amountCkb);
      this.lastTx.set(from, txHash);
      return { txHash };
    });
    this.queues.set(from, run.catch(() => null));
    return run;
  }

  private async sendOnce(from: WalletRole, toAddress: string, amountCkb: string): Promise<string> {
    const signer = new ccc.SignerCkbPrivateKey(this.client, readWalletKey(from));
    const to = await ccc.Address.fromString(toAddress, this.client);
    const amount = ccc.fixedPointFrom(amountCkb);

    const tx = ccc.Transaction.from({ outputs: [{ lock: to.script, capacity: amount }], outputsData: ["0x"] });
    const minCapacity = ccc.fixedPointFrom(tx.outputs[0].occupiedSize);
    if (amount < minCapacity) {
      throw new Error(
        `${amountCkb} CKB is below the ${ccc.fixedPointToString(minCapacity)} CKB a cell for this address needs, so it cannot be sent`
      );
    }
    const balance = await signer.getBalance();
    if (balance < amount + FEE_RESERVE_SHANNONS) {
      throw new Error(
        `The ${from} wallet holds ${ccc.fixedPointToString(balance)} CKB on chain, which is not enough to send ${amountCkb} CKB`
      );
    }
    await tx.completeInputsByCapacity(signer);
    await tx.completeFeeBy(signer, 1500);
    return signer.sendTransaction(tx);
  }

  async waitForCommit(txHash: string, timeoutMs = 120_000): Promise<boolean> {
    const done = await this.client.waitTransaction(txHash, 0, timeoutMs).catch(() => null);
    return done?.status === "committed";
  }
}

// ------------------------------------------------------------- sandbox chain

export interface SandboxTransfer {
  from: WalletRole;
  to: string;
  amountCkb: string;
  txHash: string;
}

/**
 * No chain at all, for unit tests and the sandbox gateway. Deposits are seeded by hand, and transfers
 * only record what would have been sent. Its hashes start with 0xdeadbeef, so nobody mistakes them for a real transaction.
 */
export class SandboxCkbChain implements CkbChain {
  readonly live = false;
  readonly sent: SandboxTransfer[] = [];
  private seeded = new Map<string, ObservedDeposit>();
  private failures: string[] = [];

  /** `deposit: null` (the default) means wallet funding is unavailable, like a server with no wallet file. */
  constructor(private depositInfo: DepositInfo | null = null) {}

  deposit(): DepositInfo | null {
    return this.depositInfo;
  }

  /** Tell the chain what a deposit hash looks like. Unseeded hashes are "unknown". */
  seedDeposit(txHash: string, observed: Partial<ObservedDeposit> & { ckb?: string }) {
    this.seeded.set(txHash, {
      status: observed.status ?? "committed",
      depositOutputs: observed.depositOutputs ?? (observed.ckb && ccc.fixedPointFrom(observed.ckb) > 0n ? [ccc.fixedPointFrom(observed.ckb)] : []),
      spendsFromDeposit: observed.spendsFromDeposit ?? false,
      funderAddress: observed.funderAddress ?? null,
    });
  }

  /** The next sendCkb calls fail with these messages, one each. */
  failNextSends(...messages: string[]) {
    this.failures.push(...messages);
  }

  async fetchDeposit(txHash: string): Promise<ObservedDeposit> {
    return (
      this.seeded.get(txHash) ?? { status: "unknown", depositOutputs: [], spendsFromDeposit: false, funderAddress: null }
    );
  }

  async sendCkb(from: WalletRole, toAddress: string, amountCkb: string): Promise<{ txHash: string }> {
    const failure = this.failures.shift();
    if (failure) throw new Error(failure);
    const digest = crypto.createHash("sha256").update(`${this.sent.length}:${from}:${toAddress}:${amountCkb}`).digest("hex");
    const txHash = `0xdeadbeef${digest.slice(0, 56)}`;
    this.sent.push({ from, to: toAddress, amountCkb, txHash });
    return { txHash };
  }

  async waitForCommit(): Promise<boolean> {
    return true;
  }
}
