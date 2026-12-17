const HOUR_MS = 3_600_000;
const SWEEP_ABOVE_KEYS = 1000;

/** Sliding-window counter: at most `max` hits per key in the last hour. */
export class HourlyLimiter {
  private hits = new Map<string, number[]>();

  constructor(private max: number) {}

  /** Records one attempt. Returns false, and does not record it, when the key is over its limit. */
  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < HOUR_MS);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > SWEEP_ABOVE_KEYS) this.sweep(now);
    return true;
  }

  // Keys that went quiet would otherwise stay in the map forever.
  private sweep(now: number) {
    for (const [key, times] of this.hits) {
      if (times.every((t) => now - t >= HOUR_MS)) this.hits.delete(key);
    }
  }
}
