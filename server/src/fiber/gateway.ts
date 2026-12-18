import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ASSET_UNITS, fromRaw, toRaw } from "../assets.js";
import type { Asset, ChannelSnapshot, NodeSummary } from "../types.js";
import {
  CKB_PUDGE_EXPLORER_TX,
  FiberRpcClient,
  fromHex,
  outpointToTxHash,
  toHex,
  utf8ToHex,
  type FiberChannel,
  type FiberNodeInfo,
  type UdtTypeScript,
} from "./client.js";

const FINAL_EXPIRY_DELTA_MS = 24 * 60 * 60 * 1000; // 24h (within 16h..14d spec)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class InsufficientLiquidityError extends Error {
  readonly code = "INSUFFICIENT_LIQUIDITY" as const;
  readonly channelLabel: string;
  readonly asset: Asset;
  // Whole units of `asset`; the field names predate nUSD and are kept for the API.
  readonly requiredCkb: number;
  readonly availableCkb: number;
  readonly shortfallCkb: number;
  readonly hasInFlightTlc: boolean;

  constructor(params: {
    channelLabel: string;
    requiredCkb: number;
    availableCkb: number;
    hasInFlightTlc: boolean;
    asset?: Asset;
  }) {
    const asset = params.asset ?? "CKB";
    const shortfallCkb = Number(
      Math.max(0, params.requiredCkb - params.availableCkb).toFixed(ASSET_UNITS[asset].balanceDigits)
    );
    const hint = params.hasInFlightTlc
      ? "Settle or cancel active in-escrow loads first, then rebalance channels."
      : "Rebalance channel liquidity in Treasury or reduce the load amount.";
    super(
      `Insufficient ${params.channelLabel} liquidity: need ${params.requiredCkb} ${asset}, available ${params.availableCkb} ${asset} (shortfall ${shortfallCkb} ${asset}). ${hint}`
    );
    this.name = "InsufficientLiquidityError";
    this.channelLabel = params.channelLabel;
    this.asset = asset;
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
  asset: Asset;
  /** Whole units of `asset`. */
  carrierNetCkb: number;
  brokerFeeBps: number;
}

export interface LockHoldResult {
  invoiceAddress: string;
  dryRunFeeCkb: number;
  shipperTotalCkb: number;
  carrierNetCkb: number;
  brokerFeeCkb: number;
  /** Channels of every asset, not only the one just locked. Use channelsFor() to pick one. */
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
  /** Assets with all three channels open right now. CKB is always first. */
  readonly supportedAssets: readonly Asset[];
  init(): Promise<void>;
  getNodes(): NodeSummary[];
  /** Every asset's channels: the CKB three first, then the nUSD three when open. */
  refreshChannels(): Promise<ChannelSnapshot[]>;
  lockThreeHopHoldInvoice(params: LockHoldParams): Promise<LockHoldResult>;
  attemptRogueBrokerClaim(paymentHash: string): Promise<RogueBrokerAttackResult>;
  sendDetentionTick(params: {
    loadId: string;
    tickNumber: number;
    asset: Asset;
    amountCkb: number;
    timestamp: string;
  }): Promise<DetentionTickResult>;
  settleHoldInvoice(paymentHash: string, preimage: string): Promise<SettleHoldResult>;
  /** The carrier settled on its own node; wait until the shipper's payment shows Success. */
  awaitExternalSettlement(paymentHash: string, preimage: string): Promise<SettleHoldResult>;
  cancelHoldInvoice(paymentHash: string): Promise<CancelHoldResult>;
  /** minFreight applies to `asset`. With no asset, every supported asset is rebalanced to its own default. */
  rebalanceForDemo(minFreight?: number, asset?: Asset): Promise<ChannelSnapshot[]>;
}

/** The shipper->broker, broker->carrier and shipper->carrier channels of one asset, in that order. */
export function channelsFor(
  channels: ChannelSnapshot[],
  asset: Asset
): [ChannelSnapshot, ChannelSnapshot, ChannelSnapshot] {
  const pick = (from: ChannelSnapshot["from"], to: ChannelSnapshot["to"]) =>
    channels.find((c) => c.asset === asset && c.from === from && c.to === to);
  const sb = pick("shipper", "broker");
  const bc = pick("broker", "carrier");
  const sc = pick("shipper", "carrier");
  if (!sb || !bc || !sc) throw new Error(`The ${asset} channels are not open on this Fiber setup`);
  return [sb, bc, sc];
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

const sameUdt = (a: UdtTypeScript | null | undefined, b: UdtTypeScript) =>
  !!a &&
  a.code_hash.toLowerCase() === b.code_hash.toLowerCase() &&
  a.hash_type === b.hash_type &&
  a.args.toLowerCase() === b.args.toLowerCase();

/** The nUSD token we issued on Pudge (evidence/nusd-token.json). Null when the file is missing or malformed. */
function readNusdToken(): UdtTypeScript | null {
  const candidates = [
    process.env.NETO_NUSD_TOKEN_FILE,
    path.resolve(process.cwd(), "../evidence/nusd-token.json"),
    path.resolve(process.cwd(), "evidence/nusd-token.json"),
  ].filter((p): p is string => !!p);
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(p, "utf8")) as { decimals?: number; typeScript?: UdtTypeScript };
      const ts = j.typeScript;
      // The amounts are converted with ASSET_UNITS.nUSD.decimals; a token with other decimals would be mispriced.
      if (j.decimals !== ASSET_UNITS.nUSD.decimals) return null;
      if (!ts?.code_hash || !ts.hash_type || !ts.args) return null;
      return ts;
    } catch {
      return null;
    }
  }
  return null;
}

/** One asset's three channels on the live nodes. udt is null for CKB. */
interface AssetSetup {
  udt: UdtTypeScript | null;
  sb: { id: string; outpoint: string };
  bc: { id: string; outpoint: string };
  sc: { id: string; outpoint: string };
}

// Demo rebalance only. Whole units of the asset; nUSD loads are up to 5000, so its shifts are larger.
const REBALANCE_SHIFT: Record<Asset, { bc: number; sb: number; sc: number }> = {
  CKB: { bc: 200, sb: 220, sc: 50 },
  nUSD: { bc: 5000, sb: 5500, sc: 500 },
};
const DEFAULT_MIN_FREIGHT: Record<Asset, number> = { CKB: 120, nUSD: 1000 };

const CHANNEL_LABELS: Record<Asset, [string, string, string]> = {
  CKB: [
    "Shipper -> Broker (Freight Hop 1)",
    "Broker -> Carrier (Freight Hop 2)",
    "Shipper -> Carrier (0% Detention Stream)",
  ],
  nUSD: [
    "Shipper -> Broker (nUSD Freight Hop 1)",
    "Broker -> Carrier (nUSD Freight Hop 2)",
    "Shipper -> Carrier (nUSD 0% Detention Stream)",
  ],
};

export class LiveFiberGateway implements SettlementGateway {
  readonly mode = "LIVE_FIBER_TESTNET" as const;
  readonly engineLabel = "Live Fiber v0.10.1 Nodes (CKB Pudge Testnet)";

  private shipper: FiberRpcClient;
  private broker: FiberRpcClient;
  private carrier: FiberRpcClient;

  private shipperInfo!: FiberNodeInfo;
  private brokerInfo!: FiberNodeInfo;
  private carrierInfo!: FiberNodeInfo;

  private setups = new Map<Asset, AssetSetup>();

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

  get supportedAssets(): readonly Asset[] {
    return (["CKB", "nUSD"] as const).filter((a) => this.setups.has(a));
  }

  private setup(asset: Asset): AssetSetup {
    const s = this.setups.get(asset);
    if (!s) throw new Error(`The ${asset} channels are not open on this Fiber setup`);
    return s;
  }

  /** Finds the Shipper->Broker, Broker->Carrier and Shipper->Carrier channels that carry one asset. */
  private findSetup(
    shipperChannels: FiberChannel[],
    brokerChannels: FiberChannel[],
    udt: UdtTypeScript | null
  ): AssetSetup | null {
    // Each peer pair can hold both a CKB and a UDT channel, so match on the asset: a channel of the
    // wrong asset in a route breaks every payment of the other.
    const carries = (c: FiberChannel) => (udt ? sameUdt(c.funding_udt_type_script, udt) : isCkbChannel(c));
    const sb = shipperChannels.find(
      (c) => isReadyChannel(c) && carries(c) && c.pubkey === this.brokerInfo.pubkey && c.is_public
    );
    const bc = brokerChannels.find(
      (c) => isReadyChannel(c) && carries(c) && c.pubkey === this.carrierInfo.pubkey && c.is_public
    );
    const sc = shipperChannels.find(
      (c) => isReadyChannel(c) && carries(c) && c.pubkey === this.carrierInfo.pubkey && !c.is_public
    );
    if (!sb?.channel_outpoint || !bc?.channel_outpoint || !sc?.channel_outpoint) return null;
    return {
      udt,
      sb: { id: sb.channel_id, outpoint: sb.channel_outpoint },
      bc: { id: bc.channel_id, outpoint: bc.channel_outpoint },
      sc: { id: sc.channel_id, outpoint: sc.channel_outpoint },
    };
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

    const ckb = this.findSetup(shipperChannels.channels, brokerChannels.channels, null);
    if (!ckb) {
      throw new Error(
        "Required 3 ChannelReady Pudge channels (Shipper->Broker, Broker->Carrier, Shipper->Carrier) not found. Run `pnpm p0:spike` first."
      );
    }
    this.setups.set("CKB", ckb);

    // nUSD is optional: without the token file or its three channels the server still settles in CKB.
    const nusd = readNusdToken();
    if (nusd) {
      const found = this.findSetup(shipperChannels.channels, brokerChannels.channels, nusd);
      if (found) this.setups.set("nUSD", found);
    }
  }

  getNodes(): NodeSummary[] {
    return [
      {
        role: "shipper",
        name: "Shipper node",
        nodeName: this.shipperInfo.node_name || "neto-shipper",
        version: this.shipperInfo.version,
        pubkey: this.shipperInfo.pubkey,
      },
      {
        role: "broker",
        name: "Broker node",
        nodeName: this.brokerInfo.node_name || "neto-broker",
        version: this.brokerInfo.version,
        pubkey: this.brokerInfo.pubkey,
      },
      {
        role: "carrier",
        name: "Carrier node",
        nodeName: this.carrierInfo.node_name || "neto-carrier",
        version: this.carrierInfo.version,
        pubkey: this.carrierInfo.pubkey,
      },
    ];
  }

  private mapChannelSnapshot(
    ch: FiberChannel,
    meta: { asset: Asset; label: string; from: ChannelSnapshot["from"]; to: ChannelSnapshot["to"] }
  ): ChannelSnapshot {
    const { asset } = meta;
    const d = ASSET_UNITS[asset].balanceDigits;
    const amount = (hex: string) => fromRaw(asset, fromHex(hex), d);
    const localRawCkb = amount(ch.local_balance);
    const remoteCkb = amount(ch.remote_balance);
    const offeredTlcCkb = amount(ch.offered_tlc_balance);
    const receivedTlcCkb = amount(ch.received_tlc_balance);
    // In fnn v0.10.1, local_balance includes offered_tlc_balance; subtract in-flight TLCs to get true spendable outbound balance
    const localCkb = Number(Math.max(0, localRawCkb - offeredTlcCkb).toFixed(d));
    const fundingTxHash = outpointToTxHash(ch.channel_outpoint);
    return {
      id: ch.channel_id,
      asset,
      label: meta.label,
      from: meta.from,
      to: meta.to,
      isPublic: ch.is_public,
      feePpm: Number(fromHex(ch.tlc_fee_proportional_millionths)),
      capacityCkb: Number((localRawCkb + remoteCkb).toFixed(d)),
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

    const out: ChannelSnapshot[] = [];
    for (const [asset, s] of Array.from(this.setups.entries())) {
      const sb = shipperList.channels.find((c) => c.channel_id === s.sb.id);
      const bc = brokerList.channels.find((c) => c.channel_id === s.bc.id);
      const sc = shipperList.channels.find((c) => c.channel_id === s.sc.id);
      if (!sb || !bc || !sc) {
        if (asset === "CKB") throw new Error("One or more live Fiber channels disappeared from list_channels");
        // A closed nUSD channel only takes nUSD out of service; CKB loads keep working.
        this.setups.delete(asset);
        continue;
      }
      const [lSb, lBc, lSc] = CHANNEL_LABELS[asset];
      out.push(
        this.mapChannelSnapshot(sb, { asset, label: lSb, from: "shipper", to: "broker" }),
        this.mapChannelSnapshot(bc, { asset, label: lBc, from: "broker", to: "carrier" }),
        this.mapChannelSnapshot(sc, { asset, label: lSc, from: "shipper", to: "carrier" })
      );
    }
    return out;
  }

  private async ensureBrokerFeeRate(feePpm: bigint, s: AssetSetup): Promise<void> {
    const { channels } = await this.broker.listChannels({ pubkey: this.carrierInfo.pubkey });
    const bc = channels.find((c) => c.channel_id === s.bc.id);
    if (!bc) throw new Error("Broker -> Carrier channel not found");

    if (fromHex(bc.tlc_fee_proportional_millionths) !== feePpm) {
      await this.broker.updateChannel({
        channel_id: s.bc.id,
        enabled: true,
        tlc_fee_proportional_millionths: toHex(feePpm),
      });
    }

    // Ensure Shipper's graph has synced Broker -> Carrier's exact fee_rate
    await waitFor(
      async () => {
        const graph = await this.shipper.graphChannels({});
        const edge = graph.channels.find((g) => g.channel_outpoint === s.bc.outpoint);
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
    amountRaw: bigint,
    udt: UdtTypeScript | null,
    customRecords?: Record<string, string>
  ): Promise<{ paymentHash: string; elapsedMs: number; feeRaw: bigint }> {
    const t0 = Date.now();
    // A stablecoin payment names its token on both the router and the payment, as in scripts/nusd-spike.mjs.
    const built = await fromClient.buildRouter({
      amount: toHex(amountRaw),
      hops_info: [{ pubkey: toPubkey, channel_outpoint: channelOutpoint }],
      ...(udt ? { udt_type_script: udt } : {}),
    });
    const sent = await fromClient.sendPaymentWithRouter({
      router: built.router_hops,
      keysend: true,
      ...(udt ? { udt_type_script: udt } : {}),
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
      feeRaw: fromHex(settled.fee),
    };
  }

  async rebalanceForDemo(minFreight?: number, asset?: Asset): Promise<ChannelSnapshot[]> {
    const targets = asset ? [asset] : this.supportedAssets;
    for (const a of targets) {
      await this.rebalanceAsset(a, minFreight ?? DEFAULT_MIN_FREIGHT[a]);
    }
    return this.refreshChannels();
  }

  private async rebalanceAsset(asset: Asset, minFreight: number): Promise<void> {
    const s = this.setup(asset);
    const [sb, bc, sc] = channelsFor(await this.refreshChannels(), asset);
    const max = REBALANCE_SHIFT[asset];

    // Only rebalance when no TLCs are currently in-flight
    if (sb.offeredTlcCkb > 0 || bc.offeredTlcCkb > 0 || sc.offeredTlcCkb > 0) return;

    if (bc.localCkb < minFreight && bc.remoteCkb >= minFreight) {
      const shift = Math.min(bc.remoteCkb - 20, max.bc);
      if (shift > 10) {
        await this.directKeysend(this.carrier, this.brokerInfo.pubkey, s.bc.outpoint, toRaw(asset, shift), s.udt);
      }
    }

    if (sb.localCkb < minFreight + 20 && sb.remoteCkb >= minFreight) {
      const shift = Math.min(sb.remoteCkb - 20, max.sb);
      if (shift > 10) {
        await this.directKeysend(this.broker, this.shipperInfo.pubkey, s.sb.outpoint, toRaw(asset, shift), s.udt);
      }
    }

    if (sc.localCkb < 20 && sc.remoteCkb >= 20) {
      const shift = Math.min(sc.remoteCkb - 5, max.sc);
      if (shift > 5) {
        await this.directKeysend(this.carrier, this.shipperInfo.pubkey, s.sc.outpoint, toRaw(asset, shift), s.udt);
      }
    }
  }

  async lockThreeHopHoldInvoice(params: LockHoldParams): Promise<LockHoldResult> {
    const { asset } = params;
    const s = this.setup(asset);
    const carrierAmount = toRaw(asset, params.carrierNetCkb);
    const feePpm = BigInt(params.brokerFeeBps) * 100n; // 800 bps = 80,000 ppm (8.0%)
    const expectedFee = (carrierAmount * feePpm) / 1_000_000n;
    const shipperTotal = carrierAmount + expectedFee;

    // Ensure sufficient outbound liquidity (rebalance automatically if prior demo cycles shifted balances)
    const preChannels = channelsFor(await this.rebalanceForDemo(params.carrierNetCkb + 10, asset), asset);
    const hasInFlightTlc = preChannels.some((c) => c.offeredTlcCkb > 0);
    if (toRaw(asset, preChannels[0].localCkb) < shipperTotal) {
      throw new InsufficientLiquidityError({
        asset,
        channelLabel: "Shipper -> Broker",
        requiredCkb: fromRaw(asset, shipperTotal),
        availableCkb: preChannels[0].localCkb,
        hasInFlightTlc,
      });
    }
    if (toRaw(asset, preChannels[1].localCkb) < carrierAmount) {
      throw new InsufficientLiquidityError({
        asset,
        channelLabel: "Broker -> Carrier",
        requiredCkb: params.carrierNetCkb,
        availableCkb: preChannels[1].localCkb,
        hasInFlightTlc,
      });
    }

    // In fnn v0.10.1 trampoline routing, Broker enforces outgoing channel fee + ~2,000 ppm relay margin.
    // Set Broker -> Carrier channel fee to max(1000, feePpm - 3000) so exact `expectedFee` passes cleanly for any load size.
    const channelFeePpm = feePpm > 4_000n ? feePpm - 3_000n : 1_000n;
    await this.ensureBrokerFeeRate(channelFeePpm, s);

    // 1. Carrier issues Hold Invoice locked to Consignee's H = SHA256(R)
    const inv = await this.carrier.newInvoice({
      amount: toHex(carrierAmount),
      description: params.description,
      currency: "Fibt",
      payment_hash: params.paymentHash,
      hash_algorithm: "sha256",
      expiry: toHex(3600),
      final_expiry_delta: toHex(FINAL_EXPIRY_DELTA_MS),
      ...(s.udt ? { udt_type_script: s.udt } : {}),
      allow_trampoline_routing: true,
    });

    // 2. Verify explicit 3-hop route reachability via build_router
    const built = await this.shipper.buildRouter({
      amount: toHex(carrierAmount),
      hops_info: [
        { pubkey: this.brokerInfo.pubkey, channel_outpoint: s.sb.outpoint },
        { pubkey: this.carrierInfo.pubkey, channel_outpoint: s.bc.outpoint },
      ],
      final_tlc_expiry_delta: toHex(FINAL_EXPIRY_DELTA_MS),
      ...(s.udt ? { udt_type_script: s.udt } : {}),
    });
    if (built.router_hops.length < 2) {
      throw new Error(`Expected 2-hop router (Shipper->Broker->Carrier), got ${built.router_hops.length}`);
    }

    // 3. Upfront dry_run verification via 3-hop trampoline payment (exact broker fee)
    // The invoice carries the token, so the payment needs no udt_type_script of its own.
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
      dryRunFeeCkb: fromRaw(asset, dryRunFee),
      shipperTotalCkb: fromRaw(asset, shipperTotal),
      carrierNetCkb: params.carrierNetCkb,
      brokerFeeCkb: fromRaw(asset, expectedFee),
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
    asset: Asset;
    amountCkb: number;
    timestamp: string;
  }): Promise<DetentionTickResult> {
    const s = this.setup(params.asset);
    const customRecords: Record<string, string> = {
      "0x1": utf8ToHex(params.loadId),
      "0x2": utf8ToHex(`detention-min-${params.tickNumber}`),
      "0x3": utf8ToHex(params.timestamp),
    };

    const res = await this.directKeysend(
      this.shipper,
      this.carrierInfo.pubkey,
      s.sc.outpoint,
      toRaw(params.asset, params.amountCkb),
      s.udt,
      customRecords
    );

    const channels = await this.refreshChannels();
    return {
      paymentHash: res.paymentHash,
      amountCkb: params.amountCkb,
      brokerFeeCkb: fromRaw(params.asset, res.feeRaw),
      elapsedMs: res.elapsedMs,
      customRecords,
      mode: "LIVE_TESTNET",
      channels,
    };
  }

  async settleHoldInvoice(paymentHash: string, preimage: string): Promise<SettleHoldResult> {
    const t0 = Date.now();
    // Settling twice is safe to ask for: if a node on the route was offline, the carrier node may already have taken
    // the key while the payment is still crossing the network. Then only the wait is left to do.
    const invoice = await this.carrier.getInvoice(paymentHash).catch(() => null);
    if (invoice?.status !== "Paid") {
      try {
        await this.carrier.settleInvoice(paymentHash, preimage);
      } catch (err) {
        if (!/already paid/i.test((err as Error).message)) throw err;
      }
    }

    let settled;
    try {
      settled = await waitFor(
        async () => {
          const p = await this.shipper.getPayment(paymentHash);
          return p.status === "Success" ? p : null;
        },
        `Shipper 3-hop payment settlement (${paymentHash})`,
        20_000,
        100
      );
    } catch {
      throw new Error(
        "The carrier node accepted the key, but the payment has not finished crossing the network. A node on the route may be offline. Nothing is lost: release again in a minute to finish."
      );
    }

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

function readEvidence<T>(file: string): T | null {
  for (const p of [
    path.resolve(process.cwd(), "../evidence", file),
    path.resolve(process.cwd(), "evidence", file),
  ]) {
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, "utf8")) as T;
      } catch {
        return null;
      }
    }
  }
  return null;
}

const readP0Proof = () => readEvidence<P0EvidenceShape>("p0-spike-proof.json");

interface NusdSpikeShape {
  steps?: {
    channels?: {
      shipperBroker?: { id: string; fundingTx: string };
      brokerCarrier?: { id: string; fundingTx: string };
      shipperCarrierDirect?: { id: string; fundingTx: string };
    };
  };
}

const r = (asset: Asset, v: number) => Number(v.toFixed(ASSET_UNITS[asset].balanceDigits));

/**
 * Explicit, honestly-labelled fallback gateway used only for offline unit tests
 * or when live fnn v0.10.1 nodes are unreachable. Both assets are simulated with the same rules.
 */
export class SandboxReplayGateway implements SettlementGateway {
  readonly mode = "P1_SANDBOX_STUB" as const;
  readonly engineLabel = "Sandbox Replay Mode (Live fnn Nodes Offline · Real P0 Pudge Proof Linked)";
  readonly supportedAssets: readonly Asset[] = ["CKB", "nUSD"];

  private nodes: NodeSummary[];
  private channels: ChannelSnapshot[];
  private activeHolds = new Map<
    string,
    { asset: Asset; shipperTotalCkb: number; carrierNetCkb: number }
  >();

  constructor() {
    const p0 = readP0Proof();
    this.nodes = [
      {
        role: "shipper",
        name: "Shipper node",
        nodeName: p0?.nodes?.shipper?.name ?? "neto-shipper",
        version: p0?.nodes?.shipper?.version ?? "0.10.1",
        pubkey:
          p0?.nodes?.shipper?.pubkey ??
          "02c82ef45e5ab8071d3adf1138807c6dc7535b2e651f06b4f858b39a933ac8b88e",
      },
      {
        role: "broker",
        name: "Broker node",
        nodeName: p0?.nodes?.broker?.name ?? "neto-broker",
        version: p0?.nodes?.broker?.version ?? "0.10.1",
        pubkey:
          p0?.nodes?.broker?.pubkey ??
          "031c1468ed45c11edd03c2b50012296443427c8648f878eb7f3d6378fd80841b90",
      },
      {
        role: "carrier",
        name: "Carrier node",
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
    const ckb: ChannelSnapshot[] = [
      {
        id:
          p0?.channels?.shipperToBroker?.channelId ??
          "0x077692963bc710d1aeb7b804e35a962f3ccafbecb3cbea9610e9e2ca2228decb",
        asset: "CKB",
        label: CHANNEL_LABELS.CKB[0],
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
        asset: "CKB",
        label: CHANNEL_LABELS.CKB[1],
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
        asset: "CKB",
        label: CHANNEL_LABELS.CKB[2],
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

    // nUSD channels use the ids from the live spike when its proof is present; sizes match what was opened there.
    const sp = readEvidence<NusdSpikeShape>("nusd-spike-proof.json")?.steps?.channels;
    const zero = "0x0000000000000000000000000000000000000000000000000000000000000000";
    const nusdChan = (
      i: 0 | 1 | 2,
      ref: { id: string; fundingTx: string } | undefined,
      cap: number,
      isPublic: boolean,
      feePpm: number
    ): ChannelSnapshot => ({
      id: ref?.id ?? zero,
      asset: "nUSD",
      label: CHANNEL_LABELS.nUSD[i],
      from: i === 1 ? "broker" : "shipper",
      to: i === 0 ? "broker" : "carrier",
      isPublic,
      feePpm,
      capacityCkb: cap,
      localCkb: cap,
      remoteCkb: 0,
      offeredTlcCkb: 0,
      receivedTlcCkb: 0,
      fundingTxHash: ref?.fundingTx ?? zero,
      explorerUrl: `${CKB_PUDGE_EXPLORER_TX}/${ref?.fundingTx ?? zero}`,
    });
    return [
      ...ckb,
      nusdChan(0, sp?.shipperBroker, 50_000, true, 1000),
      nusdChan(1, sp?.brokerCarrier, 20_000, true, 80000),
      nusdChan(2, sp?.shipperCarrierDirect, 10_000, false, 0),
    ];
  }

  async init(): Promise<void> {}

  getNodes(): NodeSummary[] {
    return this.nodes;
  }

  /** The live channel objects of one asset (not copies), in shipper->broker, broker->carrier, shipper->carrier order. */
  private triple(asset: Asset) {
    return channelsFor(this.channels, asset);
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
    const { asset } = params;
    const digits = ASSET_UNITS[asset].digits;
    const [sb, bc] = this.triple(asset);
    const brokerFeeCkb = Number(((params.carrierNetCkb * params.brokerFeeBps) / 10000).toFixed(digits));
    const shipperTotalCkb = Number((params.carrierNetCkb + brokerFeeCkb).toFixed(digits));
    const hasInFlightTlc = this.channels.some((c) => c.offeredTlcCkb > 0);
    if (sb.localCkb < shipperTotalCkb) {
      throw new InsufficientLiquidityError({
        asset,
        channelLabel: "Shipper -> Broker",
        requiredCkb: shipperTotalCkb,
        availableCkb: sb.localCkb,
        hasInFlightTlc,
      });
    }
    if (bc.localCkb < params.carrierNetCkb) {
      throw new InsufficientLiquidityError({
        asset,
        channelLabel: "Broker -> Carrier",
        requiredCkb: params.carrierNetCkb,
        availableCkb: bc.localCkb,
        hasInFlightTlc,
      });
    }
    sb.localCkb = r(asset, sb.localCkb - shipperTotalCkb);
    sb.offeredTlcCkb = r(asset, sb.offeredTlcCkb + shipperTotalCkb);
    bc.localCkb = r(asset, bc.localCkb - params.carrierNetCkb);
    bc.offeredTlcCkb = r(asset, bc.offeredTlcCkb + params.carrierNetCkb);
    bc.feePpm = params.brokerFeeBps * 100;
    this.activeHolds.set(params.paymentHash, {
      asset,
      shipperTotalCkb,
      carrierNetCkb: params.carrierNetCkb,
    });

    return {
      invoiceAddress: `fibt${toRaw(asset, params.carrierNetCkb)}1pneto${params.paymentHash.slice(2, 26)}`,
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
    asset: Asset;
    amountCkb: number;
    timestamp: string;
  }): Promise<DetentionTickResult> {
    const customRecords = {
      "0x1": utf8ToHex(params.loadId),
      "0x2": utf8ToHex(`detention-min-${params.tickNumber}`),
      "0x3": utf8ToHex(params.timestamp),
    };
    const sc = this.triple(params.asset)[2];
    sc.localCkb = r(params.asset, Math.max(0, sc.localCkb - params.amountCkb));
    sc.remoteCkb = r(params.asset, sc.remoteCkb + params.amountCkb);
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
    const { asset } = hold;
    const [sb, bc] = this.triple(asset);
    sb.offeredTlcCkb = r(asset, Math.max(0, sb.offeredTlcCkb - hold.shipperTotalCkb));
    sb.remoteCkb = r(asset, sb.remoteCkb + hold.shipperTotalCkb);
    bc.offeredTlcCkb = r(asset, Math.max(0, bc.offeredTlcCkb - hold.carrierNetCkb));
    bc.remoteCkb = r(asset, bc.remoteCkb + hold.carrierNetCkb);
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
    const { asset } = hold;
    const [sb, bc] = this.triple(asset);
    sb.offeredTlcCkb = r(asset, Math.max(0, sb.offeredTlcCkb - hold.shipperTotalCkb));
    sb.localCkb = r(asset, sb.localCkb + hold.shipperTotalCkb);
    bc.offeredTlcCkb = r(asset, Math.max(0, bc.offeredTlcCkb - hold.carrierNetCkb));
    bc.localCkb = r(asset, bc.localCkb + hold.carrierNetCkb);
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
