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
  amountUsdEq: number;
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
  usdPerCkb: number;
  status: LoadStatus;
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
  /** Last dock check of the carrier at the door against the load's payee carrier. */
  carrierCheck?: CarrierCheck | null;
  /** Who called settle_invoice: Neto's hosted carrier node, or the carrier's own node. */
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
  usdPerCkb: number;
  demoClockLabel: string;
  nodes: NodeSummary[];
  channels: ChannelSnapshot[];
  activeLoadId: string;
  loads: LoadRecord[];
  receipts: PodReceipt[];
  updatedAt: string;
}
