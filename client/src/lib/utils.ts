import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Asset } from "@/types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * The one way an amount is shown: "21.60 CKB", "1,500.00 nUSD". The unit always comes from the
 * record's own asset, so a CKB figure and an nUSD figure can never read as the same unit.
 * nUSD keeps up to 6 decimals because a disclosed fee can have them; CKB rounds to 2 as before.
 */
export function formatAmount(value: number, asset: Asset = "CKB"): string {
  const nusd = asset === "nUSD";
  return `${value.toLocaleString("en-US", {
    minimumFractionDigits: nusd || value % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: nusd ? 6 : 2,
  })} ${asset}`;
}

/** Display name for the asset picker and prose. */
export function assetName(asset: Asset): string {
  return asset === "nUSD" ? "nUSD (test stablecoin)" : "CKB";
}

export function shortHash(hash: string | null | undefined, head = 8, tail = 6): string {
  if (!hash) return "—";
  if (hash.length <= head + tail + 3) return hash;
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}

/** Running totals kept per asset. CKB and nUSD are different units, so they are never added together. */
export type AssetTotals = Partial<Record<Asset, number>>;

export function addToTotals(totals: AssetTotals, asset: Asset, amount: number): void {
  totals[asset] = (totals[asset] ?? 0) + amount;
}

/** One formatted line per asset that has an amount, CKB first. An empty set reads as "0 CKB". */
export function totalsLines(totals: AssetTotals): string[] {
  const lines = (["CKB", "nUSD"] as Asset[])
    .filter((a) => totals[a] !== undefined)
    .map((a) => formatAmount(totals[a] ?? 0, a));
  return lines.length ? lines : [formatAmount(0, "CKB")];
}
