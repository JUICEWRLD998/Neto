import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  SimulatedCkbPodCellMinter,
  type PodCellMinter,
} from "./ckb/pod-cell.js";
import { ASSETS, isAsset } from "./assets.js";
import {
  ckbStringToShannons,
  LiveCkbChain,
  MIN_WALLET_CARRIER_NET_CKB,
  SandboxCkbChain,
  type CkbChain,
} from "./ckb/transfer.js";
import { demoToolsEnabled, disputeWindowMinutes, holdTtlMinutes } from "./config.js";
import { MAX_ITEMS_PER_PARTY, parseImage, parseNote } from "./evidence.js";
import { NetoDatabase } from "./db.js";
import { ConsigneeVault } from "./domain/consignee-vault.js";
import { DetentionMeter } from "./domain/detention-meter.js";
import {
  assertCanTransition,
  assertZeroBrokerCustody,
  computeFreightEconomics,
  isInFlightStatus,
} from "./domain/load-machine.js";
import { CoordinatorError } from "./errors.js";
import { CustodyMonitor } from "./custody.js";
import { DEFAULT_FUNDING_TIMING, FundingService, type FundingTiming } from "./funding.js";
import { lookupCarrier } from "./fmcsa.js";
import { channelsFor, type SettlementGateway } from "./fiber/gateway.js";
import type {
  Asset,
  ChannelSnapshot,
  DetentionTick,
  FmcsaRecord,
  FundingMode,
  LoadRecord,
  PodReceipt,
  SystemSnapshot,
  TimelineEvent,
  TokenRole,
} from "./types.js";
import { WebhookService } from "./webhooks.js";

const DEFAULT_MAX_DETENTION_TICKS = 12;

/**
 * Testnet clock scale (see getSnapshot().demoClockLabel): 5s of free time on the testnet clock = 2h real,
 * so 1 real hour of free time = 2.5s. One detention tick = 1 real minute of detention,
 * so X CKB per hour = X/60 CKB per tick.
 */
const FREE_SEC_PER_REAL_HOUR = 2.5;

/** `ckbPerHour` is in whole units of the load's asset (the name is historical). */
export function detentionDemoMapping(
  freeHours?: number,
  ckbPerHour?: number,
  asset: Asset = "CKB"
): { freeTimeSec?: number; detentionRateCkbPerTick?: number } {
  const out: { freeTimeSec?: number; detentionRateCkbPerTick?: number } = {};
  if (freeHours !== undefined) {
    if (!Number.isFinite(freeHours) || freeHours < 0 || freeHours > 24) {
      throw new Error("detentionFreeHours must be between 0 and 24");
    }
    out.freeTimeSec = Number((freeHours * FREE_SEC_PER_REAL_HOUR).toFixed(2));
  }
  if (ckbPerHour !== undefined) {
    if (!Number.isFinite(ckbPerHour) || ckbPerHour <= 0 || ckbPerHour > 600) {
      throw new Error(`detentionRateCkbPerHour must be between 0 and 600 ${asset}`);
    }
    out.detentionRateCkbPerTick = Number(Math.max(0.01, ckbPerHour / 60).toFixed(4));
  }
  return out;
}

/**
 * INACTIVE blocks from any provider (a clear status code). NOT_FOUND blocks only from QCMobile: open data
 * and the census snapshot can be incomplete or stale, so absence there is not proof. UNVERIFIED never blocks.
 */
function blocksRelease(f: FmcsaRecord | null | undefined): boolean {
  return (
    !!f && (f.authority === "INACTIVE" || (f.authority === "NOT_FOUND" && f.source === "FMCSA_QCMOBILE"))
  );
}

interface P0EvidenceCell {
  ckbPodReceiptCell?: {
    txHash: string;
    blockHash: string;
    explorerUrl: string;
    verifiedOnChainPayload: {
      proto: string;
      loadId: string;
      corridor: string;
      paymentHash: string;
      preimage: string;
      shipperPaidCkb: number;
      brokerFeeCkb: number;
      brokerFeeBps: number;
      carrierNetCkb: number;
      detentionTicks: number;
      detentionTotalCkb: number;
      settledAt: string;
    };
  };
}

function loadP0Evidence(): P0EvidenceCell | null {
  for (const p of [
    path.resolve(process.cwd(), "../evidence/p0-spike-proof.json"),
    path.resolve(process.cwd(), "evidence/p0-spike-proof.json"),
  ]) {
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, "utf8")) as P0EvidenceCell;
      } catch {
        return null;
      }
    }
  }
  return null;
}

export interface CoordinatorOptions {
  db?: NetoDatabase;
  podCellMinter?: PodCellMinter;
  freeTimeSec?: number;
  detentionTickIntervalSec?: number;
  maxDetentionTicks?: number;
  /** Wait between the three quick receipt tries, and before each background retry. Tests shorten them. */
  mintRetryDelayMs?: number;
  receiptRetryDelaysMs?: number[];
  countdownStepMs?: number;
  /** CKB access for deposits, payouts and refunds. Default: the live chain in live mode, a sandbox stand-in otherwise. */
  chain?: CkbChain;
  fundingTiming?: Partial<FundingTiming>;
  /** How long a lock may wait for the dock. Default: NETO_HOLD_TTL_MINUTES, then 23 hours. */
  holdTtlMs?: number;
  /** How long the refund of a rejected wallet load waits for a contest. Default: NETO_DISPUTE_WINDOW_MINUTES, then 60 minutes. 0 refunds at once. */
  disputeWindowMs?: number;
  /** How often the expiry watcher looks for holds past their time. 0 switches it off. Default 30 s. */
  expiryCheckMs?: number;
  /** The clock the expiry watcher and the lock time use, so tests can move time. */
  now?: () => number;
}

const NOT_RECORDED = "Not recorded";

export class NetoCoordinator {
  private db: NetoDatabase;
  private gateway: SettlementGateway;
  private minter: PodCellMinter;
  private meter = new DetentionMeter();
  private loads = new Map<string, LoadRecord>();
  private channels: ChannelSnapshot[] = [];
  private listeners = new Set<(snapshot: SystemSnapshot) => void>();
  private activeLoadId = "NT-4091";
  private p0Evidence: P0EvidenceCell | null;
  readonly webhooks: WebhookService;
  readonly funding: FundingService;
  readonly custody: CustodyMonitor;

  private freeTimeSec: number;
  private detentionTickIntervalSec: number;
  private maxDetentionTicks: number;
  private mintRetryDelayMs: number;
  private receiptRetryDelaysMs: number[];
  private countdownStepMs: number;
  private holdTtlMs: number;
  private expiryCheckMs: number;
  private now: () => number;
  private expiryTimer: NodeJS.Timeout | null = null;
  /** Loads whose expiry cancel is running, so one load is never expired twice at once. */
  private expiring = new Set<string>();
  /** Loads whose failed expiry cancel is already on the timeline, so a retry every 30 s does not repeat it. */
  private expiryFailureShown = new Set<string>();

  constructor(gateway: SettlementGateway, options: CoordinatorOptions = {}) {
    this.gateway = gateway;
    this.db = options.db ?? new NetoDatabase();
    this.minter = options.podCellMinter ?? new SimulatedCkbPodCellMinter();
    this.webhooks = new WebhookService(this.db);
    const chain = options.chain ?? (gateway.mode === "LIVE_FIBER_TESTNET" ? new LiveCkbChain() : new SandboxCkbChain());
    this.funding = new FundingService(
      this.db,
      chain,
      { event: (...args) => this.pushEvent(...args), broadcast: () => this.broadcast(), now: () => this.now() },
      {
        ...DEFAULT_FUNDING_TIMING,
        reviewWindowMs: options.disputeWindowMs ?? disputeWindowMinutes() * 60_000,
        ...options.fundingTiming,
      }
    );
    this.custody = new CustodyMonitor(() => ({
      db: this.db,
      funding: this.funding,
      mode: this.gateway.mode === "LIVE_FIBER_TESTNET" ? "live" : "sandbox",
      channels: this.channels,
    }));
    this.p0Evidence = loadP0Evidence();
    this.freeTimeSec = options.freeTimeSec ?? 5;
    this.detentionTickIntervalSec = options.detentionTickIntervalSec ?? 2;
    this.maxDetentionTicks = options.maxDetentionTicks ?? DEFAULT_MAX_DETENTION_TICKS;
    this.mintRetryDelayMs = options.mintRetryDelayMs ?? 2000;
    this.receiptRetryDelaysMs = options.receiptRetryDelaysMs ?? [15_000, 30_000, 60_000, 120_000];
    this.countdownStepMs = options.countdownStepMs ?? 1000;
    this.holdTtlMs = options.holdTtlMs ?? holdTtlMinutes() * 60_000;
    this.expiryCheckMs = options.expiryCheckMs ?? 30_000;
    this.now = options.now ?? Date.now;
  }

  async init(): Promise<void> {
    this.channels = await this.gateway.refreshChannels();
    if (this.gateway.mode === "LIVE_FIBER_TESTNET") {
      this.db.purgeSimulatedReceipts();
    }
    this.hydrate();
    this.startExpiryWatcher();
  }

  private hydrate() {
    const p0Cell = this.p0Evidence?.ckbPodReceiptCell;
    if (p0Cell?.verifiedOnChainPayload) {
      const p = p0Cell.verifiedOnChainPayload;
      this.db.saveReceipt({
        id: `rcpt-p0-${p.loadId}`,
        loadId: p.loadId,
        corridor: p.corridor,
        asset: "CKB",
        proto: p.proto,
        paymentHash: p.paymentHash,
        preimage: p.preimage,
        shipperPaidCkb: p.shipperPaidCkb,
        brokerFeeCkb: p.brokerFeeCkb,
        brokerFeeBps: p.brokerFeeBps,
        carrierNetCkb: p.carrierNetCkb,
        detentionTicks: p.detentionTicks,
        detentionTotalCkb: p.detentionTotalCkb,
        txHash: p0Cell.txHash,
        blockHash: p0Cell.blockHash,
        explorerUrl: p0Cell.explorerUrl,
        settledAt: p.settledAt,
        source: "REAL_PUDGE_P0_CELL",
      });
    }

    for (const load of this.db.listLoads()) {
      // Loads saved before the dock-first key flow have no dock fields.
      load.dockHash ??= null;
      load.dockHashSource ??= null;
      load.asset ??= "CKB";
      // Loads saved before wallet funding were paid from the pool.
      load.fundingMode ??= "pool";
      load.fundingRequiredCkb ??= null;
      load.holdExpiresAt ??= null;
      load.carrierAddressConfirmedAt ??= null;
      this.fillDepositAmount(load);
      this.funding.refresh(load);
      this.loads.set(load.id, load);
    }

    // After a restart, a live load stays in escrow: the hold TLC lives on the fnn nodes,
    // the payment hash is in the DB, and the release key is on the dock's device, so the
    // dock can still settle. The detention meter is restarted from the saved free time and tick count.
    // The sandbox gateway keeps holds in memory only, so sandbox loads go back to DRAFT.
    for (const load of Array.from(this.loads.values())) {
      if (!isInFlightStatus(load.status)) continue;
      if (this.gateway.mode === "LIVE_FIBER_TESTNET" && load.paymentHash) {
        if (load.status === "AT_DOCK" || load.status === "DETENTION") {
          this.pushEvent(
            load,
            "system",
            "info",
            "Settlement API restarted",
            "Escrow is intact on Fiber and the dock's release key is still valid. The detention meter picks up where it stopped; the time the server was down is not counted."
          );
          this.startMeter(
            load,
            load.status === "AT_DOCK" ? load.freeTimeRemainingSec : 0,
            load.detentionTicksCount
          );
        }
        continue;
      }
      const fresh = this.buildLoadRecord({
        id: load.id,
        origin: load.origin,
        destination: load.destination,
        equipment: load.equipment,
        shipperName: load.shipperName,
        brokerName: load.brokerName,
        carrierName: load.carrierName,
        dockName: load.dockName,
        carrierAddress: load.carrierAddress ?? null,
        carrierAddressConfirmedAt: load.carrierAddressConfirmedAt ?? null,
        asset: load.asset,
        carrierNetCkb: load.carrierNetCkb,
        brokerFeeBps: load.brokerFeeBps,
        fundingMode: load.fundingMode,
        fundingRequiredShannons: load.fundingRequiredShannons,
      });
      this.db.clearLoadChildren(load.id);
      this.funding.refresh(fresh); // a deposit stays with its load
      this.loads.set(fresh.id, fresh);
      this.db.saveLoad(fresh);
    }

    // Finish payouts and refunds that a restart interrupted.
    this.funding.resume(this.loads.values());
  }

  private buildLoadRecord(input: {
    id?: string;
    reference?: string;
    origin: string;
    destination: string;
    equipment: string;
    shipperName: string;
    brokerName: string;
    carrierName: string;
    dockName: string;
    asset?: Asset;
    carrierNetCkb: number;
    brokerFeeBps: number;
    freeTimeSec?: number;
    detentionRateCkbPerTick?: number;
    carrierAddress?: string | null;
    carrierAddressConfirmedAt?: string | null;
    fundingMode?: FundingMode;
    /** Kept when a load is rebuilt, so its deposit amount never changes after the shipper has seen it. */
    fundingRequiredShannons?: string | null;
  }): LoadRecord {
    const now = new Date().toISOString();
    const id = input.id ?? this.newLoadId();
    const asset = input.asset ?? "CKB";
    const econ = computeFreightEconomics(input.carrierNetCkb, input.brokerFeeBps, asset);
    const freeSec = input.freeTimeSec ?? this.freeTimeSec;
    const detRate = input.detentionRateCkbPerTick ?? 0.5;
    const fundingMode = input.fundingMode ?? "pool";
    const requiredShannons =
      fundingMode !== "wallet"
        ? null
        : input.fundingRequiredShannons
          ? BigInt(input.fundingRequiredShannons)
          : this.newDepositAmount(econ.shipperTotalCkb);

    return {
      id,
      reference: input.reference?.trim() || `BOL-${id}`,
      origin: input.origin,
      destination: input.destination,
      equipment: input.equipment,
      shipperName: input.shipperName.trim(),
      brokerName: input.brokerName.trim(),
      carrierName: input.carrierName.trim(),
      dockName: input.dockName.trim(),
      asset,
      carrierNetCkb: econ.carrierNetCkb,
      brokerFeeBps: econ.brokerFeeBps,
      brokerFeeCkb: econ.brokerFeeCkb,
      shipperTotalCkb: econ.shipperTotalCkb,
      status: "DRAFT",
      fundingMode,
      fundingRequiredCkb: fundingMode === "wallet" ? FundingService.requiredCkb(econ.shipperTotalCkb) : null,
      fundingRequiredShannons: requiredShannons === null ? null : requiredShannons.toString(),
      fundingRequiredCkbExact: requiredShannons === null ? null : FundingService.exactCkb(requiredShannons),
      holdExpiresAt: null,
      funding: null,
      paymentHash: null,
      dockHash: null,
      dockHashSource: null,
      invoiceAddress: null,
      preimageRevealed: null,
      freeTimeTotalSec: freeSec,
      freeTimeRemainingSec: freeSec,
      detentionRateCkbPerTick: detRate,
      detentionTickIntervalSec: this.detentionTickIntervalSec,
      detentionTicksCount: 0,
      detentionTotalCkb: 0,
      settleElapsedMs: null,
      cancelElapsedMs: null,
      ckbReceiptTxHash: null,
      ckbExplorerUrl: null,
      brokerAttackAttempts: 0,
      lastAttackError: null,
      inspection: null,
      carrierCheck: null,
      carrierAddress: input.carrierAddress ?? null,
      carrierAddressConfirmedAt: input.carrierAddressConfirmedAt ?? null,
      settledVia: null,
      createdAt: now,
      updatedAt: now,
      ticks: [],
      events: [],
    };
  }

  /** A fresh exact deposit amount that no other wallet load is waiting for, so two loads never share one. */
  private newDepositAmount(shipperTotalCkb: number): bigint {
    const taken = new Set(Array.from(this.loads.values()).map((l) => l.fundingRequiredShannons));
    for (let i = 0; i < 20; i++) {
      const amount = FundingService.requiredShannons(shipperTotalCkb);
      if (!taken.has(amount.toString())) return amount;
    }
    return FundingService.requiredShannons(shipperTotalCkb);
  }

  /**
   * Wallet loads saved before the exact-amount rule have no amount. A funded one keeps what it was verified for;
   * an unfunded one gets a fresh unique amount, saved, so what the shipper is shown never changes again.
   */
  private fillDepositAmount(load: LoadRecord): void {
    if (load.fundingMode !== "wallet") {
      load.fundingRequiredShannons = null;
      load.fundingRequiredCkbExact = null;
      return;
    }
    if (!load.fundingRequiredShannons) {
      const row = this.db.getFunding(load.id);
      const amount = row ? ckbStringToShannons(row.amountCkb) : this.newDepositAmount(load.shipperTotalCkb);
      load.fundingRequiredShannons = amount.toString();
      this.db.saveLoad(load);
    }
    load.fundingRequiredCkbExact = FundingService.exactCkb(BigInt(load.fundingRequiredShannons));
  }

  /** A load id that is not in use yet (NT- plus four digits). */
  private newLoadId(): string {
    for (let i = 0; i < 50; i++) {
      const id = `NT-${Math.floor(1000 + Math.random() * 9000)}`;
      if (!this.loads.has(id)) return id;
    }
    return `NT-${Date.now().toString().slice(-8)}`;
  }

  /** A load by id, or undefined. For read-only callers such as the assistant. */
  findLoad(loadId: string): LoadRecord | undefined {
    return this.loads.get(loadId);
  }

  /** Raw data the passport is computed from. */
  getPassportSource(): { loads: LoadRecord[]; receipts: PodReceipt[] } {
    return { loads: Array.from(this.loads.values()), receipts: this.db.listReceipts() };
  }

  subscribe(listener: (snapshot: SystemSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private broadcast() {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private pushEvent(
    load: LoadRecord,
    actor: TimelineEvent["actor"],
    kind: TimelineEvent["kind"],
    title: string,
    detail: string,
    meta?: TimelineEvent["meta"]
  ) {
    const ev: TimelineEvent = {
      id: `ev-${crypto.randomBytes(6).toString("hex")}`,
      loadId: load.id,
      actor,
      kind,
      title,
      detail,
      timestamp: new Date().toISOString(),
      meta,
    };
    load.events.push(ev);
    load.updatedAt = ev.timestamp;
    this.db.addEvent(ev);
    this.db.saveLoad(load);
  }

  private getLoadOrThrow(loadId: string): LoadRecord {
    const load = this.loads.get(loadId);
    if (!load) throw new Error(`Load ${loadId} not found`);
    return load;
  }

  getSnapshot(): SystemSnapshot {
    return {
      engineMode: this.gateway.mode,
      engineLabel: this.gateway.engineLabel,
      assets: [...this.gateway.supportedAssets],
      network: "CKB Pudge Testnet + Fiber v0.10.1",
      demoTools: demoToolsEnabled(),
      deposit: this.funding.chain.deposit(),
      demoClockLabel: `Testnet clock: ${this.freeTimeSec}s = 2h free time, one ${this.detentionTickIntervalSec}s tick = 1 min of detention`,
      nodes: this.gateway.getNodes(),
      channels: this.channels,
      activeLoadId: this.activeLoadId,
      loads: Array.from(this.loads.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      receipts: this.db.listReceipts(),
      updatedAt: new Date().toISOString(),
    };
  }

  createLoad(input: {
    reference?: string;
    origin: string;
    destination: string;
    equipment: string;
    shipperName: string;
    brokerName: string;
    carrierName: string;
    dockName: string;
    /** What the load settles in. Defaults to CKB. */
    asset?: Asset;
    /** Whole units of `asset`. */
    carrierNetCkb: number;
    brokerFeeBps: number;
    freeTimeSec?: number;
    detentionRateCkbPerTick?: number;
    /** Real hours of free time; mapped to testnet-clock seconds (see detentionDemoMapping). */
    detentionFreeHours?: number;
    /** Detention rate per real hour in units of `asset`; mapped to units per tick. */
    detentionRateCkbPerHour?: number;
    carrierAddress?: string | null;
    /** "wallet" or "pool"; anything else is refused. Left out: wallet when the server can take deposits, else pool. */
    fundingMode?: unknown;
  }): LoadRecord {
    const asset = input.asset ?? "CKB";
    if (!isAsset(asset)) throw new Error(`asset must be one of ${ASSETS.join(", ")}`);
    if (!this.gateway.supportedAssets.includes(asset)) {
      throw new CoordinatorError(
        409,
        "ASSET_UNAVAILABLE",
        `${asset} settlement is not available on this server: its three Fiber channels are not open`
      );
    }
    const fundingMode = this.resolveFundingMode(asset, input.fundingMode);
    if (fundingMode === "wallet") {
      // The payout address is not needed yet: the carrier confirms it on its own link before the load can lock.
      if (!(input.carrierNetCkb >= MIN_WALLET_CARRIER_NET_CKB)) {
        throw new CoordinatorError(
          400,
          "CARRIER_NET_TOO_SMALL",
          `A wallet-funded load pays the carrier at least ${MIN_WALLET_CARRIER_NET_CKB} CKB, because a CKB cell needs at least 61 CKB`
        );
      }
    }
    const mapped = detentionDemoMapping(input.detentionFreeHours, input.detentionRateCkbPerHour, asset);
    const load = this.buildLoadRecord({ ...input, asset, fundingMode, ...mapped });
    // The amount is first committed here, so this is where the custody cap refuses an over-cap load (nothing is saved yet).
    if (load.fundingRequiredShannons) this.custody.assertCap(BigInt(load.fundingRequiredShannons));
    this.loads.set(load.id, load);
    this.activeLoadId = load.id;
    this.db.saveLoad(load);
    this.pushEvent(
      load,
      "shipper",
      "info",
      `Bill of Lading ${load.reference} created`,
      `${load.origin} → ${load.destination} (${load.equipment}) · ${load.carrierNetCkb} ${load.asset} carrier net + ${(load.brokerFeeBps / 100).toFixed(1)}% disclosed broker hop fee`
    );
    this.broadcast();
    return load;
  }

  /**
   * Which funding mode a new load gets. nUSD is always pool. A CKB load is paid from a wallet deposit when
   * this server can take one; "pool" for CKB is an explicit test path that needs NETO_DEMO_TOOLS=1.
   */
  resolveFundingMode(asset: Asset, requested: unknown): FundingMode {
    const given = requested === undefined || requested === null || requested === "" ? null : requested;
    if (given !== null && given !== "wallet" && given !== "pool") {
      throw new CoordinatorError(400, "INVALID_FUNDING_MODE", 'fundingMode must be "wallet" or "pool"');
    }
    if (asset !== "CKB") {
      if (given === "wallet") {
        throw new CoordinatorError(400, "WALLET_FUNDING_CKB_ONLY", "Wallet funding works for CKB loads only; nUSD is funded from the test pool");
      }
      return "pool";
    }
    if (given === "pool") {
      if (!demoToolsEnabled()) {
        throw new CoordinatorError(400, "POOL_FUNDING_DISABLED", "Pool funding is a test path and is disabled on this server");
      }
      return "pool";
    }
    if (this.funding.chain.deposit()) return "wallet";
    if (given === "wallet") {
      throw new CoordinatorError(409, "FUNDING_UNAVAILABLE", "This server has no deposit address, so it cannot take wallet funding");
    }
    return "pool";
  }

  /** Checks the deposit on chain. `pending`: not in a block yet, ask again. */
  async verifyFunding(loadId: string, txHash: unknown): Promise<{ load: LoadRecord; pending: boolean }> {
    const load = this.getLoadOrThrow(loadId);
    // Checked again at verify: other deposits may have landed since the draft was made. Only for a draft that can still take a deposit.
    if (load.fundingMode === "wallet" && load.status === "DRAFT" && load.fundingRequiredShannons && !this.db.getFunding(load.id)) {
      this.custody.assertCap(BigInt(load.fundingRequiredShannons));
    }
    const outcome = await this.funding.verify(load, txHash);
    return { load, pending: outcome === "pending" };
  }

  retryPayout(loadId: string): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    this.funding.retryPayout(load);
    return load;
  }

  retryRefund(loadId: string): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    this.funding.retryRefund(load);
    return load;
  }

  /** The owner drops a draft. A funded draft is refunded on chain to the address that paid. */
  cancelDraft(loadId: string): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    if (load.status !== "DRAFT") {
      throw new CoordinatorError(
        409,
        "NOT_DRAFT",
        `Only a draft can be cancelled this way (status=${load.status}); a locked load is released or rejected at the dock`
      );
    }
    load.status = "CANCELLED";
    load.updatedAt = new Date().toISOString();
    this.db.saveLoad(load);
    this.pushEvent(
      load,
      "shipper",
      "cancelled",
      "Load cancelled before escrow was locked",
      load.funding ? "The deposit is being refunded on chain." : "No deposit had been made."
    );
    this.funding.startRefund(load);
    this.broadcast();
    this.webhooks.notifyLoad("load.cancelled", load);
    return load;
  }

  /** Resolves once no payout or refund is running. */
  whenFundingIdle(): Promise<void> {
    return this.funding.whenIdle();
  }

  /**
   * Makes the two capability tokens of a load and stores only their SHA-256 hashes.
   * The plain tokens are returned once, to the creator, and cannot be read again.
   */
  issueTokens(loadId: string): Record<TokenRole, string> {
    this.getLoadOrThrow(loadId);
    const tokens = {
      owner: crypto.randomBytes(32).toString("hex"),
      dock: crypto.randomBytes(32).toString("hex"),
      carrier: crypto.randomBytes(32).toString("hex"),
    };
    for (const role of ["owner", "dock", "carrier"] as const) {
      this.db.saveTokenHash(loadId, role, hashToken(tokens[role]));
    }
    return tokens;
  }

  /**
   * The dock exchanges the token from its invite link for a fresh one. The old token stops working,
   * so whoever made the invite cannot keep acting as the dock after the real dock has opened it.
   */
  claimDockToken(loadId: string): string {
    return this.claimToken(loadId, "dock");
  }

  /** Same swap for the carrier's invite link. */
  claimCarrierToken(loadId: string): string {
    return this.claimToken(loadId, "carrier");
  }

  private claimToken(loadId: string, role: "dock" | "carrier"): string {
    this.getLoadOrThrow(loadId);
    const fresh = crypto.randomBytes(32).toString("hex");
    this.db.saveTokenHash(loadId, role, hashToken(fresh));
    return fresh;
  }

  /**
   * The carrier confirms where it gets paid, from its own link. The address is checked by the caller.
   * Only while the load is a draft, so nobody can move the payout after money is locked.
   */
  confirmCarrierAddress(loadId: string, address: string): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    if (load.status !== "DRAFT") {
      throw new CoordinatorError(
        409,
        "CARRIER_ADDRESS_LOCKED",
        "The payout address can only be set before escrow is locked"
      );
    }
    load.carrierAddress = address;
    load.carrierAddressConfirmedAt = new Date().toISOString();
    load.updatedAt = load.carrierAddressConfirmedAt;
    this.pushEvent(
      load,
      "carrier",
      "info",
      "Carrier confirmed where it gets paid",
      `Payout address ${address.slice(0, 12)}…${address.slice(-6)}, set from the carrier's own link. The dispatcher cannot change it.`
    );
    this.db.saveLoad(load);
    this.broadcast();
    return load;
  }

  /** A wallet-funded load pays the carrier on chain, so the carrier must have confirmed the address first. */
  private assertCarrierConfirmed(load: LoadRecord): void {
    if (load.fundingMode !== "wallet" || load.carrierAddressConfirmedAt) return;
    throw new CoordinatorError(
      409,
      "CARRIER_ADDRESS_UNCONFIRMED",
      "The carrier has not confirmed where it gets paid. Send it the carrier link and wait for it to confirm."
    );
  }

  /** Constant-time check. Loads without stored tokens (created before role tokens) never pass. */
  checkToken(loadId: string, role: TokenRole, token: string): boolean {
    const stored = this.db.getTokenHash(loadId, role);
    if (!stored) return false;
    const given = Buffer.from(hashToken(token), "hex");
    const wanted = Buffer.from(stored, "hex");
    return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
  }

  /**
   * The dock registers H = SHA256(R). R is made on the dock's own device and never sent.
   * Only while the load is a draft; a second call replaces the first.
   */
  registerDockHash(loadId: string, paymentHash: unknown): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    if (load.status !== "DRAFT") {
      throw new CoordinatorError(
        409,
        "NOT_DRAFT",
        `The release hash can only be registered before escrow is locked (status=${load.status})`
      );
    }
    if (!ConsigneeVault.isHex32(paymentHash)) {
      throw new Error("paymentHash must be H = SHA256(R): 0x followed by 64 hex characters");
    }
    load.dockHash = paymentHash.toLowerCase();
    load.dockHashSource = "dock-device";
    this.pushEvent(
      load,
      "dock",
      "info",
      "Receiving dock registered its release hash from its own device",
      `Neto received only H = ${load.dockHash.slice(0, 14)}…. The key R stays on the dock's device.`
    );
    this.broadcast();
    return load;
  }

  /**
   * Lock the 3-hop hold payment to the dock's hash H.
   * H is the one the dock registered. A dispatching system that got H from the dock elsewhere
   * may pass it here instead (integration path). Neto never sees R.
   */
  async dispatchAndLock(loadId: string, bodyHash?: unknown): Promise<LoadRecord> {
    const load = this.getLoadOrThrow(loadId);
    assertCanTransition(load.status, "LOCKED", "dispatchAndLock");
    this.funding.assertFundedForLock(load);
    this.assertCarrierConfirmed(load);
    const supplied = bodyHash === undefined || bodyHash === null || bodyHash === "" ? null : bodyHash;
    if (supplied !== null && !ConsigneeVault.isHex32(supplied)) {
      throw new Error("paymentHash must be H = SHA256(R): 0x followed by 64 hex characters");
    }
    const suppliedHash = supplied === null ? null : (supplied as string).toLowerCase();
    if (load.dockHash && suppliedHash && load.dockHash !== suppliedHash) {
      throw new CoordinatorError(
        409,
        "DOCK_HASH_MISMATCH",
        "The supplied hash differs from the one the dock registered"
      );
    }
    const paymentHash = load.dockHash ?? suppliedHash;
    if (!paymentHash) {
      throw new CoordinatorError(
        409,
        "DOCK_HASH_MISSING",
        "The dock has not registered its release key yet"
      );
    }
    const reused = Array.from(this.loads.values()).some(
      (l) => l.id !== load.id && l.paymentHash === paymentHash && isInFlightStatus(l.status)
    );
    if (reused) {
      throw new Error(
        "This payment hash is already locked for another load. The dock must create a fresh key for each load."
      );
    }

    const beforeChannels = channelsFor(await this.gateway.refreshChannels(), load.asset);
    const beforeShipperTlc = beforeChannels[0].offeredTlcCkb;
    const beforeBrokerTlc = beforeChannels[1].offeredTlcCkb;

    const locked = await this.gateway.lockThreeHopHoldInvoice({
      loadId: load.id,
      description: `Neto Load #${load.id} | ${load.origin} -> ${load.destination} | 3-Hop Hold Escrow`,
      paymentHash,
      asset: load.asset,
      carrierNetCkb: load.carrierNetCkb,
      brokerFeeBps: load.brokerFeeBps,
    });

    // Enforce zero-broker-custody TLC invariant on the exact delta locked by THIS shipment
    // (supports multiple concurrent loads in escrow simultaneously; auto-cancels if violated)
    const lockedChannels = channelsFor(locked.channels, load.asset);
    const shipperTlcDelta = Number((lockedChannels[0].offeredTlcCkb - beforeShipperTlc).toFixed(4));
    const brokerTlcDelta = Number((lockedChannels[1].offeredTlcCkb - beforeBrokerTlc).toFixed(4));
    try {
      assertZeroBrokerCustody({
        shipperOfferedTlcCkb: shipperTlcDelta,
        brokerOfferedTlcCkb: brokerTlcDelta,
        carrierNetCkb: load.carrierNetCkb,
        brokerFeeCkb: locked.brokerFeeCkb,
      });
    } catch (err) {
      await this.gateway.cancelHoldInvoice(paymentHash).catch(() => {});
      throw err;
    }

    this.channels = locked.channels;
    // Only now, so a failed lock leaves the draft as it was and the dock can still register.
    if (!load.dockHash) {
      load.dockHash = paymentHash;
      load.dockHashSource = "integration";
    }
    load.paymentHash = paymentHash;
    load.invoiceAddress = locked.invoiceAddress;
    load.status = "LOCKED";
    load.holdExpiresAt = new Date(this.now() + this.holdTtlMs).toISOString();
    load.freeTimeRemainingSec = load.freeTimeTotalSec;
    load.updatedAt = new Date().toISOString();
    this.db.saveLoad(load);

    // A dock-device hash already has its own event from registerDockHash.
    if (load.dockHashSource === "integration") {
      this.pushEvent(
        load,
        "system",
        "info",
        "Release hash H supplied by the dispatching system (API)",
        `Neto received only H = ${paymentHash.slice(0, 14)}…. Nobody can claim this payment until the key R is released at delivery.`
      );
    }
    this.pushEvent(
      load,
      "shipper",
      "lock",
      `3-Hop Hold Invoice locked (${locked.shipperTotalCkb} ${load.asset})`,
      `dry_run verified exact ${(load.brokerFeeBps / 100).toFixed(1)}% (${locked.dryRunFeeCkb} ${load.asset}) broker hop fee. Shipper -> Broker (${locked.shipperTotalCkb} ${load.asset}) -> Carrier (${locked.carrierNetCkb} ${load.asset}) HELD IN TRANSIT (0% broker custody).`
    );

    this.activeLoadId = load.id;
    this.broadcast();
    return load;
  }

  async simulateRogueBrokerAttack(loadId: string): Promise<{
    rejected: true;
    error: string;
    brokerRpcError: string;
    forgedPreimageError: string;
    invoiceStillReceived: boolean;
    load: LoadRecord;
  }> {
    const load = this.getLoadOrThrow(loadId);
    if (!isInFlightStatus(load.status) || !load.paymentHash) {
      throw new Error(
        `Load must be held in-flight to simulate rogue broker theft (status=${load.status})`
      );
    }

    const res = await this.gateway.attemptRogueBrokerClaim(load.paymentHash);
    const combinedError = `${res.brokerRpcError} | ${res.forgedPreimageError}`;

    load.brokerAttackAttempts += 1;
    load.lastAttackError = combinedError;
    load.updatedAt = new Date().toISOString();
    this.db.saveLoad(load);

    this.pushEvent(
      load,
      "broker",
      "attack_blocked",
      "Broker node tried to claim the payment without the dock's key: rejected",
      `The broker's fnn node called settle_invoice with a forged key. Fiber rejected it (${res.brokerRpcError}). The carrier's hold invoice is still Received, so the broker never holds the carrier's money.`,
      {
        forgedPreimage: res.forgedPreimage.slice(0, 18),
        invoiceStillReceived: res.invoiceStillReceived,
      }
    );

    this.broadcast();
    return {
      rejected: true,
      error: combinedError,
      brokerRpcError: res.brokerRpcError,
      forgedPreimageError: res.forgedPreimageError,
      invoiceStillReceived: res.invoiceStillReceived,
      load,
    };
  }

  arriveAtDock(loadId: string): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    assertCanTransition(load.status, "AT_DOCK", "arriveAtDock");

    load.status = "AT_DOCK";
    load.freeTimeRemainingSec = load.freeTimeTotalSec;
    this.pushEvent(
      load,
      "dock",
      "info",
      `Dock confirmed the truck at the door (${load.dockName})`,
      `Free unloading window started (${load.freeTimeTotalSec}s demo = 2h real). Detention meter armed at ${load.detentionRateCkbPerTick} ${load.asset}/tick (0% broker skim).`
    );
    this.broadcast();

    this.startMeter(load, load.freeTimeTotalSec, 0);
    return load;
  }

  /** Runs the free-time countdown and the detention stream. Also used to resume after a restart. */
  private startMeter(load: LoadRecord, freeTimeSec: number, ticksAlreadySent: number): void {
    this.meter.start(
      load.id,
      {
        freeTimeSec,
        ticksAlreadySent,
        tickIntervalMs: load.detentionTickIntervalSec * 1000,
        maxTicks: this.maxDetentionTicks,
        countdownStepMs: this.countdownStepMs,
      },
      {
        onCountdownTick: (remaining) => {
          const current = this.loads.get(load.id);
          if (!current || current.status !== "AT_DOCK") return;
          current.freeTimeRemainingSec = remaining;
          current.updatedAt = new Date().toISOString();
          this.db.saveLoad(current);
          if (remaining > 0) this.broadcast();
        },
        onFreeTimeExpired: () => {
          const current = this.loads.get(load.id);
          if (!current || current.status !== "AT_DOCK") return;
          assertCanTransition(current.status, "DETENTION", "freeTimeExpired");
          current.status = "DETENTION";
          current.freeTimeRemainingSec = 0;
          this.pushEvent(
            current,
            "system",
            "detention",
            "Free time expired — Live Detention Meter ACTIVE",
            `Streaming ${current.detentionRateCkbPerTick} ${current.asset} direct to Carrier via Fiber keysend + custom_records (0% broker skim).`
          );
          this.broadcast();
        },
        onDetentionTick: async (tickNumber) => {
          const current = this.loads.get(load.id);
          if (!current || current.status !== "DETENTION") return;
          const ts = new Date().toISOString();
          const res = await this.gateway.sendDetentionTick({
            loadId: current.id,
            tickNumber,
            asset: current.asset,
            amountCkb: current.detentionRateCkbPerTick,
            timestamp: ts,
          });
          // Re-check status in case POD revealed while tick RPC was in flight
          if (current.status !== "DETENTION") return;

          const tick: DetentionTick = {
            id: `tick-${current.id}-${tickNumber}`,
            loadId: current.id,
            tickNumber,
            amountCkb: res.amountCkb,
            brokerFeeCkb: res.brokerFeeCkb,
            elapsedMs: res.elapsedMs,
            paymentHash: res.paymentHash,
            customRecords: res.customRecords,
            timestamp: ts,
            mode: res.mode,
          };

          this.channels = res.channels;
          current.detentionTicksCount = tickNumber;
          current.detentionTotalCkb = Number(
            (current.detentionTotalCkb + tick.amountCkb).toFixed(2)
          );
          current.ticks.push(tick);
          current.updatedAt = ts;
          this.db.addTick(tick);
          this.db.saveLoad(current);
          this.broadcast();
        },
        onCapReached: (maxTicks) => {
          const current = this.loads.get(load.id);
          if (!current || current.status !== "DETENTION") return;
          this.pushEvent(
            current,
            "system",
            "info",
            `Demo detention cap reached (${maxTicks} ticks)`,
            "Automatic detention ticks stop here to keep test channel capacity. The dock can release payment at any time."
          );
          this.broadcast();
        },
        onError: (err) => {
          const current = this.loads.get(load.id);
          if (!current) return;
          this.pushEvent(
            current,
            "system",
            "info",
            "Detention tick paused",
            err.message
          );
          this.broadcast();
        },
      }
    );
  }

  /**
   * Dock checks the carrier at the door against the payee carrier on the load.
   * A double-broker books the load under its own carrier identity and hands the
   * freight to a different hauler, so the truck at the door does not match the payee.
   * On a mismatch the dock keeps its release key and the payment stays locked.
   */
  async checkCarrierAtDock(loadId: string, presentedDotInput: unknown): Promise<LoadRecord> {
    const load = this.getLoadOrThrow(loadId);
    if (!isInFlightStatus(load.status)) {
      throw new Error(`Load ${loadId} is not in escrow (status=${load.status})`);
    }
    const expectedDot = payeeDot(load.carrierName);
    const presentedDot = normalizeDot(presentedDotInput);
    if (!presentedDot) {
      throw new Error("Enter the USDOT number shown on the truck or the driver's paperwork");
    }
    const match = expectedDot !== null && presentedDot === expectedDot;
    let fmcsa: FmcsaRecord | null = null;
    try {
      fmcsa = await lookupCarrier(presentedDot);
    } catch {
      fmcsa = null;
    }
    load.carrierCheck = {
      expectedDot: expectedDot ?? "unknown",
      presentedDot,
      match,
      checkedAt: new Date().toISOString(),
      fmcsa,
    };
    if (!match) load.brokerAttackAttempts += 1;
    this.pushEvent(
      load,
      "dock",
      match ? "info" : "attack_blocked",
      match
        ? `Carrier verified at the door (${presentedDot})`
        : `Carrier mismatch at the door: ${presentedDot}, payee is ${expectedDot ?? "unknown"}`,
      match
        ? blocksRelease(fmcsa)
          ? `The truck matches the payee, but FMCSA shows its operating authority as ${fmcsa!.authority}. The dock must not release the key.`
          : "The truck at the door is the carrier this load pays. The dock can release its key."
        : "Possible double-brokered load. The dock keeps its release key, so nobody can claim the payment. The shipper can cancel and pay the real hauler."
    );
    this.broadcast();
    return load;
  }

  private assertReleasable(load: LoadRecord, preimage: unknown): string {
    assertCanTransition(load.status, "SETTLED", "settle");
    const preimageR = ConsigneeVault.assertRelease(load.id, load.paymentHash, preimage);
    if (!load.carrierCheck) {
      throw new Error(
        `Check the carrier at the door before releasing the key (payee ${payeeDot(load.carrierName) ?? load.carrierName}).`
      );
    }
    if (!load.carrierCheck.match) {
      throw new Error(
        `The last carrier check failed (${load.carrierCheck.presentedDot} at the door, payee ${load.carrierCheck.expectedDot}). Verify the right carrier before releasing the key.`
      );
    }
    const f = load.carrierCheck.fmcsa;
    if (blocksRelease(f)) {
      throw new Error(
        `FMCSA shows carrier ${f!.dot} as ${f!.authority === "INACTIVE" ? "INACTIVE (no operating authority)" : "NOT FOUND"}. The key cannot be released to a carrier without active authority.`
      );
    }
    return preimageR;
  }

  /** Dock releases R and Neto's hosted carrier node calls settle_invoice(H, R). */
  async revealPodAndSettle(
    loadId: string,
    preimage: unknown,
    inspectionInput?: InspectionInput
  ): Promise<LoadRecord> {
    const load = this.getLoadOrThrow(loadId);
    const preimageR = this.assertReleasable(load, preimage);
    this.meter.stop(load.id);
    const settled = await this.gateway.settleHoldInvoice(load.paymentHash!, preimageR);
    return this.finalizeSettlement(load, preimageR, settled, inspectionInput, "hosted-node");
  }

  /**
   * The carrier already called settle_invoice(H, R) on its own fnn node.
   * Neto checks R, waits for the shipper's payment to show Success, then records the receipt.
   */
  async confirmOwnNodeSettlement(
    loadId: string,
    preimage: unknown,
    inspectionInput?: InspectionInput
  ): Promise<LoadRecord> {
    const load = this.getLoadOrThrow(loadId);
    const preimageR = ConsigneeVault.assertRelease(load.id, load.paymentHash, preimage);
    assertCanTransition(load.status, "SETTLED", "confirmOwnNodeSettlement");
    this.meter.stop(load.id);
    const settled = await this.gateway.awaitExternalSettlement(load.paymentHash!, preimageR);
    return this.finalizeSettlement(load, preimageR, settled, inspectionInput, "own-node");
  }

  private async finalizeSettlement(
    load: LoadRecord,
    preimageR: string,
    settled: { settleElapsedMs: number; channels: ChannelSnapshot[] },
    inspectionInput: InspectionInput | undefined,
    settledVia: "hosted-node" | "own-node"
  ): Promise<LoadRecord> {
    if (!load.paymentHash) throw new Error(`Load ${load.id} has no payment hash`);
    load.settledVia = settledVia;
    this.channels = settled.channels;
    const settledAt = new Date().toISOString();
    // Blank stays blank: the receipt must never hold a value the dock did not enter.
    const sealNumber = inspectionInput?.sealNumber?.trim() || NOT_RECORDED;
    const reeferTempF = inspectionInput?.reeferTempF?.trim() || NOT_RECORDED;
    const inspectorName = inspectionInput?.inspectorName?.trim() || NOT_RECORDED;

    load.preimageRevealed = preimageR;
    // For own-node settles Neto only observes the result, so it does not claim a settle time.
    load.settleElapsedMs = settledVia === "own-node" ? null : settled.settleElapsedMs;
    load.status = "SETTLED";
    load.holdExpiresAt = null;
    load.inspection = {
      sealNumber,
      reeferTempF,
      inspectorName,
      condition: "INTACT",
      notes: inspectionInput?.notes?.trim() || "",
      inspectedAt: settledAt,
    };
    load.updatedAt = settledAt;

    const pushSettledEvent = () =>
      this.pushEvent(
        load,
        "dock",
        "settled",
        `POD Verified (Seal ${sealNumber} · ${reeferTempF}) → ${settledVia === "own-node" ? "settled on the carrier node" : `Cleared in ${settled.settleElapsedMs}ms`}`,
        `Inspector ${inspectorName} released the key. ${
          settledVia === "own-node"
            ? "The carrier settled on its own fnn node."
            : "Neto's hosted carrier node settled."
        } Carrier +${load.carrierNetCkb} ${load.asset} freight (+${load.detentionTotalCkb} ${load.asset} detention). Broker earned exact +${load.brokerFeeCkb} ${load.asset} (${(load.brokerFeeBps / 100).toFixed(1)}%).`
      );

    // Write the receipt cell on CKB Pudge testnet via @ckb-ccc/core.
    const mintInput = {
      loadId: load.id,
      corridor: `${load.origin} -> ${load.destination}`,
      paymentHash: load.paymentHash,
      preimage: preimageR,
      // CKB cells stay byte-for-byte what they were (a cell byte costs 1 CKB, and a cell with no asset is CKB).
      ...(load.asset !== "CKB" ? { asset: load.asset } : {}),
      sealNumber,
      reeferTempF,
      inspectorName,
      shipperPaidCkb: load.shipperTotalCkb,
      brokerFeeCkb: load.brokerFeeCkb,
      brokerFeeBps: load.brokerFeeBps,
      carrierNetCkb: load.carrierNetCkb,
      detentionTicks: load.detentionTicksCount,
      detentionTotalCkb: load.detentionTotalCkb,
      settledAt,
    };

    // The Fiber payment has already settled and cannot be undone, so a failed mint is retried.
    // In live mode a receipt that never reached CKB is reported as missing, never replaced by a simulated one.
    let minted;
    let mintError: Error | null = null;
    for (let attempt = 1; attempt <= 3 && !minted; attempt++) {
      try {
        minted = await this.minter.mintPodReceiptCell(mintInput, { carrierAddress: load.carrierAddress });
      } catch (err) {
        mintError = err as Error;
        if (attempt < 3) await new Promise((r) => setTimeout(r, this.mintRetryDelayMs));
      }
    }
    if (!minted) {
      if (this.minter instanceof SimulatedCkbPodCellMinter) throw mintError;
      pushSettledEvent();
      // A wallet load's payout spends from the same wallet as the receipt, so only loads with no on-chain payout
      // retry the receipt in the background. The two transactions would otherwise race for the same cells.
      const retryLater = load.fundingMode !== "wallet";
      this.pushEvent(
        load,
        "system",
        "info",
        retryLater ? "CKB receipt delayed" : "CKB receipt not written",
        retryLater
          ? `The payment settled on Fiber, but the CKB node did not answer (${mintError?.message ?? "unknown error"}). Neto tries again over the next few minutes.`
          : `The payment settled on Fiber, but the receipt cell could not be written to CKB after 3 tries: ${mintError?.message ?? "unknown error"}. No on-chain receipt exists for this load.`
      );
      this.db.saveLoad(load);
      if (retryLater) {
        this.retryReceiptLater(load.id, mintInput, { preimageR, sealNumber, reeferTempF, inspectorName, settledAt });
      }
      this.funding.startPayout(load);
      this.broadcast();
      this.webhooks.notifyLoad("load.settled", load);
      return load;
    }

    pushSettledEvent();
    const receipt = this.recordReceipt(load, minted, { preimageR, sealNumber, reeferTempF, inspectorName, settledAt });

    this.broadcast();
    this.webhooks.notifyLoad("load.settled", load);

    // The payout comes from the same carrier wallet as the receipt, so it waits for the receipt's block.
    // It runs in the background: a payout problem never changes the settlement that already happened.
    const receiptCommit = this.watchReceiptCommit(load.id, minted, receipt);
    this.funding.startPayout(load, receiptCommit ?? undefined);

    return load;
  }

  /** Saves a minted receipt on the load and in the receipts table, and puts it on the timeline. */
  private recordReceipt(
    load: LoadRecord,
    minted: Awaited<ReturnType<PodCellMinter["mintPodReceiptCell"]>>,
    ctx: { preimageR: string; sealNumber: string; reeferTempF: string; inspectorName: string; settledAt: string }
  ): PodReceipt {
    const { preimageR, sealNumber, reeferTempF, inspectorName, settledAt } = ctx;
    load.ckbReceiptTxHash = minted.txHash;
    load.ckbExplorerUrl = minted.explorerUrl;
    this.db.saveLoad(load);

    const receipt: PodReceipt = {
      id: `rcpt-${load.id}-${Date.now()}`,
      loadId: load.id,
      corridor: minted.payload.corridor,
      asset: load.asset,
      proto: minted.payload.proto,
      paymentHash: load.paymentHash!,
      preimage: preimageR,
      podHash: minted.payload.podHash,
      sealNumber,
      reeferTempF,
      inspectorName,
      shipperPaidCkb: load.shipperTotalCkb,
      brokerFeeCkb: load.brokerFeeCkb,
      brokerFeeBps: load.brokerFeeBps,
      carrierNetCkb: load.carrierNetCkb,
      detentionTicks: load.detentionTicksCount,
      detentionTotalCkb: load.detentionTotalCkb,
      txHash: minted.txHash,
      blockHash: minted.blockHash,
      txStatus: minted.txStatus,
      explorerUrl: minted.explorerUrl,
      settledAt,
      source: minted.source,
    };
    this.db.saveReceipt(receipt);

    this.pushEvent(
      load,
      "system",
      "receipt",
      minted.source === "REAL_PUDGE_LIVE"
        ? `Receipt cell written on CKB Pudge (${minted.dataBytesLength} bytes)`
        : "Receipt recorded (sandbox, not on chain)",
      `tx=${minted.txHash.slice(0, 18)}… · podHash=${minted.payload.podHash.slice(0, 14)}… · Independently verifiable via testnet.ckb.dev/rpc.`
    );
    return receipt;
  }

  /** Marks the receipt committed once its Pudge block lands. Returns the wait, or null for a sandbox receipt. */
  private watchReceiptCommit(
    loadId: string,
    minted: Awaited<ReturnType<PodCellMinter["mintPodReceiptCell"]>>,
    receipt: PodReceipt
  ): Promise<unknown> | null {
    const receiptCommit = minted.source === "REAL_PUDGE_LIVE" ? this.minter.waitForCommit(minted.txHash) : null;
    if (receiptCommit) {
      void receiptCommit.then((committed) => {
        if (!committed) return;
        receipt.blockHash = committed.blockHash;
        receipt.txStatus = "committed";
        this.db.saveReceipt(receipt);
        const current = this.loads.get(loadId);
        if (current && current.ckbReceiptTxHash === minted.txHash) {
          this.pushEvent(
            current,
            "system",
            "receipt",
            "CKB Pudge POD Receipt Cell COMMITTED on-chain",
            `Confirmed in block ${committed.blockHash.slice(0, 16)}… · Output cell #0 locked to Carrier script.`
          );
        }
        this.broadcast();
      });
    }
    return receiptCommit;
  }

  /**
   * Tries the receipt again after a CKB RPC failure: at 15 s, 45 s, 105 s and 225 s after settlement.
   * Only for loads with no on-chain payout. The timers never keep the process alive.
   */
  private retryReceiptLater(
    loadId: string,
    mintInput: Parameters<PodCellMinter["mintPodReceiptCell"]>[0],
    ctx: { preimageR: string; sealNumber: string; reeferTempF: string; inspectorName: string; settledAt: string }
  ): void {
    const delays = this.receiptRetryDelaysMs;
    const attempt = async (i: number): Promise<void> => {
      const load = this.loads.get(loadId);
      if (!load || load.ckbReceiptTxHash) return;
      try {
        const minted = await this.minter.mintPodReceiptCell(mintInput, { carrierAddress: load.carrierAddress });
        const receipt = this.recordReceipt(load, minted, ctx);
        this.watchReceiptCommit(loadId, minted, receipt);
        this.broadcast();
      } catch (err) {
        if (i + 1 < delays.length) {
          setTimeout(() => void attempt(i + 1), delays[i + 1]).unref();
          return;
        }
        this.pushEvent(
          load,
          "system",
          "info",
          "CKB receipt not written",
          `The payment settled on Fiber, but the receipt cell could not be written to CKB after ${3 + delays.length} tries: ${(err as Error).message}. No on-chain receipt exists for this load.`
        );
        this.db.saveLoad(load);
        this.broadcast();
      }
    };
    setTimeout(() => void attempt(0), delays[0]).unref();
  }

  async rejectDamagedLoad(
    loadId: string,
    rejection?: { reason?: string; inspectorName?: string }
  ): Promise<LoadRecord> {
    const load = this.getLoadOrThrow(loadId);
    assertCanTransition(load.status, "CANCELLED", "rejectDamagedLoad");
    if (!load.paymentHash) {
      throw new Error(`Load ${loadId} has no locked payment_hash`);
    }

    this.meter.stop(load.id);
    const cancelled = await this.gateway.cancelHoldInvoice(load.paymentHash);

    const now = new Date().toISOString();
    const reason = rejection?.reason?.trim() || "No reason given";
    const inspectorName = rejection?.inspectorName?.trim() || NOT_RECORDED;

    this.channels = cancelled.channels;
    load.cancelElapsedMs = cancelled.cancelElapsedMs;
    load.status = "CANCELLED";
    load.holdExpiresAt = null;
    load.inspection = {
      sealNumber: "REJECTED",
      reeferTempF: "Out of spec",
      inspectorName,
      condition: "DAMAGED",
      notes: reason,
      inspectedAt: now,
    };
    load.updatedAt = now;
    this.db.saveLoad(load);

    this.pushEvent(
      load,
      "dock",
      "cancelled",
      `Cargo rejected (${reason}) → cancel_invoice (${cancelled.cancelElapsedMs}ms)`,
      `Inspector ${inspectorName} rejected load. Hold Invoice cancelled on Carrier node; Shipper's ${load.shipperTotalCkb} ${load.asset} unlocked instantaneously.`
    );

    this.funding.startRejectionReview(load, reason);
    this.broadcast();
    this.webhooks.notifyLoad("load.cancelled", load);
    return load;
  }

  /** The dock or the carrier attaches evidence to a rejection that is under review. */
  addDisputeEvidence(loadId: string, party: "dock" | "carrier", noteInput: unknown, imageInput: unknown): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    this.funding.addEvidence(load, party, parseNote(noteInput), parseImage(imageInput), MAX_ITEMS_PER_PARTY);
    return load;
  }

  listDisputeEvidence(loadId: string) {
    this.getLoadOrThrow(loadId);
    return this.db.listEvidence(loadId);
  }

  /** The carrier contests a dock rejection while its review window is open. */
  contestRejection(loadId: string, note: unknown): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    this.funding.contest(load, note);
    return load;
  }

  /** The operator decides a contested rejection. See FundingService.resolve. */
  resolveDispute(loadId: string, input: { outcome?: unknown; carrierPayCkb?: unknown; note?: unknown }): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    this.funding.resolve(load, input);
    return load;
  }

  async resetLoad(loadId: string): Promise<LoadRecord> {
    const existing = this.getLoadOrThrow(loadId);
    if (existing.funding && existing.status !== "DRAFT" && !isInFlightStatus(existing.status)) {
      throw new CoordinatorError(409, "FUNDED_LOAD_FINAL", "A funded load that has settled or been cancelled cannot be reset");
    }
    this.meter.stop(loadId);

    // If resetting while a live Hold TLC is still in-flight, cancel it on fnn so funds unlock!
    if (isInFlightStatus(existing.status) && existing.paymentHash) {
      try {
        await this.gateway.cancelHoldInvoice(existing.paymentHash);
      } catch {
        // Ignore if already cancelled or expired
      }
    }

    this.db.clearLoadChildren(loadId);

    const fresh = this.buildLoadRecord({
      id: existing.id,
      origin: existing.origin,
      destination: existing.destination,
      equipment: existing.equipment,
      shipperName: existing.shipperName,
      brokerName: existing.brokerName,
      carrierName: existing.carrierName,
      dockName: existing.dockName,
      carrierAddress: existing.carrierAddress ?? null,
      carrierAddressConfirmedAt: existing.carrierAddressConfirmedAt ?? null,
      asset: existing.asset,
      carrierNetCkb: existing.carrierNetCkb,
      brokerFeeBps: existing.brokerFeeBps,
      fundingMode: existing.fundingMode,
      fundingRequiredShannons: existing.fundingRequiredShannons,
    });
    this.funding.refresh(fresh); // the deposit stays with the load
    this.loads.set(fresh.id, fresh);
    this.db.saveLoad(fresh);
    this.channels = await this.gateway.rebalanceForDemo(fresh.carrierNetCkb + 10, fresh.asset);
    this.activeLoadId = fresh.id;
    this.broadcast();
    return fresh;
  }

  async rebalanceChannels(): Promise<ChannelSnapshot[]> {
    this.channels = await this.gateway.rebalanceForDemo();
    this.broadcast();
    return this.channels;
  }

  // ------------------------------------------------------------ hold expiry

  private startExpiryWatcher() {
    if (this.expiryTimer || this.expiryCheckMs <= 0) return;
    this.expiryTimer = setInterval(() => void this.checkExpiredHolds(), this.expiryCheckMs);
    // A watcher must never keep the process alive on its own.
    this.expiryTimer.unref();
  }

  /** One sweep: every in-escrow load past its holdExpiresAt is cancelled and refunded. Public so tests can run it on demand. */
  async checkExpiredHolds(): Promise<void> {
    this.funding.sweepReviews((id) => this.loads.get(id));
    const now = this.now();
    const due = Array.from(this.loads.values()).filter(
      (l) => isInFlightStatus(l.status) && l.holdExpiresAt !== null && Date.parse(l.holdExpiresAt) <= now
    );
    for (const load of due) await this.expireHold(load);
  }

  /** Cancels one expired hold through the same steps as a dock rejection. Never throws: one bad load must not stop the sweep. */
  private async expireHold(load: LoadRecord): Promise<void> {
    if (this.expiring.has(load.id)) return;
    this.expiring.add(load.id);
    try {
      if (!isInFlightStatus(load.status) || !load.paymentHash) return;
      this.meter.stop(load.id);
      const cancelled = await this.gateway.cancelHoldInvoice(load.paymentHash);
      // The dock may have released or rejected while the cancel was running.
      if (!isInFlightStatus(load.status)) return;

      this.channels = cancelled.channels;
      load.cancelElapsedMs = cancelled.cancelElapsedMs;
      load.status = "CANCELLED";
      load.holdExpiresAt = null;
      load.updatedAt = new Date().toISOString();
      this.db.saveLoad(load);
      this.expiryFailureShown.delete(load.id);
      const refunding = load.fundingMode === "wallet" && load.funding !== null;
      this.pushEvent(
        load,
        "system",
        "cancelled",
        refunding
          ? "Hold expired: nobody released the key in time. The payment was cancelled and the deposit is being refunded."
          : "Hold expired: nobody released the key in time. The payment was cancelled.",
        `The hold ran past its ${Math.round(this.holdTtlMs / 60_000)} minute limit. The shipper's ${load.shipperTotalCkb} ${load.asset} was unlocked on Fiber.`
      );
      this.funding.startRefund(load);
      this.broadcast();
      this.webhooks.notifyLoad("load.cancelled", load);
    } catch (err) {
      // Stays in escrow and is tried again on the next sweep. The timeline hears about it once.
      if (!this.expiryFailureShown.has(load.id)) {
        this.expiryFailureShown.add(load.id);
        this.pushEvent(
          load,
          "system",
          "info",
          "Hold expired but could not be cancelled yet",
          `Neto will try again. Reason: ${(err instanceof Error ? err.message : String(err)).slice(0, 200)}`
        );
        this.broadcast();
      }
    } finally {
      this.expiring.delete(load.id);
    }
  }

  /** The database, so the process that starts the server can schedule backups of it. */
  get database(): NetoDatabase {
    return this.db;
  }

  shutdown() {
    if (this.expiryTimer) clearInterval(this.expiryTimer);
    this.expiryTimer = null;
    this.meter.stopAll();
  }
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

type InspectionInput = {
  sealNumber?: string;
  reeferTempF?: string;
  inspectorName?: string;
  notes?: string;
};

/** "DOT-3910421", "usdot 3910421" or "3910421" all become "DOT-3910421". */
export function normalizeDot(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/[^0-9]/g, "");
  return digits.length >= 5 && digits.length <= 8 ? `DOT-${digits}` : null;
}

/** The payee carrier's USDOT number, read from the carrier name on the load. */
export function payeeDot(carrierName: string): string | null {
  const m = carrierName.match(/DOT[-\s#]*([0-9]{5,8})/i);
  return m ? `DOT-${m[1]}` : null;
}
