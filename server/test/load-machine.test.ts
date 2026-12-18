import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { NetoDatabase } from "../src/db.js";
import { ConsigneeVault } from "../src/domain/consignee-vault.js";
import { DetentionMeter } from "../src/domain/detention-meter.js";
import {
  assertCanTransition,
  assertZeroBrokerCustody,
  canTransition,
  computeFreightEconomics,
} from "../src/domain/load-machine.js";
import { NetoCoordinator, normalizeDot, payeeDot } from "../src/engine.js";
import { SandboxReplayGateway } from "../src/fiber/gateway.js";

// Keep unit tests off the network: no live FMCSA open-data lookups.
process.env.FMCSA_SOCRATA = "off";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PARTIES = {
  shipperName: "Test Shipper",
  brokerName: "Test Broker",
  carrierName: "Test Carrier (DOT-3910421)",
  dockName: "Test Dock",
};
const TEST_LOAD = {
  ...PARTIES,
  origin: "Chicago, IL",
  destination: "Atlanta, GA",
  equipment: "53' Reefer",
  carrierNetCkb: 100,
  brokerFeeBps: 800,
};

function makeTempDb(): NetoDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-test-"));
  return new NetoDatabase(path.join(dir, "test.db"));
}

describe("LoadMachine state transitions & invariants", () => {
  it("allows canonical freight settlement paths and rejects illegal jumps", () => {
    assert.equal(canTransition("DRAFT", "LOCKED"), true);
    assert.equal(canTransition("LOCKED", "AT_DOCK"), true);
    assert.equal(canTransition("AT_DOCK", "DETENTION"), true);
    assert.equal(canTransition("DETENTION", "SETTLED"), true);
    assert.equal(canTransition("LOCKED", "CANCELLED"), true);

    assert.equal(canTransition("DRAFT", "SETTLED"), false);
    assert.equal(canTransition("SETTLED", "CANCELLED"), false);
    assert.equal(canTransition("CANCELLED", "SETTLED"), false);
    assert.throws(() => assertCanTransition("DRAFT", "DETENTION", "bad"), /Invalid load transition/);
  });

  it("computes exact 8.0% broker routing fee and 0% custody invariants", () => {
    const econ = computeFreightEconomics(100, 800);
    assert.equal(econ.brokerFeePpm, 80000);
    assert.equal(econ.brokerFeeCkb, 8);
    assert.equal(econ.shipperTotalCkb, 108);
    assert.equal(econ.brokerCustodyCkb, 0);
    assert.equal(econ.detentionBrokerSkimBps, 0);

    assert.doesNotThrow(() =>
      assertZeroBrokerCustody({
        shipperOfferedTlcCkb: 108,
        brokerOfferedTlcCkb: 100,
        carrierNetCkb: 100,
        brokerFeeCkb: 8,
      })
    );

    assert.throws(
      () =>
        assertZeroBrokerCustody({
          shipperOfferedTlcCkb: 108,
          brokerOfferedTlcCkb: 92, // Broker trying to skim extra 8 CKB!
          carrierNetCkb: 100,
          brokerFeeCkb: 8,
        }),
      /Custody invariant violated/
    );
  });
});

describe("Dock release key checks", () => {
  it("accepts only the R that hashes to the dock's published H", () => {
    const { preimage, paymentHash } = ConsigneeVault.generateDockKey();
    assert.match(paymentHash, /^0x[0-9a-f]{64}$/);
    assert.equal(ConsigneeVault.verifyPreimage(paymentHash, preimage), true);

    const forged = "0x" + "11".repeat(32);
    assert.equal(ConsigneeVault.verifyPreimage(paymentHash, forged), false);
    assert.throws(() => ConsigneeVault.assertRelease("NT-T", paymentHash, forged), /does not match/);
    assert.throws(() => ConsigneeVault.assertRelease("NT-T", paymentHash, "0x1234"), /32 bytes/);
    assert.throws(() => ConsigneeVault.assertRelease("NT-T", null, preimage), /no locked payment hash/);
    assert.equal(ConsigneeVault.assertRelease("NT-T", paymentHash, preimage), preimage);
  });

  it("reads the payee USDOT number and normalizes what the dock types", () => {
    assert.equal(payeeDot("Kofi Haulage LLC (DOT-3910421)"), "DOT-3910421");
    assert.equal(payeeDot("No number here"), null);
    assert.equal(normalizeDot("usdot 3910421"), "DOT-3910421");
    assert.equal(normalizeDot("12"), null);
  });
});

describe("DetentionMeter cap & stop guarantees", () => {
  it("counts down free time, caps ticks deterministically, and halts cleanly on stop()", async () => {
    const meter = new DetentionMeter();
    const ticks: number[] = [];
    let capFired = false;

    meter.start(
      "NT-METER-1",
      { freeTimeSec: 2, tickIntervalMs: 30, maxTicks: 3, countdownStepMs: 25 },
      {
        onCountdownTick: () => {},
        onFreeTimeExpired: () => {},
        onDetentionTick: async (n) => {
          ticks.push(n);
        },
        onCapReached: () => {
          capFired = true;
        },
        onError: (e) => {
          throw e;
        },
      }
    );

    await sleep(260);
    assert.deepEqual(ticks, [1, 2, 3]);
    assert.equal(capFired, true);
    assert.equal(meter.isRunning("NT-METER-1"), false);
  });
});

describe("NetoCoordinator end-to-end settlement & cancellation flows", () => {
  it("runs Dispatch -> Rogue Broker Rejected -> Detention -> POD Settle with exact balances", async () => {
    const gateway = new SandboxReplayGateway();
    await gateway.init();
    const coord = new NetoCoordinator(gateway, {
      db: makeTempDb(),
      freeTimeSec: 1,
      detentionTickIntervalSec: 0.04,
      maxDetentionTicks: 3,
      countdownStepMs: 30,
    });
    await coord.init();
    const L = coord.createLoad(TEST_LOAD).id;

    // 1. Dock makes its key on its own device; Neto gets only H
    const dock = ConsigneeVault.generateDockKey();
    const locked = await coord.dispatchAndLock(L, dock.paymentHash);
    assert.equal(locked.status, "LOCKED");
    assert.equal(locked.paymentHash, dock.paymentHash);
    assert.equal(locked.preimageRevealed, null);
    assert.ok(
      !JSON.stringify(coord.getSnapshot()).includes(dock.preimage.slice(2)),
      "R must not appear in server state before release"
    );

    // 2. Rogue Broker theft attempt rejected
    const attack = await coord.simulateRogueBrokerAttack(L);
    assert.equal(attack.rejected, true);
    assert.equal(attack.invoiceStillReceived, true);
    assert.equal(attack.load.brokerAttackAttempts, 1);

    // 3. Arrive at dock -> wait for free time expiry + detention ticks
    coord.arriveAtDock(L);
    await sleep(300);
    const mid = coord.getSnapshot().loads.find((l) => l.id === L)!;
    assert.equal(mid.status, "DETENTION");
    assert.ok(mid.detentionTicksCount >= 2, `Expected >=2 ticks, got ${mid.detentionTicksCount}`);

    // 4. A wrong key is refused and changes nothing
    await assert.rejects(
      () => coord.revealPodAndSettle(L, "0x" + "22".repeat(32)),
      /does not match/
    );
    assert.equal(coord.getSnapshot().loads.find((l) => l.id === L)!.status, "DETENTION");

    // 5. The real R is still refused until the dock has checked the carrier at the door
    await assert.rejects(
      () => coord.revealPodAndSettle(L, dock.preimage),
      /Check the carrier at the door/
    );
    assert.equal((await coord.checkCarrierAtDock(L, "DOT-3910421")).carrierCheck?.match, true);

    // 6. Dock releases the real R -> atomic settlement halts detention
    const settled = await coord.revealPodAndSettle(L, dock.preimage);
    assert.equal(settled.status, "SETTLED");
    assert.equal(settled.preimageRevealed, dock.preimage);
    assert.equal(settled.settledVia, "hosted-node");

    const snap = coord.getSnapshot();
    assert.equal(snap.channels[0].offeredTlcCkb, 0);
    assert.equal(snap.channels[0].remoteCkb, 108); // Shipper -> Broker settled 108
    assert.equal(snap.channels[1].offeredTlcCkb, 0);
    assert.equal(snap.channels[1].remoteCkb, 100); // Broker -> Carrier settled 100 (Broker net +8!)

    coord.shutdown();
  });

  it("unlocks Shipper liquidity cleanly on Reject Damaged Load (cancel_invoice)", async () => {
    const gateway = new SandboxReplayGateway();
    await gateway.init();
    const coord = new NetoCoordinator(gateway, { db: makeTempDb() });
    await coord.init();
    const L = coord.createLoad(TEST_LOAD).id;

    await coord.dispatchAndLock(L, ConsigneeVault.generateDockKey().paymentHash);
    const cancelled = await coord.rejectDamagedLoad(L);
    assert.equal(cancelled.status, "CANCELLED");

    const snap = coord.getSnapshot();
    assert.equal(snap.channels[0].offeredTlcCkb, 0);
    assert.equal(snap.channels[0].localCkb, 400); // Full 108 CKB unlocked!
    assert.equal(snap.channels[1].offeredTlcCkb, 0);
    assert.equal(snap.channels[1].localCkb, 400);

    coord.shutdown();
  });

  it("refuses to dispatch without the dock's payment hash", async () => {
    const gateway = new SandboxReplayGateway();
    await gateway.init();
    const coord = new NetoCoordinator(gateway, { db: makeTempDb() });
    await coord.init();
    const L = coord.createLoad(TEST_LOAD).id;

    await assert.rejects(
      () => coord.dispatchAndLock(L, undefined),
      (err: unknown) => (err as { code?: string }).code === "DOCK_HASH_MISSING"
    );
    await assert.rejects(() => coord.dispatchAndLock(L, "0xabc"), /paymentHash must be H/);
    assert.equal(coord.getSnapshot().loads.find((l) => l.id === L)!.status, "DRAFT");
    coord.shutdown();
  });

  it("records a carrier's own-node settlement after checking R", async () => {
    const gateway = new SandboxReplayGateway();
    await gateway.init();
    const coord = new NetoCoordinator(gateway, { db: makeTempDb() });
    await coord.init();
    const L = coord.createLoad(TEST_LOAD).id;

    const dock = ConsigneeVault.generateDockKey();
    await coord.dispatchAndLock(L, dock.paymentHash);
    await assert.rejects(
      () => coord.confirmOwnNodeSettlement(L, "0x" + "33".repeat(32)),
      /does not match/
    );
    const settled = await coord.confirmOwnNodeSettlement(L, dock.preimage);
    assert.equal(settled.status, "SETTLED");
    assert.equal(settled.settledVia, "own-node");
    coord.shutdown();
  });

  it("keeps the payment locked when the carrier at the door is not the payee", async () => {
    const gateway = new SandboxReplayGateway();
    await gateway.init();
    const coord = new NetoCoordinator(gateway, { db: makeTempDb() });
    await coord.init();
    const L = coord.createLoad(TEST_LOAD).id;

    const dock = ConsigneeVault.generateDockKey();
    await coord.dispatchAndLock(L, dock.paymentHash);

    const mismatch = await coord.checkCarrierAtDock(L, "DOT-7777777");
    assert.equal(mismatch.carrierCheck?.match, false);
    await assert.rejects(() => coord.revealPodAndSettle(L, dock.preimage), /carrier check failed/);
    assert.equal(coord.getSnapshot().loads.find((l) => l.id === L)!.status, "LOCKED");

    const ok = await coord.checkCarrierAtDock(L, "3910421");
    assert.equal(ok.carrierCheck?.match, true);
    const settled = await coord.revealPodAndSettle(L, dock.preimage);
    assert.equal(settled.status, "SETTLED");
    coord.shutdown();
  });

  it("rejects insufficient channel liquidity cleanly with exact shortfall and zero state corruption", async () => {
    const gateway = new SandboxReplayGateway();
    await gateway.init();
    const coord = new NetoCoordinator(gateway, { db: makeTempDb() });
    await coord.init();
    const L = coord.createLoad(TEST_LOAD).id;

    const oversized = coord.createLoad({
      ...PARTIES,
      origin: "Seattle, WA",
      destination: "Denver, CO",
      equipment: "53' Reefer",
      carrierNetCkb: 380, // 380 + 8% = 410.4 CKB > 400 CKB available
      brokerFeeBps: 800,
    });

    await assert.rejects(
      () => coord.dispatchAndLock(oversized.id, ConsigneeVault.generateDockKey().paymentHash),
      (err: unknown) => {
        const e = err as { code?: string; shortfallCkb?: number };
        assert.equal(e.code, "INSUFFICIENT_LIQUIDITY");
        assert.equal(e.shortfallCkb, 10.4);
        return true;
      }
    );

    const snap = coord.getSnapshot();
    const stillDraft = snap.loads.find((l) => l.id === oversized.id);
    assert.equal(stillDraft?.status, "DRAFT");
    assert.equal(snap.channels[0].offeredTlcCkb, 0);

    coord.shutdown();
  });
});
