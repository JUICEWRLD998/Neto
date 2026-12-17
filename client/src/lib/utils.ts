import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Asset, LoadRecord } from "@/types";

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

export const EXPLORER_TX = "https://pudge.explorer.nervos.org/transaction/";
export const FAUCET_URL = "https://faucet.nervos.org";

export const explorerTxUrl = (hash: string): string => `${EXPLORER_TX}${hash}`;

/** The one custody sentence, word for word from the wave 2 contract. Used wherever funding is explained. */
export const CUSTODY_SENTENCE =
  "Neto's nodes hold this deposit until the dock releases it or the load is rejected. Nobody else can move it, and a rejected load is refunded on chain to the address that paid.";

/** Shape check only (testnet prefix and bech32 characters). The server checks the address itself. */
export function looksLikeTestnetAddress(value: string): boolean {
  return /^ckt1[02-9ac-hj-np-z]{40,200}$/.test(value.trim());
}

export const isTxHash = (value: string): boolean => /^0x[0-9a-fA-F]{64}$/.test(value.trim());

/** Shortens an address for a line of text: ckt1qzda0c…x9k2m. */
export function shortAddress(address: string | null | undefined): string {
  return shortHash(address, 10, 6);
}

/** Shown where a field exists in the server's record but a compact on-chain receipt does not store it. */
export const NOT_ON_CHAIN = "Not on chain";

/** "22h 41m", "41m", or "under a minute". Null once the time has passed. */
export function formatHoldCountdown(expiresAtIso: string, now: number): string | null {
  const ms = Date.parse(expiresAtIso) - now;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const totalMin = Math.floor(ms / 60_000);
  if (totalMin < 1) return "under a minute";
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** True when the server cancelled this load because nobody released the key before the hold ran out. */
export const wasHoldExpired = (load: LoadRecord): boolean =>
  load.status === "CANCELLED" && load.events.some((e) => e.title.startsWith("Hold expired"));
