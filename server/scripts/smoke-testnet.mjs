import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NetoDatabase } from "../dist/db.js";
import { ConsigneeVault } from "../dist/domain/consignee-vault.js";
import { NetoCoordinator } from "../dist/engine.js";
import { LiveFiberGateway } from "../dist/fiber/gateway.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log("===============================================================");
  console.log("  NETO P2 LIVE PUDGE TESTNET INTEGRATION SMOKE (LiveFiberGateway)");
  console.log("===============================================================\n");

  const gateway = new LiveFiberGateway();
  await gateway.init();

  const tempDbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "neto-p2-smoke-")), "smoke.db");
  const coordinator = new NetoCoordinator(gateway, {
    db: new NetoDatabase(tempDbPath),
    freeTimeSec: 2,
    detentionTickIntervalSec: 1.5,
    maxDetentionTicks: 3,
  });
  await coordinator.init();

  // Ensure baseline liquidity via off-chain channel rebalance if prior demos shifted balances
  await coordinator.rebalanceChannels();
  const snapBefore = coordinator.getSnapshot();
  console.log(
    `[1/6] Connected to LIVE Fiber v0.10.1 nodes (${snapBefore.nodes.map((n) => n.nodeName).join(", ")})`
  );
  console.log(
    `      Before balances: SB=${snapBefore.channels[0].localCkb} | BC=${snapBefore.channels[1].localCkb} | SC=${snapBefore.channels[2].localCkb}`
  );

  // 2. Dispatch & Lock real 3-hop Hold Invoice (100 CKB Carrier + 8 CKB Broker = 108 CKB Shipper)
  console.log("\n[2/6] Dispatching Load #NT-4091 via LiveFiberGateway (3-hop Hold Invoice)...");
  // The receiving dock makes R on its own device and shares only H.
  const dockKey = ConsigneeVault.generateDockKey();
  const locked = await coordinator.dispatchAndLock("NT-4091", dockKey.paymentHash);
  const snapHeld = coordinator.getSnapshot();
  assert.equal(locked.status, "LOCKED");
  assert.equal(snapHeld.channels[0].offeredTlcCkb, 108);
  assert.equal(snapHeld.channels[1].offeredTlcCkb, 100);
  console.log(
    `      LOCKED: H=${locked.paymentHash} | SB offered=${snapHeld.channels[0].offeredTlcCkb} CKB | BC offered=${snapHeld.channels[1].offeredTlcCkb} CKB`
  );

  // 3. Simulate real Rogue Broker theft attempt against Broker + Carrier RPC
  console.log("\n[3/6] Simulating Rogue Broker Double-Brokering Theft on live fnn nodes...");
  const attack = await coordinator.simulateRogueBrokerAttack("NT-4091");
  assert.equal(attack.rejected, true);
  assert.equal(attack.invoiceStillReceived, true);
  console.log(`      BLOCKED: ${attack.brokerRpcError} | ${attack.forgedPreimageError}`);

  // 4. Arrive at dock -> wait for real concurrent keysend + custom_records detention ticks!
  console.log("\n[4/6] Carrier arriving at dock (2s free window -> live Fiber keysend detention)...");
  coordinator.arriveAtDock("NT-4091");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const cur = coordinator.getSnapshot().loads.find((l) => l.id === "NT-4091");
    if (cur.detentionTicksCount >= 3) break;
    await sleep(400);
  }
  const snapDet = coordinator.getSnapshot();
  const detLoad = snapDet.loads.find((l) => l.id === "NT-4091");
  assert.equal(detLoad.status, "DETENTION");
  assert.equal(detLoad.detentionTicksCount, 3);
  assert.equal(detLoad.detentionTotalCkb, 1.5);
  assert.equal(detLoad.ticks.every((t) => t.mode === "LIVE_TESTNET" && t.brokerFeeCkb === 0), true);
  console.log(
    `      3 REAL LIVE_TESTNET detention ticks settled (0% broker skim): ${detLoad.ticks.map((t) => `${t.paymentHash.slice(0, 10)}...(${t.elapsedMs}ms)`).join(", ")}`
  );

  // 5. Reveal POD secret R -> atomic 3-party settlement
  console.log("\n[5/6] Receiving Dock reveals R -> Atomic 3-hop settle_invoice(H, R)...");
  await coordinator.checkCarrierAtDock("NT-4091", "DOT-3910421");
  const settled = await coordinator.revealPodAndSettle("NT-4091", dockKey.preimage);
  const snapAfter = coordinator.getSnapshot();
  assert.equal(settled.status, "SETTLED");
  assert.equal(ConsigneeVault.verifyPreimage(settled.paymentHash, settled.preimageRevealed), true);

  const shipperDelta = Number(
    (snapAfter.channels[0].localCkb - snapBefore.channels[0].localCkb).toFixed(2)
  );
  const brokerNetDelta = Number(
    (
      snapAfter.channels[0].remoteCkb -
      snapBefore.channels[0].remoteCkb -
      (snapAfter.channels[1].remoteCkb - snapBefore.channels[1].remoteCkb)
    ).toFixed(2)
  );
  const carrierFreightDelta = Number(
    (snapAfter.channels[1].remoteCkb - snapBefore.channels[1].remoteCkb).toFixed(2)
  );
  const carrierDetentionDelta = Number(
    (snapAfter.channels[2].remoteCkb - snapBefore.channels[2].remoteCkb).toFixed(2)
  );

  assert.equal(shipperDelta, -108);
  assert.equal(brokerNetDelta, 8);
  assert.equal(carrierFreightDelta, 100);
  assert.equal(carrierDetentionDelta, 1.5);
  console.log(
    `      SETTLED in ${settled.settleElapsedMs}ms | Shipper ${shipperDelta} CKB | Broker +${brokerNetDelta} CKB | Carrier +${carrierFreightDelta} CKB (+${carrierDetentionDelta} CKB detention)`
  );

  // 6. Damaged load cancel test on a fresh custom load
  console.log("\n[6/6] Testing Reject Damaged Load (real cancel_invoice unlock)...");
  const cancelLoad = coordinator.createLoad({
    origin: "Dallas, TX",
    destination: "Memphis, TN",
    equipment: "53' Dry Van",
    carrierNetCkb: 10,
    brokerFeeBps: 800,
  });
  await coordinator.dispatchAndLock(cancelLoad.id, ConsigneeVault.generateDockKey().paymentHash);
  const cancelled = await coordinator.rejectDamagedLoad(cancelLoad.id);
  assert.equal(cancelled.status, "CANCELLED");
  console.log(`      CANCELLED & unlocked Shipper funds in ${cancelled.cancelElapsedMs}ms`);

  // Write verifiable evidence/pudge-run.json
  const evidencePath = path.resolve(process.cwd(), "../evidence/pudge-run.json");
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  const evidence = {
    project: "Neto",
    phase: "P2 Core Settlement Engine Live Integration Run",
    engineMode: snapAfter.engineMode,
    network: snapAfter.network,
    executedAt: new Date().toISOString(),
    nodes: snapAfter.nodes,
    channelsBefore: snapBefore.channels,
    channelsDuringHold: snapHeld.channels,
    channelsAfter: snapAfter.channels,
    settledLoad: {
      id: settled.id,
      corridor: `${settled.origin} -> ${settled.destination}`,
      paymentHash: settled.paymentHash,
      preimageRevealed: settled.preimageRevealed,
      settleElapsedMs: settled.settleElapsedMs,
      shipperDeltaCkb: shipperDelta,
      brokerNetDeltaCkb: brokerNetDelta,
      carrierFreightDeltaCkb: carrierFreightDelta,
      carrierDetentionDeltaCkb: carrierDetentionDelta,
      detentionTicks: settled.ticks,
    },
    rogueBrokerAttack: {
      rejected: attack.rejected,
      brokerRpcError: attack.brokerRpcError,
      forgedPreimageError: attack.forgedPreimageError,
      invoiceStillReceived: attack.invoiceStillReceived,
    },
    damagedLoadCancel: {
      loadId: cancelled.id,
      status: cancelled.status,
      cancelElapsedMs: cancelled.cancelElapsedMs,
    },
  };
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2), "utf8");
  coordinator.shutdown();

  console.log("\n===============================================================");
  console.log(`  P2 LIVE PUDGE INTEGRATION SMOKE PASSED!`);
  console.log(`  Evidence written to: ${evidencePath}`);
  console.log("===============================================================");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("P2 SMOKE FAILED:", err);
    process.exit(1);
  });
