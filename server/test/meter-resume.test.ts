import assert from "node:assert/strict";
import test from "node:test";
import { DetentionMeter } from "../src/domain/detention-meter.js";

function callbacks(seen: number[], capped: number[]) {
  return {
    onCountdownTick: () => {},
    onFreeTimeExpired: () => {},
    onDetentionTick: async (n: number) => {
      seen.push(n);
    },
    onCapReached: (max: number) => {
      capped.push(max);
    },
    onError: (err: Error) => {
      throw err;
    },
  };
}

test("a resumed meter carries on from the saved tick number", async () => {
  const meter = new DetentionMeter();
  const seen: number[] = [];
  meter.start(
    "NT-RESUME",
    { freeTimeSec: 0, tickIntervalMs: 20, maxTicks: 10, ticksAlreadySent: 3 },
    callbacks(seen, [])
  );
  await new Promise((r) => setTimeout(r, 75));
  meter.stop("NT-RESUME");
  assert.deepEqual(seen.slice(0, 3), [4, 5, 6]);
});

test("a resumed meter respects the cap across the restart", async () => {
  const meter = new DetentionMeter();
  const seen: number[] = [];
  const capped: number[] = [];
  meter.start(
    "NT-CAP",
    { freeTimeSec: 0, tickIntervalMs: 20, maxTicks: 5, ticksAlreadySent: 4 },
    callbacks(seen, capped)
  );
  await new Promise((r) => setTimeout(r, 120));
  meter.stop("NT-CAP");
  assert.deepEqual(seen, [5]);
  assert.deepEqual(capped, [5]);
});

test("a fresh meter still starts at tick 1", async () => {
  const meter = new DetentionMeter();
  const seen: number[] = [];
  meter.start("NT-FRESH", { freeTimeSec: 0, tickIntervalMs: 50, maxTicks: 3 }, callbacks(seen, []));
  await new Promise((r) => setTimeout(r, 30));
  meter.stop("NT-FRESH");
  assert.equal(seen[0], 1);
});
