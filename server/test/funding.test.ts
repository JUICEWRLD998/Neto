import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { ccc } from "@ckb-ccc/core";
import { buildApp } from "../src/app.js";
import { SandboxCkbChain } from "../src/ckb/transfer.js";
import { NetoDatabase } from "../src/db.js";
import { ConsigneeVault } from "../src/domain/consignee-vault.js";
import { NetoCoordinator } from "../src/engine.js";
import { SandboxReplayGateway } from "../src/fiber/gateway.js";
import type { LoadRecord, TokenRole } from "../src/types.js";

/** A syntactically valid testnet address; the byte picks which one. */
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

// 100 CKB carrier net + 8% broker fee = 108 total, so the shipper must deposit 109.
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
  while (cleanups.length) await cleanups.pop()!();
});

async function makeApp(
  opts: { deposit?: boolean; db?: NetoDatabase; withDetention?: boolean; reviewMs?: number; clock?: { t: number } } = {}
) {
  const gateway = new SandboxReplayGateway();
  await gateway.init();
  const chain = new SandboxCkbChain(
    opts.deposit === false ? null : { address: DEPOSIT_ADDRESS, minCkb: 102, network: "pudge-testnet" }
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-funding-"));
  const coord = new NetoCoordinator(gateway, {
    db: opts.db ?? new NetoDatabase(path.join(dir, "test.db")),
    chain,
    fundingTiming: { waitMs: 60, pollMs: 10, retryDelayMs: 5 },
    // Most tests expect a rejection to refund at once. The review tests ask for a window.
    disputeWindowMs: opts.reviewMs ?? 0,
    ...(opts.clock ? { now: () => opts.clock!.t, expiryCheckMs: 0 } : {}),
    ...(opts.withDetention
      ? { freeTimeSec: 0.05, detentionTickIntervalSec: 0.03, maxDetentionTicks: 3, countdownStepMs: 20 }
      : {}),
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

  const stateLoad = async (id: string) => {
    const state = (await call("GET", "/api/state")).json() as { loads: LoadRecord[] };
    return state.loads.find((l) => l.id === id)!;
  };

  /** Seeds a committed deposit and posts it. Without `ckb` it pays the load's exact amount. */
  const fund = async (loadId: string, token: string, txHash: string, ckb?: string, funderAddress: string | null = FUNDER) => {
    chain.seedDeposit(txHash, { ckb: ckb ?? (await stateLoad(loadId)).fundingRequiredCkbExact!, funderAddress });
    return call("POST", `/api/loads/${loadId}/funding`, token, { txHash });
  };

  /** A funded, locked load ready for the dock. */
  const lockedWalletLoad = async (txHash: string, ckb?: string) => {
    const created = await createLoad();
    const dock = ConsigneeVault.generateDockKey();
    assert.equal((await fund(created.load.id, created.tokens.owner, txHash, ckb)).statusCode, 200);
    await call("POST", `/api/loads/${created.load.id}/dock-hash`, created.tokens.dock, { paymentHash: dock.paymentHash });
    const locked = await call("POST", `/api/loads/${created.load.id}/dispatch`, created.tokens.owner, {});
    assert.equal(locked.statusCode, 200, locked.body);
    return { ...created, dock };
  };

  const settle = async (id: string, dock: { preimage: string }, tokens: Tokens) => {
    await call("POST", `/api/loads/${id}/carrier-check`, tokens.dock, { dot: "DOT-3910421" });
    return call("POST", `/api/loads/${id}/reveal-pod`, undefined, { preimage: dock.preimage });
  };

  return { app, coord, chain, call, createLoad, stateLoad, fund, lockedWalletLoad, settle, db: coord["db"] as NetoDatabase };
}

describe("Funding mode and deposit address", () => {
  it("makes a wallet load by default and exposes the deposit address and the amount to send", async () => {
    const { call, createLoad } = await makeApp();
    const { load } = await createLoad();
    assert.equal(load.fundingMode, "wallet");
    assert.equal(load.fundingRequiredCkb, 109); // 108 rounded up, plus the 1 CKB buffer
    assert.equal(load.funding, null);
    assert.equal(load.holdExpiresAt, null);
    // The exact amount is the 109 CKB plus a random 1 to 9,999,999 shannons, written with 8 decimals.
    const shannons = BigInt(load.fundingRequiredShannons!);
    assert.ok(shannons >= 109_00000001n && shannons <= 109_09999999n, load.fundingRequiredShannons!);
    assert.match(load.fundingRequiredCkbExact!, /^109\.\d{8}$/);
    assert.equal(load.fundingRequiredCkbExact, `109.${String(shannons - 109_00000000n).padStart(8, "0")}`);
    const expected = { address: DEPOSIT_ADDRESS, minCkb: 102, network: "pudge-testnet" };
    assert.deepEqual((await call("GET", "/api/health")).json().deposit, expected);
    assert.deepEqual(((await call("GET", "/api/state")).json() as { deposit: unknown }).deposit, expected);
  });

  it("rounds the amount to send up to a whole CKB before adding the buffer", async () => {
    const { createLoad } = await makeApp();
    const { load } = await createLoad({ carrierNetCkb: 101.5, brokerFeeBps: 750 }); // fee 7.6125, total 109.1125
    assert.equal(load.fundingRequiredCkb, 111);
    assert.match(load.fundingRequiredCkbExact!, /^111\.\d{8}$/);
  });

  it("gives every wallet load its own amount, and none for a pool load", async () => {
    const { createLoad, call } = await makeApp();
    const amounts = new Set<string>();
    for (let i = 0; i < 12; i++) amounts.add((await createLoad()).load.fundingRequiredShannons!);
    assert.equal(amounts.size, 12);
    process.env.NETO_DEMO_TOOLS = "1";
    const pool = (await call("POST", "/api/loads", undefined, { ...LOAD_BODY, fundingMode: "pool" })).json().load;
    assert.equal(pool.fundingRequiredShannons, null);
    assert.equal(pool.fundingRequiredCkbExact, null);
  });

  it("checks the carrier address when one is given and needs at least 100 CKB of carrier pay", async () => {
    const { call } = await makeApp();
    const post = (extra: object) => call("POST", "/api/loads", undefined, { ...LOAD_BODY, ...extra });

    // The address is optional at creation: the carrier confirms it from its own link before the lock.
    assert.equal((await post({ carrierAddress: undefined })).statusCode, 200);
    assert.equal((await post({ carrierAddress: "not-an-address" })).statusCode, 400);
    assert.equal((await post({ carrierAddress: "ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvyrcmcyt44p05rkuz5t7gmng3dmwj2gmgvj3trd" })).statusCode, 400);

    const small = await post({ carrierNetCkb: 99.99 });
    assert.equal(small.statusCode, 400);
    assert.equal(small.json().code, "CARRIER_NET_TOO_SMALL");
    assert.equal((await post({ carrierNetCkb: 100 })).statusCode, 200);
  });

  it("keeps nUSD on the pool and refuses wallet funding for it", async () => {
    const { call } = await makeApp();
    const ok = await call("POST", "/api/loads", undefined, { ...LOAD_BODY, asset: "nUSD", carrierNetCkb: 200, carrierAddress: undefined });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().load.fundingMode, "pool");
    assert.equal(ok.json().load.fundingRequiredCkb, null);
    const wallet = await call("POST", "/api/loads", undefined, { ...LOAD_BODY, asset: "nUSD", fundingMode: "wallet" });
    assert.equal(wallet.statusCode, 400);
    assert.equal(wallet.json().code, "WALLET_FUNDING_CKB_ONLY");
  });

  it("allows pool for a CKB load only with test tools on", async () => {
    const { call } = await makeApp();
    const refused = await call("POST", "/api/loads", undefined, { ...LOAD_BODY, fundingMode: "pool" });
    assert.equal(refused.statusCode, 400);
    assert.equal(refused.json().code, "POOL_FUNDING_DISABLED");
    process.env.NETO_DEMO_TOOLS = "1";
    const ok = await call("POST", "/api/loads", undefined, { ...LOAD_BODY, fundingMode: "pool" });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().load.fundingMode, "pool");
    assert.equal((await call("POST", "/api/loads", undefined, { ...LOAD_BODY, fundingMode: "bogus" })).statusCode, 400);
  });

  it("falls back to pool when the server has no deposit wallet, and says wallet is unavailable", async () => {
    const { call } = await makeApp({ deposit: false });
    assert.equal((await call("GET", "/api/health")).json().deposit, null);
    const res = await call("POST", "/api/loads", undefined, { ...LOAD_BODY, carrierAddress: undefined });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().load.fundingMode, "pool");
    const wallet = await call("POST", "/api/loads", undefined, { ...LOAD_BODY, fundingMode: "wallet" });
    assert.equal(wallet.statusCode, 409);
    assert.equal(wallet.json().code, "FUNDING_UNAVAILABLE");
  });

  it("refuses dispatchImmediately for a wallet load and creates no draft", async () => {
    const { call } = await makeApp();
    const res = await call("POST", "/api/loads", undefined, {
      ...LOAD_BODY,
      dispatchImmediately: true,
      paymentHash: ConsigneeVault.generateDockKey().paymentHash,
    });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().code, "FUNDING_REQUIRED");
    assert.equal(((await call("GET", "/api/state")).json() as { loads: unknown[] }).loads.length, 0);
  });
});

describe("Verifying a deposit", () => {
  it("accepts a committed deposit, stores the funder and writes the timeline event", async () => {
    const { call, createLoad, fund, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    const exact = load.fundingRequiredCkbExact!;
    const res = await fund(load.id, tokens.owner, hash(1));
    assert.equal(res.statusCode, 200, res.body);
    const funding = res.json().load.funding;
    assert.equal(funding.status, "verified");
    assert.equal(funding.txHash, hash(1));
    assert.equal(funding.funderAddress, FUNDER);
    assert.equal(funding.amountCkb, Number(exact));
    assert.equal(funding.payoutTx, null);
    assert.equal(funding.explorerTxUrl, `https://pudge.explorer.nervos.org/transaction/${hash(1)}`);

    const event = (await stateLoad(load.id)).events.find((e) => e.title.startsWith("Deposit received"))!;
    assert.equal(event.actor, "shipper");
    assert.equal(event.title, `Deposit received: ${exact.replace(/0+$/, "")} CKB from ${FUNDER.slice(0, 14)}...`);
    assert.equal(((await call("GET", "/api/state")).json() as { loads: LoadRecord[] }).loads[0].funding?.status, "verified");
  });

  it("accepts only the exact amount, compared in shannons: smaller, larger and round amounts are refused", async () => {
    const { createLoad, fund, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    const exact = BigInt(load.fundingRequiredShannons!);
    const text = (n: bigint) => `${n / 100_000_000n}.${String(n % 100_000_000n).padStart(8, "0")}`;
    for (const ckb of ["108", "109", "109.5", "200", text(exact - 1n), text(exact + 1n), text(exact + 100_000_000n)]) {
      const res = await fund(load.id, tokens.owner, hash(2), ckb);
      assert.equal(res.statusCode, 400, ckb);
      assert.equal(res.json().code, "DEPOSIT_AMOUNT_MISMATCH", ckb);
      assert.equal(
        res.json().error,
        `Send exactly ${load.fundingRequiredCkbExact} CKB. This amount belongs to this load only.`
      );
    }
    assert.equal((await stateLoad(load.id)).funding, null);
    assert.equal((await fund(load.id, tokens.owner, hash(2))).statusCode, 200);
  });

  it("checks single outputs: one matching output among others passes, outputs that only add up do not", async () => {
    const { call, chain, createLoad } = await makeApp();
    const a = await createLoad();
    const b = await createLoad();
    const exactA = BigInt(a.load.fundingRequiredShannons!);
    const exactB = BigInt(b.load.fundingRequiredShannons!);

    chain.seedDeposit(hash(60), { depositOutputs: [exactB - 7n, 7n], funderAddress: FUNDER });
    const split = await call("POST", `/api/loads/${b.load.id}/funding`, b.tokens.owner, { txHash: hash(60) });
    assert.equal(split.statusCode, 400);
    assert.equal(split.json().code, "DEPOSIT_AMOUNT_MISMATCH");

    chain.seedDeposit(hash(61), { depositOutputs: [5_000_000_000n, exactA], funderAddress: FUNDER });
    assert.equal((await call("POST", `/api/loads/${a.load.id}/funding`, a.tokens.owner, { txHash: hash(61) })).statusCode, 200);
  });

  it("will not let a deposit made for one load fund another, even before it is used", async () => {
    const { call, chain, createLoad } = await makeApp();
    const mine = await createLoad();
    const attacker = await createLoad();
    // The public deposit of the first load, replayed by someone else's draft.
    chain.seedDeposit(hash(62), { ckb: mine.load.fundingRequiredCkbExact!, funderAddress: FUNDER });
    const stolen = await call("POST", `/api/loads/${attacker.load.id}/funding`, attacker.tokens.owner, { txHash: hash(62) });
    assert.equal(stolen.statusCode, 400);
    assert.equal(stolen.json().code, "DEPOSIT_AMOUNT_MISMATCH");
    assert.equal((await call("POST", `/api/loads/${mine.load.id}/funding`, mine.tokens.owner, { txHash: hash(62) })).statusCode, 200);
  });

  it("refuses a transaction that pays another address, or that spends the deposit wallet's own cells", async () => {
    const { call, chain, createLoad, fund } = await makeApp();
    const { load, tokens } = await createLoad();

    const wrongAddress = await fund(load.id, tokens.owner, hash(3), "0");
    assert.equal(wrongAddress.statusCode, 400);
    assert.equal(wrongAddress.json().code, "DEPOSIT_NOT_FOUND");

    // Neto's own change output would look like a payment into the wallet without this check.
    chain.seedDeposit(hash(4), { ckb: "500", funderAddress: DEPOSIT_ADDRESS, spendsFromDeposit: true });
    const own = await call("POST", `/api/loads/${load.id}/funding`, tokens.owner, { txHash: hash(4) });
    assert.equal(own.statusCode, 400);
    assert.equal(own.json().code, "DEPOSIT_NOT_FOUND");
  });

  it("refuses a deposit whose payer cannot be derived", async () => {
    const { createLoad, fund } = await makeApp();
    const { load, tokens } = await createLoad();
    const res = await fund(load.id, tokens.owner, hash(5), undefined, null);
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, "FUNDER_UNKNOWN");
  });

  it("answers 202 pending while the transaction is not in a block, then verifies it once committed", async () => {
    const { call, chain, createLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    const url = `/api/loads/${load.id}/funding`;

    const unseen = await call("POST", url, tokens.owner, { txHash: hash(6) });
    assert.equal(unseen.statusCode, 202);
    assert.deepEqual(unseen.json(), { status: "pending" });

    chain.seedDeposit(hash(6), { status: "pending", ckb: load.fundingRequiredCkbExact!, funderAddress: FUNDER });
    assert.equal((await call("POST", url, tokens.owner, { txHash: hash(6) })).statusCode, 202);

    chain.seedDeposit(hash(6), { status: "committed", ckb: load.fundingRequiredCkbExact!, funderAddress: FUNDER });
    const done = await call("POST", url, tokens.owner, { txHash: hash(6) });
    assert.equal(done.statusCode, 200, done.body);
    assert.equal(done.json().load.funding.status, "verified");
  });

  it("picks up a deposit that commits during the wait", async () => {
    const { call, chain, createLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    chain.seedDeposit(hash(7), { status: "pending", ckb: load.fundingRequiredCkbExact!, funderAddress: FUNDER });
    setTimeout(() => chain.seedDeposit(hash(7), { ckb: load.fundingRequiredCkbExact!, funderAddress: FUNDER }), 25);
    const res = await call("POST", `/api/loads/${load.id}/funding`, tokens.owner, { txHash: hash(7) });
    assert.equal(res.statusCode, 200, res.body);
  });

  it("refuses a hash that already funds another load, and a second deposit on the same load", async () => {
    const { createLoad, fund, call } = await makeApp();
    const a = await createLoad();
    const b = await createLoad();
    assert.equal((await fund(a.load.id, a.tokens.owner, hash(8))).statusCode, 200);

    const reuse = await fund(b.load.id, b.tokens.owner, hash(8));
    assert.equal(reuse.statusCode, 409);
    assert.equal(reuse.json().code, "DEPOSIT_ALREADY_USED");

    const again = await fund(a.load.id, a.tokens.owner, hash(9));
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().code, "ALREADY_FUNDED");

    assert.equal((await call("POST", `/api/loads/${b.load.id}/funding`, b.tokens.owner, { txHash: "0x12" })).statusCode, 400);
  });

  it("needs the owner token, and only a wallet-funded draft takes a deposit", async () => {
    const { call, createLoad, lockedWalletLoad, fund } = await makeApp();
    const { load, tokens } = await createLoad();
    const url = `/api/loads/${load.id}/funding`;
    assert.equal((await call("POST", url, undefined, { txHash: hash(10) })).statusCode, 401);
    assert.equal((await call("POST", url, tokens.dock, { txHash: hash(10) })).statusCode, 403);

    const locked = await lockedWalletLoad(hash(11));
    const late = await fund(locked.load.id, locked.tokens.owner, hash(12));
    assert.equal(late.statusCode, 409);

    process.env.NETO_DEMO_TOOLS = "1";
    const pool = await createLoad({ fundingMode: "pool" });
    assert.equal((await fund(pool.load.id, pool.tokens.owner, hash(13))).statusCode, 409);
  });

  it("keeps the funding row after a restart", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-funding-db-"));
    const dbPath = path.join(dir, "shared.db");
    const first = await makeApp({ db: new NetoDatabase(dbPath) });
    const { load, tokens } = await first.createLoad();
    await first.fund(load.id, tokens.owner, hash(14));

    const second = await makeApp({ db: new NetoDatabase(dbPath) });
    const restored = await second.stateLoad(load.id);
    assert.equal(restored.fundingRequiredShannons, load.fundingRequiredShannons);
    assert.equal(restored.fundingRequiredCkbExact, load.fundingRequiredCkbExact);
    assert.equal(restored.funding?.status, "verified");
    assert.equal(restored.funding?.txHash, hash(14));
    assert.equal(restored.fundingMode, "wallet");
  });
});

describe("Lock gate", () => {
  it("refuses to lock a wallet load without a verified deposit, and allows it after", async () => {
    const { call, createLoad, fund, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    const dock = ConsigneeVault.generateDockKey();
    await call("POST", `/api/loads/${load.id}/dock-hash`, tokens.dock, { paymentHash: dock.paymentHash });

    const refused = await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, {});
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().code, "FUNDING_REQUIRED");
    assert.equal(refused.json().error, "Fund this load first");
    assert.equal((await stateLoad(load.id)).status, "DRAFT");

    await fund(load.id, tokens.owner, hash(20));
    const locked = await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, {});
    assert.equal(locked.statusCode, 200, locked.body);
    assert.equal(locked.json().load.status, "LOCKED");
  });
});

describe("Payout on settle", () => {
  it("pays the carrier address on chain from the carrier wallet, carrier net plus detention", async () => {
    const { coord, chain, call, lockedWalletLoad, settle, stateLoad } = await makeApp({ withDetention: true });
    const { load, tokens, dock } = await lockedWalletLoad(hash(30));
    await call("POST", `/api/loads/${load.id}/arrive-dock`, tokens.dock, {});
    await new Promise((r) => setTimeout(r, 400));
    assert.ok((await stateLoad(load.id)).detentionTotalCkb > 0, "test needs some detention");

    const res = await settle(load.id, dock, tokens);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().load.status, "SETTLED");
    await coord.whenFundingIdle();

    const settled = await stateLoad(load.id);
    assert.equal(settled.funding?.status, "paid_out");
    assert.equal(chain.sent.length, 1);
    const sent = chain.sent[0];
    assert.equal(sent.from, "carrier");
    assert.equal(sent.to, CARRIER_ADDRESS);
    assert.equal(Number(sent.amountCkb), Number((100 + settled.detentionTotalCkb).toFixed(2)));
    assert.equal(settled.funding?.payoutTx, sent.txHash);
    assert.match(sent.txHash, /^0xdeadbeef[0-9a-f]{56}$/); // clearly a sandbox hash
    assert.equal(settled.funding?.payoutExplorerUrl, `https://pudge.explorer.nervos.org/transaction/${sent.txHash}`);
    const event = settled.events.find((e) => e.title.startsWith("Carrier paid"))!;
    assert.equal(event.meta?.txHash, sent.txHash);
    assert.match(event.detail, /Sandbox: nothing was sent on chain/);
  });

  it("records an own-node settle as paid out with no on-chain transaction", async () => {
    const { coord, chain, call, lockedWalletLoad, stateLoad } = await makeApp();
    const { load, dock } = await lockedWalletLoad(hash(31));
    const res = await call("POST", `/api/loads/${load.id}/settled-own-node`, undefined, { preimage: dock.preimage });
    assert.equal(res.statusCode, 200, res.body);
    await coord.whenFundingIdle();

    const settled = await stateLoad(load.id);
    assert.equal(settled.settledVia, "own-node");
    assert.equal(settled.funding?.status, "paid_out");
    assert.equal(settled.funding?.payoutTx, null);
    assert.equal(chain.sent.length, 0);
    assert.ok(settled.events.some((e) => e.title === "Carrier settled on its own node, no on-chain payout needed"));
  });

  it("never blocks the settlement when the payout fails, then retries on request", async () => {
    const { coord, chain, call, lockedWalletLoad, settle, stateLoad } = await makeApp();
    const { load, tokens, dock } = await lockedWalletLoad(hash(32));
    chain.failNextSends("rpc down", "rpc down", "carrier wallet holds 3 CKB on chain");

    const res = await settle(load.id, dock, tokens);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().load.status, "SETTLED");
    await coord.whenFundingIdle();

    const failed = await stateLoad(load.id);
    assert.equal(failed.status, "SETTLED");
    assert.equal(failed.funding?.status, "payout_failed");
    assert.equal(failed.funding?.error, "carrier wallet holds 3 CKB on chain");
    assert.equal(chain.sent.length, 0);
    assert.ok(
      failed.events.some(
        (e) =>
          e.title ===
          "Payout to the carrier address failed: carrier wallet holds 3 CKB on chain. Retry from the load console"
      )
    );

    const url = `/api/loads/${load.id}/payout-retry`;
    assert.equal((await call("POST", url, undefined, {})).statusCode, 401);
    assert.equal((await call("POST", url, tokens.dock, {})).statusCode, 403);
    const retry = await call("POST", url, tokens.owner, {});
    assert.equal(retry.statusCode, 200, retry.body);
    await coord.whenFundingIdle();

    const paid = await stateLoad(load.id);
    assert.equal(paid.funding?.status, "paid_out");
    assert.equal(paid.funding?.error, null);
    assert.equal(chain.sent.length, 1);
    assert.equal(paid.funding?.payoutTx, chain.sent[0].txHash);
    // Nothing left to retry.
    assert.equal((await call("POST", url, tokens.owner, {})).statusCode, 409);
  });

  it("does not hold the next settlement while an earlier payout is failed", async () => {
    const { coord, chain, call, lockedWalletLoad, settle, stateLoad } = await makeApp();
    const a = await lockedWalletLoad(hash(33));
    const b = await lockedWalletLoad(hash(34));
    chain.failNextSends("down", "down", "down");
    assert.equal((await settle(a.load.id, a.dock, a.tokens)).statusCode, 200);
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(a.load.id)).funding?.status, "payout_failed");

    assert.equal((await settle(b.load.id, b.dock, b.tokens)).statusCode, 200);
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(b.load.id)).funding?.status, "paid_out");
    assert.equal((await stateLoad(a.load.id)).funding?.status, "payout_failed");
    assert.equal((await call("GET", "/api/state")).statusCode, 200);
  });

  it("leaves pool loads alone: no funding row and no transfer", async () => {
    process.env.NETO_DEMO_TOOLS = "1";
    const { coord, chain, call, createLoad, settle, stateLoad } = await makeApp();
    const dock = ConsigneeVault.generateDockKey();
    const { load, tokens } = await createLoad({ fundingMode: "pool" });
    await call("POST", `/api/loads/${load.id}/dock-hash`, tokens.dock, { paymentHash: dock.paymentHash });
    assert.equal((await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, {})).statusCode, 200);
    assert.equal((await settle(load.id, dock, tokens)).statusCode, 200);
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(load.id)).funding, null);
    assert.equal(chain.sent.length, 0);
  });
});

describe("Refund on reject and cancel", () => {
  it("refunds the paying address when the dock rejects, minus the fee reserve", async () => {
    const { coord, chain, call, lockedWalletLoad, stateLoad } = await makeApp();
    const { load, tokens } = await lockedWalletLoad(hash(40));
    const refundOf = (l: LoadRecord) => ccc.fixedPointToString(BigInt(l.fundingRequiredShannons!) - 100_000n);
    const res = await call("POST", `/api/loads/${load.id}/reject-load`, tokens.dock, { reason: "Seal broken" });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().load.status, "CANCELLED");
    await coord.whenFundingIdle();

    const rejected = await stateLoad(load.id);
    assert.equal(rejected.funding?.status, "refunded");
    assert.equal(chain.sent.length, 1);
    assert.deepEqual(
      { from: chain.sent[0].from, to: chain.sent[0].to, amountCkb: chain.sent[0].amountCkb },
      { from: "shipper", to: FUNDER, amountCkb: refundOf(load) } // the exact deposit minus 0.001
    );
    assert.equal(rejected.funding?.refundTx, chain.sent[0].txHash);
    assert.ok(rejected.events.some((e) => e.title === `Refunded ${refundOf(load)} CKB to the address that paid`));
  });

  it("keeps detention already streamed to the carrier out of the refund", async () => {
    const { coord, chain, call, lockedWalletLoad, stateLoad } = await makeApp({ withDetention: true });
    const { load, tokens } = await lockedWalletLoad(hash(41));
    await call("POST", `/api/loads/${load.id}/arrive-dock`, tokens.dock, {});
    await new Promise((r) => setTimeout(r, 400));
    const detention = (await stateLoad(load.id)).detentionTotalCkb;
    assert.ok(detention > 0, "test needs some detention");

    await call("POST", `/api/loads/${load.id}/reject-load`, tokens.dock, { reason: "Damaged" });
    await coord.whenFundingIdle();
    assert.equal(chain.sent.length, 1);
    const expected = BigInt(load.fundingRequiredShannons!) - BigInt(Math.round(detention * 1e8)) - 100_000n;
    assert.equal(ccc.fixedPointFrom(chain.sent[0].amountCkb), expected);
  });

  it("retries a failed refund on request", async () => {
    const { coord, chain, call, lockedWalletLoad, stateLoad } = await makeApp();
    const { load, tokens } = await lockedWalletLoad(hash(42));
    chain.failNextSends("a", "b", "shipper wallet is empty");
    await call("POST", `/api/loads/${load.id}/reject-load`, tokens.dock, { reason: "x" });
    await coord.whenFundingIdle();
    const failedRefund = (await stateLoad(load.id)).funding;
    assert.equal(failedRefund?.status, "refund_failed");
    assert.equal(failedRefund?.error, "shipper wallet is empty");

    const url = `/api/loads/${load.id}/refund-retry`;
    assert.equal((await call("POST", url, tokens.dock, {})).statusCode, 403);
    assert.equal((await call("POST", url, tokens.owner, {})).statusCode, 200);
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(load.id)).funding?.status, "refunded");
    assert.equal(chain.sent.length, 1);
    assert.equal((await call("POST", url, tokens.owner, {})).statusCode, 409);
  });

  it("cancels a funded draft and refunds it", async () => {
    const { coord, chain, call, createLoad, fund, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    await fund(load.id, tokens.owner, hash(43));

    const url = `/api/loads/${load.id}/cancel`;
    assert.equal((await call("POST", url, undefined, {})).statusCode, 401);
    assert.equal((await call("POST", url, tokens.dock, {})).statusCode, 403);
    const res = await call("POST", url, tokens.owner, {});
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().load.status, "CANCELLED");
    await coord.whenFundingIdle();

    const cancelled = await stateLoad(load.id);
    assert.equal(cancelled.funding?.status, "refunded");
    assert.deepEqual(
      { from: chain.sent[0].from, to: chain.sent[0].to, amountCkb: chain.sent[0].amountCkb },
      { from: "shipper", to: FUNDER, amountCkb: ccc.fixedPointToString(BigInt(load.fundingRequiredShannons!) - 100_000n) }
    );

    // A cancelled draft is final: it cannot be funded or cancelled again, and its deposit cannot fund another load.
    assert.equal((await call("POST", url, tokens.owner, {})).statusCode, 409);
    const other = await createLoad();
    const replay = await fund(other.load.id, other.tokens.owner, hash(43));
    assert.equal(replay.statusCode, 409);
    assert.equal(replay.json().code, "DEPOSIT_ALREADY_USED");
    assert.equal(chain.sent.length, 1);
  });

  it("cancels an unfunded draft without sending anything, and refuses a locked load", async () => {
    const { coord, chain, call, createLoad, lockedWalletLoad, fund, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    assert.equal((await call("POST", `/api/loads/${load.id}/cancel`, tokens.owner, {})).statusCode, 200);
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(load.id)).status, "CANCELLED");
    assert.equal(chain.sent.length, 0);
    assert.equal((await fund(load.id, tokens.owner, hash(44))).statusCode, 409);

    const locked = await lockedWalletLoad(hash(45));
    const refused = await call("POST", `/api/loads/${locked.load.id}/cancel`, locked.tokens.owner, {});
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().code, "NOT_DRAFT");
  });

  it("does not let a funded, settled load be reset", async () => {
    process.env.NETO_DEMO_TOOLS = "1";
    const { coord, call, lockedWalletLoad, settle } = await makeApp();
    const { load, tokens, dock } = await lockedWalletLoad(hash(46));
    await settle(load.id, dock, tokens);
    await coord.whenFundingIdle();
    const reset = await call("POST", `/api/loads/${load.id}/reset`);
    assert.equal(reset.statusCode, 409);
    assert.equal(reset.json().code, "FUNDED_LOAD_FINAL");
  });
});

describe("Carrier confirms the payout address", () => {
  const draft = async (call: Awaited<ReturnType<typeof makeApp>>["call"], extra: object = {}) => {
    const res = await call("POST", "/api/loads", undefined, { ...LOAD_BODY, carrierAddress: undefined, ...extra });
    assert.equal(res.statusCode, 200, res.body);
    return res.json() as { load: LoadRecord; tokens: Tokens };
  };
  const readyToLock = async (ctx: Awaited<ReturnType<typeof makeApp>>, created: { load: LoadRecord; tokens: Tokens }, n: number) => {
    const dock = ConsigneeVault.generateDockKey();
    ctx.chain.seedDeposit(hash(n), { ckb: created.load.fundingRequiredCkbExact!, funderAddress: FUNDER });
    assert.equal((await ctx.call("POST", `/api/loads/${created.load.id}/funding`, created.tokens.owner, { txHash: hash(n) })).statusCode, 200);
    await ctx.call("POST", `/api/loads/${created.load.id}/dock-hash`, created.tokens.dock, { paymentHash: dock.paymentHash });
  };

  it("lets a wallet load be created without a payout address", async () => {
    const { call } = await makeApp();
    const { load, tokens } = await draft(call);
    assert.equal(load.carrierAddress, null);
    assert.equal(load.carrierAddressConfirmedAt, null);
    assert.ok(tokens.carrier && tokens.carrier !== tokens.owner && tokens.carrier !== tokens.dock);
  });

  it("refuses to lock until the carrier has confirmed, even with an address the dispatcher typed", async () => {
    const ctx = await makeApp();
    const created = await draft(ctx.call, { carrierAddress: CARRIER_ADDRESS });
    await readyToLock(ctx, created, 61);
    const refused = await ctx.call("POST", `/api/loads/${created.load.id}/dispatch`, created.tokens.owner, {});
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().code, "CARRIER_ADDRESS_UNCONFIRMED");
    assert.equal((await ctx.stateLoad(created.load.id)).status, "DRAFT");
  });

  it("locks once the carrier confirms from its own link", async () => {
    const ctx = await makeApp();
    const created = await draft(ctx.call);
    await readyToLock(ctx, created, 62);
    const ok = await ctx.call("POST", `/api/loads/${created.load.id}/carrier-address`, created.tokens.carrier, { address: CARRIER_ADDRESS });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().load.carrierAddress, CARRIER_ADDRESS);
    assert.ok(ok.json().load.carrierAddressConfirmedAt);
    const locked = await ctx.call("POST", `/api/loads/${created.load.id}/dispatch`, created.tokens.owner, {});
    assert.equal(locked.statusCode, 200, locked.body);
    assert.equal(locked.json().load.carrierAddress, CARRIER_ADDRESS);
  });

  it("does not let the owner or the dock set the payout address", async () => {
    const { call } = await makeApp();
    const created = await draft(call);
    for (const token of [created.tokens.owner, created.tokens.dock]) {
      const res = await call("POST", `/api/loads/${created.load.id}/carrier-address`, token, { address: CARRIER_ADDRESS });
      assert.equal(res.statusCode, 403);
    }
    assert.equal((await call("POST", `/api/loads/${created.load.id}/carrier-address`, undefined, { address: CARRIER_ADDRESS })).statusCode, 401);
  });

  it("rejects an address that is not a CKB testnet address", async () => {
    const { call } = await makeApp();
    const created = await draft(call);
    for (const address of ["", "not-an-address", 42, "ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvyrcmcyt44p05rkuz5t7gmng3dmwj2gmgvj3trd"]) {
      const res = await call("POST", `/api/loads/${created.load.id}/carrier-address`, created.tokens.carrier, { address });
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().code, "INVALID_ADDRESS");
    }
  });

  it("swaps the invite token on claim, so the dispatcher's copy stops working", async () => {
    const { call } = await makeApp();
    const created = await draft(call);
    const claim = await call("POST", `/api/loads/${created.load.id}/carrier-claim`, created.tokens.carrier, {});
    assert.equal(claim.statusCode, 200);
    const fresh = claim.json().carrierToken as string;
    assert.notEqual(fresh, created.tokens.carrier);
    const old = await call("POST", `/api/loads/${created.load.id}/carrier-address`, created.tokens.carrier, { address: CARRIER_ADDRESS });
    assert.equal(old.statusCode, 403);
    const ok = await call("POST", `/api/loads/${created.load.id}/carrier-address`, fresh, { address: CARRIER_ADDRESS });
    assert.equal(ok.statusCode, 200, ok.body);
  });

  it("refuses to change the payout address after escrow is locked", async () => {
    const ctx = await makeApp();
    const created = await draft(ctx.call);
    await readyToLock(ctx, created, 63);
    await ctx.call("POST", `/api/loads/${created.load.id}/carrier-address`, created.tokens.carrier, { address: CARRIER_ADDRESS });
    assert.equal((await ctx.call("POST", `/api/loads/${created.load.id}/dispatch`, created.tokens.owner, {})).statusCode, 200);
    const late = await ctx.call("POST", `/api/loads/${created.load.id}/carrier-address`, created.tokens.carrier, { address: CARRIER_ADDRESS });
    assert.equal(late.statusCode, 409);
    assert.equal(late.json().code, "CARRIER_ADDRESS_LOCKED");
  });
});

describe("Rejection review, contest and operator decision", () => {
  const REVIEW_MS = 60 * 60_000;
  const ADMIN = "operator-key-for-tests";

  async function rejectedLoad(carrierNetCkb = 100, n = 70) {
    const clock = { t: Date.parse("2026-12-18T10:00:00.000Z") };
    const ctx = await makeApp({ reviewMs: REVIEW_MS, clock });
    const created = await ctx.createLoad({ carrierNetCkb });
    const dock = ConsigneeVault.generateDockKey();
    assert.equal((await ctx.fund(created.load.id, created.tokens.owner, hash(n))).statusCode, 200);
    await ctx.call("POST", `/api/loads/${created.load.id}/dock-hash`, created.tokens.dock, { paymentHash: dock.paymentHash });
    assert.equal((await ctx.call("POST", `/api/loads/${created.load.id}/dispatch`, created.tokens.owner, {})).statusCode, 200);
    const rej = await ctx.call("POST", `/api/loads/${created.load.id}/reject-load`, created.tokens.dock, { reason: "Pallets crushed" });
    assert.equal(rej.statusCode, 200, rej.body);
    await ctx.coord.whenFundingIdle();
    const resolve = (payload: object, key: string | null = ADMIN) =>
      ctx.app.inject({
        method: "POST",
        url: `/api/loads/${created.load.id}/resolve-dispute`,
        headers: key ? { "x-neto-admin": key } : {},
        payload,
      });
    return { ...ctx, ...created, clock, resolve };
  }

  afterEach(() => {
    delete process.env.NETO_ADMIN_TOKEN;
  });

  it("holds the refund during the review window and records why the dock rejected", async () => {
    const { chain, stateLoad, load } = await rejectedLoad();
    const l = await stateLoad(load.id);
    assert.equal(l.status, "CANCELLED");
    assert.equal(l.funding?.status, "in_review");
    assert.equal(chain.sent.length, 0);
    assert.equal(l.funding?.dispute?.reason, "Pallets crushed");
    assert.equal(l.funding?.dispute?.reviewUntil, "2026-12-18T11:00:00.000Z");
    assert.equal(l.funding?.dispute?.contestedAt, null);
  });

  it("refunds after the window when the carrier does not contest, and not before", async () => {
    const { coord, chain, clock, stateLoad, load } = await rejectedLoad();
    clock.t += REVIEW_MS - 1000;
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(load.id)).funding?.status, "in_review");
    assert.equal(chain.sent.length, 0);

    clock.t += 2000;
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();
    const after = await stateLoad(load.id);
    assert.equal(after.funding?.status, "refunded");
    assert.equal(after.funding?.dispute?.resolution, "no_contest");
    assert.equal(chain.sent.length, 1);
    assert.equal(chain.sent[0].to, FUNDER);
  });

  it("lets only the carrier contest, with a reason, while the window is open", async () => {
    const { call, tokens, load, stateLoad, coord, clock } = await rejectedLoad();
    assert.equal((await call("POST", `/api/loads/${load.id}/contest`, tokens.owner, { note: "unfair" })).statusCode, 403);
    assert.equal((await call("POST", `/api/loads/${load.id}/contest`, tokens.dock, { note: "unfair" })).statusCode, 403);
    const empty = await call("POST", `/api/loads/${load.id}/contest`, tokens.carrier, { note: " " });
    assert.equal(empty.statusCode, 400);
    assert.equal(empty.json().code, "NOTE_REQUIRED");

    const ok = await call("POST", `/api/loads/${load.id}/contest`, tokens.carrier, { note: "Cargo was fine at the door, photos taken" });
    assert.equal(ok.statusCode, 200, ok.body);
    const l = await stateLoad(load.id);
    assert.equal(l.funding?.status, "disputed");
    assert.equal(l.funding?.dispute?.contestNote, "Cargo was fine at the door, photos taken");
    assert.ok(l.events.some((e) => e.title === "Carrier contested the rejection"));

    // A contested rejection is not refunded when the window ends.
    clock.t += REVIEW_MS + 1000;
    await coord.checkExpiredHolds();
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(load.id)).funding?.status, "disputed");
    const again = await call("POST", `/api/loads/${load.id}/contest`, tokens.carrier, { note: "again" });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().code, "NOT_CONTESTABLE");
  });

  it("needs a real operator key to decide, even with demo tools on", async () => {
    const { call, tokens, load, resolve } = await rejectedLoad();
    await call("POST", `/api/loads/${load.id}/contest`, tokens.carrier, { note: "Cargo was fine" });
    process.env.NETO_DEMO_TOOLS = "1";
    const noKeySet = await resolve({ outcome: "refund" });
    assert.equal(noKeySet.statusCode, 403);
    assert.equal(noKeySet.json().code, "ADMIN_DISABLED");
    process.env.NETO_ADMIN_TOKEN = ADMIN;
    assert.equal((await resolve({ outcome: "refund" }, null)).statusCode, 401);
    assert.equal((await resolve({ outcome: "refund" }, "wrong")).statusCode, 401);
  });

  it("refunds the shipper when the operator decides for the shipper", async () => {
    process.env.NETO_ADMIN_TOKEN = ADMIN;
    const { call, tokens, load, resolve, chain, coord, stateLoad } = await rejectedLoad();
    await call("POST", `/api/loads/${load.id}/contest`, tokens.carrier, { note: "Cargo was fine" });
    const res = await resolve({ outcome: "refund", note: "Photos show crushed pallets" });
    assert.equal(res.statusCode, 200, res.body);
    await coord.whenFundingIdle();
    const l = await stateLoad(load.id);
    assert.equal(l.funding?.status, "refunded");
    assert.equal(l.funding?.dispute?.resolution, "refund");
    assert.equal(l.funding?.dispute?.resolutionNote, "Photos show crushed pallets");
    assert.equal(chain.sent.length, 1);
    assert.equal(chain.sent[0].to, FUNDER);
  });

  it("pays the carrier its agreed pay when the operator decides for the carrier", async () => {
    process.env.NETO_ADMIN_TOKEN = ADMIN;
    const { call, tokens, load, resolve, chain, coord, stateLoad } = await rejectedLoad();
    await call("POST", `/api/loads/${load.id}/contest`, tokens.carrier, { note: "Cargo was fine" });
    const res = await resolve({ outcome: "pay_carrier" });
    assert.equal(res.statusCode, 200, res.body);
    await coord.whenFundingIdle();
    const l = await stateLoad(load.id);
    assert.equal(l.funding?.status, "paid_out");
    assert.equal(l.funding?.dispute?.resolution, "pay_carrier");
    assert.equal(chain.sent.length, 1);
    assert.deepEqual(
      { from: chain.sent[0].from, to: chain.sent[0].to, amountCkb: chain.sent[0].amountCkb },
      { from: "shipper", to: CARRIER_ADDRESS, amountCkb: "100" }
    );
    assert.equal(l.funding?.payoutTx, chain.sent[0].txHash);
  });

  it("splits: the carrier gets its share and the shipper gets the rest back minus both fee reserves", async () => {
    process.env.NETO_ADMIN_TOKEN = ADMIN;
    const { call, tokens, load, resolve, chain, coord, stateLoad } = await rejectedLoad(300, 71);
    await call("POST", `/api/loads/${load.id}/contest`, tokens.carrier, { note: "Cargo was fine" });
    assert.equal((await resolve({ outcome: "split", carrierPayCkb: 300 })).json().code, "INVALID_SPLIT");
    assert.equal((await resolve({ outcome: "split", carrierPayCkb: 99 })).json().code, "INVALID_SPLIT");
    assert.equal((await resolve({ outcome: "split" })).json().code, "INVALID_SPLIT");
    assert.equal((await resolve({ outcome: "nonsense" })).json().code, "INVALID_OUTCOME");
    assert.equal(chain.sent.length, 0);

    const res = await resolve({ outcome: "split", carrierPayCkb: 150 });
    assert.equal(res.statusCode, 200, res.body);
    await coord.whenFundingIdle();
    const l = await stateLoad(load.id);
    assert.equal(l.funding?.status, "refunded");
    assert.equal(l.funding?.dispute?.carrierPaidCkb, "150");
    assert.equal(chain.sent.length, 2);
    assert.deepEqual({ to: chain.sent[0].to, amountCkb: chain.sent[0].amountCkb }, { to: CARRIER_ADDRESS, amountCkb: "150" });
    const deposit = BigInt(load.fundingRequiredShannons!);
    assert.equal(ccc.fixedPointFrom(chain.sent[1].amountCkb), deposit - 150_00000000n - 200_000n);
    assert.equal(chain.sent[1].to, FUNDER);
  });

  it("refuses a decision on a load that has no rejection waiting, and keeps contested deposits counted as owed", async () => {
    process.env.NETO_ADMIN_TOKEN = ADMIN;
    const { call, tokens, load, resolve, stateLoad, coord } = await rejectedLoad();
    await call("POST", `/api/loads/${load.id}/contest`, tokens.carrier, { note: "Cargo was fine" });
    const custody = (await call("GET", "/api/custody")).json() as { openLoads: number; pending: Array<{ loadId: string; status: string }> };
    assert.ok(custody.pending.some((p) => p.loadId === load.id && p.status === "disputed"));
    assert.equal((await resolve({ outcome: "refund" })).statusCode, 200);
    await coord.whenFundingIdle();
    assert.equal((await stateLoad(load.id)).funding?.status, "refunded");
    const late = await resolve({ outcome: "pay_carrier" });
    assert.equal(late.statusCode, 409);
    assert.equal(late.json().code, "NOT_IN_DISPUTE");
  });

  // 1x1 transparent png
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

  it("lets the dock and the carrier add evidence, and shows it only to the people on the load and the operator", async () => {
    process.env.NETO_ADMIN_TOKEN = ADMIN;
    const { call, tokens, load, stateLoad, app } = await rejectedLoad();
    const dockAdds = await call("POST", `/api/loads/${load.id}/evidence`, tokens.dock, { note: "Photo of the crushed pallets", image: PNG });
    assert.equal(dockAdds.statusCode, 200, dockAdds.body);
    const carrierAdds = await call("POST", `/api/loads/${load.id}/evidence`, tokens.carrier, { note: "Loaded and strapped at pickup" });
    assert.equal(carrierAdds.statusCode, 200, carrierAdds.body);
    assert.equal((await stateLoad(load.id)).funding?.dispute?.evidenceCount, 2);

    // The dispatcher cannot add evidence for either side.
    assert.equal((await call("POST", `/api/loads/${load.id}/evidence`, tokens.owner, { note: "mine" })).statusCode, 403);
    assert.equal((await call("POST", `/api/loads/${load.id}/evidence`, undefined, { note: "mine" })).statusCode, 401);

    // Anyone on the load can read it. A stranger cannot.
    const read = await call("GET", `/api/loads/${load.id}/evidence`, tokens.owner);
    assert.equal(read.statusCode, 200);
    const items = read.json().items as Array<{ party: string; note: string; imageDataUrl: string | null }>;
    assert.deepEqual(items.map((i) => i.party), ["dock", "carrier"]);
    assert.equal(items[0].imageDataUrl, PNG);
    assert.equal(items[1].imageDataUrl, null);
    assert.equal((await call("GET", `/api/loads/${load.id}/evidence`)).statusCode, 401);
    assert.equal((await call("GET", `/api/loads/${load.id}/evidence`, "f".repeat(64))).statusCode, 403);
    const op = await app.inject({ method: "GET", url: `/api/loads/${load.id}/evidence`, headers: { "x-neto-admin": ADMIN } });
    assert.equal(op.statusCode, 200);
    const wrongOp = await app.inject({ method: "GET", url: `/api/loads/${load.id}/evidence`, headers: { "x-neto-admin": "wrong" } });
    assert.equal(wrongOp.statusCode, 401);
  });

  it("refuses bad notes, bad or large photos, too many items, and evidence after the decision", async () => {
    process.env.NETO_ADMIN_TOKEN = ADMIN;
    const { call, tokens, load, resolve, coord } = await rejectedLoad();
    const post = (payload: object, token = tokens.dock) => call("POST", `/api/loads/${load.id}/evidence`, token, payload);
    assert.equal((await post({ note: " " })).json().code, "NOTE_REQUIRED");
    assert.equal((await post({ note: "ok note", image: "data:text/html;base64,PGI+" })).json().code, "INVALID_IMAGE");
    assert.equal((await post({ note: "ok note", image: "not a data url" })).json().code, "INVALID_IMAGE");
    const big = "data:image/png;base64," + "A".repeat(420_000);
    assert.equal((await post({ note: "ok note", image: big })).json().code, "IMAGE_TOO_LARGE");
    for (let i = 0; i < 5; i++) assert.equal((await post({ note: `item ${i + 1}` })).statusCode, 200);
    assert.equal((await post({ note: "one too many" })).json().code, "EVIDENCE_LIMIT");
    // The carrier has its own allowance.
    assert.equal((await post({ note: "carrier item" }, tokens.carrier)).statusCode, 200);

    assert.equal((await resolve({ outcome: "refund" })).statusCode, 200);
    await coord.whenFundingIdle();
    assert.equal((await post({ note: "too late" }, tokens.carrier)).json().code, "NOT_UNDER_REVIEW");
  });
});
