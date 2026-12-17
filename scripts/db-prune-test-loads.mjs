#!/usr/bin/env node
/**
 * Remove leftover test loads from the Neto SQLite database.
 *
 * Removes loads that never produced a receipt: DRAFT and CANCELLED loads, plus any load ids passed with
 * --also. Settled loads are kept unless --dedupe-settled is passed. The database is copied to a .bak file first.
 *
 *   node scripts/db-prune-test-loads.mjs                      dry run, prints what would go
 *   node scripts/db-prune-test-loads.mjs --apply              backs up, then deletes
 *   node scripts/db-prune-test-loads.mjs --apply --also NT-4127
 *   node scripts/db-prune-test-loads.mjs --apply --dedupe-settled
 *
 * --dedupe-settled also keeps only the newest settled load per lane (origin, destination, carrier net and
 * settled-via), so repeated test runs do not fill the ledger. Their receipts stay on CKB and in evidence/.
 * Load NT-4091, the P0 evidence load, is always kept.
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
const dedupe = args.includes("--dedupe-settled");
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
const settled = [];

for (const r of rows) {
  const p = JSON.parse(r.payload);
  const hasReceipt = Boolean(p.ckbReceiptTxHash);
  const receiptRow = db.prepare("SELECT 1 FROM receipts WHERE load_id = ?").get(r.id);
  if (hasReceipt || receiptRow) {
    kept.settled++;
    settled.push({ id: r.id, p });
    continue;
  }
  if (p.status === "DRAFT" || p.status === "CANCELLED" || also.has(r.id)) {
    doomed.push({ id: r.id, status: p.status });
  } else {
    kept.other++;
  }
}

if (dedupe) {
  const newest = new Map();
  for (const { id, p } of settled) {
    const lane = [p.origin, p.destination, p.carrierNetCkb, p.settledVia ?? ""].join("|");
    const cur = newest.get(lane);
    if (!cur || String(p.updatedAt) > String(cur.p.updatedAt)) newest.set(lane, { id, p });
  }
  const keep = new Set([...newest.values()].map((v) => v.id));
  keep.add("NT-4091");
  for (const { id } of settled) {
    if (!keep.has(id)) doomed.push({ id, status: "SETTLED_DUPLICATE", receipts: true });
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
  const delReceipts = db.prepare("DELETE FROM receipts WHERE load_id = ?");
  for (const d of doomed) {
    delEvents.run(d.id);
    delTicks.run(d.id);
    if (d.receipts) delReceipts.run(d.id);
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
