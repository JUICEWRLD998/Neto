import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SimulatedCkbPodCellMinter, type PodCellMinter } from "../src/ckb/pod-cell.js";
import { NetoDatabase } from "../src/db.js";
import { ConsigneeVault } from "../src/domain/consignee-vault.js";
import { NetoCoordinator } from "../src/engine.js";
import { SandboxReplayGateway } from "../src/fiber/gateway.js";

process.env.FMCSA_SOCRATA = "off";

const LOAD = {
  shipperName: "Test Shipper",
  brokerName: "Test Broker",
  carrierName: "Test Carrier (DOT-3910421)",
  dockName: "Test Dock",
  origin: "Laredo, TX",
  destination: "Memphis, TN",
  equipment: "53' Reefer",
  brokerFeeBps: 800,
};

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

/** A live-looking minter whose CKB node fails the first `failures` calls, like a short RPC outage. */
class FlakyMinter implements PodCellMinter {
  readonly isLive = true;
  calls = 0;
  private inner = new SimulatedCkbPodCellMinter();
  constructor(private failures: number) {}
  async mintPodReceiptCell(...args: Parameters<PodCellMinter["mintPodReceiptCell"]>) {
    this.calls += 1;
    if (this.calls <= this.failures) throw new Error("fetch failed");
    return this.inner.mintPodReceiptCell(...args);
  }
  async waitForCommit() {
    return null;
  }
}

async function settleWith(minter: FlakyMinter) {
  const gateway = new SandboxReplayGateway();
  await gateway.init();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-receipt-retry-"));
  const coord = new NetoCoordinator(gateway, {
    db: new NetoDatabase(path.join(dir, "test.db")),
    podCellMinter: minter,
    mintRetryDelayMs: 1,
    receiptRetryDelaysMs: [20, 20, 20],
  });
  await coord.init();
  cleanups.push(() => coord.shutdown());
  const load = coord.createLoad({ ...LOAD, asset: "nUSD", carrierNetCkb: 1800 });
  const dock = ConsigneeVault.generateDockKey();
  await coord.dispatchAndLock(load.id, dock.paymentHash);
  await coord.checkCarrierAtDock(load.id, "DOT-3910421");
  const settled = await coord.revealPodAndSettle(load.id, dock.preimage);
  return { coord, id: load.id, settled };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("receipt cell after a CKB RPC outage", () => {
  it("settles at once, says the receipt is delayed, then writes it in the background", async () => {
    const minter = new FlakyMinter(4);
    const { coord, id, settled } = await settleWith(minter);
    assert.equal(settled.status, "SETTLED");
    assert.equal(settled.ckbReceiptTxHash, null);
    const titles = settled.events.map((e) => e.title);
    assert.ok(titles.some((t) => t.startsWith("POD Verified")), "the settlement event is on the timeline");
    assert.ok(titles.includes("CKB receipt delayed"));

    await sleep(200);
    const after = coord.getSnapshot().loads.find((l) => l.id === id)!;
    assert.ok(after.ckbReceiptTxHash, "the background retry wrote the receipt");
    assert.equal(minter.calls, 5);
    assert.equal(coord.getSnapshot().receipts.filter((r) => r.loadId === id).length, 1);
  });

  it("gives up after the background tries and says no receipt exists", async () => {
    const minter = new FlakyMinter(100);
    const { coord, id } = await settleWith(minter);
    await sleep(300);
    const after = coord.getSnapshot().loads.find((l) => l.id === id)!;
    assert.equal(after.status, "SETTLED");
    assert.equal(after.ckbReceiptTxHash, null);
    assert.equal(minter.calls, 6);
    assert.ok(after.events.some((e) => e.title === "CKB receipt not written"));
    assert.equal(coord.getSnapshot().receipts.filter((r) => r.loadId === id).length, 0);
  });
});
