#!/usr/bin/env node
/**
 * Remove leftover test loads from the Neto SQLite database.
 *
 * Removes loads that never produced a receipt: DRAFT and CANCELLED loads, plus any load ids passed with
 * --also. Settled loads and their receipts are never touched. The database is copied to a .bak file first.
 *
 *   node scripts/db-prune-test-loads.mjs                      dry run, prints what would go
 *   node scripts/db-prune-test-loads.mjs --apply              backs up, then deletes
 *   node scripts/db-prune-test-loads.mjs --apply --also NT-4127
 *
 * Stop the API first: it keeps the database open.
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const alsoIdx = args.indexOf("--also");
const also = new Set(alsoIdx >= 0 ? args.slice(alsoIdx + 1).filter((a) => !a.startsWith("--")) : []);
const dbFlag = args.indexOf("--db");
const dbPath = path.resolve(dbFlag >= 0 ? args[dbFlag + 1] : "server/data/neto.db");

if (!fs.existsSync(dbPath)) {
  console.error(`No database at ${dbPath}`);
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
const rows = db.prepare("SELECT id, payload FROM loads").all();
const doomed = [];
const kept = { settled: 0, other: 0 };

for (const r of rows) {
  const p = JSON.parse(r.payload);
  const hasReceipt = Boolean(p.ckbReceiptTxHash);
  const receiptRow = db.prepare("SELECT 1 FROM receipts WHERE load_id = ?").get(r.id);
  if (hasReceipt || receiptRow) {
    kept.settled++;
    continue;
  }
  if (p.status === "DRAFT" || p.status === "CANCELLED" || also.has(r.id)) {
    doomed.push({ id: r.id, status: p.status });
  } else {
    kept.other++;
  }
}

const byStatus = {};
for (const d of doomed) byStatus[d.status] = (byStatus[d.status] ?? 0) + 1;
console.log(`database: ${dbPath}`);
console.log(`loads: ${rows.length}; with receipt (kept): ${kept.settled}; other (kept): ${kept.other}`);
console.log(`to remove: ${doomed.length} ${JSON.stringify(byStatus)}`);

if (!apply) {
  console.log("dry run: nothing changed. Re-run with --apply to delete.");
  process.exit(0);
}

const backup = `${dbPath}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
fs.copyFileSync(dbPath, backup);
console.log(`backup: ${backup}`);

db.exec("BEGIN");
try {
  const delLoad = db.prepare("DELETE FROM loads WHERE id = ?");
  const delEvents = db.prepare("DELETE FROM load_events WHERE load_id = ?");
  const delTicks = db.prepare("DELETE FROM detention_ticks WHERE load_id = ?");
  for (const d of doomed) {
    delEvents.run(d.id);
    delTicks.run(d.id);
    delLoad.run(d.id);
  }
  db.exec("COMMIT");
} catch (err) {
  db.exec("ROLLBACK");
  throw err;
}

const left = db.prepare("SELECT COUNT(*) AS c FROM loads").get().c;
console.log(`removed ${doomed.length}; loads now: ${left}`);
db.close();
process.exit(0);
