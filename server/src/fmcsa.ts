import type { FmcsaRecord } from "./types.js";

const CACHE_TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 5000;

const cache = new Map<string, { at: number; record: FmcsaRecord }>();

/** Exposed for tests. */
export function clearFmcsaCache(): void {
  cache.clear();
}

function normalize(dot: string): string {
  const digits = String(dot).replace(/[^0-9]/g, "");
  return `DOT-${digits}`;
}

export async function lookupCarrier(dotInput: string): Promise<FmcsaRecord> {
  const dot = normalize(dotInput);
  const webKey = process.env.FMCSA_WEBKEY?.trim();
  const checkedAt = new Date().toISOString();

  // Without a QCMobile web key there is no FMCSA answer, so none is invented.
  if (!webKey) {
    return { dot, legalName: null, mc: null, authority: "UNVERIFIED", source: "NOT_CONFIGURED", checkedAt };
  }

  const cached = cache.get(dot);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.record;

  const number = dot.slice(4);
  const url = `https://mobile.fmcsa.dot.gov/qc/services/carriers/${number}?webKey=${encodeURIComponent(webKey)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: "application/json" } });

  let record: FmcsaRecord;
  if (res.status === 404) {
    record = { dot, legalName: null, mc: null, authority: "NOT_FOUND", source: "FMCSA_QCMOBILE", checkedAt };
  } else if (!res.ok) {
    throw new Error(`FMCSA lookup failed (HTTP ${res.status})`);
  } else {
    const json = (await res.json()) as { content?: unknown };
    record = mapQcMobile(dot, json, checkedAt);
  }
  cache.set(dot, { at: Date.now(), record });
  return record;
}

/**
 * Maps a QCMobile /carriers/{dot} body. The carrier is at content.carrier; an unknown DOT
 * comes back with empty content. allowedToOperate is "Y"/"N"; statusCode "A" means active.
 */
export function mapQcMobile(dot: string, json: unknown, checkedAt: string): FmcsaRecord {
  const content = (json as { content?: unknown } | null)?.content;
  const first = Array.isArray(content) ? content[0] : content;
  const carrier = (first as { carrier?: Record<string, unknown> } | null | undefined)?.carrier;
  if (!carrier || typeof carrier !== "object") {
    return { dot, legalName: null, mc: null, authority: "NOT_FOUND", source: "FMCSA_QCMOBILE", checkedAt };
  }
  const allowed = String(carrier.allowedToOperate ?? "").toUpperCase();
  const status = String(carrier.statusCode ?? "").toUpperCase();
  const active = allowed ? allowed === "Y" : status === "A";
  const mcRaw = carrier.mcNumber ?? carrier.docketNumber ?? null;
  return {
    dot,
    legalName: typeof carrier.legalName === "string" ? carrier.legalName : null,
    mc: mcRaw ? `MC-${String(mcRaw).replace(/[^0-9]/g, "")}` : null,
    authority: active ? "ACTIVE" : "INACTIVE",
    source: "FMCSA_QCMOBILE",
    checkedAt,
  };
}
