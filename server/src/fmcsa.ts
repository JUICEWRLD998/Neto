import fs from "node:fs";
import type { Readable } from "node:stream";
import type { FmcsaRecord } from "./types.js";

/**
 * Carrier authority lookup through a provider chain. The first provider that is configured and
 * answers wins:
 *   1. QCMobile                (FMCSA_WEBKEY)
 *   2. Open data, Socrata      (public, no key; FMCSA_SOCRATA_TOKEN optional; FMCSA_SOCRATA=off disables)
 *   3. Local census CSV        (FMCSA_CENSUS_CSV, a file the owner exports from data.transportation.gov)
 *   4. Nothing answered        -> UNVERIFIED with a plain reason. Never blocks release.
 *
 * Only QCMobile is authoritative for absence. NOT_FOUND from open data or the snapshot can simply mean
 * the data is incomplete or stale, so it is reported but never blocks release (see blocksRelease in engine).
 */

const CACHE_TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 5000;
const USER_AGENT = "Neto/1.0 (carrier authority check)";
const SOCRATA_URL = "https://data.transportation.gov/resource/az4n-8mr2.json";

const cache = new Map<string, { at: number; record: FmcsaRecord }>();

/** Exposed for tests. */
export function clearFmcsaCache(): void {
  cache.clear();
}

function normalize(dot: string): string {
  const digits = String(dot).replace(/[^0-9]/g, "");
  return `DOT-${digits}`;
}

// ---------------------------------------------------------------------------------------------------
// Status bookkeeping (no secrets: only an outcome and a short non-sensitive detail)
// ---------------------------------------------------------------------------------------------------

export type FmcsaProviderId = "qcmobile" | "socrata" | "census_snapshot";

export interface FmcsaLastResult {
  at: string;
  outcome: "answered" | "not_found" | "unavailable";
  detail?: string;
}

const lastResults = new Map<FmcsaProviderId, FmcsaLastResult>();

function setLast(id: FmcsaProviderId, outcome: FmcsaLastResult["outcome"], detail?: string): void {
  lastResults.set(id, { at: new Date().toISOString(), outcome, ...(detail ? { detail } : {}) });
}

/** A short, secret-free description of a failure: an HTTP status or an error class, never a URL. */
function describeFailure(err: unknown): string {
  if (err instanceof ProviderUnavailable) return err.message;
  const name = (err as { name?: string } | null)?.name;
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  if (err instanceof Error && /^ENOENT|no such file/i.test(err.message)) return "census file not found";
  return "request failed";
}

class ProviderUnavailable extends Error {}

interface Provider {
  id: FmcsaProviderId;
  /** True only QCMobile: an absent DOT there is real evidence of absence. */
  authoritativeForAbsence: boolean;
  configured(): boolean;
  run(dot: string, number: string, checkedAt: string): Promise<FmcsaRecord>;
}

// ---------------------------------------------------------------------------------------------------
// Shared mapping for census-shaped rows (open data and snapshot)
// ---------------------------------------------------------------------------------------------------

interface CensusRow {
  legalName?: string | null;
  dbaName?: string | null;
  status?: string | null;
  docketPrefix?: string | null;
  docket?: string | null;
}

/** Clear USDOT status codes only. Anything else stays UNVERIFIED rather than guessing. */
function statusToAuthority(code: string | null | undefined): "ACTIVE" | "INACTIVE" | null {
  const c = String(code ?? "").trim().toUpperCase();
  if (c === "A" || c === "ACTIVE") return "ACTIVE";
  if (c === "I" || c === "INACTIVE") return "INACTIVE";
  return null;
}

export function mapCensusRow(
  dot: string,
  row: CensusRow,
  source: "FMCSA_OPEN_DATA" | "FMCSA_CENSUS_SNAPSHOT",
  checkedAt: string,
  dataAsOf?: string | null,
): FmcsaRecord {
  const clean = (v: string | null | undefined) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const legalName = clean(row.legalName) ?? clean(row.dbaName);
  const prefix = String(row.docketPrefix ?? "").trim().toUpperCase();
  const docketDigits = String(row.docket ?? "").replace(/[^0-9]/g, "");
  const mc = prefix === "MC" && docketDigits ? `MC-${docketDigits}` : null;
  const authority = statusToAuthority(row.status);
  const record: FmcsaRecord = {
    dot,
    legalName,
    mc,
    authority: authority ?? "UNVERIFIED",
    source,
    checkedAt,
  };
  if (!authority) record.reason = "The census row has no clear active/inactive status code, so authority is not asserted.";
  if (dataAsOf !== undefined) record.dataAsOf = dataAsOf;
  return record;
}

function notFoundNonAuthoritative(
  dot: string,
  source: "FMCSA_OPEN_DATA" | "FMCSA_CENSUS_SNAPSHOT",
  checkedAt: string,
  dataAsOf?: string | null,
): FmcsaRecord {
  const record: FmcsaRecord = {
    dot,
    legalName: null,
    mc: null,
    authority: "NOT_FOUND",
    source,
    checkedAt,
    reason: "Not found in FMCSA open data. Open data can be incomplete or stale, so this does not block release.",
  };
  if (dataAsOf !== undefined) record.dataAsOf = dataAsOf;
  return record;
}

// ---------------------------------------------------------------------------------------------------
// Provider 1: QCMobile (existing behaviour)
// ---------------------------------------------------------------------------------------------------

const qcMobileProvider: Provider = {
  id: "qcmobile",
  authoritativeForAbsence: true,
  configured: () => !!process.env.FMCSA_WEBKEY?.trim(),
  async run(dot, number, checkedAt) {
    const webKey = process.env.FMCSA_WEBKEY!.trim();
    const url = `https://mobile.fmcsa.dot.gov/qc/services/carriers/${number}?webKey=${encodeURIComponent(webKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: "application/json" } });
    if (res.status === 404) {
      return { dot, legalName: null, mc: null, authority: "NOT_FOUND", source: "FMCSA_QCMOBILE", checkedAt };
    }
    if (!res.ok) throw new ProviderUnavailable(`HTTP ${res.status}`);
    const json = (await res.json()) as { content?: unknown };
    return mapQcMobile(dot, json, checkedAt);
  },
};

// ---------------------------------------------------------------------------------------------------
// Provider 2: Socrata open data (company census)
// ---------------------------------------------------------------------------------------------------

function str(v: unknown): string | null {
  return typeof v === "string" || typeof v === "number" ? String(v) : null;
}

const socrataProvider: Provider = {
  id: "socrata",
  authoritativeForAbsence: false,
  configured: () => (process.env.FMCSA_SOCRATA ?? "").trim().toLowerCase() !== "off",
  async run(dot, number, checkedAt) {
    const headers: Record<string, string> = { Accept: "application/json", "User-Agent": USER_AGENT };
    const token = process.env.FMCSA_SOCRATA_TOKEN?.trim();
    if (token) headers["X-App-Token"] = token;
    const url = `${SOCRATA_URL}?dot_number=${encodeURIComponent(String(Number(number)))}&$limit=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers });
    // 403, 429, 5xx and anything else unexpected: the provider is unavailable, so the chain moves on.
    if (!res.ok) throw new ProviderUnavailable(`HTTP ${res.status}`);
    const body = (await res.json()) as unknown;
    if (!Array.isArray(body)) throw new ProviderUnavailable("unexpected response shape");
    if (body.length === 0) return notFoundNonAuthoritative(dot, "FMCSA_OPEN_DATA", checkedAt);
    const r = body[0] as Record<string, unknown>;
    return mapCensusRow(
      dot,
      {
        legalName: str(r.legal_name),
        dbaName: str(r.dba_name),
        status: str(r.status_code),
        docketPrefix: str(r.docket1prefix),
        docket: str(r.docket1),
      },
      "FMCSA_OPEN_DATA",
      checkedAt,
    );
  },
};

// ---------------------------------------------------------------------------------------------------
// Provider 3: local census CSV snapshot
// ---------------------------------------------------------------------------------------------------

/**
 * Streaming CSV parser. Handles quoted fields, doubled quotes, commas and newlines inside quotes, CRLF
 * and a UTF-8 BOM. Calls onRow once per record (blank lines skipped). Returns the number of rows seen
 * including the header.
 */
export async function parseCsvStream(stream: Readable, onRow: (fields: string[]) => void): Promise<number> {
  stream.setEncoding("utf8");
  let fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  let quotePending = false; // saw a quote while inQuotes; the next char decides close vs escaped quote
  let rows = 0;
  let first = true;

  const endRecord = () => {
    fields.push(cur);
    cur = "";
    const blank = fields.length === 1 && fields[0] === "";
    if (!blank) {
      rows++;
      onRow(fields);
    }
    fields = [];
  };

  for await (const chunk of stream) {
    let text = chunk as string;
    if (first) {
      first = false;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (quotePending) {
        quotePending = false;
        if (ch === '"') {
          cur += '"';
          continue;
        }
        inQuotes = false; // the quote closed the field; fall through to handle ch normally
      }
      if (inQuotes) {
        if (ch === '"') quotePending = true;
        else cur += ch;
        continue;
      }
      if (ch === '"' && cur === "") inQuotes = true;
      else if (ch === ",") {
        fields.push(cur);
        cur = "";
      } else if (ch === "\n") endRecord();
      else if (ch === "\r") continue;
      else cur += ch;
    }
  }
  if (quotePending) inQuotes = false;
  if (cur !== "" || fields.length > 0) endRecord();
  return rows;
}

interface SnapshotEntry {
  legalName: string;
  dbaName: string;
  status: string;
  docketPrefix: string;
  docket: string;
}

interface SnapshotState {
  path: string;
  load: Promise<{ map: Map<string, SnapshotEntry>; rows: number; dataAsOf: string | null }>;
}

let snapshot: SnapshotState | null = null;

function headerKey(h: string): string {
  return h.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function dotKey(raw: string): string | null {
  const digits = raw.replace(/[^0-9]/g, "").replace(/^0+/, "");
  return digits || null;
}

async function loadSnapshot(csvPath: string) {
  const stat = await fs.promises.stat(csvPath);
  const dataAsOf = stat.mtime.toISOString();
  const map = new Map<string, SnapshotEntry>();
  let idx: Record<"dot" | "legal" | "dba" | "status" | "prefix" | "docket", number> | null = null;
  const find = (hdr: string[], ...names: string[]) => {
    for (const n of names) {
      const i = hdr.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const rowsSeen = await parseCsvStream(fs.createReadStream(csvPath), (f) => {
    if (!idx) {
      const hdr = f.map(headerKey);
      idx = {
        dot: find(hdr, "DOT_NUMBER", "USDOT_NUMBER", "USDOT", "DOT"),
        legal: find(hdr, "LEGAL_NAME"),
        dba: find(hdr, "DBA_NAME"),
        status: find(hdr, "STATUS_CODE", "USDOT_STATUS_CODE"),
        prefix: find(hdr, "DOCKET1PREFIX", "DOCKET1_PREFIX"),
        docket: find(hdr, "DOCKET1", "DOCKET1_NUMBER"),
      };
      if (idx.dot < 0) throw new ProviderUnavailable("census file has no DOT_NUMBER column");
      return;
    }
    const key = dotKey(f[idx.dot] ?? "");
    if (!key) return;
    map.set(key, {
      legalName: idx.legal >= 0 ? (f[idx.legal] ?? "") : "",
      dbaName: idx.dba >= 0 ? (f[idx.dba] ?? "") : "",
      status: idx.status >= 0 ? (f[idx.status] ?? "") : "",
      docketPrefix: idx.prefix >= 0 ? (f[idx.prefix] ?? "") : "",
      docket: idx.docket >= 0 ? (f[idx.docket] ?? "") : "",
    });
  });
  const rows = Math.max(0, rowsSeen - 1);
  console.log(`[fmcsa] census snapshot loaded: ${rows} rows`);
  return { map, rows, dataAsOf };
}

/** Drops the loaded snapshot so the next lookup re-reads FMCSA_CENSUS_CSV. Also clears the lookup cache. */
export function reloadCensusSnapshot(): void {
  snapshot = null;
  cache.clear();
}

function getSnapshot(csvPath: string): SnapshotState["load"] {
  if (!snapshot || snapshot.path !== csvPath) {
    const state: SnapshotState = { path: csvPath, load: loadSnapshot(csvPath) };
    snapshot = state;
    // A failed load is not kept, so a fixed file is picked up by the next lookup.
    state.load.catch(() => {
      if (snapshot === state) snapshot = null;
    });
  }
  return snapshot.load;
}

const snapshotProvider: Provider = {
  id: "census_snapshot",
  authoritativeForAbsence: false,
  configured: () => !!process.env.FMCSA_CENSUS_CSV?.trim(),
  async run(dot, number, checkedAt) {
    const { map, dataAsOf } = await getSnapshot(process.env.FMCSA_CENSUS_CSV!.trim());
    const row = map.get(String(Number(number)));
    if (!row) return notFoundNonAuthoritative(dot, "FMCSA_CENSUS_SNAPSHOT", checkedAt, dataAsOf);
    return mapCensusRow(
      dot,
      { legalName: row.legalName, dbaName: row.dbaName, status: row.status, docketPrefix: row.docketPrefix, docket: row.docket },
      "FMCSA_CENSUS_SNAPSHOT",
      checkedAt,
      dataAsOf,
    );
  },
};

const PROVIDERS: Provider[] = [qcMobileProvider, socrataProvider, snapshotProvider];

// ---------------------------------------------------------------------------------------------------
// Lookup and status
// ---------------------------------------------------------------------------------------------------

export async function lookupCarrier(dotInput: string): Promise<FmcsaRecord> {
  const dot = normalize(dotInput);
  const number = dot.slice(4);
  const checkedAt = new Date().toISOString();

  const cached = cache.get(dot);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.record;

  const remember = (record: FmcsaRecord) => {
    cache.set(dot, { at: Date.now(), record });
    return record;
  };

  let firstNotFound: FmcsaRecord | null = null;
  const problems: string[] = [];
  let anyConfigured = false;

  for (const p of PROVIDERS) {
    if (!p.configured()) continue;
    anyConfigured = true;
    let record: FmcsaRecord;
    try {
      record = await p.run(dot, number, checkedAt);
    } catch (err) {
      const detail = describeFailure(err);
      setLast(p.id, "unavailable", detail);
      problems.push(`${p.id}: ${detail}`);
      continue;
    }
    if (record.authority === "NOT_FOUND") {
      setLast(p.id, "not_found");
      if (p.authoritativeForAbsence) return remember(record);
      firstNotFound ??= record;
      continue;
    }
    setLast(p.id, "answered");
    return remember(record);
  }

  // Only a non-authoritative "not in the open data" answer: report it, do not block on it.
  if (firstNotFound) return remember(firstNotFound);

  // Nothing answered. Not cached, so the next lookup retries.
  return {
    dot,
    legalName: null,
    mc: null,
    authority: "UNVERIFIED",
    source: "NOT_CONFIGURED",
    checkedAt,
    reason: anyConfigured
      ? `No FMCSA provider answered (${problems.join("; ")}). Authority is unverified and does not block release.`
      : "No FMCSA provider is configured (set FMCSA_WEBKEY or FMCSA_CENSUS_CSV, or enable open data). Authority is unverified and does not block release.",
  };
}

/** Provider configuration and last outcome, safe to expose: no keys, tokens or file paths. */
export function getFmcsaStatus(): { providers: { id: FmcsaProviderId; configured: boolean; lastResult: FmcsaLastResult | null }[] } {
  return {
    providers: PROVIDERS.map((p) => ({
      id: p.id,
      configured: p.configured(),
      lastResult: lastResults.get(p.id) ?? null,
    })),
  };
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
