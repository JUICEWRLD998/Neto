import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { NetoDatabase } from "../src/db.js";
import { ConsigneeVault } from "../src/domain/consignee-vault.js";
import { detentionDemoMapping, NetoCoordinator } from "../src/engine.js";
import { SandboxReplayGateway } from "../src/fiber/gateway.js";
import { lookupCarrier, mapQcMobile } from "../src/fmcsa.js";
import { buildPassport } from "../src/passport.js";
import { signPayload, validateWebhookUrl, verifySignature, WebhookService } from "../src/webhooks.js";

function makeTempDb(): NetoDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-test-"));
  return new NetoDatabase(path.join(dir, "test.db"));
}

async function makeCoord() {
  const gateway = new SandboxReplayGateway();
  await gateway.init();
  const coord = new NetoCoordinator(gateway, { db: makeTempDb() });
  await coord.init();
  return coord;
}

describe("FMCSA lookup", () => {
  it("uses the labelled demo directory without a web key and never claims FMCSA", async () => {
    delete process.env.FMCSA_WEBKEY;
    const ok = await lookupCarrier("DOT-3910421");
    assert.equal(ok.authority, "ACTIVE");
    assert.equal(ok.legalName, "Kofi Haulage LLC");
    assert.equal(ok.source, "DEMO_DIRECTORY");
    assert.equal((await lookupCarrier("1034992")).authority, "INACTIVE");
    const nf = await lookupCarrier("9999999");
    assert.equal(nf.authority, "NOT_FOUND");
    assert.equal(nf.source, "DEMO_DIRECTORY");
  });

  it("maps QCMobile bodies", () => {
    const t = "2026-01-01T00:00:00Z";
    const active = mapQcMobile("DOT-1234567", { content: { carrier: { allowedToOperate: "Y", legalName: "ACME", statusCode: "A" } } }, t);
    assert.equal(active.authority, "ACTIVE");
    assert.equal(active.source, "FMCSA_QCMOBILE");
    assert.equal(mapQcMobile("DOT-1234567", { content: { carrier: { allowedToOperate: "N" } } }, t).authority, "INACTIVE");
    assert.equal(mapQcMobile("DOT-1234567", { content: [] }, t).authority, "NOT_FOUND");
  });

  it("refuses release when FMCSA says INACTIVE, even if the DOT matches the payee", async () => {
    const coord = await makeCoord();
    const load = coord.createLoad({
      origin: "A",
      destination: "B",
      equipment: "53' Reefer",
      carrierName: "Redline Freight Co (DOT-1034992)",
      carrierNetCkb: 50,
      brokerFeeBps: 800,
    });
    const dock = ConsigneeVault.generateDockKey();
    await coord.dispatchAndLock(load.id, dock.paymentHash);
    const checked = await coord.checkCarrierAtDock(load.id, "DOT-1034992");
    assert.equal(checked.carrierCheck?.match, true);
    assert.equal(checked.carrierCheck?.fmcsa?.authority, "INACTIVE");
    await assert.rejects(() => coord.revealPodAndSettle(load.id, dock.preimage), /INACTIVE/);
    coord.shutdown();
  });

  it("does not block on NOT_FOUND from the demo directory", async () => {
    const coord = await makeCoord();
    const load = coord.createLoad({
      origin: "A",
      destination: "B",
      equipment: "53' Reefer",
      carrierName: "Unlisted Haul (DOT-5550001)",
      carrierNetCkb: 50,
      brokerFeeBps: 800,
    });
    const dock = ConsigneeVault.generateDockKey();
    await coord.dispatchAndLock(load.id, dock.paymentHash);
    await coord.checkCarrierAtDock(load.id, "DOT-5550001");
    assert.equal((await coord.revealPodAndSettle(load.id, dock.preimage)).status, "SETTLED");
    coord.shutdown();
  });
});

describe("Webhooks", () => {
  it("validates urls and blocks private targets by default", async () => {
    delete process.env.NETO_ALLOW_PRIVATE_WEBHOOKS;
    await assert.rejects(() => validateWebhookUrl("ftp://example.com/x"), /http/);
    await assert.rejects(() => validateWebhookUrl("http://localhost:9/x"), /private/);
    await assert.rejects(() => validateWebhookUrl("http://192.168.1.4/x"), /private/);
    await assert.rejects(() => validateWebhookUrl("http://169.254.169.254/"), /private/);
    await assert.rejects(() => validateWebhookUrl("not a url"), /valid/);
    process.env.NETO_ALLOW_PRIVATE_WEBHOOKS = "1";
    assert.ok(await validateWebhookUrl("http://127.0.0.1:9/x"));
    delete process.env.NETO_ALLOW_PRIVATE_WEBHOOKS;
  });

  it("signs deliveries with HMAC and never lists the secret", async () => {
    process.env.NETO_ALLOW_PRIVATE_WEBHOOKS = "1";
    const received: Array<{ headers: http.IncomingHttpHeaders; body: string }> = [];
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        received.push({ headers: req.headers, body });
        res.writeHead(200).end("ok");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;

    try {
      const svc = new WebhookService(makeTempDb());
      const created = await svc.create(`http://127.0.0.1:${port}/hook`);
      assert.match(created.secret!, /^[0-9a-f]{64}$/);
      assert.equal("secret" in svc.list()[0], false);

      const ping = await svc.ping(created.id);
      assert.deepEqual(ping, { ok: true, status: 200 });
      assert.equal(received.length, 1);
      const h = received[0].headers;
      assert.equal(h["x-neto-event"], "ping");
      assert.ok(h["x-neto-delivery"]);
      assert.equal(h["x-neto-signature"], signPayload(created.secret!, h["x-neto-timestamp"] as string, received[0].body));
      assert.equal(verifySignature(created.secret!, h["x-neto-timestamp"] as string, received[0].body, h["x-neto-signature"] as string), true);
      assert.equal(verifySignature("wrong", h["x-neto-timestamp"] as string, received[0].body, h["x-neto-signature"] as string), false);
      assert.equal(svc.list()[0].lastStatus, 200);
      assert.equal(svc.remove(created.id), true);
      assert.equal(svc.list().length, 0);
    } finally {
      server.close();
      delete process.env.NETO_ALLOW_PRIVATE_WEBHOOKS;
    }
  });

  it("fires load.settled on settlement and a dead endpoint cannot break it", async () => {
    process.env.NETO_ALLOW_PRIVATE_WEBHOOKS = "1";
    const events: string[] = [];
    const server = http.createServer((req, res) => {
      events.push(String(req.headers["x-neto-event"]));
      req.resume();
      res.writeHead(200).end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const coord = await makeCoord();
      await coord.webhooks.create(`http://127.0.0.1:${port}/ok`);
      await coord.webhooks.create("http://127.0.0.1:1/dead");
      const dock = ConsigneeVault.generateDockKey();
      await coord.dispatchAndLock("NT-4091", dock.paymentHash);
      await coord.checkCarrierAtDock("NT-4091", "DOT-3910421");
      const settled = await coord.revealPodAndSettle("NT-4091", dock.preimage);
      assert.equal(settled.status, "SETTLED");
      await new Promise((r) => setTimeout(r, 300));
      assert.deepEqual(events, ["load.settled"]);
      coord.shutdown();
    } finally {
      server.close();
      delete process.env.NETO_ALLOW_PRIVATE_WEBHOOKS;
    }
  });
});

describe("Passport", () => {
  it("counts only non-simulated receipts of loads paid to that DOT", async () => {
    const coord = await makeCoord();
    const dock = ConsigneeVault.generateDockKey();
    await coord.dispatchAndLock("NT-4091", dock.paymentHash);
    await coord.checkCarrierAtDock("NT-4091", "DOT-3910421");
    await coord.revealPodAndSettle("NT-4091", dock.preimage);
    const { loads, receipts } = coord.getPassportSource();

    // sandbox minter produces SIMULATED_P1_STUB receipts, which must not count
    assert.equal(receipts.some((r) => r.source === "SIMULATED_P1_STUB"), true);
    assert.equal(buildPassport("DOT-3910421", loads, receipts.filter((r) => r.source === "SIMULATED_P1_STUB"), null).loadsDelivered, 0);

    const real = receipts.filter((r) => r.source === "SIMULATED_P1_STUB").map((r) => ({ ...r, source: "REAL_PUDGE_LIVE" as const }));
    const p = buildPassport("DOT-3910421", loads, real, null);
    assert.equal(p.loadsDelivered, 1);
    assert.equal(p.totalFreightCkb, 100);
    assert.equal(p.ownNodeSettles, 0);
    assert.ok(p.avgSettleMs !== null);
    assert.equal(p.legalName, "Kofi Haulage LLC");

    const other = buildPassport("DOT-7777777", loads, real, null);
    assert.equal(other.loadsDelivered, 0);
    assert.equal(other.avgSettleMs, null);
    assert.deepEqual(other.receipts, []);
    coord.shutdown();
  });
});

describe("Load creation inputs", () => {
  it("maps real-world detention terms onto the demo clock", () => {
    // 2h free = 5s demo; $60/h = $1/min tick = 1/15 CKB
    assert.deepEqual(detentionDemoMapping(2, 60), { freeTimeSec: 5, detentionRateCkbPerTick: 0.0667 });
    assert.deepEqual(detentionDemoMapping(), {});
    assert.throws(() => detentionDemoMapping(-1), /detentionFreeHours/);
    assert.throws(() => detentionDemoMapping(2, 0), /detentionRateUsdPerHour/);
  });

  it("stores carrierAddress and applies the mapping on createLoad", async () => {
    const coord = await makeCoord();
    const load = coord.createLoad({
      origin: "A",
      destination: "B",
      equipment: "Dry van",
      carrierNetCkb: 50,
      brokerFeeBps: 800,
      carrierAddress: "ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqf0",
      detentionFreeHours: 4,
      detentionRateUsdPerHour: 90,
    });
    assert.equal(load.carrierAddress?.startsWith("ckt1"), true);
    assert.equal(load.freeTimeTotalSec, 10);
    assert.equal(load.detentionRateCkbPerTick, 0.1);
    coord.shutdown();
  });
});
