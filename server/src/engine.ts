import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  SimulatedCkbPodCellMinter,
  type PodCellMinter,
} from "./ckb/pod-cell.js";
import { NetoDatabase } from "./db.js";
import { ConsigneeVault } from "./domain/consignee-vault.js";
import { DetentionMeter } from "./domain/detention-meter.js";
import {
  assertCanTransition,
  assertZeroBrokerCustody,
  computeFreightEconomics,
  isInFlightStatus,
} from "./domain/load-machine.js";
import type { SettlementGateway } from "./fiber/gateway.js";
import type {
  ChannelSnapshot,
  DetentionTick,
  LoadRecord,
  PodReceipt,
  SystemSnapshot,
  TimelineEvent,
} from "./types.js";

const USD_PER_CKB = 15;
const DEFAULT_MAX_DETENTION_TICKS = 12;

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
  countdownStepMs?: number;
}

export class NetoCoordinator {
  private db: NetoDatabase;
  private gateway: SettlementGateway;
  private minter: PodCellMinter;
  private vault = new ConsigneeVault();
  private meter = new DetentionMeter();
  private loads = new Map<string, LoadRecord>();
  private channels: ChannelSnapshot[] = [];
  private listeners = new Set<(snapshot: SystemSnapshot) => void>();
  private activeLoadId = "NT-4091";
  private p0Evidence: P0EvidenceCell | null;

  private freeTimeSec: number;
  private detentionTickIntervalSec: number;
  private maxDetentionTicks: number;
  private countdownStepMs: number;

  constructor(gateway: SettlementGateway, options: CoordinatorOptions = {}) {
    this.gateway = gateway;
    this.db = options.db ?? new NetoDatabase();
    this.minter = options.podCellMinter ?? new SimulatedCkbPodCellMinter();
    this.p0Evidence = loadP0Evidence();
    this.freeTimeSec = options.freeTimeSec ?? 5;
    this.detentionTickIntervalSec = options.detentionTickIntervalSec ?? 2;
    this.maxDetentionTicks = options.maxDetentionTicks ?? DEFAULT_MAX_DETENTION_TICKS;
    this.countdownStepMs = options.countdownStepMs ?? 1000;
  }

  async init(): Promise<void> {
    this.channels = await this.gateway.refreshChannels();
    if (this.gateway.mode === "LIVE_FIBER_TESTNET") {
      this.db.purgeSimulatedReceipts();
    }
    this.hydrate();
  }

  private hydrate() {
    const p0Cell = this.p0Evidence?.ckbPodReceiptCell;
    if (p0Cell?.verifiedOnChainPayload) {
      const p = p0Cell.verifiedOnChainPayload;
      this.db.saveReceipt({
        id: `rcpt-p0-${p.loadId}`,
        loadId: p.loadId,
        corridor: p.corridor,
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
      this.loads.set(load.id, load);
    }

    if (!this.loads.has("NT-4091")) {
      const def = this.buildLoadRecord({
        id: "NT-4091",
        origin: "Chicago, IL",
        destination: "Atlanta, GA",
        equipment: "53' Reefer (-10°F)",
        carrierNetCkb: 100,
        brokerFeeBps: 800,
      });
      this.loads.set(def.id, def);
      this.db.saveLoad(def);
    } else {
      // If process restarted while a load was in-flight, reset cleanly to DRAFT (vault keys are memory-only)
      const nt = this.loads.get("NT-4091")!;
      if (isInFlightStatus(nt.status)) {
        const fresh = this.buildLoadRecord({
          id: nt.id,
          origin: nt.origin,
          destination: nt.destination,
          equipment: nt.equipment,
          carrierNetCkb: nt.carrierNetCkb,
          brokerFeeBps: nt.brokerFeeBps,
        });
        this.db.clearLoadChildren(nt.id);
        this.loads.set(fresh.id, fresh);
        this.db.saveLoad(fresh);
      }
    }
  }

  private buildLoadRecord(input: {
    id?: string;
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
  }): LoadRecord {
    const now = new Date().toISOString();
    const id = input.id ?? `NT-${Math.floor(4100 + Math.random() * 899)}`;
    const econ = computeFreightEconomics(input.carrierNetCkb, input.brokerFeeBps);
    const freeSec = input.freeTimeSec ?? this.freeTimeSec;
    const detRate = input.detentionRateCkbPerTick ?? 0.5;

    return {
      id,
      reference: input.reference?.trim() || `BOL-${id}`,
      origin: input.origin,
      destination: input.destination,
      equipment: input.equipment,
      shipperName: input.shipperName?.trim() || "Meridian Cold Logistics",
      brokerName: input.brokerName?.trim() || "Apex Freight Brokerage (MC-884120)",
      carrierName: input.carrierName?.trim() || "Kofi Haulage LLC (DOT-3910421)",
      dockName: input.dockName?.trim() || "Peachtree Cold Storage · Bay B-14",
      carrierNetCkb: econ.carrierNetCkb,
      brokerFeeBps: econ.brokerFeeBps,
      brokerFeeCkb: econ.brokerFeeCkb,
      shipperTotalCkb: econ.shipperTotalCkb,
      usdPerCkb: USD_PER_CKB,
      status: "DRAFT",
      paymentHash: null,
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
      createdAt: now,
      updatedAt: now,
      ticks: [],
      events: [],
    };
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
      network: "CKB Pudge Testnet + Fiber v0.10.1",
      usdPerCkb: USD_PER_CKB,
      demoClockLabel: `Accelerated Demo Clock (${this.freeTimeSec}s = 2h free time · ${this.detentionTickIntervalSec}s tick = 1 min real)`,
      nodes: this.gateway.getNodes(),
      channels: this.channels,
      activeLoadId: this.activeLoadId,
      loads: Array.from(this.loads.values()).sort((a, b) =>
        a.id === "NT-4091" ? -1 : b.id === "NT-4091" ? 1 : b.createdAt.localeCompare(a.createdAt)
      ),
      receipts: this.db.listReceipts(),
      updatedAt: new Date().toISOString(),
    };
  }

  hasConsigneeSecret(loadId: string): boolean {
    return this.vault.hasSecret(loadId);
  }

  createLoad(input: {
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
  }): LoadRecord {
    const load = this.buildLoadRecord(input);
    this.loads.set(load.id, load);
    this.activeLoadId = load.id;
    this.db.saveLoad(load);
    this.pushEvent(
      load,
      "shipper",
      "info",
      `Bill of Lading ${load.reference} created`,
      `${load.origin} → ${load.destination} (${load.equipment}) · ${load.carrierNetCkb} CKB carrier net + ${(load.brokerFeeBps / 100).toFixed(1)}% disclosed broker hop fee`
    );
    this.broadcast();
    return load;
  }

  async dispatchAndLock(loadId: string): Promise<LoadRecord> {
    const load = this.getLoadOrThrow(loadId);
    assertCanTransition(load.status, "LOCKED", "dispatchAndLock");

    const { paymentHash } = this.vault.createSecret(load.id);

    const beforeChannels = await this.gateway.refreshChannels();
    const beforeShipperTlc = beforeChannels[0]?.offeredTlcCkb ?? 0;
    const beforeBrokerTlc = beforeChannels[1]?.offeredTlcCkb ?? 0;

    const locked = await this.gateway.lockThreeHopHoldInvoice({
      loadId: load.id,
      description: `Neto Load #${load.id} | ${load.origin} -> ${load.destination} | 3-Hop Hold Escrow`,
      paymentHash,
      carrierNetCkb: load.carrierNetCkb,
      brokerFeeBps: load.brokerFeeBps,
    });

    // Enforce zero-broker-custody TLC invariant on the exact delta locked by THIS shipment
    // (supports multiple concurrent loads in escrow simultaneously; auto-cancels if violated)
    const shipperTlcDelta = Number(
      (locked.channels[0].offeredTlcCkb - beforeShipperTlc).toFixed(4)
    );
    const brokerTlcDelta = Number(
      (locked.channels[1].offeredTlcCkb - beforeBrokerTlc).toFixed(4)
    );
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
    load.paymentHash = paymentHash;
    load.invoiceAddress = locked.invoiceAddress;
    load.status = "LOCKED";
    load.freeTimeRemainingSec = load.freeTimeTotalSec;
    load.updatedAt = new Date().toISOString();
    this.db.saveLoad(load);

    this.pushEvent(
      load,
      "dock",
      "info",
      "Consignee sealed POD secret R & published H = SHA256(R)",
      `Receiving dock holds R strictly off-channel. Payment hash H=${paymentHash.slice(0, 14)}...`
    );
    this.pushEvent(
      load,
      "shipper",
      "lock",
      `3-Hop Hold Invoice locked (${locked.shipperTotalCkb} CKB)`,
      `dry_run verified exact ${(load.brokerFeeBps / 100).toFixed(1)}% (${locked.dryRunFeeCkb} CKB) broker hop fee. Shipper -> Broker (${locked.shipperTotalCkb} CKB) -> Carrier (${locked.carrierNetCkb} CKB) HELD IN TRANSIT (0% broker custody).`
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
      "Double-brokering theft attempt BLOCKED by Fiber",
      `Rogue broker attempted settle_invoice without Consignee secret R. Rejected by fnn (${res.brokerRpcError}). Carrier Hold Invoice remains Received (0% broker custody).`,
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
      "carrier",
      "info",
      `Carrier checked in at ${load.dockName}`,
      `Free unloading window started (${load.freeTimeTotalSec}s demo = 2h real). Detention meter armed at ${load.detentionRateCkbPerTick} CKB/tick (0% broker skim).`
    );
    this.broadcast();

    this.meter.start(
      load.id,
      {
        freeTimeSec: load.freeTimeTotalSec,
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
            `Streaming ${current.detentionRateCkbPerTick} CKB direct to Carrier via Fiber keysend + custom_records (0% broker skim).`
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
            amountUsdEq: Number((res.amountCkb * current.usdPerCkb).toFixed(2)),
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
            "Automatic detention ticks paused to preserve channel capacity. Click Reveal POD Key (R) to settle."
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

    return load;
  }

  async revealPodAndSettle(
    loadId: string,
    inspectionInput?: {
      sealNumber?: string;
      reeferTempF?: string;
      inspectorName?: string;
      notes?: string;
    }
  ): Promise<LoadRecord> {
    const load = this.getLoadOrThrow(loadId);
    assertCanTransition(load.status, "SETTLED", "revealPodAndSettle");
    if (!load.paymentHash) {
      throw new Error(`Load ${loadId} has no locked payment_hash`);
    }

    // Halt detention meter immediately before settling
    this.meter.stop(load.id);

    const preimageR = this.vault.releaseSecret(load.id, load.paymentHash);
    const settled = await this.gateway.settleHoldInvoice(load.paymentHash, preimageR);

    this.channels = settled.channels;
    const settledAt = new Date().toISOString();
    const sealNumber = inspectionInput?.sealNumber?.trim() || `SL-${load.id.replace(/\D/g, "")}8`;
    const reeferTempF =
      inspectionInput?.reeferTempF?.trim() ||
      (load.equipment.toLowerCase().includes("reefer") ? "-9.2°F (In Spec)" : "Ambient (Dry)");
    const inspectorName = inspectionInput?.inspectorName?.trim() || "D. Okafor · Bay B-14";

    load.preimageRevealed = preimageR;
    load.settleElapsedMs = settled.settleElapsedMs;
    load.status = "SETTLED";
    load.inspection = {
      sealNumber,
      reeferTempF,
      inspectorName,
      condition: "INTACT",
      notes: inspectionInput?.notes?.trim() || "Cargo seal verified intact; POD preimage R released.",
      inspectedAt: settledAt,
    };
    load.updatedAt = settledAt;

    // Mint real FMCSA 49 CFR 371.3 POD Receipt Cell on CKB Pudge Testnet via @ckb-ccc/core
    const mintInput = {
      loadId: load.id,
      corridor: `${load.origin} -> ${load.destination}`,
      paymentHash: load.paymentHash,
      preimage: preimageR,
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

    let minted;
    try {
      minted = await this.minter.mintPodReceiptCell(mintInput);
    } catch (mintErr) {
      const fallback = new SimulatedCkbPodCellMinter();
      minted = await fallback.mintPodReceiptCell(mintInput);
      this.pushEvent(
        load,
        "system",
        "info",
        "CKB L1 receipt broadcast deferred",
        `Fiber settlement succeeded; CKB L1 mint fell back due to RPC error: ${(mintErr as Error).message}`
      );
    }

    load.ckbReceiptTxHash = minted.txHash;
    load.ckbExplorerUrl = minted.explorerUrl;
    this.db.saveLoad(load);

    const receipt: PodReceipt = {
      id: `rcpt-${load.id}-${Date.now()}`,
      loadId: load.id,
      corridor: minted.payload.corridor,
      proto: minted.payload.proto,
      paymentHash: load.paymentHash,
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
      "dock",
      "settled",
      `POD Verified (Seal ${sealNumber} · ${reeferTempF}) → Cleared in ${settled.settleElapsedMs}ms`,
      `Inspector ${inspectorName} released R. Carrier settled +${load.carrierNetCkb} CKB freight (+${load.detentionTotalCkb} CKB detention). Broker earned exact +${load.brokerFeeCkb} CKB (${(load.brokerFeeBps / 100).toFixed(1)}%).`
    );

    this.pushEvent(
      load,
      "system",
      "receipt",
      minted.source === "REAL_PUDGE_LIVE"
        ? `FMCSA 49 CFR 371.3 CKB Cell broadcast on Pudge (${minted.dataBytesLength}B)`
        : "FMCSA 49 CFR 371.3 POD Receipt recorded (sandbox)",
      `tx=${minted.txHash.slice(0, 18)}… · podHash=${minted.payload.podHash.slice(0, 14)}… · Independently verifiable via testnet.ckb.dev/rpc.`
    );

    this.vault.clear(load.id);
    this.broadcast();

    // Background watcher updates receipt & SSE stream once Pudge block commits
    if (minted.source === "REAL_PUDGE_LIVE") {
      void this.minter.waitForCommit(minted.txHash).then((committed) => {
        if (!committed) return;
        receipt.blockHash = committed.blockHash;
        receipt.txStatus = "committed";
        this.db.saveReceipt(receipt);
        const current = this.loads.get(load.id);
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

    return load;
  }

  /**
   * Non-custodial own-node handoff: Consignee releases secret R without Neto
   * touching Carrier's fnn node, so Carrier runs `scripts/own-carrier-settle.mjs`.
   */
  releasePodKeyForOwnNode(loadId: string): {
    loadId: string;
    paymentHash: string;
    preimage: string;
    carrierNetCkb: number;
    cliCommand: string;
  } {
    const load = this.getLoadOrThrow(loadId);
    if (!isInFlightStatus(load.status) || !load.paymentHash) {
      throw new Error(`Load ${loadId} must be in-flight to release POD key R (status=${load.status})`);
    }
    this.meter.stop(load.id);
    const preimageR = this.vault.releaseSecret(load.id, load.paymentHash);
    load.preimageRevealed = preimageR;
    load.updatedAt = new Date().toISOString();
    this.db.saveLoad(load);

    this.pushEvent(
      load,
      "dock",
      "info",
      "POD Secret R released for Non-Custodial Carrier Node",
      `Consignee handed preimage R directly to Carrier for own-node settle_invoice(H, R). Neto holds zero carrier signing keys.`
    );
    this.broadcast();

    return {
      loadId: load.id,
      paymentHash: load.paymentHash,
      preimage: preimageR,
      carrierNetCkb: load.carrierNetCkb,
      cliCommand: `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash ${load.paymentHash} --preimage ${preimageR}`,
    };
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
    const reason = rejection?.reason?.trim() || "Broken trailer seal / out-of-range reefer temperature";
    const inspectorName = rejection?.inspectorName?.trim() || "D. Okafor · Bay B-14";

    this.channels = cancelled.channels;
    load.cancelElapsedMs = cancelled.cancelElapsedMs;
    load.status = "CANCELLED";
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
      `Inspector ${inspectorName} rejected load. Hold Invoice cancelled on Carrier node; Shipper's ${load.shipperTotalCkb} CKB unlocked instantaneously.`
    );

    this.vault.clear(load.id);
    this.broadcast();
    return load;
  }

  async resetLoad(loadId: string): Promise<LoadRecord> {
    const existing = this.getLoadOrThrow(loadId);
    this.meter.stop(loadId);

    // If resetting while a live Hold TLC is still in-flight, cancel it on fnn so funds unlock!
    if (isInFlightStatus(existing.status) && existing.paymentHash) {
      try {
        await this.gateway.cancelHoldInvoice(existing.paymentHash);
      } catch {
        // Ignore if already cancelled or expired
      }
    }

    this.vault.clear(loadId);
    this.db.clearLoadChildren(loadId);

    const fresh = this.buildLoadRecord({
      id: existing.id,
      origin: existing.origin,
      destination: existing.destination,
      equipment: existing.equipment,
      carrierNetCkb: existing.carrierNetCkb,
      brokerFeeBps: existing.brokerFeeBps,
    });
    this.loads.set(fresh.id, fresh);
    this.db.saveLoad(fresh);
    this.channels = await this.gateway.rebalanceForDemo(fresh.carrierNetCkb + 10);
    this.activeLoadId = fresh.id;
    this.broadcast();
    return fresh;
  }

  async rebalanceChannels(): Promise<ChannelSnapshot[]> {
    this.channels = await this.gateway.rebalanceForDemo(120);
    this.broadcast();
    return this.channels;
  }

  shutdown() {
    this.meter.stopAll();
  }
}
