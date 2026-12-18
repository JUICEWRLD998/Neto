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
import type { DisputeOutcome, LoadDispute, LoadFunding, LoadRecord, TimelineEvent } from "./types.js";

const SHANNONS_PER_CKB = 100_000_000n;
/** The smallest transfer a plain CKB wallet cell accepts. */
const MIN_CELL_SHANNONS = 63n * SHANNONS_PER_CKB;
const MIN_CARRIER_PAY_CKB = 100;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

export interface FundingTiming {
  /** How long POST /funding waits for a pending deposit before answering 202. */
  waitMs: number;
  pollMs: number;
  /** Pause between the 3 tries of a payout or refund. */
  retryDelayMs: number;
  /** How long the refund of a rejected load waits for the carrier to contest. 0 refunds at once. */
  reviewWindowMs: number;
}

export const DEFAULT_FUNDING_TIMING: FundingTiming = { waitMs: 20_000, pollMs: 2_000, retryDelayMs: 2_000, reviewWindowMs: 0 };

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
  /** The clock, so tests can move time. Default Date.now. */
  now?(): number;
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
      dispute: this.disputeView(row.loadId),
    };
  }

  private disputeView(loadId: string): LoadDispute | null {
    const d = this.db.getDispute(loadId);
    if (!d) return null;
    return {
      reason: d.reason,
      rejectedAt: d.rejectedAt,
      reviewUntil: d.reviewUntil,
      contestedAt: d.contestedAt,
      contestNote: d.contestNote,
      resolvedAt: d.resolvedAt,
      resolution: d.resolution as LoadDispute["resolution"],
      resolutionNote: d.resolutionNote,
      carrierPaidCkb: d.carrierPaidShannons ? ckbText(BigInt(d.carrierPaidShannons)) : null,
      evidenceCount: this.db.countEvidence(loadId),
    };
  }

  private nowMs(): number {
    return this.host.now?.() ?? Date.now();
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

  // ------------------------------------------------------- rejection review

  /**
   * Called when the dock rejects a wallet-funded load. With a review window, the refund waits so the carrier can
   * contest. Without one (window 0), or for a load that was not wallet-funded, it refunds at once.
   */
  startRejectionReview(load: LoadRecord, reason: string): void {
    const row = this.db.getFunding(load.id);
    if (load.fundingMode !== "wallet" || row?.status !== "verified") return;
    if (this.timing.reviewWindowMs <= 0) {
      this.startRefund(load);
      return;
    }
    const now = this.nowMs();
    const reviewUntil = new Date(now + this.timing.reviewWindowMs).toISOString();
    this.db.insertDispute({ loadId: load.id, reason, rejectedAt: new Date(now).toISOString(), reviewUntil });
    this.db.updateFunding(load.id, { status: "in_review" });
    this.refresh(load);
    const minutes = Math.max(1, Math.round(this.timing.reviewWindowMs / 60_000));
    this.host.event(
      load,
      "system",
      "info",
      `Rejection under review: the refund waits ${minutes} min`,
      `The carrier can contest the rejection until ${reviewUntil}. With no contest the deposit is refunded to the address that paid.`
    );
    this.host.broadcast();
  }

  /** The carrier contests a rejection while the review window is open. An operator then decides. */
  contest(load: LoadRecord, noteInput: unknown): void {
    const row = this.db.getFunding(load.id);
    if (load.status !== "CANCELLED" || row?.status !== "in_review") {
      throw new CoordinatorError(409, "NOT_CONTESTABLE", "Only a rejection that is still under review can be contested");
    }
    const note = typeof noteInput === "string" ? noteInput.trim() : "";
    if (note.length < 3 || note.length > 500) {
      throw new CoordinatorError(400, "NOTE_REQUIRED", "Say in 3 to 500 characters why the rejection is wrong");
    }
    this.db.updateDispute(load.id, { contestedAt: new Date(this.nowMs()).toISOString(), contestNote: note });
    this.db.updateFunding(load.id, { status: "disputed" });
    this.refresh(load);
    this.host.event(
      load,
      "carrier",
      "info",
      "Carrier contested the rejection",
      `The refund is held until an operator decides. Carrier says: ${note}`
    );
    this.host.broadcast();
  }

  /** The dock or the carrier attaches a note and an optional photo while the rejection is under review or contested. */
  addEvidence(load: LoadRecord, party: "dock" | "carrier", note: string, image: { mime: string; base64: string } | null, maxPerParty: number): void {
    const row = this.db.getFunding(load.id);
    if (load.status !== "CANCELLED" || (row?.status !== "in_review" && row?.status !== "disputed")) {
      throw new CoordinatorError(409, "NOT_UNDER_REVIEW", "Evidence can be added only while a rejection is under review or contested");
    }
    if (this.db.countEvidence(load.id, party) >= maxPerParty) {
      throw new CoordinatorError(409, "EVIDENCE_LIMIT", `Each side can add at most ${maxPerParty} items`);
    }
    this.db.insertEvidence({ loadId: load.id, party, note, imageMime: image?.mime ?? null, imageB64: image?.base64 ?? null });
    this.refresh(load);
    this.host.event(
      load,
      party,
      "info",
      `${party === "dock" ? "Dock" : "Carrier"} added evidence${image ? " with a photo" : ""}`,
      note
    );
    this.host.broadcast();
  }

  /** Sends the refund of every rejection whose review window ended with no contest. */
  sweepReviews(getLoad: (id: string) => LoadRecord | undefined): void {
    const now = this.nowMs();
    for (const row of this.db.listFundings()) {
      if (row.status !== "in_review") continue;
      const dispute = this.db.getDispute(row.loadId);
      const load = getLoad(row.loadId);
      if (!dispute || !load || Date.parse(dispute.reviewUntil) > now) continue;
      this.db.updateDispute(load.id, { resolvedAt: new Date(now).toISOString(), resolution: "no_contest" });
      this.db.updateFunding(load.id, { status: "verified" });
      this.refresh(load);
      this.host.event(
        load,
        "system",
        "info",
        "Review window ended with no contest: refunding the deposit",
        "The carrier did not contest the rejection in time."
      );
      this.host.broadcast();
      this.startRefund(load);
    }
  }

  /**
   * The operator decides a contested (or still open) rejection.
   * refund: the shipper gets the deposit back. pay_carrier: the carrier gets its agreed pay and the rest stays as the
   * broker's disclosed fee, as on a normal settle. split: the carrier gets carrierPayCkb and the shipper gets the rest back.
   */
  resolve(
    load: LoadRecord,
    input: { outcome?: unknown; carrierPayCkb?: unknown; note?: unknown }
  ): void {
    const row = this.db.getFunding(load.id);
    const dispute = this.db.getDispute(load.id);
    if (load.status !== "CANCELLED" || !row || !dispute || (row.status !== "disputed" && row.status !== "in_review")) {
      throw new CoordinatorError(409, "NOT_IN_DISPUTE", "This load has no rejection waiting for a decision");
    }
    if (this.busy.has(load.id)) throw new CoordinatorError(409, "NOT_IN_DISPUTE", "A transfer is already running");
    const outcome = input.outcome as DisputeOutcome;
    if (outcome !== "refund" && outcome !== "pay_carrier" && outcome !== "split") {
      throw new CoordinatorError(400, "INVALID_OUTCOME", "outcome must be refund, pay_carrier or split");
    }
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) : "";
    const detention = toRaw("CKB", load.detentionTotalCkb);
    const deposit = ckbStringToShannons(row.amountCkb);
    let carrierShannons = 0n;
    if (outcome === "pay_carrier") {
      carrierShannons = toRaw("CKB", load.carrierNetCkb);
    } else if (outcome === "split") {
      const pay = Number(input.carrierPayCkb);
      if (!Number.isFinite(pay) || pay < MIN_CARRIER_PAY_CKB || pay >= load.carrierNetCkb) {
        throw new CoordinatorError(
          400,
          "INVALID_SPLIT",
          `carrierPayCkb must be at least ${MIN_CARRIER_PAY_CKB} and less than the agreed ${load.carrierNetCkb} CKB`
        );
      }
      carrierShannons = toRaw("CKB", pay);
      const back = deposit - detention - carrierShannons - 2n * FEE_RESERVE_SHANNONS;
      if (back < MIN_CELL_SHANNONS) {
        throw new CoordinatorError(400, "INVALID_SPLIT", "That split leaves the shipper less than the smallest CKB transfer (63 CKB)");
      }
    }
    if (carrierShannons > 0n && !load.carrierAddress) {
      throw new CoordinatorError(409, "CARRIER_ADDRESS_UNCONFIRMED", "The carrier has no payout address on this load");
    }
    this.db.updateDispute(load.id, {
      resolvedAt: new Date(this.nowMs()).toISOString(),
      resolution: outcome,
      resolutionNote: note || null,
    });
    this.host.event(
      load,
      "system",
      "info",
      `Operator decided the rejection: ${outcome === "refund" ? "refund the shipper" : outcome === "pay_carrier" ? "pay the carrier" : "split"}`,
      note || "No note."
    );

    if (outcome === "refund") {
      this.db.updateFunding(load.id, { status: "verified" });
      this.refresh(load);
      this.host.broadcast();
      this.startRefund(load);
      return;
    }
    this.spawn(load.id, () => this.runCarrierResolution(load, outcome, carrierShannons));
    this.host.broadcast();
  }

  private async runCarrierResolution(load: LoadRecord, outcome: "pay_carrier" | "split", carrierShannons: bigint): Promise<void> {
    const sent = await this.sendWithRetries("shipper", load.carrierAddress ?? "", carrierShannons);
    if ("error" in sent) {
      // Nothing moved. The load stays disputed so the operator can decide again.
      this.db.updateFunding(load.id, { status: "disputed", error: sent.error });
      this.refresh(load);
      this.host.event(load, "system", "info", `Payment to the carrier failed: ${sent.error}. Decide again to retry`, "The deposit is still held by Neto's nodes.");
      this.host.broadcast();
      return;
    }
    this.db.updateDispute(load.id, { carrierPaidShannons: carrierShannons.toString() });
    this.unconfirmed.add(load.id);
    this.host.event(
      load,
      "system",
      "info",
      `Carrier paid ${ckbText(carrierShannons)} CKB on chain after the dispute`,
      `${explorerTxUrl(sent.txHash)} to ${load.carrierAddress}.${this.sandboxNote()}`,
      { txHash: sent.txHash, explorerUrl: explorerTxUrl(sent.txHash) }
    );
    if (outcome === "pay_carrier") {
      this.db.updateFunding(load.id, { status: "paid_out", payoutTx: sent.txHash });
      this.refresh(load);
      this.host.broadcast();
      await this.reportCommit(load, sent.txHash, "Payout");
      return;
    }
    // Split: the rest goes back to the paying address. runRefund subtracts what the carrier was paid.
    this.db.updateFunding(load.id, { status: "verified", payoutTx: sent.txHash });
    this.refresh(load);
    this.host.broadcast();
    await this.reportCommit(load, sent.txHash, "Payout");
    await this.runRefund(load);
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
    // A dispute may already have paid the carrier part of the deposit. That transfer took its own fee reserve.
    const paidToCarrier = BigInt(this.db.getDispute(load.id)?.carrierPaidShannons ?? "0");
    const amount =
      ckbStringToShannons(row.amountCkb) - detention - paidToCarrier - FEE_RESERVE_SHANNONS * (paidToCarrier > 0n ? 2n : 1n);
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
