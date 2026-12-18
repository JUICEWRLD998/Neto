/**
 * Read at call time, not at import, so a test can flip the flag and so the
 * snapshot, the health route and the route guards can never disagree.
 */
export function demoToolsEnabled(): boolean {
  return process.env.NETO_DEMO_TOOLS === "1";
}

/** Key for server-wide settings such as webhooks. Unset means webhooks are open only while test tools are on. */
export function adminToken(): string | null {
  const t = process.env.NETO_ADMIN_TOKEN?.trim();
  return t ? t : null;
}

export function maxLoadsPerHour(): number {
  const n = Number(process.env.NETO_MAX_LOADS_PER_HOUR);
  return Number.isInteger(n) && n > 0 ? n : 20;
}

/**
 * How long a locked hold may wait for the dock before it is cancelled and refunded.
 * 1380 minutes (23 hours) stays under the 24 hour final expiry of the Fiber payment. Minimum 1.
 */
export function holdTtlMinutes(): number {
  const n = Number(process.env.NETO_HOLD_TTL_MINUTES);
  return Number.isFinite(n) && n >= 1 ? n : 1380;
}

/**
 * How long the refund of a rejected wallet load waits, so the carrier can contest the rejection.
 * 0 refunds at once. Default 60 minutes.
 */
export function disputeWindowMinutes(): number {
  const raw = process.env.NETO_DISPUTE_WINDOW_MINUTES;
  if (raw === undefined || raw.trim() === "") return 60;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 60;
}

/** Where database backups go. Default: a backups folder next to the database. */
export function backupDir(): string {
  const v = process.env.NETO_BACKUP_DIR?.trim();
  return v ? v : "data/backups";
}

/** Minutes between database backups. 0 switches them off. Default 360 (6 hours). */
export function backupEveryMinutes(): number {
  const raw = process.env.NETO_BACKUP_EVERY_MINUTES;
  if (raw === undefined || raw.trim() === "") return 360;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 360;
}

/** How many backups to keep. Default 14. */
export function backupKeep(): number {
  const n = Number(process.env.NETO_BACKUP_KEEP);
  return Number.isInteger(n) && n >= 1 ? n : 14;
}

/** The most deposits Neto holds at once, in whole CKB. Default 3000. */
export function maxCustodyCkb(): number {
  const n = Number(process.env.NETO_MAX_CUSTODY_CKB);
  return Number.isInteger(n) && n > 0 ? n : 3000;
}
