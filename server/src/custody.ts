import { fetchChainTreasury } from "./ckb/treasury.js";
import { ckbStringToShannons } from "./ckb/transfer.js";
import { maxCustodyCkb } from "./config.js";
import type { FundingRow, NetoDatabase } from "./db.js";
import { computeFreightEconomics } from "./domain/load-machine.js";
import { CoordinatorError } from "./errors.js";
import { FundingService } from "./funding.js";
import type { ChannelSnapshot, CustodyPending, CustodyReport } from "./types.js";

const SHANNONS_PER_CKB = 100_000_000n;
const CACHE_MS = 15_000;

/** Largest carrier pay (300 CKB) at the largest broker fee (20%) the API accepts, as the deposit that load would ask for. */
export const PER_LOAD_MAX_CKB = FundingService.requiredCkb(computeFreightEconomics(300, 2000).shipperTotalCkb);

/** Exact decimal string with 8 decimals ("109.00004819"). */
const exact = (shannons: bigint) => FundingService.exactCkb(shannons);

/** Deposit statuses that are finished: the money has left (payout or refund) or never needed to. */
const DONE = new Set<FundingRow["status"]>(["paid_out", "refunded"]);

export interface Obligations {
  totalShannons: bigint;
  pending: CustodyPending[];
  /** Deposits still owed, one per load. */
  openLoads: number;
}

/**
 * What Neto still owes depositors. A verified deposit counts until its payout or refund is paid: a settled
 * load whose payout is running or failed, and a cancelled one whose refund is running or failed, still count.
 * A payout or refund that is broadcast but not in a block yet also counts, because the money has not left the wallet.
 */
export function custodyObligations(db: NetoDatabase, funding: FundingService): Obligations {
  const unconfirmed = funding.unconfirmedLoadIds();
  let total = 0n;
  const pending: CustodyPending[] = [];
  for (const row of db.listFundings()) {
    if (DONE.has(row.status) && !unconfirmed.has(row.loadId)) continue;
    const amount = ckbStringToShannons(row.amountCkb);
    total += amount;
    pending.push({ loadId: row.loadId, amountCkb: exact(amount), status: row.status });
  }
  return { totalShannons: total, pending, openLoads: pending.length };
}

export const custodyCapShannons = () => BigInt(maxCustodyCkb()) * SHANNONS_PER_CKB;

/** Refuses with 409 CUSTODY_CAP when taking `additionalShannons` more would put the deposits Neto holds over the cap. */
export function assertWithinCustodyCap(db: NetoDatabase, funding: FundingService, additionalShannons: bigint): void {
  const cap = custodyCapShannons();
  if (custodyObligations(db, funding).totalShannons + additionalShannons > cap) {
    throw new CoordinatorError(
      409,
      "CUSTODY_CAP",
      `Neto holds at most ${maxCustodyCkb()} CKB of deposits at once on testnet. Try again later or use a smaller load.`
    );
  }
}

export interface CustodyContext {
  db: NetoDatabase;
  funding: FundingService;
  mode: "live" | "sandbox";
  /** Channel snapshots of the running Fiber setup. */
  channels: ChannelSnapshot[];
  /** Exact balance of the shipper node's on-chain wallet in shannons, or null when it cannot be read. Default: the treasury. */
  readShipperWallet?: () => Promise<bigint | null>;
}

async function treasuryShipperWallet(): Promise<bigint | null> {
  const chain = await fetchChainTreasury();
  const wallet = chain.wallets.find((w) => w.role === "shipper");
  return wallet ? BigInt(wallet.onChainShannons) : null;
}

/** Local balance on the shipper side of every CKB channel, in shannons. Channel balances carry 2 decimals. */
function shipperChannelShannons(channels: ChannelSnapshot[]): bigint {
  let total = 0n;
  for (const c of channels) {
    if (c.asset === "CKB" && c.from === "shipper") total += BigInt(Math.round(c.localCkb * 100)) * 1_000_000n;
  }
  return total;
}

export async function computeCustody(ctx: CustodyContext): Promise<CustodyReport> {
  const owed = custodyObligations(ctx.db, ctx.funding);
  const channel = shipperChannelShannons(ctx.channels);
  let wallet: bigint;
  let note: string | undefined;
  if (ctx.mode === "sandbox") {
    // Nothing real is held in sandbox. The simulated wallet holds what is owed, so the numbers show the shape of the check.
    wallet = owed.totalShannons;
    note = "Sandbox: the figures are simulated and no real funds are held.";
  } else {
    const read = await (ctx.readShipperWallet ?? treasuryShipperWallet)().catch(() => null);
    if (read === null) {
      wallet = 0n;
      note = "The shipper wallet balance could not be read, so it counts as zero.";
    } else {
      wallet = read;
    }
  }
  const holdings = wallet + channel;
  return {
    asOf: new Date().toISOString(),
    mode: ctx.mode,
    depositAddress: ctx.funding.chain.deposit()?.address ?? null,
    obligationsCkb: exact(owed.totalShannons),
    holdingsCkb: exact(holdings),
    coverageRatio: owed.totalShannons === 0n ? null : Number((holdings * 10_000n) / owed.totalShannons) / 10_000,
    covered: holdings >= owed.totalShannons,
    openLoads: owed.openLoads,
    perLoadMaxCkb: exact(BigInt(PER_LOAD_MAX_CKB) * SHANNONS_PER_CKB),
    totalCapCkb: exact(custodyCapShannons()),
    breakdown: { shipperWalletCkb: exact(wallet), shipperChannelLocalCkb: exact(channel) },
    pending: owed.pending,
    ...(note ? { note } : {}),
  };
}

/** The report, kept for 15 seconds so a busy page does not hammer the CKB node. */
export class CustodyMonitor {
  private cached: { report: CustodyReport; expiresAt: number } | null = null;
  private inflight: Promise<CustodyReport> | null = null;

  constructor(private context: () => CustodyContext) {}

  async get(force = false): Promise<CustodyReport> {
    if (!force && this.cached && Date.now() < this.cached.expiresAt) return this.cached.report;
    if (this.inflight) return this.inflight;
    this.inflight = computeCustody(this.context())
      .then((report) => {
        this.cached = { report, expiresAt: Date.now() + CACHE_MS };
        return report;
      })
      .finally(() => {
        this.inflight = null;
      });
    return this.inflight;
  }

  /** Checks the cap against the live database, never the cache. */
  assertCap(additionalShannons: bigint): void {
    const { db, funding } = this.context();
    assertWithinCustodyCap(db, funding, additionalShannons);
  }
}
