import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NetoDatabase } from "./db.js";
import type {
  ChannelSnapshot,
  DetentionTick,
  LoadRecord,
  NodeSummary,
  PodReceipt,
  SystemSnapshot,
  TimelineEvent,
} from "./types.js";

const USD_PER_CKB = 15;
const MAX_SANDBOX_DETENTION_TICKS = 12;

interface P0Evidence {
  nodes?: {
    shipper?: { name: string; version: string; pubkey: string };
    broker?: { name: string; version: string; pubkey: string };
    carrier?: { name: string; version: string; pubkey: string };
  };
  channels?: {
    shipperToBroker?: { channelId: string; fundingTxHash: string; explorerUrl: string };
    brokerToCarrier?: { channelId: string; fundingTxHash: string; explorerUrl: string };
    shipperToCarrierDetention?: { channelId: string; fundingTxHash: string; explorerUrl: string };
  };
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

function loadP0Evidence(): P0Evidence | null {
  const candidates = [
    path.resolve(process.cwd(), "../evidence/p0-spike-proof.json"),
    path.resolve(process.cwd(), "evidence/p0-spike-proof.json"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, "utf8")) as P0Evidence;
      } catch {
        return null;
      }
    }
  }
  return null;
}

const utf8ToHex = (s: string) => `0x${Buffer.from(s, "utf8").toString("hex")}`;

export class NetoCoordinator {
  private db: NetoDatabase;
  private loads = new Map<string, LoadRecord>();
  // Strictly isolated Consignee/Receiving Dock vault: Broker & Shipper cannot read R before POD reveal
  private consigneeSecretVault = new Map<string, string>();
  private activeTimers = new Map<string, NodeJS.Timeout>();
  private listeners = new Set<(snapshot: SystemSnapshot) => void>();
  private activeLoadId = "NT-4091";
  private nodes: NodeSummary[];
  private channels: ChannelSnapshot[];
  private p0Evidence: P0Evidence | null;

  constructor(db = new NetoDatabase()) {
    this.db = db;
    this.p0Evidence = loadP0Evidence();
    this.nodes = this.buildDefaultNodes();
    this.channels = this.buildBaselineChannels();
    this.hydrate();
  }

  private buildDefaultNodes(): NodeSummary[] {
    const n = this.p0Evidence?.nodes;
    return [
      {
        role: "shipper",
        name: "Meridian Cold Logistics",
        nodeName: n?.shipper?.name ?? "neto-shipper",
        version: n?.shipper?.version ?? "0.10.1",
        pubkey:
          n?.shipper?.pubkey ??
          "02c82ef45e5ab8071d3adf1138807c6dc7535b2e651f06b4f858b39a933ac8b88e",
      },
      {
        role: "broker",
        name: "Apex Freight Brokerage",
        nodeName: n?.broker?.name ?? "neto-broker",
        version: n?.broker?.version ?? "0.10.1",
        pubkey:
          n?.broker?.pubkey ??
          "031c1468ed45c11edd03c2b50012296443427c8648f878eb7f3d6378fd80841b90",
      },
      {
        role: "carrier",
        name: "Kofi Haulage LLC",
        nodeName: n?.carrier?.name ?? "neto-carrier",
        version: n?.carrier?.version ?? "0.10.1",
        pubkey:
          n?.carrier?.pubkey ??
          "03e637bb746340b898acb51632ffa0782ca54a255da65ed04e0800fa0313cedbaa",
      },
    ];
  }

  private buildBaselineChannels(): ChannelSnapshot[] {
    const ch = this.p0Evidence?.channels;
    return [
      {
        id:
          ch?.shipperToBroker?.channelId ??
          "0x077692963bc710d1aeb7b804e35a962f3ccafbecb3cbea9610e9e2ca2228decb",
        label: "Shipper -> Broker (Freight Hop 1)",
        from: "shipper",
        to: "broker",
        isPublic: true,
        feePpm: 1000,
        capacityCkb: 500,
        localCkb: 400,
        remoteCkb: 0,
        offeredTlcCkb: 0,
        receivedTlcCkb: 0,
        fundingTxHash:
          ch?.shipperToBroker?.fundingTxHash ??
          "0x936fa4d1df4f4a70a3ffdfc3728cabfa2941b8a654883ca92b7641314ab3720a",
        explorerUrl:
          ch?.shipperToBroker?.explorerUrl ??
          "https://pudge.explorer.nervos.org/transaction/0x936fa4d1df4f4a70a3ffdfc3728cabfa2941b8a654883ca92b7641314ab3720a",
      },
      {
        id:
          ch?.brokerToCarrier?.channelId ??
          "0x8a388794a04973002a87e67219ae36b435dda836defcdf78f87ae47d50582ec3",
        label: "Broker -> Carrier (8.0% Disclosed Hop)",
        from: "broker",
        to: "carrier",
        isPublic: true,
        feePpm: 80000,
        capacityCkb: 500,
        localCkb: 400,
        remoteCkb: 0,
        offeredTlcCkb: 0,
        receivedTlcCkb: 0,
        fundingTxHash:
          ch?.brokerToCarrier?.fundingTxHash ??
          "0xf7ac550febec8d360b36efc6c748a3c0cc8fdc53d3c075c7a5945fb040171264",
        explorerUrl:
          ch?.brokerToCarrier?.explorerUrl ??
          "https://pudge.explorer.nervos.org/transaction/0xf7ac550febec8d360b36efc6c748a3c0cc8fdc53d3c075c7a5945fb040171264",
      },
      {
        id:
          ch?.shipperToCarrierDetention?.channelId ??
          "0x6e1b22e40ef45a391d5ba7fc3cda550d2b539160cb26ee58d66a3368bee35e0b",
        label: "Shipper -> Carrier (0% Detention Stream)",
        from: "shipper",
        to: "carrier",
        isPublic: false,
        feePpm: 0,
        capacityCkb: 200,
        localCkb: 100,
        remoteCkb: 0,
        offeredTlcCkb: 0,
        receivedTlcCkb: 0,
        fundingTxHash:
          ch?.shipperToCarrierDetention?.fundingTxHash ??
          "0xd84f411f1a5cefa8f33b7f18dabceac825d3cc4f73df3e9dac073653796d01f1",
        explorerUrl:
          ch?.shipperToCarrierDetention?.explorerUrl ??
          "https://pudge.explorer.nervos.org/transaction/0xd84f411f1a5cefa8f33b7f18dabceac825d3cc4f73df3e9dac073653796d01f1",
      },
    ];
  }

  private hydrate() {
    // Seed the real P0 verified on-chain CKB POD Receipt Cell into receipts table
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

    const existing = this.db.listLoads();
    for (const load of existing) {
      this.loads.set(load.id, load);
    }

    if (!this.loads.has("NT-4091")) {
      const defaultLoad = this.createLoadRecord({
        id: "NT-4091",
        origin: "Chicago, IL",
        destination: "Atlanta, GA",
        equipment: "53' Reefer (-10°F)",
        carrierNetCkb: 100,
        brokerFeeBps: 800,
      });
      this.loads.set(defaultLoad.id, defaultLoad);
      this.db.saveLoad(defaultLoad);
    } else {
      // Ensure clean active state if server restarted mid-detention
      const nt = this.loads.get("NT-4091")!;
      if (nt.status === "AT_DOCK" || nt.status === "DETENTION" || nt.status === "LOCKED") {
        this.resetLoad("NT-4091");
      }
    }
  }

  private createLoadRecord(input: {
    id?: string;
    origin: string;
    destination: string;
    equipment: string;
    carrierNetCkb: number;
    brokerFeeBps: number;
  }): LoadRecord {
    const now = new Date().toISOString();
    const id = input.id ?? `NT-${Math.floor(4100 + Math.random() * 899)}`;
    const brokerFeeCkb = Number(((input.carrierNetCkb * input.brokerFeeBps) / 10000).toFixed(2));
    const shipperTotalCkb = Number((input.carrierNetCkb + brokerFeeCkb).toFixed(2));

    return {
      id,
      reference: `BOL-${id}`,
      origin: input.origin,
      destination: input.destination,
      equipment: input.equipment,
      shipperName: "Meridian Cold Logistics",
      brokerName: "Apex Freight Brokerage (MC-884120)",
      carrierName: "Kofi Haulage LLC (DOT-3910421)",
      dockName: "Peachtree Cold Storage · Dock B-14",
      carrierNetCkb: input.carrierNetCkb,
      brokerFeeBps: input.brokerFeeBps,
      brokerFeeCkb,
      shipperTotalCkb,
      usdPerCkb: USD_PER_CKB,
      status: "DRAFT",
      paymentHash: null,
      invoiceAddress: null,
      preimageRevealed: null,
      freeTimeTotalSec: 5,
      freeTimeRemainingSec: 5,
      detentionRateCkbPerTick: 0.5,
      detentionTickIntervalSec: 2,
      detentionTicksCount: 0,
      detentionTotalCkb: 0,
      settleElapsedMs: null,
      cancelElapsedMs: null,
      ckbReceiptTxHash: null,
      ckbExplorerUrl: null,
      brokerAttackAttempts: 0,
      lastAttackError: null,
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

  private stopTimer(loadId: string) {
    const timer = this.activeTimers.get(loadId);
    if (timer) {
      clearInterval(timer);
      this.activeTimers.delete(loadId);
    }
  }

  private getLoadOrThrow(loadId: string): LoadRecord {
    const load = this.loads.get(loadId);
    if (!load) {
      throw new Error(`Load ${loadId} not found`);
    }
    return load;
  }

  getSnapshot(): SystemSnapshot {
    return {
      engineMode: "P1_SANDBOX_STUB",
      engineLabel: "P1 Walking Skeleton (Simulated State · Real P0 Pudge Testnet Channels Linked)",
      network: "CKB Pudge Testnet + Fiber v0.10.1",
      usdPerCkb: USD_PER_CKB,
      demoClockLabel: "Accelerated Demo Clock (5s = 2h free time · 2s tick = 1 min real)",
      nodes: this.nodes,
      channels: this.channels,
      activeLoadId: this.activeLoadId,
      loads: Array.from(this.loads.values()).sort((a, b) => (a.id === "NT-4091" ? -1 : b.id === "NT-4091" ? 1 : b.createdAt.localeCompare(a.createdAt))),
      receipts: this.db.listReceipts(),
      updatedAt: new Date().toISOString(),
    };
  }

  createLoad(input: {
    origin: string;
    destination: string;
    equipment: string;
    carrierNetCkb: number;
    brokerFeeBps: number;
  }): LoadRecord {
    const load = this.createLoadRecord(input);
    this.loads.set(load.id, load);
    this.activeLoadId = load.id;
    this.db.saveLoad(load);
    this.pushEvent(
      load,
      "shipper",
      "info",
      "Load manifest drafted",
      `${load.origin} -> ${load.destination} (${load.carrierNetCkb} CKB carrier net + ${(load.brokerFeeBps / 100).toFixed(1)}% disclosed broker fee)`
    );
    this.broadcast();
    return load;
  }

  dispatchAndLock(loadId: string): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    if (load.status !== "DRAFT") {
      throw new Error(`Cannot dispatch load in status ${load.status}`);
    }

    // Consignee generates secret R strictly in its isolated vault
    const preimageBytes = crypto.randomBytes(32);
    const preimageR = `0x${preimageBytes.toString("hex")}`;
    const paymentHashH = `0x${crypto.createHash("sha256").update(preimageBytes).digest("hex")}`;
    this.consigneeSecretVault.set(load.id, preimageR);

    load.paymentHash = paymentHashH;
    load.invoiceAddress = `fibt${Math.round(load.carrierNetCkb * 1e8)}1pneto${paymentHashH.slice(2, 26)}`;
    load.status = "LOCKED";
    load.freeTimeRemainingSec = load.freeTimeTotalSec;

    // Move channel TLC balances to HELD IN TRANSIT (0% Broker custody)
    const sb = this.channels[0];
    const bc = this.channels[1];
    sb.localCkb = Number((sb.localCkb - load.shipperTotalCkb).toFixed(2));
    sb.offeredTlcCkb = Number((sb.offeredTlcCkb + load.shipperTotalCkb).toFixed(2));
    bc.localCkb = Number((bc.localCkb - load.carrierNetCkb).toFixed(2));
    bc.offeredTlcCkb = Number((bc.offeredTlcCkb + load.carrierNetCkb).toFixed(2));

    this.pushEvent(
      load,
      "dock",
      "info",
      "Consignee locked POD hash H = SHA256(R)",
      `Receiving dock sealed secret R off-channel and published H=${paymentHashH.slice(0, 14)}...`
    );
    this.pushEvent(
      load,
      "shipper",
      "lock",
      `3-Hop Hold Invoice locked (${load.shipperTotalCkb} CKB)`,
      `dry_run verified exact ${(load.brokerFeeBps / 100).toFixed(1)}% (${load.brokerFeeCkb} CKB) broker hop fee. Shipper -> Broker (${load.shipperTotalCkb} CKB) -> Carrier (${load.carrierNetCkb} CKB) HELD IN TRANSIT (0% broker custody).`
    );

    this.activeLoadId = load.id;
    this.broadcast();
    return load;
  }

  simulateRogueBrokerAttack(loadId: string): { rejected: true; error: string; load: LoadRecord } {
    const load = this.getLoadOrThrow(loadId);
    if (!["LOCKED", "AT_DOCK", "DETENTION"].includes(load.status)) {
      throw new Error(`Load must be held in-flight to simulate rogue broker theft (status=${load.status})`);
    }

    const forgedPreimage = `0x${crypto.randomBytes(32).toString("hex")}`;
    const rpcError = `RPC -32000: Invoice not found on Broker node · Hash mismatch for forged preimage ${forgedPreimage.slice(0, 14)}...`;
    load.brokerAttackAttempts += 1;
    load.lastAttackError = rpcError;

    this.pushEvent(
      load,
      "broker",
      "attack_blocked",
      "Double-brokering theft attempt BLOCKED by Fiber",
      `Rogue broker tried to claim Shipper's ${load.shipperTotalCkb} CKB TLC without Consignee secret R. Rejected cryptographically — Carrier's ${load.carrierNetCkb} CKB remains untouchable.`,
      { forgedPreimage: forgedPreimage.slice(0, 18), brokerCustodyCkb: 0 }
    );

    this.broadcast();
    return { rejected: true, error: rpcError, load };
  }

  arriveAtDock(loadId: string): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    if (load.status !== "LOCKED") {
      throw new Error(`Carrier can only check in at dock from LOCKED state (status=${load.status})`);
    }

    load.status = "AT_DOCK";
    load.freeTimeRemainingSec = load.freeTimeTotalSec;
    this.pushEvent(
      load,
      "carrier",
      "info",
      "Carrier checked in at Receiving Dock B-14",
      `Free unloading window started (${load.freeTimeTotalSec}s demo = 2h real). Detention meter armed at ${load.detentionRateCkbPerTick} CKB / tick ($1.25/min eq., 0% broker skim).`
    );
    this.broadcast();

    this.stopTimer(load.id);
    const countdownTimer = setInterval(() => {
      const current = this.loads.get(load.id);
      if (!current || current.status !== "AT_DOCK") {
        this.stopTimer(load.id);
        return;
      }
      current.freeTimeRemainingSec = Math.max(0, current.freeTimeRemainingSec - 1);
      current.updatedAt = new Date().toISOString();
      this.db.saveLoad(current);

      if (current.freeTimeRemainingSec === 0) {
        this.stopTimer(load.id);
        this.startDetentionStream(current.id);
      } else {
        this.broadcast();
      }
    }, 1000);

    this.activeTimers.set(load.id, countdownTimer);
    return load;
  }

  private startDetentionStream(loadId: string) {
    const load = this.loads.get(loadId);
    if (!load || load.status !== "AT_DOCK") return;

    load.status = "DETENTION";
    this.pushEvent(
      load,
      "system",
      "detention",
      "Free time expired — Live Detention Meter ACTIVE",
      `Streaming ${load.detentionRateCkbPerTick} CKB ($${(load.detentionRateCkbPerTick * load.usdPerCkb).toFixed(2)} eq.) direct to Carrier via Fiber keysend + custom_records (0% broker skim).`
    );
    this.emitDetentionTick(load);
    this.broadcast();

    const tickTimer = setInterval(() => {
      const current = this.loads.get(loadId);
      if (!current || current.status !== "DETENTION") {
        this.stopTimer(loadId);
        return;
      }
      if (current.detentionTicksCount >= MAX_SANDBOX_DETENTION_TICKS) {
        this.stopTimer(loadId);
        this.pushEvent(
          current,
          "system",
          "info",
          "Demo detention cap reached (12 ticks)",
          "Paused automatic ticks to preserve sandbox channel capacity. Click Reveal POD Key (R) to settle."
        );
        this.broadcast();
        return;
      }
      this.emitDetentionTick(current);
      this.broadcast();
    }, load.detentionTickIntervalSec * 1000);

    this.activeTimers.set(loadId, tickTimer);
  }

  private emitDetentionTick(load: LoadRecord) {
    const tickNum = load.detentionTicksCount + 1;
    const now = new Date().toISOString();
    const tickHash = `0x${crypto.randomBytes(32).toString("hex")}`;
    const tick: DetentionTick = {
      id: `tick-${load.id}-${tickNum}`,
      loadId: load.id,
      tickNumber: tickNum,
      amountCkb: load.detentionRateCkbPerTick,
      amountUsdEq: Number((load.detentionRateCkbPerTick * load.usdPerCkb).toFixed(2)),
      brokerFeeCkb: 0,
      elapsedMs: 280 + Math.floor(Math.random() * 80),
      paymentHash: tickHash,
      customRecords: {
        "0x1": utf8ToHex(load.id),
        "0x2": utf8ToHex(`detention-min-${tickNum}`),
        "0x3": utf8ToHex(now),
      },
      timestamp: now,
      mode: "SIMULATED_P1",
    };

    load.detentionTicksCount = tickNum;
    load.detentionTotalCkb = Number((load.detentionTotalCkb + tick.amountCkb).toFixed(2));
    load.ticks.push(tick);
    load.updatedAt = now;

    // Direct Shipper -> Carrier channel balance shifts (0% Broker skim!)
    const sc = this.channels[2];
    sc.localCkb = Number(Math.max(0, sc.localCkb - tick.amountCkb).toFixed(2));
    sc.remoteCkb = Number((sc.remoteCkb + tick.amountCkb).toFixed(2));

    this.db.addTick(tick);
    this.db.saveLoad(load);
  }

  revealPodAndSettle(loadId: string): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    if (!["LOCKED", "AT_DOCK", "DETENTION"].includes(load.status)) {
      throw new Error(`Cannot reveal POD for load in status ${load.status}`);
    }

    this.stopTimer(load.id);
    const preimageR = this.consigneeSecretVault.get(load.id);
    if (!preimageR || !load.paymentHash) {
      throw new Error("Consignee secret R not initialized for this load");
    }

    // Cryptographic verification SHA256(R) == H
    const computedH = `0x${crypto
      .createHash("sha256")
      .update(Buffer.from(preimageR.replace(/^0x/, ""), "hex"))
      .digest("hex")}`;
    if (computedH !== load.paymentHash) {
      throw new Error("Preimage verification mismatch");
    }

    const settleElapsedMs = 148 + Math.floor(Math.random() * 45);
    load.preimageRevealed = preimageR;
    load.settleElapsedMs = settleElapsedMs;
    load.status = "SETTLED";

    // Settle in-flight TLCs atomically across all 3 hops!
    const sb = this.channels[0];
    const bc = this.channels[1];
    sb.offeredTlcCkb = Number(Math.max(0, sb.offeredTlcCkb - load.shipperTotalCkb).toFixed(2));
    sb.remoteCkb = Number((sb.remoteCkb + load.shipperTotalCkb).toFixed(2));
    bc.offeredTlcCkb = Number(Math.max(0, bc.offeredTlcCkb - load.carrierNetCkb).toFixed(2));
    bc.remoteCkb = Number((bc.remoteCkb + load.carrierNetCkb).toFixed(2));

    // Link real P0 Pudge receipt tx hash in P1 stub (P3 swaps in live per-load CKB mint!)
    const p0Tx =
      this.p0Evidence?.ckbPodReceiptCell?.txHash ??
      "0xd30bda9b1d0b05ef303fb51757183d87a4253f517e5ed96c06f491943fba0a57";
    const stubReceiptTx = `0x${crypto.createHash("sha256").update(`${load.id}:${preimageR}`).digest("hex")}`;
    load.ckbReceiptTxHash = stubReceiptTx;
    load.ckbExplorerUrl = `https://pudge.explorer.nervos.org/transaction/${p0Tx}`;

    const receipt: PodReceipt = {
      id: `rcpt-${load.id}-${Date.now()}`,
      loadId: load.id,
      corridor: `${load.origin} -> ${load.destination}`,
      proto: "neto-fmcsa-371.3-v1",
      paymentHash: load.paymentHash,
      preimage: preimageR,
      shipperPaidCkb: load.shipperTotalCkb,
      brokerFeeCkb: load.brokerFeeCkb,
      brokerFeeBps: load.brokerFeeBps,
      carrierNetCkb: load.carrierNetCkb,
      detentionTicks: load.detentionTicksCount,
      detentionTotalCkb: load.detentionTotalCkb,
      txHash: stubReceiptTx,
      blockHash: null,
      explorerUrl: load.ckbExplorerUrl,
      settledAt: new Date().toISOString(),
      source: "SIMULATED_P1_STUB",
    };
    this.db.saveReceipt(receipt);

    this.pushEvent(
      load,
      "dock",
      "settled",
      `POD Key R revealed -> Atomic 3-Party Settlement (${settleElapsedMs}ms)`,
      `Carrier settled +${load.carrierNetCkb} CKB freight (+${load.detentionTotalCkb} CKB detention). Broker earned exact +${load.brokerFeeCkb} CKB (${(load.brokerFeeBps / 100).toFixed(1)}%). Shipper received cryptographic proof R.`
    );
    this.pushEvent(
      load,
      "system",
      "receipt",
      "FMCSA 49 CFR 371.3 POD Receipt archived",
      `SHA256(R) == H verified. Verifiable in /receipts (P3 wires live per-load CKB L1 Cell mint).`
    );

    this.broadcast();
    return load;
  }

  rejectDamagedLoad(loadId: string): LoadRecord {
    const load = this.getLoadOrThrow(loadId);
    if (!["LOCKED", "AT_DOCK", "DETENTION"].includes(load.status)) {
      throw new Error(`Cannot reject load in status ${load.status}`);
    }

    this.stopTimer(load.id);
    const cancelElapsedMs = 155 + Math.floor(Math.random() * 40);
    load.cancelElapsedMs = cancelElapsedMs;
    load.status = "CANCELLED";

    // Unlock in-flight TLCs cleanly back to Shipper & Broker
    const sb = this.channels[0];
    const bc = this.channels[1];
    sb.offeredTlcCkb = Number(Math.max(0, sb.offeredTlcCkb - load.shipperTotalCkb).toFixed(2));
    sb.localCkb = Number((sb.localCkb + load.shipperTotalCkb).toFixed(2));
    bc.offeredTlcCkb = Number(Math.max(0, bc.offeredTlcCkb - load.carrierNetCkb).toFixed(2));
    bc.localCkb = Number((bc.localCkb + load.carrierNetCkb).toFixed(2));

    this.pushEvent(
      load,
      "dock",
      "cancelled",
      `Damaged cargo rejected -> cancel_invoice (${cancelElapsedMs}ms)`,
      `Hold Invoice cancelled cleanly. Shipper's ${load.shipperTotalCkb} CKB unlocked instantaneously; detention meter halted.`
    );

    this.broadcast();
    return load;
  }

  resetLoad(loadId: string): LoadRecord {
    const existing = this.getLoadOrThrow(loadId);
    this.stopTimer(loadId);
    this.consigneeSecretVault.delete(loadId);
    this.db.clearLoadChildren(loadId);

    const fresh = this.createLoadRecord({
      id: existing.id,
      origin: existing.origin,
      destination: existing.destination,
      equipment: existing.equipment,
      carrierNetCkb: existing.carrierNetCkb,
      brokerFeeBps: existing.brokerFeeBps,
    });
    this.loads.set(fresh.id, fresh);
    this.db.saveLoad(fresh);
    this.channels = this.buildBaselineChannels();
    this.activeLoadId = fresh.id;
    this.broadcast();
    return fresh;
  }
}
