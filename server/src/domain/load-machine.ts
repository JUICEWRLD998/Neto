import { ASSET_UNITS } from "../assets.js";
import type { Asset, LoadStatus } from "../types.js";

const VALID_TRANSITIONS: Record<LoadStatus, readonly LoadStatus[]> = {
  DRAFT: ["LOCKED"],
  LOCKED: ["AT_DOCK", "SETTLED", "CANCELLED"],
  AT_DOCK: ["DETENTION", "SETTLED", "CANCELLED"],
  DETENTION: ["SETTLED", "CANCELLED"],
  SETTLED: [],
  CANCELLED: [],
};

export interface FreightEconomics {
  carrierNetCkb: number;
  brokerFeeBps: number;
  brokerFeePpm: number;
  brokerFeeCkb: number;
  shipperTotalCkb: number;
  brokerCustodyCkb: 0;
  detentionBrokerSkimBps: 0;
}

export function isInFlightStatus(status: LoadStatus): boolean {
  return status === "LOCKED" || status === "AT_DOCK" || status === "DETENTION";
}

export function canTransition(from: LoadStatus, to: LoadStatus): boolean {
  return VALID_TRANSITIONS[from].includes(to);
}

export function assertCanTransition(from: LoadStatus, to: LoadStatus, actionLabel: string): void {
  if (!canTransition(from, to)) {
    throw new Error(
      `Invalid load transition for "${actionLabel}": cannot move from ${from} to ${to}`
    );
  }
}

/** Amounts are whole units of `asset` (the "Ckb" in the field names is historical). */
export function computeFreightEconomics(
  carrierNetCkb: number,
  brokerFeeBps: number,
  asset: Asset = "CKB"
): FreightEconomics {
  if (!Number.isFinite(carrierNetCkb) || carrierNetCkb <= 0) {
    throw new Error("carrierNetCkb must be a positive number");
  }
  if (!Number.isFinite(brokerFeeBps) || brokerFeeBps < 0 || brokerFeeBps > 2500) {
    throw new Error("brokerFeeBps must be between 0 and 2500 (25%)");
  }
  const brokerFeePpm = Math.round(brokerFeeBps * 100); // 800 bps -> 80,000 ppm (8.0%)
  // nUSD keeps all 6 of its decimals, so the recorded fee is exactly the fee Fiber charges.
  const digits = ASSET_UNITS[asset].digits;
  const brokerFeeCkb = Number(((carrierNetCkb * brokerFeeBps) / 10000).toFixed(digits));
  const shipperTotalCkb = Number((carrierNetCkb + brokerFeeCkb).toFixed(digits));

  return {
    carrierNetCkb,
    brokerFeeBps,
    brokerFeePpm,
    brokerFeeCkb,
    shipperTotalCkb,
    brokerCustodyCkb: 0,
    detentionBrokerSkimBps: 0,
  };
}

export function assertZeroBrokerCustody(params: {
  shipperOfferedTlcCkb: number;
  brokerOfferedTlcCkb: number;
  carrierNetCkb: number;
  brokerFeeCkb: number;
}): void {
  const expectedShipperLock = Number((params.carrierNetCkb + params.brokerFeeCkb).toFixed(2));
  if (Math.abs(params.shipperOfferedTlcCkb - expectedShipperLock) > 0.01) {
    throw new Error(
      `Custody invariant violated: Shipper->Broker TLC (${params.shipperOfferedTlcCkb}) != expected (${expectedShipperLock})`
    );
  }
  if (Math.abs(params.brokerOfferedTlcCkb - params.carrierNetCkb) > 0.01) {
    throw new Error(
      `Custody invariant violated: Broker->Carrier TLC (${params.brokerOfferedTlcCkb}) != Carrier net (${params.carrierNetCkb})`
    );
  }
}
