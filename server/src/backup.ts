import fs from "node:fs";
import path from "node:path";
import type { NetoDatabase } from "./db.js";

/**
 * Timed copies of the database. SQLite's VACUUM INTO writes a consistent snapshot while the server keeps running.
 * Keeps the newest `keep` files and removes the rest. A backup on the same disk protects against a bad write or a
 * deleted row, not against losing the machine: copy the folder off the host for that.
 */
export class BackupService {
  lastBackupAt: string | null = null;
  lastFile: string | null = null;
  lastError: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private db: NetoDatabase,
    private dir: string,
    private keep: number,
    private everyMs: number
  ) {}

  get enabled(): boolean {
    return this.everyMs > 0;
  }

  /** Writes one snapshot now and prunes old ones. Returns the file path. Throws on a write failure. */
  runOnce(): string {
    fs.mkdirSync(this.dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(this.dir, `neto-${stamp}.db`);
    this.db.vacuumInto(file);
    this.lastBackupAt = new Date().toISOString();
    this.lastFile = file;
    this.lastError = null;
    this.prune();
    return file;
  }

  private prune(): void {
    const files = fs
      .readdirSync(this.dir)
      .filter((f) => /^neto-.*\.db$/.test(f))
      .sort();
    for (const f of files.slice(0, Math.max(0, files.length - this.keep))) {
      fs.rmSync(path.join(this.dir, f), { force: true });
    }
  }

  /** First backup right away, then every `everyMs`. Never throws: a failed backup is reported on /api/health. */
  start(): void {
    if (!this.enabled || this.timer) return;
    const tick = () => {
      try {
        this.runOnce();
      } catch (err) {
        this.lastError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
      }
    };
    tick();
    this.timer = setInterval(tick, this.everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  status() {
    return {
      enabled: this.enabled,
      everyMinutes: Math.round(this.everyMs / 60_000),
      keep: this.keep,
      lastBackupAt: this.lastBackupAt,
      lastError: this.lastError,
    };
  }
}
