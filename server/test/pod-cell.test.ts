import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterEach, describe, it } from "node:test";
import { ccc } from "@ckb-ccc/core";
import {
  computePodBundleHash,
  decodePodCellData,
  encodePodCellDataV2,
  podCellCapacityShannons,
  POD_PROTO_V1,
  POD_PROTO_V2,
  SimulatedCkbPodCellMinter,
  verifyPodCellOnChain,
  type PodCellInput,
} from "../src/ckb/pod-cell.js";
import { ConsigneeVault } from "../src/domain/consignee-vault.js";

const R = `0x${crypto.createHash("sha256").update("pod-cell-test-secret").digest("hex")}`;
const H = ConsigneeVault.sha256Hex(R);

const CKB_INPUT: PodCellInput = {
  loadId: "NT-3592",
  corridor: "Chicago, IL -> Atlanta, GA",
  paymentHash: H,
  preimage: R,
  sealNumber: "SL-DAL-505",
  reeferTempF: "34F",
  inspectorName: "R. Alvarez",
  shipperPaidCkb: 23.328,
  brokerFeeCkb: 1.728,
  brokerFeeBps: 800,
  carrierNetCkb: 21.6,
  detentionTicks: 3,
  detentionTotalCkb: 1.5,
  settledAt: "2026-12-17T18:31:48.975Z",
};
const NUSD_INPUT: PodCellInput = {
  ...CKB_INPUT,
  asset: "nUSD",
  shipperPaidCkb: 1620,
  brokerFeeCkb: 120,
  brokerFeeBps: 800,
  carrierNetCkb: 1500,
  detentionTotalCkb: 12.5,
};

// An ordinary secp256k1 lock has 20 bytes of args.
const LOCK = { args: `0x${"ab".repeat(20)}` };

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubRpc(data: string, lockArgs = LOCK.args, capacityShannons = 19_500_000_000n) {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          tx_status: { status: "committed", block_hash: `0x${"11".repeat(32)}` },
          transaction: {
            outputs: [
              {
                capacity: `0x${capacityShannons.toString(16)}`,
                lock: { code_hash: `0x${"22".repeat(32)}`, hash_type: "type", args: lockArgs },
              },
            ],
            outputs_data: [data],
          },
        },
      }),
      { status: 200 }
    )) as typeof fetch;
}

/** The record the version 1 minter wrote: JSON.stringify({ proto, ...input, podHash }). */
function oldCell(input: PodCellInput): string {
  const payload = { proto: POD_PROTO_V1, ...input, podHash: computePodBundleHash(input) };
  return `0x${Buffer.from(JSON.stringify(payload), "utf8").toString("hex")}`;
}

const TX = `0x${"ab".repeat(32)}`;

describe("compact receipt cell, version 2", () => {
  it("round trips a CKB load", () => {
    const podHash = computePodBundleHash(CKB_INPUT);
    const data = encodePodCellDataV2({ ...CKB_INPUT, podHash });
    const p = decodePodCellData(data);
    assert.equal(p.proto, POD_PROTO_V2);
    assert.equal(p.loadId, "NT-3592");
    assert.equal(p.asset, "CKB");
    assert.equal(p.podHash, podHash);
    assert.equal(p.paymentHash, H);
    assert.equal(p.preimage, R);
    assert.equal(p.carrierNetCkb, 21.6);
    assert.equal(p.brokerFeeCkb, 1.728);
    assert.equal(p.shipperPaidCkb, 23.328);
    assert.equal(p.brokerFeeBps, 800);
    assert.equal(p.detentionTotalCkb, 1.5);
    assert.equal(p.settledAt, "2026-12-17T18:31:48.000Z");
    assert.equal(ConsigneeVault.sha256Hex(p.preimage), p.paymentHash);
  });

  it("round trips an nUSD load with all six decimals", () => {
    const input = { ...NUSD_INPUT, detentionTotalCkb: 12.345678 };
    const data = encodePodCellDataV2({ ...input, podHash: computePodBundleHash(input) });
    const p = decodePodCellData(data);
    assert.equal(p.asset, "nUSD");
    assert.equal(p.carrierNetCkb, 1500);
    assert.equal(p.brokerFeeCkb, 120);
    assert.equal(p.shipperPaidCkb, 1620);
    assert.equal(p.brokerFeeBps, 800);
    assert.equal(p.detentionTotalCkb, 12.345678);
  });

  it("does not store the seal, temperature, inspector, corridor or tick count; they read back as null", () => {
    const data = encodePodCellDataV2({ ...CKB_INPUT, podHash: computePodBundleHash(CKB_INPUT) });
    const p = decodePodCellData(data);
    assert.equal(p.sealNumber, null);
    assert.equal(p.reeferTempF, null);
    assert.equal(p.inspectorName, null);
    assert.equal(p.corridor, null);
    assert.equal(p.detentionTicks, null);
    const text = Buffer.from(data).toString("latin1");
    assert.ok(!text.includes("SL-DAL-505") && !text.includes("Alvarez"));
  });

  it("stays at or under 160 bytes for a realistic load", () => {
    const data = encodePodCellDataV2({ ...CKB_INPUT, podHash: computePodBundleHash(CKB_INPUT) });
    assert.equal(data.length, 134);
    assert.ok(data.length <= 160);
    const long = { ...CKB_INPUT, loadId: "NT-1234567890123" };
    assert.ok(encodePodCellDataV2({ ...long, podHash: computePodBundleHash(long) }).length <= 160);
  });

  it("keeps the bundle hash over the full record, seal and inspector included", () => {
    const base = computePodBundleHash(CKB_INPUT);
    assert.notEqual(computePodBundleHash({ ...CKB_INPUT, sealNumber: "SL-OTHER" }), base);
    assert.notEqual(computePodBundleHash({ ...CKB_INPUT, inspectorName: "Someone Else" }), base);
    assert.notEqual(computePodBundleHash({ ...CKB_INPUT, reeferTempF: "40F" }), base);
  });

  it("a tampered R fails SHA256(R) = H", () => {
    const data = Buffer.from(encodePodCellDataV2({ ...CKB_INPUT, podHash: computePodBundleHash(CKB_INPUT) }));
    // R sits after version, asset, length, load id (7), podHash (32) and H (32).
    const rStart = 3 + 7 + 32 + 32;
    data[rStart + 5] ^= 0x01;
    const p = decodePodCellData(data);
    assert.notEqual(p.preimage, R);
    assert.notEqual(ConsigneeVault.sha256Hex(p.preimage), p.paymentHash);
  });

  it("refuses data of the wrong length and values that do not fit", () => {
    const data = encodePodCellDataV2({ ...CKB_INPUT, podHash: computePodBundleHash(CKB_INPUT) });
    assert.throws(() => decodePodCellData(data.subarray(0, data.length - 1)), /expected/);
    assert.throws(() => decodePodCellData(Buffer.concat([data, Buffer.from([0])])), /expected/);
    const podHash = computePodBundleHash(CKB_INPUT);
    assert.throws(() => encodePodCellDataV2({ ...CKB_INPUT, podHash, preimage: "0x1234" }), /32 byte/);
    assert.throws(() => encodePodCellDataV2({ ...CKB_INPUT, podHash, carrierNetCkb: -1 }), /non-negative/);
    assert.throws(() => encodePodCellDataV2({ ...CKB_INPUT, podHash, settledAt: "not a date" }), /valid date/);
  });
});

describe("old JSON receipts", () => {
  it("parses a version 1 CKB cell (no asset field) as CKB with every field present", () => {
    const hex = oldCell(CKB_INPUT);
    const bytes = Buffer.from(hex.slice(2), "hex").length;
    assert.ok(bytes > 450 && bytes < 700, `fixture is ${bytes} bytes`);
    const p = decodePodCellData(hex);
    assert.equal(p.proto, POD_PROTO_V1);
    assert.equal(p.asset, "CKB");
    assert.equal(p.corridor, "Chicago, IL -> Atlanta, GA");
    assert.equal(p.sealNumber, "SL-DAL-505");
    assert.equal(p.inspectorName, "R. Alvarez");
    assert.equal(p.detentionTicks, 3);
    assert.equal(p.settledAt, CKB_INPUT.settledAt);
  });

  it("parses a version 1 nUSD cell with its asset field", () => {
    const p = decodePodCellData(oldCell(NUSD_INPUT));
    assert.equal(p.asset, "nUSD");
    assert.equal(p.carrierNetCkb, 1500);
  });

  it("rejects data that is neither format", () => {
    assert.throws(() => decodePodCellData("0x00ff00"), /neither/);
    assert.throws(() => decodePodCellData(`0x${Buffer.from("{}").toString("hex")}`), /missing/);
    assert.throws(() => decodePodCellData("0x"), /empty/);
  });
});

describe("verifyPodCellOnChain reads both formats", () => {
  it("verifies a new compact cell and flags a tampered one", async () => {
    const good = `0x${encodePodCellDataV2({ ...CKB_INPUT, podHash: computePodBundleHash(CKB_INPUT) }).toString("hex")}`;
    stubRpc(good);
    const v = await verifyPodCellOnChain(TX);
    assert.equal(v.sha256Valid, true);
    assert.equal(v.payload.proto, POD_PROTO_V2);
    assert.equal(v.payload.sealNumber, null);
    assert.equal(v.capacityCkb, 195);

    const bad = Buffer.from(good.slice(2), "hex");
    bad[3 + 7 + 32 + 32 + 10] ^= 0xff;
    stubRpc(`0x${bad.toString("hex")}`);
    const t = await verifyPodCellOnChain(TX);
    assert.equal(t.sha256Valid, false);
  });

  it("verifies an old JSON cell and defaults a missing asset to CKB", async () => {
    stubRpc(oldCell(CKB_INPUT));
    const v = await verifyPodCellOnChain(TX);
    assert.equal(v.sha256Valid, true);
    assert.equal(v.payload.asset, "CKB");
    assert.equal(v.payload.sealNumber, "SL-DAL-505");
  });
});

describe("cell capacity", () => {
  it("is computed from the real data length plus the lock and grows with the data", () => {
    const small = podCellCapacityShannons(LOCK, 134);
    const big = podCellCapacityShannons(LOCK, 583);
    // 8 capacity bytes + 53 lock bytes + data, one CKB per byte.
    assert.equal(small, 195n * 100_000_000n);
    assert.equal(big, 644n * 100_000_000n);
    assert.ok(podCellCapacityShannons(LOCK, 135) - small === 100_000_000n);
    assert.ok(podCellCapacityShannons({ args: `0x${"ab".repeat(32)}` }, 134) > small);
  });

  it("matches the capacity ccc itself computes for the same cell", () => {
    const lock = { codeHash: `0x${"22".repeat(32)}`, hashType: "type" as const, args: LOCK.args };
    for (const len of [134, 160, 583]) {
      const out = ccc.CellOutput.from({ lock }, new Uint8Array(len));
      assert.equal(out.capacity, podCellCapacityShannons(LOCK, len));
    }
  });
});

describe("SimulatedCkbPodCellMinter", () => {
  it("mints the same payload shape with the compact data length", async () => {
    const res = await new SimulatedCkbPodCellMinter().mintPodReceiptCell(CKB_INPUT);
    assert.equal(res.dataBytesLength, 134);
    assert.equal(res.txStatus, "simulated");
    assert.equal(res.payload.proto, POD_PROTO_V2);
    assert.equal(res.payload.corridor, CKB_INPUT.corridor);
    assert.equal(res.payload.podHash, computePodBundleHash(CKB_INPUT));
    assert.equal(res.payload.sealNumber, "SL-DAL-505");
  });

  it("handles an nUSD load", async () => {
    const res = await new SimulatedCkbPodCellMinter().mintPodReceiptCell(NUSD_INPUT);
    assert.equal(res.payload.asset, "nUSD");
    assert.equal(res.dataBytesLength, 134);
  });
});
