export type LoadStatus =
  | "DRAFT"
  | "LOCKED"
  | "AT_DOCK"
  | "DETENTION"
  | "SETTLED"
  | "CANCELLED";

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
  settledVia?: "hosted-node" | "own-node" | null;
  createdAt: string;
  updatedAt: string;
  ticks: DetentionTick[];
  events: TimelineEvent[];
}

export interface ChannelSnapshot {
  id: string;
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
    paymentHash: string;
    preimage: string;
    podHash?: string;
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
  network: string;
  demoClockLabel: string;
  /** False on a public server: attack tests, resets and channel rebalancing are switched off. */
  demoTools: boolean;
  nodes: NodeSummary[];
  channels: ChannelSnapshot[];
  activeLoadId: string;
  loads: LoadRecord[];
  receipts: PodReceipt[];
  updatedAt: string;
}

export type TokenRole = "owner" | "dock";

/** Returned once by POST /api/loads. The server keeps only hashes of these. */
export interface LoadTokens {
  owner: string;
  dock: string;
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
  totalFreightCkb: number;
  detentionEarnedCkb: number;
  avgSettleMs: number | null;
  ownNodeSettles: number;
  receipts: {
    loadId: string;
    corridor: string;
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
