/**
 * Read at call time, not at import, so a test can flip the flag and so the
 * snapshot, the health route and the route guards can never disagree.
 */
export function demoToolsEnabled(): boolean {
  return process.env.NETO_DEMO_TOOLS === "1";
}

export function maxLoadsPerHour(): number {
  const n = Number(process.env.NETO_MAX_LOADS_PER_HOUR);
  return Number.isInteger(n) && n > 0 ? n : 20;
}
