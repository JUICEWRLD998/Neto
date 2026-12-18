import { randomInt } from "node:crypto";
import { toRaw } from "./assets.js";
import {
  ckbStringToShannons,
  explorerTxUrl,
  FEE_RESERVE_SHANNONS,
  shannonsToCkbString,
  type CkbChain,
  type WalletRole,
} from "./ckb/transfer.js";
import type { FundingRow, NetoDatabase } from "./db.js";
import { CoordinatorError } from "./errors.js";
import type { LoadFunding, LoadRecord, TimelineEvent } from "./types.js";

const SHANNONS_PER_CKB = 100_000_000n;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

export interface FundingTiming {
  /** How long POST /funding waits for a pending deposit before answering 202. */
  waitMs: number;
  pollMs: number;
  /** Pause between the 3 tries of a payout or refund. */
  retryDelayMs: number;
}

export const DEFAULT_FUNDING_TIMING: FundingTiming = { waitMs: 20_000, pollMs: 2_000, retryDelayMs: 2_000 };

/** What the funding code needs from the coordinator, so it does not reach into its internals. */
export interface FundingHost {
  event(
    load: LoadRecord,
    actor: TimelineEvent["actor"],
    kind: TimelineEvent["kind"],
    title: string,
    detail: string,
    meta?: TimelineEvent["meta"]
  ): void;
  broadcast(): void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200);
const ckbText = (shannons: bigint) => shannonsToCkbString(shannons);

/**
 * Deposits, payouts and refunds of wallet-funded loads.
 * Payouts and refunds run in the background and never touch the load's own status, so a failed transfer
 * cannot undo or block a Fiber settlement. They only move the deposit row between its states.
 */
export class FundingService {
  /** Load ids with a payout or refund running, so a second trigger cannot send the money twice. */
  private busy = new Set<string>();
  private verifying = new Set<string>();
  /** Loads whose payout or refund is broadcast but not yet seen in a block. The deposit still sits in the wallet, so it still counts as owed. */
  private unconfirmed = new Set<string>();
  private jobs = new Set<Promise<unknown>>();

  constructor(
    private db: NetoDatabase,
    readonly chain: CkbChain,
    private host: FundingHost,
    private timing: FundingTiming = DEFAULT_FUNDING_TIMING
  ) {}

  /** Whole CKB the shipper must send: the total rounded up, plus 1 CKB of network buffer. */
  static requiredCkb(shipperTotalCkb: number): number {
    return Math.ceil(shipperTotalCkb) + 1;
  }

  /**
   * The exact deposit for one wallet load, in shannons: the whole-CKB amount plus a random 1 to 9,999,999 shannons.
   * The random part makes the amount specific to this load, so a deposit seen on chain cannot be claimed for another one.
   */
  static requiredShannons(shipperTotalCkb: number, unique = randomInt(1, 10_000_000)): bigint {
    return BigInt(FundingService.requiredCkb(shipperTotalCkb)) * SHANNONS_PER_CKB + BigInt(unique);
  }

  /** Shannons as a decimal string with exactly 8 decimals ("109.00004819"). ccc's own formatter drops trailing zeros. */
  static exactCkb(shannons: bigint): string {
    const frac = (shannons % SHANNONS_PER_CKB).toString().padStart(8, "0");
    return `${shannons / SHANNONS_PER_CKB}.${frac}`;
  }

  /** Load ids with a broadcast payout or refund that no block has confirmed yet (in memory, cleared by a restart). */
  unconfirmedLoadIds(): ReadonlySet<string> {
    return this.unconfirmed;
  }

  /** Copies the deposit row onto the load so snapshots and webhooks carry it. */
  refresh(load: LoadRecord): void {
    const row = this.db.getFunding(load.id);
    load.funding = row ? this.toPublic(row) : null;
  }

  private toPublic(row: FundingRow): LoadFunding {
    return {
      status: row.status,
      txHash: row.txHash,
      funderAddress: row.funderAddress,
      amountCkb: Number(row.amountCkb),
      payoutTx: row.payoutTx,
      refundTx: row.refundTx,
      error: row.error,
      explorerTxUrl: explorerTxUrl(row.txHash),
      payoutExplorerUrl: row.payoutTx ? explorerTxUrl(row.payoutTx) : null,
      refundExplorerUrl: row.refundTx ? explorerTxUrl(row.refundTx) : null,
    };
  }

  /** The lock gate: a wallet load may only lock with a verified deposit. */
  assertFundedForLock(load: LoadRecord): void {
    if (load.fundingMode !== "wallet") return;
    if (this.db.getFunding(load.id)?.status !== "verified") {
      throw new CoordinatorError(409, "FUNDING_REQUIRED", "Fund this load first");
    }
  }

  // ------------------------------------------------------------------ deposit

  /** Resolves "verified", or "pending" when the deposit is not in a block yet. Refusals throw. */
  async verify(load: LoadRecord, txHashInput: unknown): Promise<"verified" | "pending"> {
    if (load.fundingMode !== "wallet" || load.status !== "DRAFT") {
      throw new CoordinatorError(409, "NOT_FUNDABLE", "Only a wallet-funded draft load can take a deposit");
    }
    if (this.db.getFunding(load.id)) {
      throw new CoordinatorError(409, "ALREADY_FUNDED", "This load already has a verified deposit");
    }
    if (typeof txHashInput !== "string" || !TX_HASH.test(txHashInput)) {
      throw new CoordinatorError(400, "INVALID_TX_HASH", "txHash must be 0x followed by 64 hex characters");
    }
    const txHash = txHashInput.toLowerCase();
    if (this.db.getFundingByTx(txHash)) {
      throw new CoordinatorError(409, "DEPOSIT_ALREADY_USED", "This deposit already funds a load");
    }
    const deposit = this.chain.deposit();
    if (!deposit) throw new CoordinatorError(409, "FUNDING_UNAVAILABLE", "This server has no deposit address");
    if (this.verifying.has(load.id)) {
      throw new CoordinatorError(409, "VERIFY_IN_PROGRESS", "This deposit is already being checked");
    }

    this.verifying.add(load.id);
    let observed;
    try {
      observed = await this.waitUntilCommitted(txHash);
    } finally {
      this.verifying.delete(load.id);
    }
    if (observed.status === "rejected") {
      throw new CoordinatorError(400, "DEPOSIT_NOT_FOUND", "The network rejected this transaction");
    }
    if (observed.status !== "committed") return "pending";

    // The load or the hash may have changed while we waited. The inserts below run with no await in between.
    if (load.status !== "DRAFT") {
      throw new CoordinatorError(409, "NOT_FUNDABLE", `The load is no longer a draft (status=${load.status})`);
    }
    if (this.db.getFunding(load.id)) {
      throw new CoordinatorError(409, "ALREADY_FUNDED", "This load already has a verified deposit");
    }
    if (this.db.getFundingByTx(txHash)) {
      throw new CoordinatorError(409, "DEPOSIT_ALREADY_USED", "This deposit already funds a load");
    }

    if (observed.spendsFromDeposit || observed.depositOutputs.length === 0) {
      throw new CoordinatorError(
        400,
        "DEPOSIT_NOT_FOUND",
        `This transaction does not send CKB to the deposit address ${deposit.address}`
      );
    }
    // One output must be exactly this load's amount. No "at least" rule: a larger or smaller payment is
    // refused, so the same public transaction can never satisfy two loads.
    if (load.fundingRequiredShannons === null) {
      throw new CoordinatorError(409, "NOT_FUNDABLE", "This load has no deposit amount to check against");
    }
    const required = BigInt(load.fundingRequiredShannons);
    if (!observed.depositOutputs.some((capacity) => capacity === required)) {
      throw new CoordinatorError(
        400,
        "DEPOSIT_AMOUNT_MISMATCH",
        `Send exactly ${FundingService.exactCkb(required)} CKB. This amount belongs to this load only.`
      );
    }
    if (!observed.funderAddress) {
      throw new CoordinatorError(
        400,
        "FUNDER_UNKNOWN",
        "Could not tell which address paid this deposit, and a refund needs it"
      );
    }

    this.db.insertFunding({
      loadId: load.id,
      txHash,
      funderAddress: observed.funderAddress,
      amountCkb: ckbText(required),
    });
    this.refresh(load);
    this.host.event(
      load,
      "shipper",
      "info",
      `Deposit received: ${ckbText(required)} CKB from ${observed.funderAddress.slice(0, 14)}...`,
      `Verified on chain: ${explorerTxUrl(txHash)}. Neto's nodes hold this deposit until the dock releases it or the load is rejected.`,
      { txHash, explorerUrl: explorerTxUrl(txHash) }
    );
    this.host.broadcast();
    return "verified";
  }

  /** Polls for up to waitMs. The client posts right after broadcasting, so "unknown" and "pending" are both expected at first. */
  private async waitUntilCommitted(txHash: string) {
    const deadline = Date.now() + this.timing.waitMs;
    for (;;) {
      let observed;
      try {
        observed = await this.chain.fetchDeposit(txHash);
      } catch (err) {
        throw new CoordinatorError(502, "CHAIN_UNAVAILABLE", `Could not read the CKB network: ${reasonOf(err)}`);
      }
      if (observed.status === "committed" || observed.status === "rejected" || Date.now() >= deadline) return observed;
      await sleep(this.timing.pollMs);
    }
  }

  // ------------------------------------------------------------------- payout

  /**
   * Called after a wallet load settles. Hosted-node settles are paid on chain from the carrier wallet;
   * an own-node carrier already holds the money on its own node. `after` delays the transfer until the
   * receipt cell is in a block, because the receipt is paid from the same carrier wallet.
   */
  startPayout(load: LoadRecord, after?: Promise<unknown>): void {
    const row = this.db.getFunding(load.id);
    if (load.fundingMode !== "wallet" || row?.status !== "verified") return;
    if (load.settledVia === "own-node") {
      this.db.updateFunding(load.id, { status: "paid_out" });
      this.refresh(load);
      this.host.event(
        load,
        "system",
        "info",
        "Carrier settled on its own node, no on-chain payout needed",
        "The carrier called settle_invoice on its own Fiber node, so the money is already on that node."
      );
      this.host.broadcast();
      return;
    }
    this.spawn(load.id, async () => {
      await after?.catch(() => null);
      await this.runPayout(load);
    });
  }

  retryPayout(load: LoadRecord): void {
    const row = this.db.getFunding(load.id);
    if (load.status !== "SETTLED" || row?.status !== "payout_failed") {
      throw new CoordinatorError(409, "NOT_RETRYABLE", "There is no failed payout to retry on this load");
    }
    if (this.busy.has(load.id)) throw new CoordinatorError(409, "NOT_RETRYABLE", "A payout is already running");
    // Back to "verified" (a transfer is in progress) so the console hides the retry button until it ends.
    this.db.updateFunding(load.id, { status: "verified" });
    this.refresh(load);
    this.host.event(load, "system", "info", "Retrying the payout to the carrier address", "The owner asked for another try.");
    this.host.broadcast();
    this.spawn(load.id, () => this.runPayout(load));
  }

  private async runPayout(load: LoadRecord): Promise<void> {
    const amount = toRaw("CKB", load.carrierNetCkb) + toRaw("CKB", load.detentionTotalCkb);
    const sent = await this.sendWithRetries("carrier", load.carrierAddress ?? "", amount);
    if ("error" in sent) {
      this.db.updateFunding(load.id, { status: "payout_failed", error: sent.error });
      this.refresh(load);
      this.host.event(
        load,
        "system",
        "info",
        `Payout to the carrier address failed: ${sent.error}. Retry from the load console`,
        "The Fiber payment already settled. Only the on-chain payout of the carrier's pay is outstanding."
      );
      this.host.broadcast();
      return;
    }
    this.db.updateFunding(load.id, { status: "paid_out", payoutTx: sent.txHash });
    this.unconfirmed.add(load.id);
    this.refresh(load);
    this.host.event(
      load,
      "system",
      "info",
      `Carrier paid ${ckbText(amount)} CKB on chain`,
      `${explorerTxUrl(sent.txHash)} (${load.carrierNetCkb} CKB freight + ${load.detentionTotalCkb} CKB detention) to ${load.carrierAddress}.${this.sandboxNote()}`,
      { txHash: sent.txHash, explorerUrl: explorerTxUrl(sent.txHash) }
    );
    this.host.broadcast();
    await this.reportCommit(load, sent.txHash, "Payout");
  }

  // ------------------------------------------------------------------- refund

  /** Called after a wallet load is rejected or a funded draft is cancelled. */
  startRefund(load: LoadRecord): void {
    if (load.fundingMode !== "wallet" || this.db.getFunding(load.id)?.status !== "verified") return;
    this.spawn(load.id, () => this.runRefund(load));
  }

  retryRefund(load: LoadRecord): void {
    const row = this.db.getFunding(load.id);
    if (load.status !== "CANCELLED" || row?.status !== "refund_failed") {
      throw new CoordinatorError(409, "NOT_RETRYABLE", "There is no failed refund to retry on this load");
    }
    if (this.busy.has(load.id)) throw new CoordinatorError(409, "NOT_RETRYABLE", "A refund is already running");
    this.db.updateFunding(load.id, { status: "verified" });
    this.refresh(load);
    this.host.event(load, "system", "info", "Retrying the refund to the paying address", "The owner asked for another try.");
    this.host.broadcast();
    this.spawn(load.id, () => this.runRefund(load));
  }

  private async runRefund(load: LoadRecord): Promise<void> {
    const row = this.db.getFunding(load.id);
    if (!row) return;
    // Detention already streamed to the carrier stays paid. The flat reserve covers the network fee.
    const detention = toRaw("CKB", load.detentionTotalCkb);
    const amount = ckbStringToShannons(row.amountCkb) - detention - FEE_RESERVE_SHANNONS;
    const sent =
      amount > 0n
        ? await this.sendWithRetries("shipper", row.funderAddress, amount)
        : { error: "nothing is left to refund after the detention already paid" };
    if ("error" in sent) {
      this.db.updateFunding(load.id, { status: "refund_failed", error: sent.error });
      this.refresh(load);
      this.host.event(
        load,
        "system",
        "info",
        `Refund to the paying address failed: ${sent.error}. Retry from the load console`,
        "The deposit is still held by Neto's nodes."
      );
      this.host.broadcast();
      return;
    }
    this.db.updateFunding(load.id, { status: "refunded", refundTx: sent.txHash });
    this.unconfirmed.add(load.id);
    this.refresh(load);
    this.host.event(
      load,
      "system",
      "info",
      `Refunded ${ckbText(amount)} CKB to the address that paid`,
      `${explorerTxUrl(sent.txHash)}. Held back: ${load.detentionTotalCkb} CKB detention already streamed to the carrier and a 0.001 CKB fee reserve.${this.sandboxNote()}`,
      { txHash: sent.txHash, explorerUrl: explorerTxUrl(sent.txHash) }
    );
    this.host.broadcast();
    await this.reportCommit(load, sent.txHash, "Refund");
  }

  // ------------------------------------------------------------------ helpers

  /** Sandbox transfers only exist in the log, so the timeline says so. */
  private sandboxNote(): string {
    return this.chain.live ? "" : " Sandbox: nothing was sent on chain.";
  }

  /** Three tries with a pause between them. Returns the broadcast hash, or the last reason it failed. */
  private async sendWithRetries(
    from: WalletRole,
    to: string,
    amount: bigint
  ): Promise<{ txHash: string } | { error: string }> {
    let error = "unknown error";
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        if (!to) throw new Error("no destination address on this load");
        return await this.chain.sendCkb(from, to, ckbText(amount));
      } catch (err) {
        error = reasonOf(err);
        if (attempt < 3) await sleep(this.timing.retryDelayMs);
      }
    }
    return { error };
  }

  /** The transfer returns once broadcast; this notes when a block has it. Sandbox transfers have no block to wait for. */
  private async reportCommit(load: LoadRecord, txHash: string, label: "Payout" | "Refund"): Promise<void> {
    if (!this.chain.live) {
      this.unconfirmed.delete(load.id);
      return;
    }
    const committed = await this.chain.waitForCommit(txHash);
    if (committed) this.unconfirmed.delete(load.id);
    this.host.event(
      load,
      "system",
      "info",
      committed ? `${label} committed on chain` : `${label} sent, not yet confirmed`,
      committed ? explorerTxUrl(txHash) : `Not in a block after two minutes. Check ${explorerTxUrl(txHash)}.`,
      { txHash, explorerUrl: explorerTxUrl(txHash) }
    );
    this.host.broadcast();
  }

  /** Runs a transfer in the background, once per load at a time. Never rejects. */
  private spawn(loadId: string, job: () => Promise<void>): void {
    if (this.busy.has(loadId)) return;
    this.busy.add(loadId);
    const run = job()
      .catch(() => null)
      .finally(() => {
        this.busy.delete(loadId);
        this.jobs.delete(run);
      });
    this.jobs.add(run);
  }

  /** Resolves when no payout or refund is running. For tests and a clean shutdown. */
  async whenIdle(): Promise<void> {
    while (this.jobs.size > 0) await Promise.allSettled([...this.jobs]);
  }

  /** After a restart, finish transfers that were still in progress (status "verified" on a settled or cancelled load). */
  resume(loads: Iterable<LoadRecord>): void {
    for (const load of loads) {
      if (load.status === "SETTLED") this.startPayout(load);
      else if (load.status === "CANCELLED") this.startRefund(load);
    }
  }
}
