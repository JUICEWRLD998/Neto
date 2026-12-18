import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { buildApp } from "../src/app.js";
import { carrierNetProblem, fromRaw, toRaw } from "../src/assets.js";
import { computePodBundleHash, SimulatedCkbPodCellMinter, type MintPodCellResult } from "../src/ckb/pod-cell.js";
import { NetoDatabase } from "../src/db.js";
import { ConsigneeVault } from "../src/domain/consignee-vault.js";
import { computeFreightEconomics } from "../src/domain/load-machine.js";
import { NetoCoordinator } from "../src/engine.js";
import { channelsFor, SandboxReplayGateway } from "../src/fiber/gateway.js";
import { buildPassport } from "../src/passport.js";
import type { Asset, LoadRecord, PodReceipt } from "../src/types.js";

// Keep unit tests off the network: no live FMCSA open-data lookups.
process.env.FMCSA_SOCRATA = "off";

const LOAD = {
  shipperName: "Test Shipper",
  brokerName: "Test Broker",
  carrierName: "Test Carrier (DOT-3910421)",
  dockName: "Test Dock",
  origin: "Chicago, IL",
  destination: "Atlanta, GA",
  equipment: "53' Reefer",
  brokerFeeBps: 800,
};

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function tempDb(): NetoDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-nusd-"));
  return new NetoDatabase(path.join(dir, "test.db"));
}

async function makeCoord(gateway = new SandboxReplayGateway(), db = tempDb()) {
  await gateway.init();
  const coord = new NetoCoordinator(gateway, {
    db,
    freeTimeSec: 1,
    detentionTickIntervalSec: 0.04,
    maxDetentionTicks: 3,
    countdownStepMs: 30,
  });
  await coord.init();
  cleanups.push(() => coord.shutdown());
  return coord;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("nUSD settlement through the sandbox gateway", () => {
  it("locks, ticks detention and settles in nUSD without touching the CKB channels", async () => {
    const coord = await makeCoord();
    const load = coord.createLoad({ ...LOAD, asset: "nUSD", carrierNetCkb: 200 });
    assert.equal(load.asset, "nUSD");
    assert.equal(load.brokerFeeCkb, 16);
    assert.equal(load.shipperTotalCkb, 216);

    const dock = ConsigneeVault.generateDockKey();
    await coord.dispatchAndLock(load.id, dock.paymentHash);
    let usd = channelsFor(coord.getSnapshot().channels, "nUSD");
    let ckb = channelsFor(coord.getSnapshot().channels, "CKB");
    assert.equal(usd[0].offeredTlcCkb, 216); // Shipper -> Broker holds load + disclosed fee
    assert.equal(usd[1].offeredTlcCkb, 200); // Broker -> Carrier holds the carrier's net
    assert.equal(ckb[0].offeredTlcCkb, 0);
    assert.equal(ckb[1].offeredTlcCkb, 0);

    coord.arriveAtDock(load.id);
    await sleep(300);
    const mid = coord.getSnapshot().loads.find((l) => l.id === load.id)!;
    assert.equal(mid.status, "DETENTION");
    assert.ok(mid.detentionTicksCount >= 1);
    assert.equal(mid.ticks.length, mid.detentionTicksCount);
    usd = channelsFor(coord.getSnapshot().channels, "nUSD");
    ckb = channelsFor(coord.getSnapshot().channels, "CKB");
    assert.equal(usd[2].remoteCkb, mid.detentionTotalCkb); // paid over the nUSD direct channel
    assert.equal(ckb[2].remoteCkb, 0);

    await coord.checkCarrierAtDock(load.id, "DOT-3910421");
    const settled = await coord.revealPodAndSettle(load.id, dock.preimage);
    assert.equal(settled.status, "SETTLED");

    usd = channelsFor(coord.getSnapshot().channels, "nUSD");
    assert.equal(usd[0].offeredTlcCkb, 0);
    assert.equal(usd[0].remoteCkb, 216);
    assert.equal(usd[1].remoteCkb, 200); // broker keeps 216 - 200 = 16 nUSD, the disclosed fee

    const receipt = coord.getSnapshot().receipts.find((r) => r.loadId === load.id)!;
    assert.equal(receipt.asset, "nUSD");
    assert.equal(receipt.shipperPaidCkb, 216);
    assert.equal(receipt.brokerFeeCkb, 16);
    assert.equal(receipt.carrierNetCkb, 200);
    assert.equal(receipt.detentionTotalCkb, settled.detentionTotalCkb);
    assert.ok(
      settled.events.some((e) => e.detail.includes("200 nUSD")),
      "the activity log names the unit"
    );
  });

  it("returns the nUSD to the shipper's channel on cancel", async () => {
    const coord = await makeCoord();
    const load = coord.createLoad({ ...LOAD, asset: "nUSD", carrierNetCkb: 1500 });
    await coord.dispatchAndLock(load.id, ConsigneeVault.generateDockKey().paymentHash);
    await coord.rejectDamagedLoad(load.id);
    const usd = channelsFor(coord.getSnapshot().channels, "nUSD");
    assert.equal(usd[0].offeredTlcCkb, 0);
    assert.equal(usd[0].localCkb, 50_000);
    assert.equal(usd[1].localCkb, 20_000);
  });

  it("writes the asset and the nUSD amounts into the receipt cell data", async () => {
    const minted: MintPodCellResult[] = [];
    class Recording extends SimulatedCkbPodCellMinter {
      override async mintPodReceiptCell(...args: Parameters<SimulatedCkbPodCellMinter["mintPodReceiptCell"]>) {
        const res = await super.mintPodReceiptCell(...args);
        minted.push(res);
        return res;
      }
    }
    const gateway = new SandboxReplayGateway();
    await gateway.init();
    const coord = new NetoCoordinator(gateway, { db: tempDb(), podCellMinter: new Recording() });
    await coord.init();
    cleanups.push(() => coord.shutdown());
    const load = coord.createLoad({ ...LOAD, asset: "nUSD", carrierNetCkb: 200 });
    const dock = ConsigneeVault.generateDockKey();
    await coord.dispatchAndLock(load.id, dock.paymentHash);
    await coord.checkCarrierAtDock(load.id, "DOT-3910421");
    await coord.revealPodAndSettle(load.id, dock.preimage);
    assert.equal(minted.length, 1);
    const cell = minted[0].payload;
    assert.equal(cell.asset, "nUSD");
    assert.equal(cell.shipperPaidCkb, 216);
    assert.equal(cell.carrierNetCkb, 200);
    assert.equal(cell.brokerFeeCkb, 16);

    // A CKB load's cell keeps its old bytes: no asset field (a cell byte costs 1 CKB, and no asset means CKB).
    const ckbLoad = coord.createLoad({ ...LOAD, carrierNetCkb: 100 });
    const ckbDock = ConsigneeVault.generateDockKey();
    await coord.dispatchAndLock(ckbLoad.id, ckbDock.paymentHash);
    await coord.checkCarrierAtDock(ckbLoad.id, "DOT-3910421");
    await coord.revealPodAndSettle(ckbLoad.id, ckbDock.preimage);
    assert.equal(minted.length, 2);
    assert.equal("asset" in minted[1].payload, false);
  });

  it("keeps CKB loads as they were: asset defaults to CKB and the receipt says so", async () => {
    const coord = await makeCoord();
    const load = coord.createLoad({ ...LOAD, carrierNetCkb: 100 });
    assert.equal(load.asset, "CKB");
    const dock = ConsigneeVault.generateDockKey();
    await coord.dispatchAndLock(load.id, dock.paymentHash);
    await coord.checkCarrierAtDock(load.id, "DOT-3910421");
    await coord.revealPodAndSettle(load.id, dock.preimage);
    const receipt = coord.getSnapshot().receipts.find((r) => r.loadId === load.id)!;
    assert.equal(receipt.asset, "CKB");
    assert.equal(receipt.shipperPaidCkb, 108);
    assert.equal(channelsFor(coord.getSnapshot().channels, "nUSD")[0].remoteCkb, 0);
  });

  it("reports a liquidity shortfall in the asset that ran short, and leaves the other asset usable", async () => {
    const coord = await makeCoord();
    // Broker -> Carrier holds 20,000 nUSD: four 5,000 holds use all of it.
    for (let i = 0; i < 4; i++) {
      const l = coord.createLoad({ ...LOAD, asset: "nUSD", carrierNetCkb: 5000 });
      await coord.dispatchAndLock(l.id, ConsigneeVault.generateDockKey().paymentHash);
    }
    const fifth = coord.createLoad({ ...LOAD, asset: "nUSD", carrierNetCkb: 5000 });
    await assert.rejects(
      () => coord.dispatchAndLock(fifth.id, ConsigneeVault.generateDockKey().paymentHash),
      (err: unknown) => {
        const e = err as { code?: string; asset?: string; shortfallCkb?: number; message?: string };
        assert.equal(e.code, "INSUFFICIENT_LIQUIDITY");
        assert.equal(e.asset, "nUSD");
        assert.equal(e.shortfallCkb, 5000);
        assert.match(e.message ?? "", /need 5000 nUSD, available 0 nUSD \(shortfall 5000 nUSD\)/);
        return true;
      }
    );
    assert.equal(coord.getSnapshot().loads.find((l) => l.id === fifth.id)!.status, "DRAFT");

    // CKB has its own channels: a CKB load still locks.
    const ckbLoad = coord.createLoad({ ...LOAD, carrierNetCkb: 100 });
    const locked = await coord.dispatchAndLock(ckbLoad.id, ConsigneeVault.generateDockKey().paymentHash);
    assert.equal(locked.status, "LOCKED");
  });

  it("refuses an asset the gateway has no channels for", async () => {
    class CkbOnly extends SandboxReplayGateway {
      override readonly supportedAssets: readonly Asset[] = ["CKB"];
    }
    const coord = await makeCoord(new CkbOnly());
    assert.throws(
      () => coord.createLoad({ ...LOAD, asset: "nUSD", carrierNetCkb: 100 }),
      (err: unknown) => (err as { code?: string }).code === "ASSET_UNAVAILABLE"
    );
    assert.equal(coord.getSnapshot().loads.length, 0);
    assert.deepEqual(coord.getSnapshot().assets, ["CKB"]);
  });

  it("hydrates loads and receipts saved before nUSD as CKB", async () => {
    const db = tempDb();
    const first = await makeCoord(new SandboxReplayGateway(), db);
    const load = first.createLoad({ ...LOAD, carrierNetCkb: 100 });
    // Strip the field the way an old row would lack it.
    const stored = { ...load } as Partial<LoadRecord>;
    delete stored.asset;
    db.saveLoad(stored as LoadRecord);
    db.saveReceipt({ id: "rcpt-old", loadId: load.id, settledAt: new Date().toISOString() } as PodReceipt);

    const second = await makeCoord(new SandboxReplayGateway(), db);
    assert.equal(second.getSnapshot().loads.find((l) => l.id === load.id)!.asset, "CKB");
    assert.equal(db.listReceipts().find((r) => r.id === "rcpt-old")!.asset, "CKB");
  });
});

describe("asset amounts", () => {
  it("converts whole units to raw integers and back at each asset's decimals", () => {
    assert.equal(toRaw("nUSD", 1500), 1_500_000_000n);
    assert.equal(toRaw("nUSD", 0.045621), 45_621n);
    assert.equal(toRaw("CKB", 21.6), 2_160_000_000n);
    assert.equal(fromRaw("nUSD", 1_500_000_000n), 1500);
    assert.equal(fromRaw("nUSD", 16_000_000n), 16);
  });

  it("computes the nUSD fee to 6 decimals and the CKB fee as before", () => {
    const usd = computeFreightEconomics(1.37, 333, "nUSD");
    assert.equal(usd.brokerFeeCkb, 0.045621);
    assert.equal(usd.shipperTotalCkb, 1.415621);
    assert.equal(computeFreightEconomics(100, 800).brokerFeeCkb, 8);
  });

  it("changes the receipt hash only for non-CKB assets, so CKB receipts keep their hash", () => {
    const base = {
      loadId: "NT-1",
      corridor: "A -> B",
      paymentHash: "0x" + "11".repeat(32),
      preimage: "0x" + "22".repeat(32),
      shipperPaidCkb: 108,
      brokerFeeCkb: 8,
      brokerFeeBps: 800,
      carrierNetCkb: 100,
      detentionTicks: 0,
      detentionTotalCkb: 0,
      settledAt: "2026-01-01T00:00:00.000Z",
    };
    const old = computePodBundleHash(base);
    assert.equal(computePodBundleHash({ ...base, asset: "CKB" }), old);
    assert.notEqual(computePodBundleHash({ ...base, asset: "nUSD" }), old);
  });
});

describe("asset validation on POST /api/loads", () => {
  async function makeApp() {
    const coord = await makeCoord();
    const app = await buildApp(coord, { maxLoadsPerHour: 1000 });
    cleanups.push(() => app.close());
    const post = (extra: object) =>
      app.inject({
        method: "POST",
        url: "/api/loads",
        payload: { ...LOAD, carrierName: "Test Carrier", carrierDot: "3910421", carrierNetCkb: 100, ...extra },
      });
    return { post };
  }

  it("defaults to CKB and rejects an unknown asset", async () => {
    const { post } = await makeApp();
    const ok = await post({});
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().load.asset, "CKB");
    const bad = await post({ asset: "EUR" });
    assert.equal(bad.statusCode, 400);
    assert.match(bad.json().error, /asset must be one of CKB, nUSD/);
  });

  it("keeps the CKB range and applies 1 to 5000 with 2 decimals to nUSD", async () => {
    const { post } = await makeApp();
    assert.equal((await post({ carrierNetCkb: 301 })).statusCode, 400);
    assert.equal((await post({ carrierNetCkb: 1500, asset: "CKB" })).statusCode, 400); // too big for CKB
    assert.equal((await post({ asset: "nUSD", carrierNetCkb: 1500 })).statusCode, 200);
    assert.equal((await post({ asset: "nUSD", carrierNetCkb: 1 })).statusCode, 200);
    assert.equal((await post({ asset: "nUSD", carrierNetCkb: 5000 })).statusCode, 200);
    for (const bad of [0.5, 5000.01, 10.123, 0, -3]) {
      const res = await post({ asset: "nUSD", carrierNetCkb: bad });
      assert.equal(res.statusCode, 400, `nUSD ${bad} should be refused`);
    }
    assert.equal(carrierNetProblem("nUSD", 12.34), null);
  });

  it("allows up to 600 nUSD per hour of detention and no more", async () => {
    const { post } = await makeApp();
    const ok = await post({ asset: "nUSD", detentionRateCkbPerHour: 600 });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().load.detentionRateCkbPerTick, 10); // 600 per hour = 10 per minute tick
    const over = await post({ asset: "nUSD", detentionRateCkbPerHour: 601 });
    assert.equal(over.statusCode, 400);
    assert.match(over.json().error, /600 nUSD/);
  });

  it("answers an unsupported asset with 409 ASSET_UNAVAILABLE", async () => {
    class CkbOnly extends SandboxReplayGateway {
      override readonly supportedAssets: readonly Asset[] = ["CKB"];
    }
    const coord = await makeCoord(new CkbOnly());
    const app = await buildApp(coord, { maxLoadsPerHour: 1000 });
    cleanups.push(() => app.close());
    const res = await app.inject({
      method: "POST",
      url: "/api/loads",
      payload: { ...LOAD, carrierName: "Test Carrier", carrierDot: "3910421", carrierNetCkb: 100, asset: "nUSD" },
    });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().code, "ASSET_UNAVAILABLE");
  });
});

describe("passport totals per asset", () => {
  it("never adds CKB and nUSD together", async () => {
    const coord = await makeCoord();
    for (const [asset, net] of [["CKB", 100], ["nUSD", 1500]] as const) {
      const load = coord.createLoad({ ...LOAD, asset, carrierNetCkb: net });
      const dock = ConsigneeVault.generateDockKey();
      await coord.dispatchAndLock(load.id, dock.paymentHash);
      await coord.checkCarrierAtDock(load.id, "DOT-3910421");
      await coord.revealPodAndSettle(load.id, dock.preimage);
    }
    const { loads, receipts } = coord.getPassportSource();
    const real = receipts.map((r) => ({ ...r, source: "REAL_PUDGE_LIVE" as const }));
    const p = buildPassport("DOT-3910421", loads, real, null);
    assert.equal(p.loadsDelivered, 2);
    assert.equal(p.totalFreightCkb, 100); // CKB only
    const usd = p.byAsset.find((a) => a.asset === "nUSD")!;
    assert.equal(usd.freight, 1500);
    assert.equal(p.byAsset.find((a) => a.asset === "CKB")!.freight, 100);
    assert.deepEqual(new Set(p.receipts.map((r) => r.asset)), new Set(["CKB", "nUSD"]));
  });
});
