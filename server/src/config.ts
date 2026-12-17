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
