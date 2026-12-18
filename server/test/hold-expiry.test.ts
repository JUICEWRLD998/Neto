import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { ccc } from "@ckb-ccc/core";
import { buildApp } from "../src/app.js";
import { SandboxCkbChain } from "../src/ckb/transfer.js";
import { holdTtlMinutes } from "../src/config.js";
import { NetoDatabase } from "../src/db.js";
import { ConsigneeVault } from "../src/domain/consignee-vault.js";
import { NetoCoordinator } from "../src/engine.js";
import { SandboxReplayGateway } from "../src/fiber/gateway.js";
import type { LoadRecord, TokenRole } from "../src/types.js";

function address(byte: string): string {
  const script = ccc.Script.from({
    codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
    hashType: "type",
    args: `0x${byte.repeat(20)}`,
  });
  return ccc.Address.fromScript(script, new ccc.ClientPublicTestnet()).toString();
}

const DEPOSIT_ADDRESS = address("aa");
const CARRIER_ADDRESS = address("bb");
const FUNDER = address("cc");
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const TTL_MS = 60_000;

const LOAD_BODY = {
  origin: "Chicago, IL",
  destination: "Atlanta, GA",
  equipment: "53' Reefer",
  shipperName: "Test Shipper",
  brokerName: "Test Broker",
  carrierName: "Test Carrier",
  carrierDot: "3910421",
  dockName: "Test Dock",
  carrierNetCkb: 100,
  brokerFeeBps: 800,
  carrierAddress: CARRIER_ADDRESS,
};

type Tokens = Record<TokenRole, string>;
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  delete process.env.NETO_DEMO_TOOLS;
  delete process.env.NETO_HOLD_TTL_MINUTES;
  while (cleanups.length) await cleanups.pop()!();
});

async function makeApp(opts: { expiryCheckMs?: number; ttlMs?: number; db?: NetoDatabase } = {}) {
  const gateway = new SandboxReplayGateway();
  await gateway.init();
  const chain = new SandboxCkbChain({ address: DEPOSIT_ADDRESS, minCkb: 102, network: "pudge-testnet" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-expiry-"));
  const clock = { t: Date.parse("2026-12-01T10:00:00Z") };
  const db = opts.db ?? new NetoDatabase(path.join(dir, "test.db"));
  const coord = new NetoCoordinator(gateway, {
    db,
    chain,
    fundingTiming: { waitMs: 60, pollMs: 10, retryDelayMs: 5 },
    holdTtlMs: opts.ttlMs ?? TTL_MS,
    expiryCheckMs: opts.expiryCheckMs ?? 0, // no timer unless a test asks: sweeps are run by hand
    now: () => clock.t,
  });
  await coord.init();
  const app = await buildApp(coord, { maxLoadsPerHour: 1000 });
  cleanups.push(async () => {
    coord.shutdown();
    await app.close();
  });

  const call = (method: "GET" | "POST", url: string, token?: string, payload?: object) =>
    app.inject({
      method,
      url,
      headers: token ? { "x-neto-token": token } : {},
      payload: method === "POST" ? (payload ?? {}) : undefined,
    });
  const stateLoad = async (id: string) => {
    const state = (await call("GET", "/api/state")).json() as { loads: LoadRecord[] };
    return state.loads.find((l) => l.id === id)!;
  };
  const createLoad = async (extra: object = {}) => {
    const res = await call("POST", "/api/loads", undefined, { ...LOAD_BODY, ...extra });
    assert.equal(res.statusCode, 200, res.body);
    const made = res.json() as { load: LoadRecord; tokens: Tokens };
    // A real carrier confirms where it gets paid from its own link before the load can lock.
    if (made.load.fundingMode === "wallet") {
      const ok = await call("POST", `/api/loads/${made.load.id}/carrier-address`, made.tokens.carrier, { address: CARRIER_ADDRESS });
      assert.equal(ok.statusCode, 200, ok.body);
      made.load = ok.json().load as LoadRecord;
    }
    return made;
  };
  const lock = async (created: { load: LoadRecord; tokens: Tokens }, n: number) => {
    const dock = ConsigneeVault.generateDockKey();
    if (created.load.fundingMode === "wallet") {
      chain.seedDeposit(hash(n), { ckb: created.load.fundingRequiredCkbExact!, funderAddress: FUNDER });
      const funded = await call("POST", `/api/loads/${created.load.id}/funding`, created.tokens.owner, { txHash: hash(n) });
      assert.equal(funded.statusCode, 200, funded.body);
    }
    await call("POST", `/api/loads/${created.load.id}/dock-hash`, created.tokens.dock, { paymentHash: dock.paymentHash });
    const locked = await call("POST", `/api/loads/${created.load.id}/dispatch`, created.tokens.owner, {});
    assert.equal(locked.statusCode, 200, locked.body);
    return { ...created, dock };
  };
  const lockedWalletLoad = async (n: number) => lock(await createLoad(), n);
  const settle = async (id: string, dock: { preimage: string }, tokens: Tokens) => {
    await call("POST", `/api/loads/${id}/carrier-check`, tokens.dock, { dot: "DOT-3910421" });
    return call("POST", `/api/loads/${id}/reveal-pod`, undefined, { preimage: dock.preimage });
  };

  return { coord, chain, gateway, clock, db, call, stateLoad, createLoad, lock, lockedWalletLoad, settle };
}

const EXPIRED_TITLE =
  "Hold expired: nobody released the key in time. The payment was cancelled and the deposit is being refunded.";

describe("Hold expiry time", () => {
  it("is empty before the lock, set to lock time plus the limit when escrow locks, and cleared when the load ends", async () => {
    const { clock, createLoad, lock, call, stateLoad, settle } = await makeApp();
    const created = await createLoad();
    assert.equal(created.load.holdExpiresAt, null);

    const locked = await lock(created, 1);
    const afterLock = await stateLoad(locked.load.id);
    assert.equal(afterLock.status, "LOCKED");
    assert.equal(afterLock.holdExpiresAt, new Date(clock.t + TTL_MS).toISOString());

    assert.equal((await settle(locked.load.id, locked.dock, locked.tokens)).statusCode, 200);
    assert.equal((await stateLoad(locked.load.id)).holdExpiresAt, null);

    const other = await lock(await createLoad(), 2);
    await call("POST", `/api/loads/${other.load.id}/reject-load`, other.tokens.dock, { reason: "x" });
    assert.equal((await stateLoad(other.load.id)).holdExpiresAt, null);
  });

  it("reads NETO_HOLD_TTL_MINUTES, defaults to 1380 and never goes below 1", () => {
    assert.equal(holdTtlMinutes(), 1380);
    process.env.NETO_HOLD_TTL_MINUTES = "90";
    assert.equal(holdTtlMinutes(), 90);
    process.env.NETO_HOLD_TTL_MINUTES = "0";
    assert.equal(holdTtlMinutes(), 1380);
    process.env.NETO_HOLD_TTL_MINUTES = "nope";
    assert.equal(holdTtlMinutes(), 1380);
    process.env.NETO_HOLD_TTL_MINUTES = "1";
    assert.equal(holdTtlMinutes(), 1);
  });
});

describe("Expiry watcher", () => {
  it("leaves a hold alone until its time has passed", async () => {
    const { coord, clock, lockedWalletLoad, stateLoad, chain } = await makeApp();
    const { load } = await lockedWalletLoad(10);
    clock.t += TTL_MS - 1;
    await coord.checkExpiredHolds();
    assert.equal((await stateLoad(load.id)).status, "LOCKED");
    assert.equal(chain.sent.length, 0);
  });

  it("cancels an expired hold, refunds the paying address and clears the expiry", async () => {
    const { coord, clock, chain, lockedWalletLoad, stateLoad } = await makeApp();
    const { load } = await lockedWalletLoad(11);
    clock.t += TTL_MS + 1;
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();

    const expired = await stateLoad(load.id);
    assert.equal(expired.status, "CANCELLED");
    assert.equal(expired.holdExpiresAt, null);
    const event = expired.events.find((e) => e.title === EXPIRED_TITLE)!;
    assert.equal(event.kind, "cancelled");
    assert.equal(event.actor, "system");
    assert.equal(expired.funding?.status, "refunded");
    assert.equal(chain.sent.length, 1);
    assert.deepEqual(
      { from: chain.sent[0].from, to: chain.sent[0].to, amountCkb: chain.sent[0].amountCkb },
      { from: "shipper", to: FUNDER, amountCkb: ccc.fixedPointToString(BigInt(load.fundingRequiredShannons!) - 100_000n) }
    );
    assert.equal(expired.funding?.refundTx, chain.sent[0].txHash);
  });

  it("expires a load that is already at the dock, and the key no longer settles it", async () => {
    const { coord, clock, call, lockedWalletLoad, stateLoad, settle } = await makeApp();
    const { load, tokens, dock } = await lockedWalletLoad(12);
    assert.equal((await call("POST", `/api/loads/${load.id}/arrive-dock`, tokens.dock, {})).statusCode, 200);
    clock.t += TTL_MS + 1;
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(load.id)).status, "CANCELLED");
    assert.notEqual((await settle(load.id, dock, tokens)).statusCode, 200);
    assert.equal((await stateLoad(load.id)).status, "CANCELLED");
  });

  it("does not touch settled or draft loads", async () => {
    const { coord, clock, chain, createLoad, lockedWalletLoad, settle, stateLoad } = await makeApp();
    const done = await lockedWalletLoad(13);
    assert.equal((await settle(done.load.id, done.dock, done.tokens)).statusCode, 200);
    await coord.whenFundingIdle();
    const draft = await createLoad();
    const sentBefore = chain.sent.length;

    clock.t += 10 * TTL_MS;
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();

    assert.equal((await stateLoad(done.load.id)).status, "SETTLED");
    assert.equal((await stateLoad(done.load.id)).funding?.status, "paid_out");
    assert.equal((await stateLoad(draft.load.id)).status, "DRAFT");
    assert.equal(chain.sent.length, sentBefore);
  });

  it("runs once per load, even when sweeps overlap or repeat", async () => {
    const { coord, clock, chain, lockedWalletLoad, stateLoad } = await makeApp();
    const { load } = await lockedWalletLoad(14);
    clock.t += TTL_MS + 1;
    await Promise.all([coord.checkExpiredHolds(), coord.checkExpiredHolds(), coord.checkExpiredHolds()]);
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();

    const expired = await stateLoad(load.id);
    assert.equal(expired.events.filter((e) => e.title === EXPIRED_TITLE).length, 1);
    assert.equal(chain.sent.length, 1);
  });

  it("keeps going when one load cannot be cancelled, and reports that failure once", async () => {
    const { coord, clock, gateway, chain, lockedWalletLoad, stateLoad } = await makeApp();
    const stuck = await lockedWalletLoad(15);
    const fine = await lockedWalletLoad(16);
    const realCancel = gateway.cancelHoldInvoice.bind(gateway);
    gateway.cancelHoldInvoice = async (paymentHash: string) => {
      if (paymentHash === stuck.dock.paymentHash) throw new Error("fnn node unreachable");
      return realCancel(paymentHash);
    };

    clock.t += TTL_MS + 1;
    await coord.checkExpiredHolds();
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();

    const stuckNow = await stateLoad(stuck.load.id);
    assert.equal(stuckNow.status, "LOCKED");
    assert.equal(stuckNow.events.filter((e) => e.title === "Hold expired but could not be cancelled yet").length, 1);
    assert.equal((await stateLoad(fine.load.id)).status, "CANCELLED");
    assert.equal(chain.sent.length, 1);

    // The node comes back: the next sweep finishes the job.
    gateway.cancelHoldInvoice = realCancel;
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(stuck.load.id)).status, "CANCELLED");
    assert.equal(chain.sent.length, 2);
  });

  it("cancels a pool load without a refund and without talking about a deposit", async () => {
    process.env.NETO_DEMO_TOOLS = "1";
    const { coord, clock, chain, createLoad, lock, stateLoad } = await makeApp();
    const { load } = await lock(await createLoad({ fundingMode: "pool" }), 17);
    clock.t += TTL_MS + 1;
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();
    const expired = await stateLoad(load.id);
    assert.equal(expired.status, "CANCELLED");
    assert.equal(chain.sent.length, 0);
    assert.ok(expired.events.some((e) => e.title === "Hold expired: nobody released the key in time. The payment was cancelled."));
  });

  it("sweeps on its own timer until shutdown stops it", async () => {
    const { coord, clock, lockedWalletLoad, stateLoad } = await makeApp({ expiryCheckMs: 15 });
    const { load } = await lockedWalletLoad(18);
    clock.t += TTL_MS + 1;
    for (let i = 0; i < 40 && (await stateLoad(load.id)).status !== "CANCELLED"; i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal((await stateLoad(load.id)).status, "CANCELLED");
    await coord.whenFundingIdle();

    // After shutdown a second expired hold stays as it is.
    const second = await lockedWalletLoad(19);
    coord.shutdown();
    clock.t += 2 * TTL_MS;
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await stateLoad(second.load.id)).status, "LOCKED");
  });

  it("stores holdExpiresAt with the load", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-expiry-db-"));
    const dbPath = path.join(dir, "shared.db");
    const first = await makeApp({ db: new NetoDatabase(dbPath) });
    const { load } = await first.lockedWalletLoad(20);
    const before = (await first.stateLoad(load.id)).holdExpiresAt;
    assert.ok(before);
    // The sandbox gateway forgets holds on restart, so check what the database itself keeps.
    const saved = new NetoDatabase(dbPath).listLoads().find((l) => l.id === load.id)!;
    assert.equal(saved.holdExpiresAt, before);
  });
});

describe("Loads saved before the exact-amount rule", () => {
  it("derives the amount at read time: a funded load keeps what was verified, an unfunded one gets a fixed amount", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-legacy-"));
    const dbPath = path.join(dir, "legacy.db");
    const first = await makeApp({ db: new NetoDatabase(dbPath) });
    const unfunded = await first.createLoad();
    const funded = await first.createLoad();

    // Rewrite both as they were stored before wave 3: no exact amount, no expiry field.
    const old = new NetoDatabase(dbPath);
    for (const l of old.listLoads()) {
      const { fundingRequiredShannons: _s, fundingRequiredCkbExact: _e, holdExpiresAt: _h, ...rest } = l;
      old.saveLoad(rest as unknown as LoadRecord);
    }
    old.insertFunding({ loadId: funded.load.id, txHash: hash(30), funderAddress: FUNDER, amountCkb: "109.5" });

    const second = await makeApp({ db: new NetoDatabase(dbPath) });
    const a = await second.stateLoad(unfunded.load.id);
    assert.match(a.fundingRequiredCkbExact!, /^109\.\d{8}$/);
    assert.equal(a.holdExpiresAt, null);
    const b = await second.stateLoad(funded.load.id);
    assert.equal(b.fundingRequiredShannons, "10950000000");
    assert.equal(b.fundingRequiredCkbExact, "109.50000000");

    // Stored, so it is the same after another restart.
    const third = await makeApp({ db: new NetoDatabase(dbPath) });
    assert.equal((await third.stateLoad(unfunded.load.id)).fundingRequiredShannons, a.fundingRequiredShannons);
  });
});
