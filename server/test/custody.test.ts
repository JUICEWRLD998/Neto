import assert from "node:assert/strict";
import test from "node:test";
import { assertWithinCustodyCap, computeCustody, custodyObligations } from "../src/custody.js";
import type { ChannelSnapshot } from "../src/types.js";

type Row = { loadId: string; amountCkb: string; status: string };

function stubs(rows: Row[], unconfirmed: string[] = []) {
  const db = { listFundings: () => rows } as never;
  const funding = {
    unconfirmedLoadIds: () => new Set(unconfirmed),
    chain: { deposit: () => ({ address: "ckt1qtest" }) },
  } as never;
  return { db, funding };
}

const channel = (localCkb: number): ChannelSnapshot =>
  ({ asset: "CKB", from: "shipper", localCkb }) as unknown as ChannelSnapshot;

test("obligations count verified deposits and skip paid out and refunded ones", () => {
  const { db, funding } = stubs([
    { loadId: "NT-1", amountCkb: "109.00004819", status: "verified" },
    { loadId: "NT-2", amountCkb: "120.00000001", status: "paid_out" },
    { loadId: "NT-3", amountCkb: "130.00000002", status: "refunded" },
  ]);
  const o = custodyObligations(db, funding);
  assert.equal(o.openLoads, 1);
  assert.equal(o.totalShannons, 10_900_004_819n);
});

test("a payout that is not paid yet still counts as owed", () => {
  const { db, funding } = stubs([
    { loadId: "NT-4", amountCkb: "107.00000000", status: "payout_failed" },
    { loadId: "NT-5", amountCkb: "108.00000000", status: "refund_failed" },
  ]);
  assert.equal(custodyObligations(db, funding).openLoads, 2);
});

test("a broadcast payout that is not in a block yet still counts", () => {
  const { db, funding } = stubs([{ loadId: "NT-6", amountCkb: "110.00000000", status: "paid_out" }], ["NT-6"]);
  assert.equal(custodyObligations(db, funding).openLoads, 1);
});

test("eight decimal amounts add up with no float drift", () => {
  const { db, funding } = stubs([
    { loadId: "NT-7", amountCkb: "0.10000001", status: "verified" },
    { loadId: "NT-8", amountCkb: "0.20000002", status: "verified" },
  ]);
  assert.equal(custodyObligations(db, funding).totalShannons, 30_000_003n);
});

test("covered flips to false when holdings fall below what is owed", async () => {
  const { db, funding } = stubs([{ loadId: "NT-9", amountCkb: "200.00000000", status: "verified" }]);
  const base = { db, funding, mode: "live" as const, channels: [channel(0)] };
  const ok = await computeCustody({ ...base, readShipperWallet: async () => 250_00_000_000n });
  assert.equal(ok.covered, true);
  assert.equal(ok.obligationsCkb, "200.00000000");
  assert.equal(ok.holdingsCkb, "250.00000000");
  const short = await computeCustody({ ...base, readShipperWallet: async () => 150_00_000_000n });
  assert.equal(short.covered, false);
  assert.equal(short.coverageRatio, 0.75);
});

test("channel balance on the shipper side counts as a holding", async () => {
  const { db, funding } = stubs([{ loadId: "NT-10", amountCkb: "200.00000000", status: "verified" }]);
  const r = await computeCustody({
    db,
    funding,
    mode: "live",
    channels: [channel(100.5)],
    readShipperWallet: async () => 100_00_000_000n,
  });
  assert.equal(r.breakdown.shipperChannelLocalCkb, "100.50000000");
  assert.equal(r.covered, true);
});

test("an unreadable wallet counts as zero and says so", async () => {
  const { db, funding } = stubs([{ loadId: "NT-11", amountCkb: "200.00000000", status: "verified" }]);
  const r = await computeCustody({ db, funding, mode: "live", channels: [], readShipperWallet: async () => null });
  assert.equal(r.covered, false);
  assert.match(r.note ?? "", /could not be read/);
});

test("the cap refuses a deposit that would take custody over the limit", () => {
  const previous = process.env.NETO_MAX_CUSTODY_CKB;
  process.env.NETO_MAX_CUSTODY_CKB = "300";
  try {
    const { db, funding } = stubs([{ loadId: "NT-12", amountCkb: "200.00000000", status: "verified" }]);
    assert.doesNotThrow(() => assertWithinCustodyCap(db, funding, 50_00_000_000n));
    assert.throws(
      () => assertWithinCustodyCap(db, funding, 150_00_000_000n),
      (err: unknown) => (err as { code?: string }).code === "CUSTODY_CAP"
    );
  } finally {
    if (previous === undefined) delete process.env.NETO_MAX_CUSTODY_CKB;
    else process.env.NETO_MAX_CUSTODY_CKB = previous;
  }
});
