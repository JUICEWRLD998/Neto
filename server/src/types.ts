/**
 * What a load settles in. CKB is the default. nUSD is a test stablecoin (xUDT) issued on Pudge
 * for this project. Every amount field named "...Ckb" on a load, tick, receipt or channel is in
 * whole units of that record's own `asset`; the field names are kept so stored data and the API stay stable.
 */
export type Asset = "CKB" | "nUSD";

export type LoadStatus =
  | "DRAFT"
  | "LOCKED"
  | "AT_DOCK"
  | "DETENTION"
  | "SETTLED"
  | "CANCELLED";

/**
 * How a CKB load is paid for. "wallet": the shipper sends one on-chain deposit that Neto verifies and holds,
 * then Neto pays the carrier (or refunds the shipper) on chain. "pool": Neto's own test nodes pay from a
 * pre-funded pool (test path; nUSD loads always use it).
 */
export type FundingMode = "wallet" | "pool";

export type FundingStatus =
  | "verified"
  | "paid_out"
  | "refunded"
  | "payout_failed"
  | "refund_failed"
  /** The dock rejected the load. The refund waits for the carrier to contest. */
  | "in_review"
  /** The carrier contested the rejection. An operator decides. */
  | "disputed";

export type DisputeOutcome = "refund" | "pay_carrier" | "split";

/** A rejection of a wallet-funded load and what happened to it. */
export interface LoadDispute {
  reason: string;
  rejectedAt: string;
  /** The refund is sent after this time unless the carrier contested. */
  reviewUntil: string;
  contestedAt: string | null;
  contestNote: string | null;
  resolvedAt: string | null;
  /** "no_contest" when the window ended with no contest. */
  resolution: DisputeOutcome | "no_contest" | null;
  resolutionNote: string | null;
  /** CKB sent to the carrier by the resolution. Null when none. */
  carrierPaidCkb: string | null;
  /** Notes and photos the dock and the carrier attached. Read them with GET /api/loads/:id/evidence. */
  evidenceCount: number;
}

/** Public view of a load's deposit. `verified` after settle or cancel means the payout or refund is still being sent. */
export interface LoadFunding {
  status: FundingStatus;
  txHash: string;
  funderAddress: string;
  amountCkb: number;
  payoutTx: string | null;
  refundTx: string | null;
  /** Why the last payout or refund failed. Null otherwise. */
  error: string | null;
  explorerTxUrl: string;
  payoutExplorerUrl: string | null;
  refundExplorerUrl: string | null;
  /** Set when the dock rejected a wallet-funded load. */
  dispute: LoadDispute | null;
}

/** Where a shipper sends the deposit for a wallet-funded load. */
export interface DepositInfo {
  address: string;
  /** Smallest deposit Neto can ever ask for (the smallest allowed load plus its buffer). */
  minCkb: number;
  network: "pudge-testnet";
}

/** Per-load capability roles. Tokens are never part of LoadRecord or SystemSnapshot. */
export type TokenRole = "owner" | "dock" | "carrier";

export type PartyRole ="shipper" | "broker" | "carrier" | "dock" | "system";

export interface DetentionTick {
  id: string;
  loadId: string;
  tickNumber: number;
  amountCkb: number;
  brokerFeeCkb: number;
  elapsedMs: number;
  paymentHash: string;
  customRecords: Record<string, string>;
  timestamp: string;
  mode: "SIMULATED_P1" | "LIVE_TESTNET";
}

export interface TimelineEvent {
  id: string;
  loadId: string;
  actor: PartyRole;
  kind: "info" | "lock" | "attack_blocked" | "detention" | "settled" | "cancelled" | "receipt";
  title: string;
  detail: string;
  timestamp: string;
  meta?: Record<string, string | number | boolean>;
}

export interface PodInspection {
  sealNumber: string;
  reeferTempF: string;
  inspectorName: string;
  condition: "INTACT" | "DAMAGED";
  notes?: string;
  inspectedAt: string;
}

export interface CarrierCheck {
  expectedDot: string;
  presentedDot: string;
  match: boolean;
  checkedAt: string;
  /** FMCSA authority of the carrier at the door. Release is refused when it is INACTIVE. */
  fmcsa?: FmcsaRecord | null;
}

/**
 * Carrier authority record from FMCSA. Provider chain: QCMobile (web key), the open-data census on
 * data.transportation.gov, then a local census CSV snapshot. With none answering: UNVERIFIED, source
 * NOT_CONFIGURED, and `reason` says why.
 */
export interface FmcsaRecord {
  dot: string;
  legalName: string | null;
  mc: string | null;
  authority: "ACTIVE" | "INACTIVE" | "NOT_FOUND" | "UNVERIFIED";
  source: "FMCSA_QCMOBILE" | "FMCSA_OPEN_DATA" | "FMCSA_CENSUS_SNAPSHOT" | "NOT_CONFIGURED";
  checkedAt: string;
  /** Plain-language note: why the answer is UNVERIFIED, or why a NOT_FOUND is not proof of absence. */
  reason?: string;
  /** Snapshot only: when the census file was last written (file mtime). */
  dataAsOf?: string | null;
}

/** Public delivery record for one carrier, computed only from settled receipts. */
export interface PassportData {
  dot: string;
  legalName: string | null;
  fmcsa: FmcsaRecord | null;
  loadsDelivered: number;
  /** CKB loads only. Other assets are never added in: see byAsset. */
  totalFreightCkb: number;
  detentionEarnedCkb: number;
  /** One row per asset the carrier was paid in. */
  byAsset: { asset: Asset; loadsDelivered: number; freight: number; detention: number }[];
  avgSettleMs: number | null;
  ownNodeSettles: number;
  receipts: {
    loadId: string;
    corridor: string;
    asset: Asset;
    txHash: string;
    explorerUrl: string;
    settledAt: string;
    carrierNetCkb: number;
    detentionTotalCkb: number;
    sealNumber?: string;
  }[];
}

export interface WebhookRecord {
  id: string;
  url: string;
  createdAt: string;
  lastStatus: number | null;
  lastDeliveryAt: string | null;
  /** Only present in the response that creates the webhook. */
  secret?: string;
}

export interface LoadRecord {
  id: string;
  reference: string;
  origin: string;
  destination: string;
  equipment: string;
  shipperName: string;
  brokerName: string;
  carrierName: string;
  dockName: string;
  /** What this load settles in. Old rows without it are CKB. */
  asset: Asset;
  carrierNetCkb: number;
  brokerFeeBps: number;
  brokerFeeCkb: number;
  shipperTotalCkb: number;
  status: LoadStatus;
  /** Old rows and nUSD loads are "pool". */
  fundingMode: FundingMode;
  /** Whole CKB the shipper must deposit (total rounded up plus a 1 CKB buffer). Null for pool loads. */
  fundingRequiredCkb: number | null;
  /**
   * The exact deposit for this load in shannons, as a decimal string: (ceil(total) + 1) CKB plus a random
   * 1 to 9,999,999 shannons chosen once. The server accepts only an output of exactly this size, so a public
   * deposit transaction cannot be claimed for another load. Null for pool loads.
   */
  fundingRequiredShannons: string | null;
  /** The same amount with exactly 8 decimals ("109.00004819"): what the wallet shows and sends. Null for pool loads. */
  fundingRequiredCkbExact: string | null;
  /** ISO time after which a hold nobody released is cancelled and refunded. Set when escrow locks; null otherwise and once the load is final. */
  holdExpiresAt: string | null;
  /** The verified deposit and what became of it. Null until a deposit is verified. Read from the load_funding table. */
  funding: LoadFunding | null;
  /** Set when escrow is locked. */
  paymentHash: string | null;
  /**
   * H = SHA256(R), registered before escrow is locked. A hash only: the release key R
   * is made on the dock's own device and never reaches the server before release.
   */
  dockHash: string | null;
  /** "dock-device": the dock registered it itself. "integration": the dispatching system supplied it. */
  dockHashSource: "dock-device" | "integration" | null;
  invoiceAddress: string | null;
  preimageRevealed: string | null;
  freeTimeTotalSec: number;
  freeTimeRemainingSec: number;
  detentionRateCkbPerTick: number;
  detentionTickIntervalSec: number;
  detentionTicksCount: number;
  detentionTotalCkb: number;
  settleElapsedMs: number | null;
  cancelElapsedMs: number | null;
  ckbReceiptTxHash: string | null;
  ckbExplorerUrl: string | null;
  brokerAttackAttempts: number;
  lastAttackError: string | null;
  inspection?: PodInspection | null;
  /** Last dock check of the carrier at the door against the load's payee carrier. */
  carrierCheck?: CarrierCheck | null;
  /** Carrier's own CKB address. The receipt cell is locked to it when set. */
  carrierAddress?: string | null;
  /**
   * When the carrier itself confirmed the payout address, from the carrier's own link.
   * A wallet-funded load cannot lock until this is set, so the dispatcher cannot choose where the money goes.
   */
  carrierAddressConfirmedAt?: string | null;
  /** Who called settle_invoice: Neto's hosted carrier node, or the carrier's own node. */
  settledVia?: "hosted-node" | "own-node" | null;
  createdAt: string;
  updatedAt: string;
  ticks: DetentionTick[];
  events: TimelineEvent[];
}

export interface ChannelSnapshot {
  id: string;
  asset: Asset;
  label: string;
  from: PartyRole;
  to: PartyRole;
  isPublic: boolean;
  feePpm: number;
  capacityCkb: number;
  localCkb: number;
  remoteCkb: number;
  offeredTlcCkb: number;
  receivedTlcCkb: number;
  fundingTxHash: string;
  explorerUrl: string;
}

export interface PodReceipt {
  id: string;
  loadId: string;
  corridor: string;
  /** What the amounts below are in. Receipts from before nUSD are CKB. */
  asset: Asset;
  proto: string;
  paymentHash: string;
  preimage: string;
  podHash?: string;
  sealNumber?: string;
  reeferTempF?: string;
  inspectorName?: string;
  shipperPaidCkb: number;
  brokerFeeCkb: number;
  brokerFeeBps: number;
  carrierNetCkb: number;
  detentionTicks: number;
  detentionTotalCkb: number;
  txHash: string;
  blockHash: string | null;
  txStatus?: "pending" | "proposed" | "committed" | "simulated";
  explorerUrl: string;
  settledAt: string;
  source: "REAL_PUDGE_P0_CELL" | "SIMULATED_P1_STUB" | "REAL_PUDGE_LIVE";
}

export interface NodeSummary {
  role: "shipper" | "broker" | "carrier";
  name: string;
  nodeName: string;
  version: string;
  pubkey: string;
}

export interface SystemSnapshot {
  engineMode: "P1_SANDBOX_STUB" | "LIVE_FIBER_TESTNET";
  engineLabel: string;
  /** Assets this server can settle right now (nUSD needs its three channels open). */
  assets: Asset[];
  network: string;
  /** True when the API runs with NETO_DEMO_TOOLS=1: attack-broker, reset and rebalance are enabled. */
  demoTools: boolean;
  /** Null when this server has no wallet to receive deposits (wallet funding is then unavailable). */
  deposit: DepositInfo | null;
  demoClockLabel: string;
  nodes: NodeSummary[];
  channels: ChannelSnapshot[];
  activeLoadId: string;
  loads: LoadRecord[];
  receipts: PodReceipt[];
  updatedAt: string;
}

/** One deposit Neto still owes to someone: it is not paid out or refunded yet. */
export interface CustodyPending {
  loadId: string;
  /** Exact CKB, 8 decimals. */
  amountCkb: string;
  status: FundingStatus;
}

/**
 * What Neto owes depositors against what its own nodes hold right now. A snapshot of Neto's own nodes,
 * not an independent audit. CKB amounts are exact decimal strings with 8 decimals.
 */
export interface CustodyReport {
  asOf: string;
  /** "sandbox": simulated holdings, no real funds. */
  mode: "live" | "sandbox";
  depositAddress: string | null;
  obligationsCkb: string;
  holdingsCkb: string;
  /** holdings divided by obligations, 4 decimals. Null when nothing is owed. */
  coverageRatio: number | null;
  /** True only when holdings are at least obligations. */
  covered: boolean;
  openLoads: number;
  /** Largest deposit one load can ask for. */
  perLoadMaxCkb: string;
  /** Most deposits Neto holds at once (NETO_MAX_CUSTODY_CKB). */
  totalCapCkb: string;
  breakdown: { shipperWalletCkb: string; shipperChannelLocalCkb: string };
  pending: CustodyPending[];
  /** Plain-language caveat, for example when the wallet balance could not be read. */
  note?: string;
}
