import { payeeDot } from "./engine.js";
import type { Asset, FmcsaRecord, LoadRecord, PassportData, PodReceipt } from "./types.js";

/**
 * Carrier passport computed ONLY from stored receipts whose load's payee DOT equals `dot`.
 * Simulated (SIMULATED_P1_STUB) receipts are excluded. Unknown carriers return zero counts.
 */
export function buildPassport(
  dot: string,
  loads: LoadRecord[],
  receipts: PodReceipt[],
  fmcsa: FmcsaRecord | null
): PassportData {
  const loadById = new Map(loads.map((l) => [l.id, l]));
  const seen = new Set<string>();
  const rows: PassportData["receipts"] = [];
  // Totals are kept per asset: CKB and nUSD amounts are never added together.
  const totals = new Map<Asset, { loadsDelivered: number; freight: number; detention: number }>();
  let ownNodeSettles = 0;
  const hostedMs: number[] = [];
  let legalName: string | null = fmcsa?.legalName ?? null;

  const sorted = [...receipts].sort((a, b) => b.settledAt.localeCompare(a.settledAt));
  for (const r of sorted) {
    if (r.source === "SIMULATED_P1_STUB") continue;
    const load = loadById.get(r.loadId);
    if (!load || payeeDot(load.carrierName) !== dot) continue;
    if (seen.has(r.loadId)) continue; // one delivery per load
    seen.add(r.loadId);

    const t = totals.get(r.asset) ?? { loadsDelivered: 0, freight: 0, detention: 0 };
    t.loadsDelivered += 1;
    t.freight += r.carrierNetCkb;
    t.detention += r.detentionTotalCkb;
    totals.set(r.asset, t);
    if (load.settledVia === "own-node") ownNodeSettles += 1;
    else if (load.settledVia === "hosted-node" && load.settleElapsedMs != null) hostedMs.push(load.settleElapsedMs);
    legalName ??= load.carrierName.replace(/\s*\(.*$/, "").trim() || null;

    rows.push({
      loadId: r.loadId,
      corridor: r.corridor,
      asset: r.asset,
      txHash: r.txHash,
      explorerUrl: r.explorerUrl,
      settledAt: r.settledAt,
      carrierNetCkb: r.carrierNetCkb,
      detentionTotalCkb: r.detentionTotalCkb,
      sealNumber: r.sealNumber,
    });
  }

  return {
    dot,
    legalName,
    fmcsa,
    loadsDelivered: rows.length,
    // CKB only, as before; the other assets are in byAsset.
    totalFreightCkb: Number((totals.get("CKB")?.freight ?? 0).toFixed(2)),
    detentionEarnedCkb: Number((totals.get("CKB")?.detention ?? 0).toFixed(2)),
    byAsset: Array.from(totals.entries()).map(([asset, t]) => ({
      asset,
      loadsDelivered: t.loadsDelivered,
      freight: Number(t.freight.toFixed(asset === "CKB" ? 2 : 6)),
      detention: Number(t.detention.toFixed(asset === "CKB" ? 2 : 6)),
    })),
    avgSettleMs: hostedMs.length ? Math.round(hostedMs.reduce((a, b) => a + b, 0) / hostedMs.length) : null,
    ownNodeSettles,
    receipts: rows,
  };
}
