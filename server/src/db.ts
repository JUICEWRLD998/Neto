import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DetentionTick, FundingStatus, LoadRecord, PodReceipt, TimelineEvent, TokenRole } from "./types.js";

/** One deposit row. amountCkb is a decimal string ("108.5") so the exact shannon amount survives. */
export interface DisputeRow {
  loadId: string;
  reason: string;
  rejectedAt: string;
  reviewUntil: string;
  contestedAt: string | null;
  contestNote: string | null;
  resolvedAt: string | null;
  resolution: string | null;
  resolutionNote: string | null;
  carrierPaidShannons: string | null;
}

export interface FundingRow {
  loadId: string;
  txHash: string;
  funderAddress: string;
  amountCkb: string;
  status: FundingStatus;
  payoutTx: string | null;
  refundTx: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, "neto.db");

export class NetoDatabase {
  private db: DatabaseSync;

  constructor(dbPath = DB_PATH) {
    this.db = new DatabaseSync(dbPath);
    this.init();
  }

  private init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS loads (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS detention_ticks (
        id TEXT PRIMARY KEY,
        load_id TEXT NOT NULL,
        tick_number INTEGER NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS load_events (
        id TEXT PRIMARY KEY,
        load_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS receipts (
        id TEXT PRIMARY KEY,
        load_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        settled_at TEXT NOT NULL
      );

      -- Only SHA-256 hashes of the capability tokens. Kept out of the loads payload on purpose,
      -- so a token hash can never end up in a snapshot, an SSE event or a webhook.
      CREATE TABLE IF NOT EXISTS load_tokens (
        load_id TEXT NOT NULL,
        role TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        PRIMARY KEY (load_id, role)
      );

      -- One verified deposit per load. tx_hash is UNIQUE so a deposit can fund only one load (replay protection).
      -- No row means the load is still awaiting its deposit.
      CREATE TABLE IF NOT EXISTS load_funding (
        load_id TEXT PRIMARY KEY,
        tx_hash TEXT NOT NULL UNIQUE,
        funder_address TEXT NOT NULL,
        amount_ckb TEXT NOT NULL,
        status TEXT NOT NULL,
        payout_tx TEXT,
        refund_tx TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- A dock rejection of a wallet-funded load: the review window, the carrier's contest and the operator's decision.
      CREATE TABLE IF NOT EXISTS load_disputes (
        load_id TEXT PRIMARY KEY,
        reason TEXT NOT NULL,
        rejected_at TEXT NOT NULL,
        review_until TEXT NOT NULL,
        contested_at TEXT,
        contest_note TEXT,
        resolved_at TEXT,
        resolution TEXT,
        resolution_note TEXT,
        carrier_paid_shannons TEXT
      );

      -- Notes and small photos the dock and the carrier attach while a rejection is under review.
      CREATE TABLE IF NOT EXISTS dispute_evidence (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        load_id TEXT NOT NULL,
        party TEXT NOT NULL,
        note TEXT NOT NULL,
        image_mime TEXT,
        image_b64 TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhooks (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        secret TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_status INTEGER,
        last_delivery_at TEXT
      );
    `);
  }

  addWebhook(w: { id: string; url: string; secret: string; createdAt: string }) {
    this.db
      .prepare(`INSERT INTO webhooks (id, url, secret, created_at) VALUES (?, ?, ?, ?)`)
      .run(w.id, w.url, w.secret, w.createdAt);
  }

  listWebhooksWithSecret(): Array<{
    id: string;
    url: string;
    secret: string;
    createdAt: string;
    lastStatus: number | null;
    lastDeliveryAt: string | null;
  }> {
    const rows = this.db
      .prepare(`SELECT * FROM webhooks ORDER BY created_at ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as string,
      url: r.url as string,
      secret: r.secret as string,
      createdAt: r.created_at as string,
      lastStatus: (r.last_status as number | null) ?? null,
      lastDeliveryAt: (r.last_delivery_at as string | null) ?? null,
    }));
  }

  deleteWebhook(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM webhooks WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  recordWebhookDelivery(id: string, status: number, at: string) {
    this.db
      .prepare(`UPDATE webhooks SET last_status = ?, last_delivery_at = ? WHERE id = ?`)
      .run(status, at, id);
  }

  saveTokenHash(loadId: string, role: TokenRole, tokenHash: string) {
    this.db
      .prepare(
        `INSERT INTO load_tokens (load_id, role, token_hash) VALUES (?, ?, ?)
         ON CONFLICT(load_id, role) DO UPDATE SET token_hash = excluded.token_hash`
      )
      .run(loadId, role, tokenHash);
  }

  getTokenHash(loadId: string, role: TokenRole): string | null {
    const row = this.db
      .prepare(`SELECT token_hash FROM load_tokens WHERE load_id = ? AND role = ?`)
      .get(loadId, role) as { token_hash: string } | undefined;
    return row?.token_hash ?? null;
  }

  insertFunding(row: Pick<FundingRow, "loadId" | "txHash" | "funderAddress" | "amountCkb">): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO load_funding (load_id, tx_hash, funder_address, amount_ckb, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'verified', ?, ?)`
      )
      .run(row.loadId, row.txHash, row.funderAddress, row.amountCkb, now, now);
  }

  private fundingFrom(r: Record<string, unknown>): FundingRow {
    return {
      loadId: r.load_id as string,
      txHash: r.tx_hash as string,
      funderAddress: r.funder_address as string,
      amountCkb: r.amount_ckb as string,
      status: r.status as FundingStatus,
      payoutTx: (r.payout_tx as string | null) ?? null,
      refundTx: (r.refund_tx as string | null) ?? null,
      error: (r.error as string | null) ?? null,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  getFunding(loadId: string): FundingRow | null {
    const r = this.db.prepare(`SELECT * FROM load_funding WHERE load_id = ?`).get(loadId);
    return r ? this.fundingFrom(r as Record<string, unknown>) : null;
  }

  /** Every deposit row, for the custody report. */
  listFundings(): FundingRow[] {
    const rows = this.db.prepare(`SELECT * FROM load_funding`).all();
    return rows.map((r) => this.fundingFrom(r as Record<string, unknown>));
  }

  getFundingByTx(txHash: string): FundingRow | null {
    const r = this.db.prepare(`SELECT * FROM load_funding WHERE tx_hash = ?`).get(txHash);
    return r ? this.fundingFrom(r as Record<string, unknown>) : null;
  }

  insertEvidence(row: { loadId: string; party: "dock" | "carrier"; note: string; imageMime: string | null; imageB64: string | null }): void {
    this.db
      .prepare(`INSERT INTO dispute_evidence (load_id, party, note, image_mime, image_b64, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(row.loadId, row.party, row.note, row.imageMime, row.imageB64, new Date().toISOString());
  }

  countEvidence(loadId: string, party?: "dock" | "carrier"): number {
    const r = (party
      ? this.db.prepare(`SELECT COUNT(*) AS n FROM dispute_evidence WHERE load_id = ? AND party = ?`).get(loadId, party)
      : this.db.prepare(`SELECT COUNT(*) AS n FROM dispute_evidence WHERE load_id = ?`).get(loadId)) as { n: number };
    return r.n;
  }

  listEvidence(loadId: string): Array<{ id: number; party: "dock" | "carrier"; note: string; imageDataUrl: string | null; createdAt: string }> {
    const rows = this.db.prepare(`SELECT * FROM dispute_evidence WHERE load_id = ? ORDER BY id`).all(loadId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      party: r.party as "dock" | "carrier",
      note: r.note as string,
      imageDataUrl: r.image_b64 ? `data:${r.image_mime as string};base64,${r.image_b64 as string}` : null,
      createdAt: r.created_at as string,
    }));
  }

  /** Writes a consistent copy of the whole database to a new file. The server keeps running. */
  vacuumInto(file: string): void {
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  }

  insertDispute(row: Pick<DisputeRow, "loadId" | "reason" | "rejectedAt" | "reviewUntil">): void {
    this.db
      .prepare(`INSERT INTO load_disputes (load_id, reason, rejected_at, review_until) VALUES (?, ?, ?, ?)`)
      .run(row.loadId, row.reason, row.rejectedAt, row.reviewUntil);
  }

  getDispute(loadId: string): DisputeRow | null {
    const r = this.db.prepare(`SELECT * FROM load_disputes WHERE load_id = ?`).get(loadId) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    const s = (k: string) => (r[k] as string | null) ?? null;
    return {
      loadId: r.load_id as string,
      reason: r.reason as string,
      rejectedAt: r.rejected_at as string,
      reviewUntil: r.review_until as string,
      contestedAt: s("contested_at"),
      contestNote: s("contest_note"),
      resolvedAt: s("resolved_at"),
      resolution: s("resolution"),
      resolutionNote: s("resolution_note"),
      carrierPaidShannons: s("carrier_paid_shannons"),
    };
  }

  /** A key left out of the patch keeps its stored value. */
  updateDispute(
    loadId: string,
    patch: Partial<Pick<DisputeRow, "contestedAt" | "contestNote" | "resolvedAt" | "resolution" | "resolutionNote" | "carrierPaidShannons">>
  ): void {
    this.db
      .prepare(
        `UPDATE load_disputes SET contested_at = COALESCE(?, contested_at), contest_note = COALESCE(?, contest_note),
           resolved_at = COALESCE(?, resolved_at), resolution = COALESCE(?, resolution),
           resolution_note = COALESCE(?, resolution_note), carrier_paid_shannons = COALESCE(?, carrier_paid_shannons)
         WHERE load_id = ?`
      )
      .run(
        patch.contestedAt ?? null,
        patch.contestNote ?? null,
        patch.resolvedAt ?? null,
        patch.resolution ?? null,
        patch.resolutionNote ?? null,
        patch.carrierPaidShannons ?? null,
        loadId
      );
  }

  /** A null payoutTx or refundTx keeps the stored value. `error` is replaced every time, so any new state clears an old reason. */
  updateFunding(
    loadId: string,
    patch: { status: FundingStatus; payoutTx?: string | null; refundTx?: string | null; error?: string | null }
  ): void {
    this.db
      .prepare(
        `UPDATE load_funding SET status = ?, payout_tx = COALESCE(?, payout_tx), refund_tx = COALESCE(?, refund_tx), error = ?, updated_at = ?
         WHERE load_id = ?`
      )
      .run(patch.status, patch.payoutTx ?? null, patch.refundTx ?? null, patch.error ?? null, new Date().toISOString(), loadId);
  }

  saveLoad(load: LoadRecord) {
    // `funding` is read from load_funding, so it is not copied into the payload.
    const { ticks: _t, events: _e, funding: _f, ...base } = load;
    const stmt = this.db.prepare(
      `INSERT INTO loads (id, payload, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`
    );
    stmt.run(load.id, JSON.stringify(base), load.updatedAt);
  }

  addTick(tick: DetentionTick) {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO detention_ticks (id, load_id, tick_number, payload, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    stmt.run(tick.id, tick.loadId, tick.tickNumber, JSON.stringify(tick), tick.timestamp);
  }

  addEvent(event: TimelineEvent) {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO load_events (id, load_id, payload, created_at)
       VALUES (?, ?, ?, ?)`
    );
    stmt.run(event.id, event.loadId, JSON.stringify(event), event.timestamp);
  }

  clearLoadChildren(loadId: string) {
    this.db.prepare(`DELETE FROM detention_ticks WHERE load_id = ?`).run(loadId);
    this.db.prepare(`DELETE FROM load_events WHERE load_id = ?`).run(loadId);
  }

  saveReceipt(receipt: PodReceipt) {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO receipts (id, load_id, payload, settled_at)
       VALUES (?, ?, ?, ?)`
    );
    stmt.run(receipt.id, receipt.loadId, JSON.stringify(receipt), receipt.settledAt);
  }

  listLoads(): LoadRecord[] {
    const rows = this.db
      .prepare(`SELECT payload FROM loads ORDER BY updated_at DESC`)
      .all() as Array<{ payload: string }>;

    return rows.map((row) => {
      const base = JSON.parse(row.payload) as Omit<LoadRecord, "ticks" | "events" | "funding">;
      base.asset ??= "CKB"; // rows saved before nUSD settle in CKB
      const tickRows = this.db
        .prepare(`SELECT payload FROM detention_ticks WHERE load_id = ? ORDER BY tick_number ASC`)
        .all(base.id) as Array<{ payload: string }>;
      const eventRows = this.db
        .prepare(`SELECT payload FROM load_events WHERE load_id = ? ORDER BY created_at ASC`)
        .all(base.id) as Array<{ payload: string }>;

      return {
        ...base,
        funding: null, // the engine fills it from load_funding
        ticks: tickRows.map((r) => JSON.parse(r.payload) as DetentionTick),
        events: eventRows.map((r) => JSON.parse(r.payload) as TimelineEvent),
      };
    });
  }

  listReceipts(): PodReceipt[] {
    const rows = this.db
      .prepare(`SELECT payload FROM receipts ORDER BY settled_at DESC`)
      .all() as Array<{ payload: string }>;
    return rows.map((r) => {
      const receipt = JSON.parse(r.payload) as PodReceipt;
      receipt.asset ??= "CKB"; // receipts from before nUSD are CKB
      return receipt;
    });
  }

  purgeSimulatedReceipts(): void {
    const rows = this.listReceipts();
    for (const r of rows) {
      if (r.source === "SIMULATED_P1_STUB") {
        this.db.prepare(`DELETE FROM receipts WHERE id = ?`).run(r.id);
      }
    }
  }
}
