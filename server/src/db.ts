import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DetentionTick, LoadRecord, PodReceipt, TimelineEvent, TokenRole } from "./types.js";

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

  saveLoad(load: LoadRecord) {
    const { ticks: _t, events: _e, ...base } = load;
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
      const base = JSON.parse(row.payload) as Omit<LoadRecord, "ticks" | "events">;
      base.asset ??= "CKB"; // rows saved before nUSD settle in CKB
      const tickRows = this.db
        .prepare(`SELECT payload FROM detention_ticks WHERE load_id = ? ORDER BY tick_number ASC`)
        .all(base.id) as Array<{ payload: string }>;
      const eventRows = this.db
        .prepare(`SELECT payload FROM load_events WHERE load_id = ? ORDER BY created_at ASC`)
        .all(base.id) as Array<{ payload: string }>;

      return {
        ...base,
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
