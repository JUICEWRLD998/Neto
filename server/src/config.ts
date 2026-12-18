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

/** The most deposits Neto holds at once, in whole CKB. Default 3000. */
export function maxCustodyCkb(): number {
  const n = Number(process.env.NETO_MAX_CUSTODY_CKB);
  return Number.isInteger(n) && n > 0 ? n : 3000;
}
