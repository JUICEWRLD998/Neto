import type { Asset } from "./types.js";

/**
 * Units per asset. Amounts on a load are plain numbers in whole units of its asset
 * (21.6 CKB, 1500 nUSD). Only the Fiber gateway converts to raw integers.
 *  decimals:       raw units per whole unit is 10^decimals (CKB shannons, nUSD 10^6, as issued in evidence/nusd-token.json)
 *  digits:         decimal places kept on fees and totals
 *  balanceDigits:  decimal places kept on channel balances in snapshots
 */
export const ASSET_UNITS: Record<Asset, { decimals: number; digits: number; balanceDigits: number }> = {
  CKB: { decimals: 8, digits: 4, balanceDigits: 2 },
  nUSD: { decimals: 6, digits: 6, balanceDigits: 6 },
};

export const ASSETS = Object.keys(ASSET_UNITS) as Asset[];

export function isAsset(value: unknown): value is Asset {
  return value === "CKB" || value === "nUSD";
}

/** Whole units to raw integer units. Rounds, so 0.1 + 0.2 style float noise cannot lose a unit. */
export function toRaw(asset: Asset, amount: number): bigint {
  return BigInt(Math.round(amount * 10 ** ASSET_UNITS[asset].decimals));
}

export function fromRaw(asset: Asset, raw: bigint, digits = ASSET_UNITS[asset].digits): number {
  return Number((Number(raw) / 10 ** ASSET_UNITS[asset].decimals).toFixed(digits));
}

/**
 * Range a load's carrier net must be in. CKB: as before. nUSD: 1 to 5000, at most 2 decimals.
 * Returns the refusal text, or null when the amount is fine.
 */
export function carrierNetProblem(asset: Asset, amount: number): string | null {
  if (asset === "CKB") {
    return !Number.isFinite(amount) || amount <= 0 || amount > 300
      ? "carrierNetCkb must be between 1 and 300 CKB"
      : null;
  }
  if (!Number.isFinite(amount) || amount < 1 || amount > 5000) return "carrierNetCkb must be between 1 and 5000 nUSD";
  if (Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) {
    return "nUSD amounts have at most 2 decimals";
  }
  return null;
}
