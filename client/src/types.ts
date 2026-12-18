/**
 * What a load settles in: CKB, or nUSD, a test stablecoin issued on Pudge for this project.
 * Amount fields named "...Ckb" are in whole units of the record's own asset (names kept for the API).
 */
export type Asset = "CKB" | "nUSD";

export type LoadStatus =
  | "DRAFT"
  | "LOCKED"
  | "AT_DOCK"
  | "DETENTION"
  | "SETTLED"
  | "CANCELLED";

export type FundingMode = "wallet" | "pool";

export type FundingStatus =
  | "verified"
  | "paid_out"
  | "refunded"
  | "payout_failed"
  | "refund_failed"
  | "in_review"
  | "disputed";

/** A dock rejection of a wallet-funded load: the review window, the carrier's contest and the operator's decision. */
export interface LoadDispute {
  reason: string;
  rejectedAt: string;
  reviewUntil: string;
  contestedAt: string | null;
  contestNote: string | null;
  resolvedAt: string | null;
  resolution: "refund" | "pay_carrier" | "split" | "no_contest" | null;
  resolutionNote: string | null;
  carrierPaidCkb: string | null;
  evidenceCount: number;
}

export interface EvidenceItem {
  id: number;
  party: "dock" | "carrier";
  note: string;
  imageDataUrl: string | null;
  createdAt: string;
}

export interface FundingRecord {
  status: FundingStatus;
  txHash: string;
  funderAddress: string;
  amountCkb: number;
  payoutTx: string | null;
  refundTx: string | null;
  explorerTxUrl: string;
  payoutExplorerUrl: string | null;
  refundExplorerUrl: string | null;
  /** Why the last payout or refund attempt failed, when the server says. */
  error?: string | null;
  dispute?: LoadDispute | null;
}

/** Where a shipper sends the deposit. Null on a server without a shipper wallet file. */
export interface DepositInfo {
  address: string;
  minCkb: number;
  network: "pudge-testnet";
}

export type PartyRole = "shipper" | "broker" | "carrier" | "dock" | "system";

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
  asset: Asset;
  carrierNetCkb: number;
  brokerFeeBps: number;
  brokerFeeCkb: number;
  shipperTotalCkb: number;
  status: LoadStatus;
  /** H registered by the receiving dock (or supplied by an integration). Set before escrow is locked. */
  dockHash: string | null;
  dockHashSource: "dock-device" | "integration" | null;
  /** Set when escrow is locked. */
  paymentHash: string | null;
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
  carrierCheck?: {
    expectedDot: string;
    presentedDot: string;
    match: boolean;
    checkedAt: string;
    fmcsa?: FmcsaRecord | null;
  } | null;
  carrierAddress?: string | null;
  /** Set when the carrier confirmed the payout address from its own link. A wallet-funded load cannot lock before. */
  carrierAddressConfirmedAt?: string | null;
  settledVia?: "hosted-node" | "own-node" | null;
  /** "wallet": the shipper sends CKB to Neto's deposit address. "pool": Neto's test pool pays (nUSD, old loads). */
  fundingMode: FundingMode;
  /** What a wallet load needs, rounded up to whole CKB. For display only: send fundingRequiredShannons. */
  fundingRequiredCkb: number;
  /** The exact deposit in shannons (a decimal string, 1 CKB = 100000000). Null for pool loads. Send exactly this. */
  fundingRequiredShannons: string | null;
  /** The same amount with exactly 8 decimals, for example "109.00004819". Null for pool loads. */
  fundingRequiredCkbExact: string | null;
  /** ISO time when an unreleased hold is cancelled and refunded. Null before the lock and for finished loads. */
  holdExpiresAt: string | null;
  /** Null until a deposit is verified. */
  funding: FundingRecord | null;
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

export interface TreasuryResponse {
  engineMode: "P1_SANDBOX_STUB" | "LIVE_FIBER_TESTNET";
  engineLabel: string;
  network: string;
  chain: {
    tipBlockNumber: number | null;
    rpcEndpoint: string;
    wallets: Array<{
      role: "shipper" | "broker" | "carrier";
      name: string;
      address: string;
      onChainCkb: number;
      explorerUrl: string;
    }>;
    fetchedAt: string;
  };
  nodes: NodeSummary[];
  channels: ChannelSnapshot[];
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
  payload: {
    proto: string;
    loadId: string;
    corridor: string;
    /** Missing on cells minted before nUSD; the server fills in CKB. */
    asset?: Asset;
    paymentHash: string;
    preimage: string;
    podHash?: string;
    /** Compact receipts do not store these on chain: the server sends null and the page says "Not on chain". */
    sealNumber?: string | null;
    reeferTempF?: string | null;
    inspectorName?: string | null;
    shipperPaidCkb: number;
    brokerFeeCkb: number;
    brokerFeeBps: number;
    carrierNetCkb: number;
    detentionTicks: number;
    detentionTotalCkb: number;
    settledAt: string;
  };
  sha256Valid: boolean;
  recomputedHash: string;
  explorerUrl: string;
  rpcEndpoint: string;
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
  /** Assets this server can settle right now. CKB is always there; nUSD needs its three channels open. */
  assets: Asset[];
  network: string;
  demoClockLabel: string;
  /** False on a public server: attack tests, resets and channel rebalancing are switched off. */
  demoTools: boolean;
  /** Neto's deposit address for wallet-funded loads, or null when the server has none. */
  deposit: DepositInfo | null;
  nodes: NodeSummary[];
  channels: ChannelSnapshot[];
  activeLoadId: string;
  loads: LoadRecord[];
  receipts: PodReceipt[];
  updatedAt: string;
}

export type TokenRole = "owner" | "dock" | "carrier";

/** Returned once by POST /api/loads. The server keeps only hashes of these. */
export interface LoadTokens {
  owner: string;
  dock: string;
  carrier: string;
}

/** Carrier authority record from FMCSA (QCMobile API). Without a web key: UNVERIFIED, source NOT_CONFIGURED. */
export interface FmcsaRecord {
  dot: string;
  legalName: string | null;
  mc: string | null;
  authority: "ACTIVE" | "INACTIVE" | "NOT_FOUND" | "UNVERIFIED";
  source: "FMCSA_QCMOBILE" | "NOT_CONFIGURED";
  checkedAt: string;
}

/** Public delivery record for one carrier, computed only from settled receipts. */
export interface PassportData {
  dot: string;
  legalName: string | null;
  fmcsa: FmcsaRecord | null;
  loadsDelivered: number;
  /** CKB loads only; other assets are never added in, see byAsset. */
  totalFreightCkb: number;
  detentionEarnedCkb: number;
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

export interface AssistantStatus {
  enabled: boolean;
  model: string;
}

export interface AssistantTurn {
  role: "user" | "assistant";
  content: string;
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

/** What Neto owes depositors against what its own nodes hold right now. A snapshot of Neto's own nodes, not an audit. */
export interface CustodyPending {
  loadId: string;
  amountCkb: string;
  status: string;
}

export interface CustodyReport {
  asOf: string;
  mode: "live" | "sandbox";
  depositAddress: string | null;
  obligationsCkb: string;
  holdingsCkb: string;
  coverageRatio: number | null;
  covered: boolean;
  openLoads: number;
  perLoadMaxCkb: string;
  totalCapCkb: string;
  breakdown: { shipperWalletCkb: string; shipperChannelLocalCkb: string };
  pending: CustodyPending[];
  note?: string;
}
