import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { buildApp, type AppOptions } from "../src/app.js";
import { NetoDatabase } from "../src/db.js";
import { ConsigneeVault } from "../src/domain/consignee-vault.js";
import { NetoCoordinator } from "../src/engine.js";
import { SandboxReplayGateway } from "../src/fiber/gateway.js";
import { HourlyLimiter } from "../src/rate-limit.js";
import type { LoadRecord, TokenRole } from "../src/types.js";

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
};

type Tokens = Record<TokenRole, string>;
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  delete process.env.NETO_DEMO_TOOLS;
  while (cleanups.length) await cleanups.pop()!();
});

async function makeApp(options: AppOptions = {}) {
  const gateway = new SandboxReplayGateway();
  await gateway.init();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-test-"));
  const coord = new NetoCoordinator(gateway, { db: new NetoDatabase(path.join(dir, "test.db")) });
  await coord.init();
  const app = await buildApp(coord, options);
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
    return res.json() as { load: LoadRecord; tokens: Tokens };
  };

  const stateLoad = async (id: string) => {
    const state = (await call("GET", "/api/state")).json() as { loads: LoadRecord[] };
    return state.loads.find((l) => l.id === id)!;
  };

  return { app, coord, call, createLoad, stateLoad };
}

describe("Role tokens", () => {
  it("returns two random tokens once and never puts them or their hashes in public state", async () => {
    const { call, coord, createLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    assert.match(tokens.owner, /^[0-9a-f]{64}$/);
    assert.match(tokens.dock, /^[0-9a-f]{64}$/);
    assert.notEqual(tokens.owner, tokens.dock);

    const sha = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
    const surfaces = [
      JSON.stringify(coord.getSnapshot()),
      JSON.stringify(load),
      (await call("GET", "/api/state")).body,
      (await call("GET", "/api/receipts")).body,
      (await call("GET", "/api/health")).body,
    ];
    for (const text of surfaces) {
      for (const role of ["owner", "dock"] as const) {
        assert.ok(!text.includes(tokens[role]), `${role} token leaked`);
        assert.ok(!text.includes(sha(tokens[role])), `${role} token hash leaked`);
      }
    }
  });

  const gated: Array<[string, TokenRole, object]> = [
    ["dock-hash", "dock", { paymentHash: "0x" + "ab".repeat(32) }],
    ["dispatch", "owner", {}],
    ["arrive-dock", "dock", {}],
    ["carrier-check", "dock", { dot: "DOT-3910421" }],
    ["reject-load", "dock", { reason: "x" }],
  ];

  for (const [route, role, body] of gated) {
    it(`${route}: 401 without a token, 403 for a wrong or other-role token`, async () => {
      const { call, createLoad, stateLoad } = await makeApp();
      const { load, tokens } = await createLoad();
      const url = `/api/loads/${load.id}/${route}`;

      const none = await call("POST", url, undefined, body);
      assert.equal(none.statusCode, 401);
      assert.equal(none.json().code, "TOKEN_REQUIRED");

      const garbage = await call("POST", url, "not-a-token", body);
      assert.equal(garbage.statusCode, 403);
      assert.equal(garbage.json().code, "TOKEN_INVALID");

      const other = role === "dock" ? tokens.owner : tokens.dock;
      const wrongRole = await call("POST", url, other, body);
      assert.equal(wrongRole.statusCode, 403);
      assert.equal(wrongRole.json().code, "TOKEN_INVALID");

      // None of the refused calls changed the load.
      const after = await stateLoad(load.id);
      assert.equal(after.status, "DRAFT");
      assert.equal(after.dockHash, null);
    });
  }

  it("refuses a token of another load, an unknown load, and loads that were created without tokens", async () => {
    const { call, coord, createLoad } = await makeApp();
    const a = await createLoad();
    const b = await createLoad();
    const hash = { paymentHash: ConsigneeVault.generateDockKey().paymentHash };

    assert.equal((await call("POST", `/api/loads/${a.load.id}/dock-hash`, b.tokens.dock, hash)).statusCode, 403);
    assert.equal((await call("POST", `/api/loads/NT-0000/dock-hash`, a.tokens.dock, hash)).statusCode, 403);

    const legacy = coord.createLoad({
      ...LOAD_BODY,
      carrierName: "Test Carrier (DOT-3910421)",
    });
    const res = await call("POST", `/api/loads/${legacy.id}/dock-hash`, a.tokens.dock, hash);
    assert.equal(res.statusCode, 403);
  });

  it("leaves reveal-pod and settled-own-node tokenless: R is the capability", async () => {
    const { call, createLoad } = await makeApp();
    const dock = ConsigneeVault.generateDockKey();
    const { load } = await createLoad({ dispatchImmediately: true, paymentHash: dock.paymentHash });

    const forged = await call("POST", `/api/loads/${load.id}/reveal-pod`, undefined, {
      preimage: "0x" + "22".repeat(32),
    });
    assert.equal(forged.statusCode, 400);
    assert.match(forged.json().error, /does not match/);
    const own = await call("POST", `/api/loads/${load.id}/settled-own-node`, undefined, {
      preimage: "0x" + "22".repeat(32),
    });
    assert.equal(own.statusCode, 400);
  });

  it("answers the preflight for X-Neto-Token", async () => {
    const { app } = await makeApp();
    const res = await app.inject({
      method: "OPTIONS",
      url: "/api/loads/NT-1/dispatch",
      headers: {
        origin: "http://localhost:5173",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,x-neto-token",
      },
    });
    assert.equal(res.statusCode, 204);
    assert.match(String(res.headers["access-control-allow-headers"]).toLowerCase(), /x-neto-token/);
  });
});

describe("Dock-first release hash", () => {
  it("lets the dock register H, then the owner lock to it, with true timeline wording", async () => {
    const { call, createLoad, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    assert.equal(load.status, "DRAFT");
    assert.equal(load.dockHash, null);
    assert.equal(load.dockHashSource, null);

    const dock = ConsigneeVault.generateDockKey();
    const reg = await call("POST", `/api/loads/${load.id}/dock-hash`, tokens.dock, { paymentHash: dock.paymentHash });
    assert.equal(reg.statusCode, 200, reg.body);
    assert.equal(reg.json().load.dockHash, dock.paymentHash);
    assert.equal(reg.json().load.dockHashSource, "dock-device");
    assert.equal(reg.json().load.paymentHash, null);
    assert.equal(reg.json().load.status, "DRAFT");

    const locked = await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, {});
    assert.equal(locked.statusCode, 200, locked.body);
    assert.equal(locked.json().load.status, "LOCKED");
    assert.equal(locked.json().load.paymentHash, dock.paymentHash);

    const events = (await stateLoad(load.id)).events;
    const titles = events.map((e) => e.title);
    assert.ok(titles.includes("Receiving dock registered its release hash from its own device"));
    assert.ok(!titles.includes("Receiving dock created the release key on its own device"));
    const registered = events.find((e) => e.title.startsWith("Receiving dock registered"))!;
    assert.equal(registered.actor, "dock");
    assert.equal(
      registered.detail,
      `Neto received only H = ${dock.paymentHash.slice(0, 14)}…. The key R stays on the dock's device.`
    );
    // R was never sent, so it cannot be anywhere in the state.
    assert.ok(!JSON.stringify(await stateLoad(load.id)).includes(dock.preimage.slice(2)));
  });

  it("replaces the hash while DRAFT, and refuses it once escrow is locked", async () => {
    const { call, createLoad, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    const first = ConsigneeVault.generateDockKey();
    const second = ConsigneeVault.generateDockKey();
    const url = `/api/loads/${load.id}/dock-hash`;

    assert.equal((await call("POST", url, tokens.dock, { paymentHash: first.paymentHash })).statusCode, 200);
    assert.equal((await call("POST", url, tokens.dock, { paymentHash: second.paymentHash })).statusCode, 200);
    assert.equal((await stateLoad(load.id)).dockHash, second.paymentHash);

    assert.equal((await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, {})).statusCode, 200);
    const late = await call("POST", url, tokens.dock, { paymentHash: first.paymentHash });
    assert.equal(late.statusCode, 409);
    assert.equal((await stateLoad(load.id)).dockHash, second.paymentHash);
  });

  it("rejects a malformed dock hash", async () => {
    const { call, createLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    for (const paymentHash of ["0x1234", "nope", "", undefined]) {
      const res = await call("POST", `/api/loads/${load.id}/dock-hash`, tokens.dock, { paymentHash });
      assert.equal(res.statusCode, 400);
    }
  });

  it("answers 409 DOCK_HASH_MISSING when the dock has not registered and the body has no hash", async () => {
    const { call, createLoad, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    const res = await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, {});
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().code, "DOCK_HASH_MISSING");
    assert.equal(res.json().error, "The dock has not registered its release key yet");
    assert.equal((await stateLoad(load.id)).status, "DRAFT");
  });

  it("answers 409 DOCK_HASH_MISMATCH when the body hash differs, and accepts an equal one", async () => {
    const { call, createLoad, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    const dock = ConsigneeVault.generateDockKey();
    await call("POST", `/api/loads/${load.id}/dock-hash`, tokens.dock, { paymentHash: dock.paymentHash });

    const other = ConsigneeVault.generateDockKey().paymentHash;
    const res = await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, { paymentHash: other });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().code, "DOCK_HASH_MISMATCH");
    assert.equal((await stateLoad(load.id)).status, "DRAFT");

    const same = await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, {
      paymentHash: dock.paymentHash.toUpperCase().replace("0X", "0x"),
    });
    assert.equal(same.statusCode, 200, same.body);
    assert.equal(same.json().load.dockHashSource, "dock-device");
  });

  it("integration path: the owner supplies H in the dispatch body and the timeline says so", async () => {
    const { call, createLoad, stateLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    const dock = ConsigneeVault.generateDockKey();

    const res = await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, { paymentHash: dock.paymentHash });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().load.dockHash, dock.paymentHash);
    assert.equal(res.json().load.dockHashSource, "integration");
    assert.equal(res.json().load.paymentHash, dock.paymentHash);

    const titles = (await stateLoad(load.id)).events.map((e) => e.title);
    assert.ok(titles.includes("Release hash H supplied by the dispatching system (API)"));
    assert.ok(!titles.includes("Receiving dock created the release key on its own device"));
  });

  it("POST /api/loads with dispatchImmediately needs paymentHash and creates nothing without it", async () => {
    const { call, createLoad } = await makeApp();
    const refused = await call("POST", "/api/loads", undefined, { ...LOAD_BODY, dispatchImmediately: true });
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().code, "DOCK_HASH_MISSING");
    assert.equal(((await call("GET", "/api/state")).json() as { loads: unknown[] }).loads.length, 0);

    const dock = ConsigneeVault.generateDockKey();
    const { load, tokens } = await createLoad({ dispatchImmediately: true, paymentHash: dock.paymentHash });
    assert.equal(load.status, "LOCKED");
    assert.equal(load.dockHashSource, "integration");
    assert.ok(tokens.owner && tokens.dock);
  });

  it("runs arrive, carrier check, release and reject with the right tokens", async () => {
    const { call, createLoad } = await makeApp();

    const dock = ConsigneeVault.generateDockKey();
    const a = await createLoad();
    await call("POST", `/api/loads/${a.load.id}/dock-hash`, a.tokens.dock, { paymentHash: dock.paymentHash });
    await call("POST", `/api/loads/${a.load.id}/dispatch`, a.tokens.owner, {});
    const arrive = await call("POST", `/api/loads/${a.load.id}/arrive-dock`, a.tokens.dock, {});
    assert.equal(arrive.json().load.status, "AT_DOCK");
    const check = await call("POST", `/api/loads/${a.load.id}/carrier-check`, a.tokens.dock, { dot: "DOT-3910421" });
    assert.equal(check.json().load.carrierCheck.match, true);
    const settled = await call("POST", `/api/loads/${a.load.id}/reveal-pod`, undefined, { preimage: dock.preimage });
    assert.equal(settled.statusCode, 200, settled.body);
    assert.equal(settled.json().load.status, "SETTLED");

    const b = await createLoad({ dispatchImmediately: true, paymentHash: ConsigneeVault.generateDockKey().paymentHash });
    const rejected = await call("POST", `/api/loads/${b.load.id}/reject-load`, b.tokens.dock, { reason: "Seal broken" });
    assert.equal(rejected.json().load.status, "CANCELLED");
  });
});

describe("Test tools", () => {
  it("are disabled by default and say so in health and the snapshot", async () => {
    const { call, createLoad, coord } = await makeApp();
    const { load } = await createLoad({ dispatchImmediately: true, paymentHash: ConsigneeVault.generateDockKey().paymentHash });

    for (const url of [`/api/loads/${load.id}/attack-broker`, `/api/loads/${load.id}/reset`, "/api/channels/rebalance"]) {
      const res = await call("POST", url);
      assert.equal(res.statusCode, 403, url);
      assert.equal(res.json().code, "DEMO_TOOLS_DISABLED");
    }
    assert.equal((await call("GET", "/api/health")).json().demoTools, false);
    assert.equal(coord.getSnapshot().demoTools, false);
    assert.equal(((await call("GET", "/api/state")).json() as { demoTools: boolean }).demoTools, false);
    assert.equal(coord.getSnapshot().loads.find((l) => l.id === load.id)!.status, "LOCKED");
  });

  it("work with NETO_DEMO_TOOLS=1", async () => {
    process.env.NETO_DEMO_TOOLS = "1";
    const { call, createLoad, coord } = await makeApp();
    const { load } = await createLoad({ dispatchImmediately: true, paymentHash: ConsigneeVault.generateDockKey().paymentHash });

    assert.equal((await call("GET", "/api/health")).json().demoTools, true);
    assert.equal(coord.getSnapshot().demoTools, true);
    const attack = await call("POST", `/api/loads/${load.id}/attack-broker`);
    assert.equal(attack.statusCode, 200, attack.body);
    assert.equal(attack.json().rejected, true);
    assert.equal((await call("POST", "/api/channels/rebalance")).statusCode, 200);
    const reset = await call("POST", `/api/loads/${load.id}/reset`);
    assert.equal(reset.statusCode, 200, reset.body);
    assert.equal(reset.json().load.status, "DRAFT");
    assert.equal(reset.json().load.dockHash, null);
  });
});

describe("Load creation rate limit", () => {
  it("answers 429 RATE_LIMITED after the per-IP maximum", async () => {
    const { call } = await makeApp({ maxLoadsPerHour: 2 });
    assert.equal((await call("POST", "/api/loads", undefined, LOAD_BODY)).statusCode, 200);
    assert.equal((await call("POST", "/api/loads", undefined, LOAD_BODY)).statusCode, 200);
    const third = await call("POST", "/api/loads", undefined, LOAD_BODY);
    assert.equal(third.statusCode, 429);
    assert.equal(third.json().code, "RATE_LIMITED");
    // Reads are not limited.
    assert.equal((await call("GET", "/api/state")).statusCode, 200);
  });

  it("counts per address and forgets attempts after an hour", () => {
    const limiter = new HourlyLimiter(2);
    const t0 = 1_000_000;
    assert.equal(limiter.allow("a", t0), true);
    assert.equal(limiter.allow("a", t0 + 1), true);
    assert.equal(limiter.allow("a", t0 + 2), false);
    assert.equal(limiter.allow("b", t0 + 2), true);
    assert.equal(limiter.allow("a", t0 + 3_600_001), true);
  });
});

describe("One-time dock link", () => {
  it("swaps the invite token for a fresh one and the old one stops working", async () => {
    const { call, createLoad } = await makeApp();
    const { load, tokens } = await createLoad();

    const claim = await call("POST", `/api/loads/${load.id}/dock-claim`, tokens.dock, {});
    assert.equal(claim.statusCode, 200, claim.body);
    const fresh = claim.json().dockToken as string;
    assert.match(fresh, /^[0-9a-f]{64}$/);
    assert.notEqual(fresh, tokens.dock);

    const dock = ConsigneeVault.generateDockKey();
    const withOld = await call("POST", `/api/loads/${load.id}/dock-hash`, tokens.dock, { paymentHash: dock.paymentHash });
    assert.equal(withOld.statusCode, 403);
    const withFresh = await call("POST", `/api/loads/${load.id}/dock-hash`, fresh, { paymentHash: dock.paymentHash });
    assert.equal(withFresh.statusCode, 200, withFresh.body);
    // The owner token is untouched.
    const lock = await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, {});
    assert.equal(lock.statusCode, 200, lock.body);
  });

  it("refuses the owner token and a missing token", async () => {
    const { call, createLoad } = await makeApp();
    const { load, tokens } = await createLoad();
    assert.equal((await call("POST", `/api/loads/${load.id}/dock-claim`, undefined, {})).statusCode, 401);
    assert.equal((await call("POST", `/api/loads/${load.id}/dock-claim`, tokens.owner, {})).statusCode, 403);
  });
});

describe("Webhook admin key", () => {
  it("is closed with no admin key unless test tools are on", async () => {
    delete process.env.NETO_ADMIN_TOKEN;
    const { call } = await makeApp();
    const res = await call("GET", "/api/webhooks");
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().code, "ADMIN_DISABLED");
    process.env.NETO_DEMO_TOOLS = "1";
    assert.equal((await call("GET", "/api/webhooks")).statusCode, 200);
  });

  it("needs the exact key when NETO_ADMIN_TOKEN is set", async () => {
    process.env.NETO_ADMIN_TOKEN = "operator-key";
    try {
      const { app } = await makeApp();
      const get = (key?: string) =>
        app.inject({ method: "GET", url: "/api/webhooks", headers: key ? { "x-neto-admin": key } : {} });
      assert.equal((await get()).statusCode, 401);
      assert.equal((await get("wrong")).statusCode, 401);
      assert.equal((await get("operator-key")).statusCode, 200);
    } finally {
      delete process.env.NETO_ADMIN_TOKEN;
    }
  });
});

describe("Inspection fields", () => {
  it("keep blank fields as 'Not recorded' and never invent a seal, temperature or inspector", async () => {
    const { call, createLoad } = await makeApp();
    const dock = ConsigneeVault.generateDockKey();
    const { load, tokens } = await createLoad();
    await call("POST", `/api/loads/${load.id}/dock-hash`, tokens.dock, { paymentHash: dock.paymentHash });
    await call("POST", `/api/loads/${load.id}/dispatch`, tokens.owner, {});
    await call("POST", `/api/loads/${load.id}/arrive-dock`, tokens.dock, {});
    await call("POST", `/api/loads/${load.id}/carrier-check`, tokens.dock, { dot: "DOT-3910421" });
    const res = await call("POST", `/api/loads/${load.id}/reveal-pod`, undefined, { preimage: dock.preimage });
    assert.equal(res.statusCode, 200, res.body);
    const body = res.body;
    assert.ok(!/Okafor|Bay B-14|Ambient \(Dry\)|-9\.2/.test(body), "invented inspection value present");
    const inspection = res.json().load.inspection;
    assert.equal(inspection.sealNumber, "Not recorded");
    assert.equal(inspection.reeferTempF, "Not recorded");
    assert.equal(inspection.inspectorName, "Not recorded");
  });
});

describe("Large JSON replies", () => {
  it("are gzipped when the client accepts gzip, and plain otherwise", async () => {
    const { app, call, createLoad } = await makeApp();
    for (let i = 0; i < 12; i++) await createLoad();
    const plain = await call("GET", "/api/state");
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.ok(plain.body.length > 16_384, `snapshot is ${plain.body.length} bytes`);

    const zipped = await app.inject({ method: "GET", url: "/api/state", headers: { "accept-encoding": "gzip, deflate" } });
    assert.equal(zipped.headers["content-encoding"], "gzip");
    assert.ok(zipped.rawPayload.length < plain.body.length / 3);
    const { gunzipSync } = await import("node:zlib");
    assert.deepEqual(JSON.parse(gunzipSync(zipped.rawPayload).toString("utf8")).loads.length, plain.json().loads.length);
  });
});
