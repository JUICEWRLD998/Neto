import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { BackupService } from "../src/backup.js";
import { NetoDatabase } from "../src/db.js";

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-backup-"));
  return { dir, db: new NetoDatabase(path.join(dir, "live.db")) };
}

describe("Database backups", () => {
  it("writes a snapshot that opens and holds the live data", () => {
    const { dir, db } = tempDb();
    const svc = new BackupService(db, path.join(dir, "bk"), 3, 60_000);
    const file = svc.runOnce();
    assert.ok(fs.existsSync(file));
    const copy = new DatabaseSync(file);
    const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => (r as { name: string }).name);
    assert.ok(tables.includes("loads") && tables.includes("load_funding") && tables.includes("load_disputes"), tables.join(","));
    assert.equal(svc.status().lastError, null);
    assert.ok(svc.status().lastBackupAt);
  });

  it("keeps only the newest files", async () => {
    const { dir, db } = tempDb();
    const svc = new BackupService(db, path.join(dir, "bk"), 2, 60_000);
    for (let i = 0; i < 4; i++) {
      svc.runOnce();
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(fs.readdirSync(path.join(dir, "bk")).length, 2);
  });

  it("is off when the interval is 0, and reports a failed write instead of throwing", () => {
    const { dir, db } = tempDb();
    assert.equal(new BackupService(db, path.join(dir, "bk"), 2, 0).enabled, false);
    // A file where the folder should be makes the write fail.
    fs.writeFileSync(path.join(dir, "blocked"), "x");
    const svc = new BackupService(db, path.join(dir, "blocked", "sub"), 2, 60_000);
    svc.start();
    svc.stop();
    assert.ok(svc.status().lastError, "expected an error to be recorded");
    assert.equal(svc.status().lastBackupAt, null);
  });
});
