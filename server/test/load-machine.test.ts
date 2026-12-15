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
import { NetoCoordinator } from "../src/engine.js";
import { SandboxReplayGateway } from "../src/fiber/gateway.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

describe("ConsigneeVault cryptographic secret isolation", () => {
  it("generates SHA256(R)==H, blocks forged preimages, and releases R only for matching H", () => {
    const vault = new ConsigneeVault();
    const { paymentHash } = vault.createSecret("NT-TEST-1");
    assert.match(paymentHash, /^0x[0-9a-f]{64}$/);
    assert.equal(vault.hasSecret("NT-TEST-1"), true);

    const forged = "0x" + "11".repeat(32);
    assert.equal(ConsigneeVault.verifyPreimage(paymentHash, forged), false);
    assert.throws(() => vault.releaseSecret("NT-TEST-1", forged), /integrity mismatch/);

    const releasedR = vault.releaseSecret("NT-TEST-1", paymentHash);
    assert.equal(ConsigneeVault.verifyPreimage(paymentHash, releasedR), true);

    vault.clear("NT-TEST-1");
    assert.equal(vault.hasSecret("NT-TEST-1"), false);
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

    // 1. Dispatch & Lock
    const locked = await coord.dispatchAndLock("NT-4091");
    assert.equal(locked.status, "LOCKED");
    assert.equal(locked.preimageRevealed, null); // R strictly hidden before dock reveal
    assert.equal(coord.hasConsigneeSecret("NT-4091"), true);

    // 2. Rogue Broker theft attempt rejected
    const attack = await coord.simulateRogueBrokerAttack("NT-4091");
    assert.equal(attack.rejected, true);
    assert.equal(attack.invoiceStillReceived, true);
    assert.equal(attack.load.brokerAttackAttempts, 1);

    // 3. Arrive at dock -> wait for free time expiry + detention ticks
    coord.arriveAtDock("NT-4091");
    await sleep(160);
    const mid = coord.getSnapshot().loads.find((l) => l.id === "NT-4091")!;
    assert.equal(mid.status, "DETENTION");
    assert.ok(mid.detentionTicksCount >= 2, `Expected >=2 ticks, got ${mid.detentionTicksCount}`);

    // 4. Receiving Dock reveals R -> atomic settlement halts detention
    const settled = await coord.revealPodAndSettle("NT-4091");
    assert.equal(settled.status, "SETTLED");
    assert.ok(settled.preimageRevealed);
    assert.equal(ConsigneeVault.verifyPreimage(settled.paymentHash!, settled.preimageRevealed!), true);
    assert.equal(coord.hasConsigneeSecret("NT-4091"), false); // Vault cleared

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

    await coord.dispatchAndLock("NT-4091");
    const cancelled = await coord.rejectDamagedLoad("NT-4091");
    assert.equal(cancelled.status, "CANCELLED");

    const snap = coord.getSnapshot();
    assert.equal(snap.channels[0].offeredTlcCkb, 0);
    assert.equal(snap.channels[0].localCkb, 400); // Full 108 CKB unlocked!
    assert.equal(snap.channels[1].offeredTlcCkb, 0);
    assert.equal(snap.channels[1].localCkb, 400);

    coord.shutdown();
  });

  it("supports non-custodial own-node POD key release without hosted settle", async () => {
    const gateway = new SandboxReplayGateway();
    await gateway.init();
    const coord = new NetoCoordinator(gateway, { db: makeTempDb() });
    await coord.init();

    const locked = await coord.dispatchAndLock("NT-4091");
    const handoff = coord.releasePodKeyForOwnNode("NT-4091");

    assert.equal(handoff.loadId, "NT-4091");
    assert.equal(handoff.paymentHash, locked.paymentHash);
    assert.equal(ConsigneeVault.verifyPreimage(handoff.paymentHash, handoff.preimage), true);
    assert.match(handoff.cliCommand, /own-carrier-settle\.mjs/);

    coord.shutdown();
  });

  it("rejects insufficient channel liquidity cleanly with exact shortfall and zero state corruption", async () => {
    const gateway = new SandboxReplayGateway();
    await gateway.init();
    const coord = new NetoCoordinator(gateway, { db: makeTempDb() });
    await coord.init();

    const oversized = coord.createLoad({
      origin: "Seattle, WA",
      destination: "Denver, CO",
      equipment: "53' Reefer",
      carrierNetCkb: 380, // 380 + 8% = 410.4 CKB > 400 CKB available
      brokerFeeBps: 800,
    });

    await assert.rejects(
      () => coord.dispatchAndLock(oversized.id),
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
