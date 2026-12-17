import { payeeDot } from "./engine.js";
import type { FmcsaRecord, LoadRecord, PassportData, PodReceipt } from "./types.js";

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
  let totalFreightCkb = 0;
  let detentionEarnedCkb = 0;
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

    totalFreightCkb += r.carrierNetCkb;
    detentionEarnedCkb += r.detentionTotalCkb;
    if (load.settledVia === "own-node") ownNodeSettles += 1;
    else if (load.settledVia === "hosted-node" && load.settleElapsedMs != null) hostedMs.push(load.settleElapsedMs);
    legalName ??= load.carrierName.replace(/\s*\(.*$/, "").trim() || null;

    rows.push({
      loadId: r.loadId,
      corridor: r.corridor,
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
    totalFreightCkb: Number(totalFreightCkb.toFixed(2)),
    detentionEarnedCkb: Number(detentionEarnedCkb.toFixed(2)),
    avgSettleMs: hostedMs.length ? Math.round(hostedMs.reduce((a, b) => a + b, 0) / hostedMs.length) : null,
    ownNodeSettles,
    receipts: rows,
  };
}
