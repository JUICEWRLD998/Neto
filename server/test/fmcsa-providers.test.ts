import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Readable } from "node:stream";
import { NetoDatabase } from "../src/db.js";
import { ConsigneeVault } from "../src/domain/consignee-vault.js";
import { NetoCoordinator } from "../src/engine.js";
import { SandboxReplayGateway } from "../src/fiber/gateway.js";
import { clearFmcsaCache, getFmcsaStatus, lookupCarrier, parseCsvStream, reloadCensusSnapshot } from "../src/fmcsa.js";

const ENV_KEYS = ["FMCSA_WEBKEY", "FMCSA_SOCRATA", "FMCSA_SOCRATA_TOKEN", "FMCSA_CENSUS_CSV"] as const;
const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

interface Call {
  url: string;
  headers: Record<string, string>;
}
let calls: Call[] = [];

function stubFetch(handler: (url: string) => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k.toLowerCase()] = v));
    calls.push({ url, headers });
    return handler(url);
  }) as typeof fetch;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const isQc = (u: string) => u.includes("mobile.fmcsa.dot.gov");
const isSocrata = (u: string) => u.includes("data.transportation.gov");

beforeEach(() => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  calls = [];
  clearFmcsaCache();
  reloadCensusSnapshot();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  clearFmcsaCache();
  reloadCensusSnapshot();
});

// Header order differs from the real export, one lowercase header, quoted commas, a doubled quote,
// a newline inside quotes, CRLF line endings and a BOM. 5 data rows.
const CSV =
  "\ufeffSTATUS_CODE,legal_name,DOT_NUMBER,DBA_NAME,DOCKET1PREFIX,DOCKET1\r\n" +
  'A,"ACME FREIGHT, LLC",1111111,"ACME ""FAST"" LINES",MC,222222\r\n' +
  'I,REVOKED HAULERS INC,2222222,,MC,333333\r\n' +
  'A,"MULTI\nLINE CARRIER",3333333,,,\r\n' +
  "X,STRANGE STATUS CO,4444444,,,\r\n" +
  'A,"""QUOTED"" CO, INC",0005555555,,,\r\n';

function writeCsv(content = CSV): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-fmcsa-"));
  const file = path.join(dir, "census.csv");
  fs.writeFileSync(file, content, "utf8");
  return file;
}

function makeTempDb(): NetoDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neto-test-"));
  return new NetoDatabase(path.join(dir, "test.db"));
}

async function settleAtDock(dotDigits: string) {
  const gateway = new SandboxReplayGateway();
  await gateway.init();
  const coord = new NetoCoordinator(gateway, { db: makeTempDb() });
  await coord.init();
  const load = coord.createLoad({
    shipperName: "S",
    brokerName: "B",
    carrierName: `Carrier (DOT-${dotDigits})`,
    dockName: "D",
    origin: "Chicago, IL",
    destination: "Atlanta, GA",
    equipment: "53' Reefer",
    carrierNetCkb: 50,
    brokerFeeBps: 800,
  });
  const dock = ConsigneeVault.generateDockKey();
  await coord.dispatchAndLock(load.id, dock.paymentHash);
  await coord.checkCarrierAtDock(load.id, `DOT-${dotDigits}`);
  return { coord, load, dock };
}

describe("CSV parser", () => {
  it("positive control: parses a known fixture to a known row count", async () => {
    const rows: string[][] = [];
    const n = await parseCsvStream(Readable.from([CSV.slice(0, 40), CSV.slice(40, 130), CSV.slice(130)]), (r) => rows.push(r));
    assert.equal(n, 6); // header + 5 data rows, even with chunk splits mid-field
    assert.equal(rows.length, 6);
    assert.equal(rows[0]![0], "STATUS_CODE"); // BOM stripped
    assert.equal(rows[1]![1], "ACME FREIGHT, LLC"); // quoted comma
    assert.equal(rows[1]![3], 'ACME "FAST" LINES'); // doubled quote
    assert.equal(rows[3]![1], "MULTI\nLINE CARRIER"); // newline inside quotes
    assert.equal(rows[5]![1], '"QUOTED" CO, INC');
    assert.ok(rows.every((r) => r.length === 6));
  });
});

describe("FMCSA provider chain", () => {
  it("QCMobile wins when a web key is set and no other provider is called", async () => {
    process.env.FMCSA_WEBKEY = "k";
    stubFetch(() => json({ content: { carrier: { allowedToOperate: "Y", legalName: "ACME" } } }));
    const r = await lookupCarrier("DOT-1111111");
    assert.equal(r.source, "FMCSA_QCMOBILE");
    assert.equal(r.authority, "ACTIVE");
    assert.equal(calls.length, 1);
    assert.ok(isQc(calls[0]!.url));
  });

  it("QCMobile NOT_FOUND is authoritative: the chain stops there", async () => {
    process.env.FMCSA_WEBKEY = "k";
    stubFetch(() => new Response("", { status: 404 }));
    const r = await lookupCarrier("DOT-1111111");
    assert.equal(r.authority, "NOT_FOUND");
    assert.equal(r.source, "FMCSA_QCMOBILE");
    assert.equal(calls.length, 1);
  });

  it("QCMobile failure falls through to open data", async () => {
    process.env.FMCSA_WEBKEY = "k";
    stubFetch((u) => (isQc(u) ? new Response("", { status: 500 }) : json([{ dot_number: "1111111", legal_name: "ACME", status_code: "A" }])));
    const r = await lookupCarrier("DOT-1111111");
    assert.equal(r.source, "FMCSA_OPEN_DATA");
    assert.equal(r.authority, "ACTIVE");
    assert.equal(r.legalName, "ACME");
    assert.deepEqual(calls.map((c) => isQc(c.url)), [true, false]);
  });

  it("open data 403 falls through to the CSV snapshot, which answers", async () => {
    process.env.FMCSA_CENSUS_CSV = writeCsv();
    stubFetch(() => new Response("forbidden", { status: 403 }));
    const r = await lookupCarrier("DOT-1111111");
    assert.equal(calls.length, 1);
    assert.ok(isSocrata(calls[0]!.url));
    assert.equal(r.source, "FMCSA_CENSUS_SNAPSHOT");
    assert.equal(r.authority, "ACTIVE");
    assert.equal(r.legalName, "ACME FREIGHT, LLC");
    assert.equal(r.mc, "MC-222222");
    assert.ok(r.dataAsOf && !Number.isNaN(Date.parse(r.dataAsOf)));
    assert.ok(!Number.isNaN(Date.parse(r.checkedAt)));
  });

  it("429, 5xx and a timeout all count as unavailable", async () => {
    for (const make of [
      () => new Response("", { status: 429 }),
      () => new Response("", { status: 503 }),
      () => {
        throw Object.assign(new Error("slow"), { name: "TimeoutError" });
      },
    ]) {
      clearFmcsaCache();
      stubFetch(make as () => Response);
      const r = await lookupCarrier("DOT-1111111");
      assert.equal(r.authority, "UNVERIFIED");
      assert.equal(r.source, "NOT_CONFIGURED");
      assert.match(r.reason ?? "", /No FMCSA provider answered/);
    }
  });

  it("nothing configured: UNVERIFIED with a plain reason, no network call", async () => {
    process.env.FMCSA_SOCRATA = "off";
    stubFetch(() => json([]));
    const r = await lookupCarrier("DOT-1111111");
    assert.equal(calls.length, 0);
    assert.equal(r.authority, "UNVERIFIED");
    assert.equal(r.source, "NOT_CONFIGURED");
    assert.match(r.reason ?? "", /No FMCSA provider is configured/);
  });

  it("open data NOT_FOUND falls through; snapshot hit beats it", async () => {
    process.env.FMCSA_CENSUS_CSV = writeCsv();
    stubFetch(() => json([]));
    const r = await lookupCarrier("DOT-2222222");
    assert.equal(r.source, "FMCSA_CENSUS_SNAPSHOT");
    assert.equal(r.authority, "INACTIVE");
  });

  it("unknown or unclear status is UNVERIFIED, not guessed", async () => {
    process.env.FMCSA_CENSUS_CSV = writeCsv();
    process.env.FMCSA_SOCRATA = "off";
    const r = await lookupCarrier("DOT-4444444");
    assert.equal(r.authority, "UNVERIFIED");
    assert.equal(r.source, "FMCSA_CENSUS_SNAPSHOT");
    assert.equal(r.legalName, "STRANGE STATUS CO");
    assert.ok(r.reason);
  });

  it("snapshot handles quoted commas, multi-line names and leading zeros in the DOT", async () => {
    process.env.FMCSA_CENSUS_CSV = writeCsv();
    process.env.FMCSA_SOCRATA = "off";
    assert.equal((await lookupCarrier("DOT-3333333")).legalName, "MULTI\nLINE CARRIER");
    assert.equal((await lookupCarrier("5555555")).legalName, '"QUOTED" CO, INC');
    assert.equal((await lookupCarrier("1111111")).legalName, "ACME FREIGHT, LLC");
  });

  it("snapshot logs one line with the row count and never the rows", async () => {
    process.env.FMCSA_CENSUS_CSV = writeCsv();
    process.env.FMCSA_SOCRATA = "off";
    const lines: string[] = [];
    const realLog = console.log;
    console.log = (...a: unknown[]) => void lines.push(a.join(" "));
    try {
      await lookupCarrier("DOT-1111111");
      await lookupCarrier("DOT-2222222");
    } finally {
      console.log = realLog;
    }
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, /5 rows/);
    assert.ok(!lines[0]!.includes("ACME"));
  });

  it("a missing census file is unavailable, not a crash", async () => {
    process.env.FMCSA_CENSUS_CSV = path.join(os.tmpdir(), "neto-does-not-exist.csv");
    process.env.FMCSA_SOCRATA = "off";
    const r = await lookupCarrier("DOT-1111111");
    assert.equal(r.authority, "UNVERIFIED");
    assert.match(r.reason ?? "", /census file not found/);
  });

  it("snapshot NOT_FOUND is reported but is not authoritative", async () => {
    process.env.FMCSA_CENSUS_CSV = writeCsv();
    process.env.FMCSA_SOCRATA = "off";
    const r = await lookupCarrier("DOT-9999999");
    assert.equal(r.authority, "NOT_FOUND");
    assert.equal(r.source, "FMCSA_CENSUS_SNAPSHOT");
    assert.match(r.reason ?? "", /does not block/);
  });
});

describe("FMCSA open data request", () => {
  it("sends the honest User-Agent and no token header when no token is set", async () => {
    stubFetch(() => json([{ legal_name: "ACME", status_code: "A" }]));
    await lookupCarrier("DOT-1111111");
    assert.equal(calls.length, 1);
    const c = calls[0]!;
    assert.ok(c.url.startsWith("https://data.transportation.gov/resource/az4n-8mr2.json?dot_number=1111111"));
    assert.equal(c.headers["user-agent"], "Neto/1.0 (carrier authority check)");
    assert.ok(!("x-app-token" in c.headers));
    assert.ok(!/mozilla|chrome|safari/i.test(c.headers["user-agent"]!));
  });

  it("sends X-App-Token only when FMCSA_SOCRATA_TOKEN is set", async () => {
    process.env.FMCSA_SOCRATA_TOKEN = "tok-abc";
    stubFetch(() => json([{ legal_name: "ACME", status_code: "A" }]));
    await lookupCarrier("DOT-1111111");
    assert.equal(calls[0]!.headers["x-app-token"], "tok-abc");
    assert.equal(calls[0]!.headers["user-agent"], "Neto/1.0 (carrier authority check)");
  });
});

describe("What blocks release", () => {
  it("NOT_FOUND from open data does not block release", async () => {
    stubFetch(() => json([]));
    const { coord, load, dock } = await settleAtDock("6060606");
    assert.equal(load.id.length > 0, true);
    const settled = await coord.revealPodAndSettle(load.id, dock.preimage);
    assert.equal(settled.status, "SETTLED");
    coord.shutdown();
  });

  it("UNVERIFIED (open data unavailable) does not block release", async () => {
    stubFetch(() => new Response("", { status: 403 }));
    const { coord, load, dock } = await settleAtDock("6060607");
    assert.equal((await coord.revealPodAndSettle(load.id, dock.preimage)).status, "SETTLED");
    coord.shutdown();
  });

  it("INACTIVE from open data blocks release", async () => {
    stubFetch(() => json([{ dot_number: "7070707", legal_name: "REVOKED CO", status_code: "I" }]));
    const { coord, load, dock } = await settleAtDock("7070707");
    await assert.rejects(() => coord.revealPodAndSettle(load.id, dock.preimage), /INACTIVE/);
    coord.shutdown();
  });

  it("INACTIVE from the CSV snapshot blocks release", async () => {
    process.env.FMCSA_CENSUS_CSV = writeCsv();
    process.env.FMCSA_SOCRATA = "off";
    const { coord, load, dock } = await settleAtDock("2222222");
    await assert.rejects(() => coord.revealPodAndSettle(load.id, dock.preimage), /INACTIVE/);
    coord.shutdown();
  });

  it("NOT_FOUND from QCMobile still blocks release", async () => {
    process.env.FMCSA_WEBKEY = "k";
    stubFetch(() => new Response("", { status: 404 }));
    const { coord, load, dock } = await settleAtDock("8080808");
    await assert.rejects(() => coord.revealPodAndSettle(load.id, dock.preimage), /NOT FOUND/i);
    coord.shutdown();
  });
});

describe("GET status shape", () => {
  it("reports providers and last results with no secrets", async () => {
    const csv = writeCsv();
    process.env.FMCSA_WEBKEY = "SECRET-WEBKEY-123";
    process.env.FMCSA_SOCRATA_TOKEN = "SECRET-TOKEN-456";
    process.env.FMCSA_CENSUS_CSV = csv;
    stubFetch((u) => (isQc(u) ? new Response("", { status: 500 }) : new Response("", { status: 403 })));
    await lookupCarrier("DOT-1111111");
    const status = getFmcsaStatus();
    assert.deepEqual(status.providers.map((p) => p.id), ["qcmobile", "socrata", "census_snapshot"]);
    assert.ok(status.providers.every((p) => p.configured));
    assert.equal(status.providers[0]!.lastResult?.outcome, "unavailable");
    assert.equal(status.providers[1]!.lastResult?.outcome, "unavailable");
    assert.equal(status.providers[2]!.lastResult?.outcome, "answered");
    const text = JSON.stringify(status);
    for (const secret of ["SECRET-WEBKEY-123", "SECRET-TOKEN-456", csv, path.dirname(csv)]) {
      assert.ok(!text.includes(secret), `status leaked ${secret}`);
    }
  });
});
