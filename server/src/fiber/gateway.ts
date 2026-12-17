import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ChannelSnapshot, NodeSummary } from "../types.js";
import {
  CKB_PUDGE_EXPLORER_TX,
  FiberRpcClient,
  SHANNONS_PER_CKB,
  ckbToShannons,
  fromHex,
  outpointToTxHash,
  shannonsToCkb,
  toHex,
  utf8ToHex,
  type FiberChannel,
  type FiberNodeInfo,
} from "./client.js";

const FINAL_EXPIRY_DELTA_MS = 24 * 60 * 60 * 1000; // 24h (within 16h..14d spec)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class InsufficientLiquidityError extends Error {
  readonly code = "INSUFFICIENT_LIQUIDITY" as const;
  readonly channelLabel: string;
  readonly requiredCkb: number;
  readonly availableCkb: number;
  readonly shortfallCkb: number;
  readonly hasInFlightTlc: boolean;

  constructor(params: {
    channelLabel: string;
    requiredCkb: number;
    availableCkb: number;
    hasInFlightTlc: boolean;
  }) {
    const shortfallCkb = Number(Math.max(0, params.requiredCkb - params.availableCkb).toFixed(2));
    const hint = params.hasInFlightTlc
      ? "Settle or cancel active in-escrow loads first, then rebalance channels."
      : "Rebalance channel liquidity in Treasury or reduce the load amount.";
    super(
      `Insufficient ${params.channelLabel} liquidity: need ${params.requiredCkb} CKB, available ${params.availableCkb} CKB (shortfall ${shortfallCkb} CKB). ${hint}`
    );
    this.name = "InsufficientLiquidityError";
    this.channelLabel = params.channelLabel;
    this.requiredCkb = params.requiredCkb;
    this.availableCkb = params.availableCkb;
    this.shortfallCkb = shortfallCkb;
    this.hasInFlightTlc = params.hasInFlightTlc;
  }
}

export interface LockHoldParams {
  loadId: string;
  description: string;
  paymentHash: string;
  carrierNetCkb: number;
  brokerFeeBps: number;
}

export interface LockHoldResult {
  invoiceAddress: string;
  dryRunFeeCkb: number;
  shipperTotalCkb: number;
  carrierNetCkb: number;
  brokerFeeCkb: number;
  channels: ChannelSnapshot[];
}

export interface RogueBrokerAttackResult {
  rejected: true;
  brokerRpcError: string;
  forgedPreimageError: string;
  forgedPreimage: string;
  invoiceStillReceived: boolean;
}

export interface DetentionTickResult {
  paymentHash: string;
  amountCkb: number;
  brokerFeeCkb: number;
  elapsedMs: number;
  customRecords: Record<string, string>;
  mode: "LIVE_TESTNET" | "SIMULATED_P1";
  channels: ChannelSnapshot[];
}

export interface SettleHoldResult {
  settleElapsedMs: number;
  preimageRevealedToShipper: boolean;
  channels: ChannelSnapshot[];
}

export interface CancelHoldResult {
  cancelElapsedMs: number;
  channels: ChannelSnapshot[];
}

export interface SettlementGateway {
  readonly mode: "LIVE_FIBER_TESTNET" | "P1_SANDBOX_STUB";
  readonly engineLabel: string;
  init(): Promise<void>;
  getNodes(): NodeSummary[];
  refreshChannels(): Promise<ChannelSnapshot[]>;
  lockThreeHopHoldInvoice(params: LockHoldParams): Promise<LockHoldResult>;
  attemptRogueBrokerClaim(paymentHash: string): Promise<RogueBrokerAttackResult>;
  sendDetentionTick(params: {
    loadId: string;
    tickNumber: number;
    amountCkb: number;
    timestamp: string;
  }): Promise<DetentionTickResult>;
  settleHoldInvoice(paymentHash: string, preimage: string): Promise<SettleHoldResult>;
  /** The carrier settled on its own node; wait until the shipper's payment shows Success. */
  awaitExternalSettlement(paymentHash: string, preimage: string): Promise<SettleHoldResult>;
  cancelHoldInvoice(paymentHash: string): Promise<CancelHoldResult>;
  rebalanceForDemo(minFreightCkb?: number): Promise<ChannelSnapshot[]>;
}

async function waitFor<T>(
  fn: () => Promise<T | null | undefined>,
  label: string,
  timeoutMs = 30_000,
  intervalMs = 200
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: Error | undefined;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err as Error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ""}`);
}

const isReadyChannel = (c: FiberChannel) =>
  c.state?.state_name === "ChannelReady" || c.state?.state_name === "CHANNEL_READY";

const isCkbChannel = (c: FiberChannel) => !c.funding_udt_type_script;

export class LiveFiberGateway implements SettlementGateway {
  readonly mode = "LIVE_FIBER_TESTNET" as const;
  readonly engineLabel = "Live Fiber v0.10.1 Nodes (CKB Pudge Testnet)";

  private shipper: FiberRpcClient;
  private broker: FiberRpcClient;
  private carrier: FiberRpcClient;

  private shipperInfo!: FiberNodeInfo;
  private brokerInfo!: FiberNodeInfo;
  private carrierInfo!: FiberNodeInfo;

  private chShipperBrokerId!: string;
  private chShipperBrokerOutpoint!: string;
  private chBrokerCarrierId!: string;
  private chBrokerCarrierOutpoint!: string;
  private chShipperCarrierId!: string;
  private chShipperCarrierOutpoint!: string;

  constructor(urls?: { shipper?: string; broker?: string; carrier?: string }) {
    this.shipper = new FiberRpcClient(
      urls?.shipper ?? process.env.FIBER_SHIPPER_RPC ?? "http://127.0.0.1:8227",
      "neto-shipper"
    );
    this.broker = new FiberRpcClient(
      urls?.broker ?? process.env.FIBER_BROKER_RPC ?? "http://127.0.0.1:8237",
      "neto-broker"
    );
    this.carrier = new FiberRpcClient(
      urls?.carrier ?? process.env.FIBER_CARRIER_RPC ?? "http://127.0.0.1:8247",
      "neto-carrier"
    );
  }

  async init(): Promise<void> {
    [this.shipperInfo, this.brokerInfo, this.carrierInfo] = await Promise.all([
      this.shipper.nodeInfo(),
      this.broker.nodeInfo(),
      this.carrier.nodeInfo(),
    ]);

    const [shipperChannels, brokerChannels] = await Promise.all([
      this.shipper.listChannels({}),
      this.broker.listChannels({}),
    ]);

    // Each peer pair can hold both a CKB and a UDT channel. This flow settles in CKB, so only
    // plain-CKB channels qualify; picking a UDT channel here breaks every CKB route.
    const sb = shipperChannels.channels.find(
      (c) => isReadyChannel(c) && isCkbChannel(c) && c.pubkey === this.brokerInfo.pubkey && c.is_public
    );
    const bc = brokerChannels.channels.find(
      (c) => isReadyChannel(c) && isCkbChannel(c) && c.pubkey === this.carrierInfo.pubkey && c.is_public
    );
    const sc = shipperChannels.channels.find(
      (c) => isReadyChannel(c) && isCkbChannel(c) && c.pubkey === this.carrierInfo.pubkey && !c.is_public
    );

    if (!sb || !bc || !sc || !sb.channel_outpoint || !bc.channel_outpoint || !sc.channel_outpoint) {
      throw new Error(
        "Required 3 ChannelReady Pudge channels (Shipper->Broker, Broker->Carrier, Shipper->Carrier) not found. Run `pnpm p0:spike` first."
      );
    }

    this.chShipperBrokerId = sb.channel_id;
    this.chShipperBrokerOutpoint = sb.channel_outpoint;
    this.chBrokerCarrierId = bc.channel_id;
    this.chBrokerCarrierOutpoint = bc.channel_outpoint;
    this.chShipperCarrierId = sc.channel_id;
    this.chShipperCarrierOutpoint = sc.channel_outpoint;
  }

  getNodes(): NodeSummary[] {
    return [
      {
        role: "shipper",
        name: "Meridian Cold Logistics",
        nodeName: this.shipperInfo.node_name || "neto-shipper",
        version: this.shipperInfo.version,
        pubkey: this.shipperInfo.pubkey,
      },
      {
        role: "broker",
        name: "Apex Freight Brokerage",
        nodeName: this.brokerInfo.node_name || "neto-broker",
        version: this.brokerInfo.version,
        pubkey: this.brokerInfo.pubkey,
      },
      {
        role: "carrier",
        name: "Kofi Haulage LLC",
        nodeName: this.carrierInfo.node_name || "neto-carrier",
        version: this.carrierInfo.version,
        pubkey: this.carrierInfo.pubkey,
      },
    ];
  }

  private mapChannelSnapshot(
    ch: FiberChannel,
    meta: { label: string; from: ChannelSnapshot["from"]; to: ChannelSnapshot["to"] }
  ): ChannelSnapshot {
    const localRawCkb = Number(shannonsToCkb(fromHex(ch.local_balance)).toFixed(2));
    const remoteCkb = Number(shannonsToCkb(fromHex(ch.remote_balance)).toFixed(2));
    const offeredTlcCkb = Number(shannonsToCkb(fromHex(ch.offered_tlc_balance)).toFixed(2));
    const receivedTlcCkb = Number(shannonsToCkb(fromHex(ch.received_tlc_balance)).toFixed(2));
    // In fnn v0.10.1, local_balance includes offered_tlc_balance; subtract in-flight TLCs to get true spendable outbound balance
    const localCkb = Number(Math.max(0, localRawCkb - offeredTlcCkb).toFixed(2));
    const fundingTxHash = outpointToTxHash(ch.channel_outpoint);
    return {
      id: ch.channel_id,
      label: meta.label,
      from: meta.from,
      to: meta.to,
      isPublic: ch.is_public,
      feePpm: Number(fromHex(ch.tlc_fee_proportional_millionths)),
      capacityCkb: Number((localRawCkb + remoteCkb).toFixed(2)),
      localCkb,
      remoteCkb,
      offeredTlcCkb,
      receivedTlcCkb,
      fundingTxHash,
      explorerUrl: `${CKB_PUDGE_EXPLORER_TX}/${fundingTxHash}`,
    };
  }

  async refreshChannels(): Promise<ChannelSnapshot[]> {
    const [shipperList, brokerList] = await Promise.all([
      this.shipper.listChannels({}),
      this.broker.listChannels({}),
    ]);

    const sb = shipperList.channels.find((c) => c.channel_id === this.chShipperBrokerId);
    const bc = brokerList.channels.find((c) => c.channel_id === this.chBrokerCarrierId);
    const sc = shipperList.channels.find((c) => c.channel_id === this.chShipperCarrierId);
    if (!sb || !bc || !sc) {
      throw new Error("One or more live Fiber channels disappeared from list_channels");
    }

    const brokerFeePct = (Number(fromHex(bc.tlc_fee_proportional_millionths)) / 10_000).toFixed(1);
    return [
      this.mapChannelSnapshot(sb, {
        label: "Shipper -> Broker (Freight Hop 1)",
        from: "shipper",
        to: "broker",
      }),
      this.mapChannelSnapshot(bc, {
        label: "Broker -> Carrier (Freight Hop 2)",
        from: "broker",
        to: "carrier",
      }),
      this.mapChannelSnapshot(sc, {
        label: "Shipper -> Carrier (0% Detention Stream)",
        from: "shipper",
        to: "carrier",
      }),
    ];
  }

  private async ensureBrokerFeeRate(feePpm: bigint): Promise<void> {
    const { channels } = await this.broker.listChannels({ pubkey: this.carrierInfo.pubkey });
    const bc = channels.find((c) => c.channel_id === this.chBrokerCarrierId);
    if (!bc) throw new Error("Broker -> Carrier channel not found");

    if (fromHex(bc.tlc_fee_proportional_millionths) !== feePpm) {
      await this.broker.updateChannel({
        channel_id: this.chBrokerCarrierId,
        enabled: true,
        tlc_fee_proportional_millionths: toHex(feePpm),
      });
    }

    // Ensure Shipper's graph has synced Broker -> Carrier's exact fee_rate
    await waitFor(
      async () => {
        const graph = await this.shipper.graphChannels({});
        const edge = graph.channels.find(
          (g) => g.channel_outpoint === this.chBrokerCarrierOutpoint
        );
        if (!edge) return null;
        const brokerIsNode1 = edge.node1 === this.brokerInfo.pubkey;
        const info = brokerIsNode1 ? edge.update_info_of_node1 : edge.update_info_of_node2;
        return info && fromHex(info.fee_rate) === feePpm ? edge : null;
      },
      `Shipper graph sync for Broker fee ${feePpm} ppm`,
      30_000,
      500
    );
  }

  private async directKeysend(
    fromClient: FiberRpcClient,
    toPubkey: string,
    channelOutpoint: string,
    amountShannons: bigint,
    customRecords?: Record<string, string>
  ): Promise<{ paymentHash: string; elapsedMs: number; feeShannons: bigint }> {
    const t0 = Date.now();
    const built = await fromClient.buildRouter({
      amount: toHex(amountShannons),
      hops_info: [{ pubkey: toPubkey, channel_outpoint: channelOutpoint }],
    });
    const sent = await fromClient.sendPaymentWithRouter({
      router: built.router_hops,
      keysend: true,
      custom_records: customRecords,
    });
    const settled = await waitFor(
      async () => {
        const p = await fromClient.getPayment(sent.payment_hash);
        if (p.status === "Success") return p;
        if (p.status === "Failed") {
          throw new Error(`Keysend payment failed: ${p.failed_error ?? "unknown"}`);
        }
        return null;
      },
      `keysend ${sent.payment_hash}`,
      20_000,
      200
    );
    return {
      paymentHash: settled.payment_hash,
      elapsedMs: Date.now() - t0,
      feeShannons: fromHex(settled.fee),
    };
  }

  async rebalanceForDemo(minFreightCkb = 120): Promise<ChannelSnapshot[]> {
    const channels = await this.refreshChannels();
    const [sb, bc, sc] = channels;

    // Only rebalance when no TLCs are currently in-flight
    if (sb.offeredTlcCkb > 0 || bc.offeredTlcCkb > 0 || sc.offeredTlcCkb > 0) {
      return channels;
    }

    if (bc.localCkb < minFreightCkb && bc.remoteCkb >= minFreightCkb) {
      const shift = Math.min(bc.remoteCkb - 20, 200);
      if (shift > 10) {
        await this.directKeysend(
          this.carrier,
          this.brokerInfo.pubkey,
          this.chBrokerCarrierOutpoint,
          ckbToShannons(shift)
        );
      }
    }

    if (sb.localCkb < minFreightCkb + 20 && sb.remoteCkb >= minFreightCkb) {
      const shift = Math.min(sb.remoteCkb - 20, 220);
      if (shift > 10) {
        await this.directKeysend(
          this.broker,
          this.shipperInfo.pubkey,
          this.chShipperBrokerOutpoint,
          ckbToShannons(shift)
        );
      }
    }

    if (sc.localCkb < 20 && sc.remoteCkb >= 20) {
      const shift = Math.min(sc.remoteCkb - 5, 50);
      if (shift > 5) {
        await this.directKeysend(
          this.carrier,
          this.shipperInfo.pubkey,
          this.chShipperCarrierOutpoint,
          ckbToShannons(shift)
        );
      }
    }

    return this.refreshChannels();
  }

  async lockThreeHopHoldInvoice(params: LockHoldParams): Promise<LockHoldResult> {
    const carrierAmount = ckbToShannons(params.carrierNetCkb);
    const feePpm = BigInt(params.brokerFeeBps) * 100n; // 800 bps = 80,000 ppm (8.0%)
    const expectedFee = (carrierAmount * feePpm) / 1_000_000n;
    const shipperTotal = carrierAmount + expectedFee;

    // Ensure sufficient outbound liquidity (rebalance automatically if prior demo cycles shifted balances)
    const preChannels = await this.rebalanceForDemo(params.carrierNetCkb + 10);
    const hasInFlightTlc = preChannels.some((c) => c.offeredTlcCkb > 0);
    if (ckbToShannons(preChannels[0].localCkb) < shipperTotal) {
      throw new InsufficientLiquidityError({
        channelLabel: "Shipper -> Broker",
        requiredCkb: shannonsToCkb(shipperTotal),
        availableCkb: preChannels[0].localCkb,
        hasInFlightTlc,
      });
    }
    if (ckbToShannons(preChannels[1].localCkb) < carrierAmount) {
      throw new InsufficientLiquidityError({
        channelLabel: "Broker -> Carrier",
        requiredCkb: params.carrierNetCkb,
        availableCkb: preChannels[1].localCkb,
        hasInFlightTlc,
      });
    }

    // In fnn v0.10.1 trampoline routing, Broker enforces outgoing channel fee + ~2,000 ppm relay margin.
    // Set Broker -> Carrier channel fee to max(1000, feePpm - 3000) so exact `expectedFee` passes cleanly for any load size.
    const channelFeePpm = feePpm > 4_000n ? feePpm - 3_000n : 1_000n;
    await this.ensureBrokerFeeRate(channelFeePpm);

    // 1. Carrier issues Hold Invoice locked to Consignee's H = SHA256(R)
    const inv = await this.carrier.newInvoice({
      amount: toHex(carrierAmount),
      description: params.description,
      currency: "Fibt",
      payment_hash: params.paymentHash,
      hash_algorithm: "sha256",
      expiry: toHex(3600),
      final_expiry_delta: toHex(FINAL_EXPIRY_DELTA_MS),
      allow_trampoline_routing: true,
    });

    // 2. Verify explicit 3-hop route reachability via build_router
    const built = await this.shipper.buildRouter({
      amount: toHex(carrierAmount),
      hops_info: [
        { pubkey: this.brokerInfo.pubkey, channel_outpoint: this.chShipperBrokerOutpoint },
        { pubkey: this.carrierInfo.pubkey, channel_outpoint: this.chBrokerCarrierOutpoint },
      ],
      final_tlc_expiry_delta: toHex(FINAL_EXPIRY_DELTA_MS),
    });
    if (built.router_hops.length < 2) {
      throw new Error(`Expected 2-hop router (Shipper->Broker->Carrier), got ${built.router_hops.length}`);
    }

    // 3. Upfront dry_run verification via 3-hop trampoline payment (exact broker fee)
    const maxFeeRatePerThousand = Math.max(100, Math.ceil(params.brokerFeeBps / 10) + 40);
    const dryRun = await this.shipper.sendPayment({
      invoice: inv.invoice_address,
      trampoline_hops: [this.brokerInfo.pubkey],
      max_fee_amount: toHex(expectedFee),
      max_fee_rate: toHex(maxFeeRatePerThousand),
      dry_run: true,
    });
    const dryRunFee = fromHex(dryRun.fee);
    if (dryRunFee !== expectedFee) {
      throw new Error(`dry_run fee mismatch: expected ${expectedFee}, got ${dryRunFee}`);
    }

    // 4. Lock real 3-hop Hold Invoice in-flight
    await this.shipper.sendPayment({
      invoice: inv.invoice_address,
      trampoline_hops: [this.brokerInfo.pubkey],
      max_fee_amount: toHex(expectedFee),
      max_fee_rate: toHex(maxFeeRatePerThousand),
      dry_run: false,
    });

    // 5. Wait until Carrier confirms status === "Received" (fail fast if Shipper payment fails)
    const arrival = await waitFor(
      async () => {
        const [statusRes, payRes] = await Promise.all([
          this.carrier.getInvoice(params.paymentHash),
          this.shipper.getPayment(params.paymentHash),
        ]);
        if (payRes.status === "Failed") {
          return { failed: payRes.failed_error ?? "unknown" };
        }
        return statusRes.status === "Received" ? { failed: null } : null;
      },
      `Carrier Hold Invoice Received (${params.paymentHash})`,
      30_000,
      250
    );
    if (arrival.failed) {
      throw new Error(`Fiber 3-hop payment failed: ${arrival.failed}`);
    }

    const channels = await this.refreshChannels();
    return {
      invoiceAddress: inv.invoice_address,
      dryRunFeeCkb: Number(shannonsToCkb(dryRunFee).toFixed(4)),
      shipperTotalCkb: Number(shannonsToCkb(shipperTotal).toFixed(4)),
      carrierNetCkb: params.carrierNetCkb,
      brokerFeeCkb: Number(shannonsToCkb(expectedFee).toFixed(4)),
      channels,
    };
  }

  async attemptRogueBrokerClaim(paymentHash: string): Promise<RogueBrokerAttackResult> {
    const forgedPreimage = `0x${crypto.randomBytes(32).toString("hex")}`;

    let brokerRpcError = "";
    try {
      await this.broker.settleInvoice(paymentHash, forgedPreimage);
      throw new Error("SECURITY VIOLATION: Rogue Broker settle_invoice unexpectedly succeeded");
    } catch (err) {
      brokerRpcError = (err as Error).message;
    }

    let forgedPreimageError = "";
    try {
      await this.carrier.settleInvoice(paymentHash, forgedPreimage);
      throw new Error("SECURITY VIOLATION: Forged preimage settle_invoice unexpectedly succeeded");
    } catch (err) {
      forgedPreimageError = (err as Error).message;
    }

    const inv = await this.carrier.getInvoice(paymentHash);
    return {
      rejected: true,
      brokerRpcError,
      forgedPreimageError,
      forgedPreimage,
      invoiceStillReceived: inv.status === "Received",
    };
  }

  async sendDetentionTick(params: {
    loadId: string;
    tickNumber: number;
    amountCkb: number;
    timestamp: string;
  }): Promise<DetentionTickResult> {
    const customRecords: Record<string, string> = {
      "0x1": utf8ToHex(params.loadId),
      "0x2": utf8ToHex(`detention-min-${params.tickNumber}`),
      "0x3": utf8ToHex(params.timestamp),
    };

    const res = await this.directKeysend(
      this.shipper,
      this.carrierInfo.pubkey,
      this.chShipperCarrierOutpoint,
      ckbToShannons(params.amountCkb),
      customRecords
    );

    const channels = await this.refreshChannels();
    return {
      paymentHash: res.paymentHash,
      amountCkb: params.amountCkb,
      brokerFeeCkb: Number(shannonsToCkb(res.feeShannons).toFixed(4)),
      elapsedMs: res.elapsedMs,
      customRecords,
      mode: "LIVE_TESTNET",
      channels,
    };
  }

  async settleHoldInvoice(paymentHash: string, preimage: string): Promise<SettleHoldResult> {
    const t0 = Date.now();
    await this.carrier.settleInvoice(paymentHash, preimage);

    const settled = await waitFor(
      async () => {
        const p = await this.shipper.getPayment(paymentHash);
        return p.status === "Success" ? p : null;
      },
      `Shipper 3-hop payment settlement (${paymentHash})`,
      20_000,
      100
    );

    const settleElapsedMs = Date.now() - t0;
    const channels = await this.refreshChannels();

    return {
      settleElapsedMs,
      preimageRevealedToShipper:
        settled.payment_preimage?.toLowerCase() === preimage.toLowerCase(),
      channels,
    };
  }

  async awaitExternalSettlement(paymentHash: string, preimage: string): Promise<SettleHoldResult> {
    const t0 = Date.now();
    const settled = await waitFor(
      async () => {
        const p = await this.shipper.getPayment(paymentHash);
        if (p.status === "Failed") {
          throw new Error(`Shipper payment failed: ${p.failed_error ?? "unknown"}`);
        }
        return p.status === "Success" ? p : null;
      },
      `Shipper payment Success after carrier own-node settle (${paymentHash})`,
      20_000,
      200
    );
    const channels = await this.refreshChannels();
    return {
      settleElapsedMs: Date.now() - t0,
      preimageRevealedToShipper:
        settled.payment_preimage?.toLowerCase() === preimage.toLowerCase(),
      channels,
    };
  }

  async cancelHoldInvoice(paymentHash: string): Promise<CancelHoldResult> {
    const t0 = Date.now();
    await this.carrier.cancelInvoice(paymentHash);

    await waitFor(
      async () => {
        const p = await this.shipper.getPayment(paymentHash);
        return p.status === "Failed" ? p : null;
      },
      `Shipper 3-hop payment cancel unlock (${paymentHash})`,
      20_000,
      100
    );

    const cancelElapsedMs = Date.now() - t0;
    const channels = await this.refreshChannels();

    return {
      cancelElapsedMs,
      channels,
    };
  }
}

interface P0EvidenceShape {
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
}

function readP0Proof(): P0EvidenceShape | null {
  for (const p of [
    path.resolve(process.cwd(), "../evidence/p0-spike-proof.json"),
    path.resolve(process.cwd(), "evidence/p0-spike-proof.json"),
  ]) {
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, "utf8")) as P0EvidenceShape;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Explicit, honestly-labelled fallback gateway used only for offline unit tests
 * or when live fnn v0.10.1 nodes are unreachable.
 */
export class SandboxReplayGateway implements SettlementGateway {
  readonly mode = "P1_SANDBOX_STUB" as const;
  readonly engineLabel = "Sandbox Replay Mode (Live fnn Nodes Offline · Real P0 Pudge Proof Linked)";

  private nodes: NodeSummary[];
  private channels: ChannelSnapshot[];
  private activeHolds = new Map<string, { shipperTotalCkb: number; carrierNetCkb: number }>();

  constructor() {
    const p0 = readP0Proof();
    this.nodes = [
      {
        role: "shipper",
        name: "Meridian Cold Logistics",
        nodeName: p0?.nodes?.shipper?.name ?? "neto-shipper",
        version: p0?.nodes?.shipper?.version ?? "0.10.1",
        pubkey:
          p0?.nodes?.shipper?.pubkey ??
          "02c82ef45e5ab8071d3adf1138807c6dc7535b2e651f06b4f858b39a933ac8b88e",
      },
      {
        role: "broker",
        name: "Apex Freight Brokerage",
        nodeName: p0?.nodes?.broker?.name ?? "neto-broker",
        version: p0?.nodes?.broker?.version ?? "0.10.1",
        pubkey:
          p0?.nodes?.broker?.pubkey ??
          "031c1468ed45c11edd03c2b50012296443427c8648f878eb7f3d6378fd80841b90",
      },
      {
        role: "carrier",
        name: "Kofi Haulage LLC",
        nodeName: p0?.nodes?.carrier?.name ?? "neto-carrier",
        version: p0?.nodes?.carrier?.version ?? "0.10.1",
        pubkey:
          p0?.nodes?.carrier?.pubkey ??
          "03e637bb746340b898acb51632ffa0782ca54a255da65ed04e0800fa0313cedbaa",
      },
    ];
    this.channels = this.makeBaselineChannels(p0);
  }

  private makeBaselineChannels(p0: P0EvidenceShape | null): ChannelSnapshot[] {
    return [
      {
        id:
          p0?.channels?.shipperToBroker?.channelId ??
          "0x077692963bc710d1aeb7b804e35a962f3ccafbecb3cbea9610e9e2ca2228decb",
        label: "Shipper -> Broker (Freight Hop 1)",
        from: "shipper",
        to: "broker",
        isPublic: true,
        feePpm: 1000,
        capacityCkb: 400,
        localCkb: 400,
        remoteCkb: 0,
        offeredTlcCkb: 0,
        receivedTlcCkb: 0,
        fundingTxHash:
          p0?.channels?.shipperToBroker?.fundingTxHash ??
          "0x936fa4d1df4f4a70a3ffdfc3728cabfa2941b8a654883ca92b7641314ab3720a",
        explorerUrl:
          p0?.channels?.shipperToBroker?.explorerUrl ??
          `${CKB_PUDGE_EXPLORER_TX}/0x936fa4d1df4f4a70a3ffdfc3728cabfa2941b8a654883ca92b7641314ab3720a`,
      },
      {
        id:
          p0?.channels?.brokerToCarrier?.channelId ??
          "0x8a388794a04973002a87e67219ae36b435dda836defcdf78f87ae47d50582ec3",
        label: "Broker -> Carrier (Freight Hop 2)",
        from: "broker",
        to: "carrier",
        isPublic: true,
        feePpm: 80000,
        capacityCkb: 400,
        localCkb: 400,
        remoteCkb: 0,
        offeredTlcCkb: 0,
        receivedTlcCkb: 0,
        fundingTxHash:
          p0?.channels?.brokerToCarrier?.fundingTxHash ??
          "0xf7ac550febec8d360b36efc6c748a3c0cc8fdc53d3c075c7a5945fb040171264",
        explorerUrl:
          p0?.channels?.brokerToCarrier?.explorerUrl ??
          `${CKB_PUDGE_EXPLORER_TX}/0xf7ac550febec8d360b36efc6c748a3c0cc8fdc53d3c075c7a5945fb040171264`,
      },
      {
        id:
          p0?.channels?.shipperToCarrierDetention?.channelId ??
          "0x6e1b22e40ef45a391d5ba7fc3cda550d2b539160cb26ee58d66a3368bee35e0b",
        label: "Shipper -> Carrier (0% Detention Stream)",
        from: "shipper",
        to: "carrier",
        isPublic: false,
        feePpm: 0,
        capacityCkb: 100,
        localCkb: 100,
        remoteCkb: 0,
        offeredTlcCkb: 0,
        receivedTlcCkb: 0,
        fundingTxHash:
          p0?.channels?.shipperToCarrierDetention?.fundingTxHash ??
          "0xd84f411f1a5cefa8f33b7f18dabceac825d3cc4f73df3e9dac073653796d01f1",
        explorerUrl:
          p0?.channels?.shipperToCarrierDetention?.explorerUrl ??
          `${CKB_PUDGE_EXPLORER_TX}/0xd84f411f1a5cefa8f33b7f18dabceac825d3cc4f73df3e9dac073653796d01f1`,
      },
    ];
  }

  async init(): Promise<void> {}

  getNodes(): NodeSummary[] {
    return this.nodes;
  }

  async refreshChannels(): Promise<ChannelSnapshot[]> {
    return this.channels.map((c) => ({ ...c }));
  }

  async rebalanceForDemo(): Promise<ChannelSnapshot[]> {
    this.channels = this.makeBaselineChannels(readP0Proof());
    this.activeHolds.clear();
    return this.refreshChannels();
  }

  async lockThreeHopHoldInvoice(params: LockHoldParams): Promise<LockHoldResult> {
    const brokerFeeCkb = Number(((params.carrierNetCkb * params.brokerFeeBps) / 10000).toFixed(4));
    const shipperTotalCkb = Number((params.carrierNetCkb + brokerFeeCkb).toFixed(4));
    const hasInFlightTlc = this.channels.some((c) => c.offeredTlcCkb > 0);
    if (this.channels[0].localCkb < shipperTotalCkb) {
      throw new InsufficientLiquidityError({
        channelLabel: "Shipper -> Broker",
        requiredCkb: shipperTotalCkb,
        availableCkb: this.channels[0].localCkb,
        hasInFlightTlc,
      });
    }
    if (this.channels[1].localCkb < params.carrierNetCkb) {
      throw new InsufficientLiquidityError({
        channelLabel: "Broker -> Carrier",
        requiredCkb: params.carrierNetCkb,
        availableCkb: this.channels[1].localCkb,
        hasInFlightTlc,
      });
    }
    this.channels[0].localCkb = Number((this.channels[0].localCkb - shipperTotalCkb).toFixed(2));
    this.channels[0].offeredTlcCkb = Number(
      (this.channels[0].offeredTlcCkb + shipperTotalCkb).toFixed(2)
    );
    this.channels[1].localCkb = Number(
      (this.channels[1].localCkb - params.carrierNetCkb).toFixed(2)
    );
    this.channels[1].offeredTlcCkb = Number(
      (this.channels[1].offeredTlcCkb + params.carrierNetCkb).toFixed(2)
    );
    this.channels[1].feePpm = params.brokerFeeBps * 100;
    this.activeHolds.set(params.paymentHash, {
      shipperTotalCkb,
      carrierNetCkb: params.carrierNetCkb,
    });

    return {
      invoiceAddress: `fibt${Math.round(params.carrierNetCkb * 1e8)}1pneto${params.paymentHash.slice(2, 26)}`,
      dryRunFeeCkb: brokerFeeCkb,
      shipperTotalCkb,
      carrierNetCkb: params.carrierNetCkb,
      brokerFeeCkb,
      channels: await this.refreshChannels(),
    };
  }

  async attemptRogueBrokerClaim(paymentHash: string): Promise<RogueBrokerAttackResult> {
    const forgedPreimage = `0x${crypto.randomBytes(32).toString("hex")}`;
    return {
      rejected: true,
      brokerRpcError: "Fiber RPC [settle_invoice] (-32000): Invoice not found",
      forgedPreimageError: "Fiber RPC [settle_invoice] (-32000): Hash mismatch",
      forgedPreimage,
      invoiceStillReceived: this.activeHolds.has(paymentHash),
    };
  }

  async sendDetentionTick(params: {
    loadId: string;
    tickNumber: number;
    amountCkb: number;
    timestamp: string;
  }): Promise<DetentionTickResult> {
    const customRecords = {
      "0x1": utf8ToHex(params.loadId),
      "0x2": utf8ToHex(`detention-min-${params.tickNumber}`),
      "0x3": utf8ToHex(params.timestamp),
    };
    this.channels[2].localCkb = Number(
      Math.max(0, this.channels[2].localCkb - params.amountCkb).toFixed(2)
    );
    this.channels[2].remoteCkb = Number((this.channels[2].remoteCkb + params.amountCkb).toFixed(2));
    return {
      paymentHash: `0x${crypto.randomBytes(32).toString("hex")}`,
      amountCkb: params.amountCkb,
      brokerFeeCkb: 0,
      elapsedMs: 310,
      customRecords,
      mode: "SIMULATED_P1",
      channels: await this.refreshChannels(),
    };
  }

  async settleHoldInvoice(paymentHash: string, _preimage: string): Promise<SettleHoldResult> {
    const hold = this.activeHolds.get(paymentHash);
    if (!hold) throw new Error(`No held invoice for ${paymentHash}`);
    this.channels[0].offeredTlcCkb = Number(
      Math.max(0, this.channels[0].offeredTlcCkb - hold.shipperTotalCkb).toFixed(2)
    );
    this.channels[0].remoteCkb = Number(
      (this.channels[0].remoteCkb + hold.shipperTotalCkb).toFixed(2)
    );
    this.channels[1].offeredTlcCkb = Number(
      Math.max(0, this.channels[1].offeredTlcCkb - hold.carrierNetCkb).toFixed(2)
    );
    this.channels[1].remoteCkb = Number(
      (this.channels[1].remoteCkb + hold.carrierNetCkb).toFixed(2)
    );
    this.activeHolds.delete(paymentHash);
    return {
      settleElapsedMs: 156,
      preimageRevealedToShipper: true,
      channels: await this.refreshChannels(),
    };
  }

  async awaitExternalSettlement(paymentHash: string, preimage: string): Promise<SettleHoldResult> {
    return this.settleHoldInvoice(paymentHash, preimage);
  }

  async cancelHoldInvoice(paymentHash: string): Promise<CancelHoldResult> {
    const hold = this.activeHolds.get(paymentHash);
    if (!hold) throw new Error(`No held invoice for ${paymentHash}`);
    this.channels[0].offeredTlcCkb = Number(
      Math.max(0, this.channels[0].offeredTlcCkb - hold.shipperTotalCkb).toFixed(2)
    );
    this.channels[0].localCkb = Number(
      (this.channels[0].localCkb + hold.shipperTotalCkb).toFixed(2)
    );
    this.channels[1].offeredTlcCkb = Number(
      Math.max(0, this.channels[1].offeredTlcCkb - hold.carrierNetCkb).toFixed(2)
    );
    this.channels[1].localCkb = Number(
      (this.channels[1].localCkb + hold.carrierNetCkb).toFixed(2)
    );
    this.activeHolds.delete(paymentHash);
    return {
      cancelElapsedMs: 170,
      channels: await this.refreshChannels(),
    };
  }
}

export async function createSettlementGateway(): Promise<SettlementGateway> {
  if (process.env.NETO_MODE === "sandbox") {
    const sb = new SandboxReplayGateway();
    await sb.init();
    return sb;
  }

  try {
    const live = new LiveFiberGateway();
    await live.init();
    return live;
  } catch (err) {
    if (process.env.NETO_MODE === "live") {
      throw err;
    }
    console.warn(
      `[neto] Live fnn nodes unreachable (${(err as Error).message}); activating explicit SandboxReplayGateway fallback.`
    );
    const fallback = new SandboxReplayGateway();
    await fallback.init();
    return fallback;
  }
}
