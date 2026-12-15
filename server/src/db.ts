import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DetentionTick, LoadRecord, PodReceipt, TimelineEvent } from "./types.js";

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
    `);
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
    return rows.map((r) => JSON.parse(r.payload) as PodReceipt);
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
