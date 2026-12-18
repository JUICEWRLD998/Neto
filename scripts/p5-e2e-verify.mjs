/**
 * Neto P5 Full Live Pudge Testnet E2E & Failure-Mode Verification Suite
 *
 * Exercises all four production paths against the live Neto API + 3 fnn v0.10.1 Pudge nodes:
 *  1. Happy Path + Failure Mode 1 (Rogue Broker Theft Rejected) + Live Detention Ticks + Atomic POD + On-chain CKB Cell
 *  2. Failure Mode 2 (Rejected / Damaged Cargo at Dock -> cancel_invoice instant unlock)
 *  3. Failure Mode 3 (Insufficient Channel Liquidity -> HTTP 409 with exact shortfall CKB & zero state corruption)
 *  4. Live Treasury & Off-Chain Channel Rebalance
 *
 * Needs the API started with NETO_DEMO_TOOLS=1: attack-broker and rebalance are test tools that are off by default,
 * and Scenarios A to F run in "pool" mode (Neto's test nodes pay), which is also a test path.
 * Scenario F settles a load in nUSD, the test stablecoin issued on Pudge (needs the three nUSD channels open).
 * Scenario G funds a load from a SEPARATE throwaway wallet with a real on-chain deposit, checks the carrier address is
 * paid on chain after settle, and checks a funded draft is refunded on cancel. Before the first run:
 *   node scripts/make-test-wallet.mjs --fund 600
 * Creates 8 loads in total (the API allows 20 per IP per hour; override with NETO_MAX_LOADS_PER_HOUR).
 *
 * Writes verified evidence to evidence/p5-e2e-proof.json.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ccc } from "@ckb-ccc/core";

const API = process.env.NETO_API_URL ?? "http://127.0.0.1:4000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** What the dock's device does: make R locally, publish only H = SHA256(R). */
function dockKey() {
  const preimage = `0x${crypto.randomBytes(32).toString("hex")}`;
  const paymentHash = `0x${crypto.createHash("sha256").update(Buffer.from(preimage.slice(2), "hex")).digest("hex")}`;
  return { preimage, paymentHash };
}

/** `token` is sent as X-Neto-Token: the owner token to dispatch, the dock token for the dock's actions. */
async function req(method, route, body, token) {
  const res = await fetch(`${API}${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { "X-Neto-Token": token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, ok: res.ok, data: json };
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

const proof = {
  verifiedAt: new Date().toISOString(),
  apiBase: API,
  scenarios: {},
};

// 0. Health & Live Mode Check
const health = await req("GET", "/api/health");
assert(health.ok && health.data.engineMode === "LIVE_FIBER_TESTNET", `Expected LIVE_FIBER_TESTNET, got ${JSON.stringify(health.data)}`);
console.log("[0/4] Health OK:", health.data.engineMode, `(${health.data.nodes.length} live fnn v0.10.1 nodes)`);
console.log("NOTE: this suite uses test tools (attack-broker, rebalance, pool funding). The API must run with NETO_DEMO_TOOLS=1.");
assert(health.data.demoTools === true, "The API has test tools disabled. Restart it with NETO_DEMO_TOOLS=1 and run the suite again.");

// Cleanly settle/rebalance any leftover active holds before running clean suite
await req("POST", "/api/channels/rebalance", {});

// The receiving dock makes R on its own device and gives Neto only H = SHA256(R).
const keyA = dockKey();

// Test parties: labelled as tests, with a USDOT number no real carrier holds.
// Scenarios A to F use the pool path, so they need no deposit. Scenario G overrides this with "wallet".
const PARTIES = {
  fundingMode: "pool",
  shipperName: "E2E test shipper",
  brokerName: "Neto testnet broker node",
  carrierName: "E2E test carrier",
  carrierDot: "99000001",
  dockName: "E2E test dock",
};

// 1. Scenario A: Full Happy Path + Rogue Broker Rejection + Live Detention + Atomic POD + CKB Cell
// Scenario A uses the dock-first flow: draft, the dock registers H, the owner locks escrow.
const draftA = await req("POST", "/api/loads", {
  ...PARTIES,
  origin: "Dallas, TX",
  destination: "Memphis, TN",
  equipment: "53' Dry Van",
  carrierNetCkb: 35,
  brokerFeeBps: 600, // 6.0% dynamic hop fee!
  freeTimeSec: 3,
  detentionRateCkbPerTick: 0.5,
});
assert(draftA.ok && draftA.data.load.status === "DRAFT", `Create draft failed: ${JSON.stringify(draftA.data)}`);
const loadAId = draftA.data.load.id;
const tokensA = draftA.data.tokens;
assert(tokensA?.owner && tokensA?.dock, "Create response carries no tokens");

// Access control: no token, or the wrong role's token, changes nothing
const noToken = await req("POST", `/api/loads/${loadAId}/dispatch`, {});
assert(noToken.status === 401 && noToken.data.code === "TOKEN_REQUIRED", `Expected 401 TOKEN_REQUIRED, got ${noToken.status}`);
const wrongRole = await req("POST", `/api/loads/${loadAId}/dispatch`, {}, tokensA.dock);
assert(wrongRole.status === 403 && wrongRole.data.code === "TOKEN_INVALID", `Expected 403 TOKEN_INVALID, got ${wrongRole.status}`);
const tooEarly = await req("POST", `/api/loads/${loadAId}/dispatch`, {}, tokensA.owner);
assert(tooEarly.status === 409 && tooEarly.data.code === "DOCK_HASH_MISSING", `Expected 409 DOCK_HASH_MISSING, got ${tooEarly.status}`);

const registeredA = await req("POST", `/api/loads/${loadAId}/dock-hash`, { paymentHash: keyA.paymentHash }, tokensA.dock);
assert(registeredA.ok && registeredA.data.load.dockHashSource === "dock-device", `Dock hash failed: ${JSON.stringify(registeredA.data)}`);
const createdA = await req("POST", `/api/loads/${loadAId}/dispatch`, {}, tokensA.owner);
assert(createdA.ok, `Dispatch failed: ${JSON.stringify(createdA.data)}`);
assert(createdA.data.load.status === "LOCKED", "Expected LOCKED");
assert(createdA.data.load.paymentHash === keyA.paymentHash, "Escrow is not locked to the dock's hash");
console.log(`[1/4] Scenario A locked #${loadAId} to the dock's own hash: ${createdA.data.load.shipperTotalCkb} CKB (6.0% broker fee)`);

// Failure Mode 1: Rogue Broker Attack
const attack = await req("POST", `/api/loads/${loadAId}/attack-broker`, {});
assert(attack.ok && attack.data.rejected === true, "Expected rogue broker claim rejection");
console.log("      Failure Mode 1 (Rogue Broker): REJECTED by fnn ->", attack.data.error);

// Dock check-in + live detention ticks
const arrive = await req("POST", `/api/loads/${loadAId}/arrive-dock`, {}, tokensA.dock);
assert(arrive.ok && arrive.data.load.status === "AT_DOCK", "Expected AT_DOCK");
console.log("      Checked in at dock; waiting 7.5s for free window + live keysend detention ticks...");
await sleep(7500);

const midState = await req("GET", "/api/state");
const midLoadA = midState.data.loads.find((l) => l.id === loadAId);
assert(midLoadA && midLoadA.detentionTicksCount >= 1, `Expected >=1 live detention tick, got ${midLoadA?.detentionTicksCount}`);
console.log(`      Live Detention: ${midLoadA.detentionTicksCount} ticks (+${midLoadA.detentionTotalCkb} CKB, 0% broker skim)`);

// A forged release key is refused by the SHA256(R) == H check
const forgedRelease = await req("POST", `/api/loads/${loadAId}/reveal-pod`, { preimage: "0x" + "22".repeat(32) });
assert(forgedRelease.status === 400, "Expected forged release key refused");
assert(/does not match/.test(forgedRelease.data.error), `Forged key refused for the wrong reason: ${forgedRelease.data.error}`);
// Double-broker check at the door: wrong carrier keeps the key withheld, right carrier clears it
const wrongCarrier = await req("POST", `/api/loads/${loadAId}/carrier-check`, { dot: "DOT-7777777" }, tokensA.dock);
assert(wrongCarrier.ok && wrongCarrier.data.load.carrierCheck.match === false, "Expected carrier mismatch");
const blockedRelease = await req("POST", `/api/loads/${loadAId}/reveal-pod`, { preimage: keyA.preimage });
assert(blockedRelease.status === 400, `Expected release refused after carrier mismatch, got ${blockedRelease.status}`);
const rightCarrier = await req("POST", `/api/loads/${loadAId}/carrier-check`, { dot: "DOT-99000001" }, tokensA.dock);
assert(rightCarrier.ok && rightCarrier.data.load.carrierCheck.match === true, "Expected carrier match");
console.log("      Carrier mismatch at the door: key withheld; forged key refused; right carrier verified");

// Sign POD & settle atomically + mint CKB Cell
const settledA = await req("POST", `/api/loads/${loadAId}/reveal-pod`, {
  preimage: keyA.preimage,
  sealNumber: "SL-DAL-505",
  reeferTempF: "Dry Spec OK",
  inspectorName: "M. Reyes · Gate 7",
});
assert(settledA.ok && settledA.data.load.status === "SETTLED", `Expected SETTLED: ${JSON.stringify(settledA.data)}`);
const cellTx = settledA.data.load.ckbReceiptTxHash;
assert(cellTx && cellTx.startsWith("0x"), "Missing CKB POD Receipt Cell tx hash");
console.log(`      Settled in ${settledA.data.load.settleElapsedMs}ms | CKB Cell: ${cellTx}`);

// Wait up to 35s for Pudge Testnet cell to become retrievable & verified via RPC
let verifiedCell = null;
for (let i = 0; i < 12; i++) {
  await sleep(3000);
  const v = await req("GET", `/api/receipts/verify/${cellTx}`);
  if (v.ok && v.data.sha256Valid) {
    verifiedCell = v.data;
    if (v.data.txStatus === "committed") break;
  }
}
assert(verifiedCell && verifiedCell.sha256Valid, "Could not verify CKB POD Cell via Pudge RPC");
console.log(`      RPC Verified: status=${verifiedCell.txStatus}, sha256Valid=${verifiedCell.sha256Valid}, seal=${verifiedCell.payload.sealNumber}`);

proof.scenarios.happyPathAndRogueBroker = {
  loadId: loadAId,
  brokerFeeBps: 600,
  rogueBrokerRejected: true,
  rogueBrokerRpcError: attack.data.error,
  detentionTicks: settledA.data.load.detentionTicksCount,
  detentionTotalCkb: settledA.data.load.detentionTotalCkb,
  settleElapsedMs: settledA.data.load.settleElapsedMs,
  ckbReceiptTxHash: cellTx,
  ckbTxStatus: verifiedCell.txStatus,
  sha256Valid: verifiedCell.sha256Valid,
  sealNumber: verifiedCell.payload.sealNumber,
  dockKeyMadeByClient: true,
  dockHashSource: createdA.data.load.dockHashSource,
  serverSawOnlyHashBeforeRelease: createdA.data.load.preimageRevealed === null,
  tokenChecks: {
    dispatchWithoutToken: noToken.status,
    dispatchWithDockToken: wrongRole.status,
    dispatchBeforeDockHash: tooEarly.data.code,
  },
};

proof.scenarios.doubleBrokerCaughtAtDock = {
  loadId: loadAId,
  payeeDot: wrongCarrier.data.load.carrierCheck.expectedDot,
  wrongCarrierAtDoor: wrongCarrier.data.load.carrierCheck.presentedDot,
  releaseRefusedHttpStatus: blockedRelease.status,
  releaseRefusedError: blockedRelease.data.error,
  forgedKeyHttpStatus: forgedRelease.status,
  forgedKeyError: forgedRelease.data.error,
  rightCarrierVerified: rightCarrier.data.load.carrierCheck.match,
};

// 2. Scenario B (Failure Mode 2): Rejected / Damaged Cargo -> cancel_invoice instant unlock
const createdB = await req("POST", "/api/loads", {
  ...PARTIES,
  origin: "Miami, FL",
  destination: "Charlotte, NC",
  equipment: "53' Reefer",
  carrierNetCkb: 25,
  brokerFeeBps: 800,
  freeTimeSec: 5,
  dispatchImmediately: true,
  paymentHash: dockKey().paymentHash,
});
assert(createdB.ok && createdB.data.load.status === "LOCKED", `Scenario B lock failed: ${JSON.stringify(createdB.data)}`);
const loadBId = createdB.data.load.id;
const rejectedB = await req(
  "POST",
  `/api/loads/${loadBId}/reject-load`,
  { reason: "Broken trailer seal SL-991", inspectorName: "R. Chen · Bay 2" },
  createdB.data.tokens.dock
);
assert(rejectedB.ok && rejectedB.data.load.status === "CANCELLED", `Scenario B cancel failed: ${JSON.stringify(rejectedB.data)}`);
console.log(`[2/4] Failure Mode 2 (Rejected Cargo) OK: #${loadBId} unlocked in ${rejectedB.data.load.cancelElapsedMs}ms`);

proof.scenarios.rejectedCargoCancelInvoice = {
  loadId: loadBId,
  status: rejectedB.data.load.status,
  cancelElapsedMs: rejectedB.data.load.cancelElapsedMs,
  shipperTotalUnlockedCkb: rejectedB.data.load.shipperTotalCkb,
};

// 3. Scenario C (Failure Mode 3): Insufficient Channel Liquidity -> structured 409 shortfall error
// Channel capacity is ~400-500 CKB; lock a load first or request 295 CKB while a hold reduces available balance
const holder = await req("POST", "/api/loads", {
  ...PARTIES,
  origin: "Austin, TX",
  destination: "Houston, TX",
  equipment: "53' Dry Van",
  carrierNetCkb: 120,
  brokerFeeBps: 800,
  dispatchImmediately: true,
  paymentHash: dockKey().paymentHash,
});
let shortfallCheck = null;
try {
  const attempt = await req("POST", "/api/loads", {
    ...PARTIES,
    origin: "Seattle, WA",
    destination: "Phoenix, AZ",
    equipment: "53' Reefer",
    carrierNetCkb: 295,
    brokerFeeBps: 800,
    dispatchImmediately: true,
    paymentHash: dockKey().paymentHash,
  });
  assert(attempt.status === 409 && attempt.data.code === "INSUFFICIENT_LIQUIDITY", `Expected 409 INSUFFICIENT_LIQUIDITY, got ${attempt.status} ${JSON.stringify(attempt.data)}`);
  shortfallCheck = attempt.data;
  console.log(`[3/4] Failure Mode 3 (Insufficient Liquidity) OK: HTTP 409 shortfall=${attempt.data.shortfallCkb} CKB on ${attempt.data.channelLabel}`);
} finally {
  if (holder.ok && holder.data.load?.id) {
    await req(
      "POST",
      `/api/loads/${holder.data.load.id}/reject-load`,
      { reason: "Cleanup after liquidity test" },
      holder.data.tokens.dock
    );
  }
}

proof.scenarios.insufficientLiquidityGraceful = {
  httpStatus: 409,
  code: shortfallCheck.code,
  channelLabel: shortfallCheck.channelLabel,
  requiredCkb: shortfallCheck.requiredCkb,
  availableCkb: shortfallCheck.availableCkb,
  shortfallCkb: shortfallCheck.shortfallCkb,
};

// 4. Scenario D: Live Treasury & Off-Chain Channel Rebalance
const rebal = await req("POST", "/api/channels/rebalance", {});
assert(rebal.ok, `Rebalance failed: ${JSON.stringify(rebal.data)}`);
const treasury = await req("GET", "/api/treasury?refresh=1");
assert(treasury.ok && treasury.data.chain.tipBlockNumber > 0, `Treasury failed: ${JSON.stringify(treasury.data)}`);
console.log(`[4/4] Treasury & Rebalance OK: Pudge tip #${treasury.data.chain.tipBlockNumber} | wallets=${treasury.data.chain.wallets.map((w) => `${w.role}:${w.onChainCkb}CKB`).join(", ")}`);

proof.scenarios.treasuryAndRebalance = {
  tipBlockNumber: treasury.data.chain.tipBlockNumber,
  wallets: treasury.data.chain.wallets.map((w) => ({ role: w.role, onChainCkb: w.onChainCkb, address: w.address })),
  // Balances are in whole units of each channel's own asset.
  channels: treasury.data.channels.map((c) => ({ label: c.label, asset: c.asset, localCkb: c.localCkb, remoteCkb: c.remoteCkb })),
};

// 5. Scenario E: carrier settles on its own fnn node; Neto only records it
const keyE = dockKey();
const createdE = await req("POST", "/api/loads", {
  ...PARTIES,
  origin: "Laredo, TX",
  destination: "Dallas, TX",
  equipment: "53' Dry Van",
  carrierNetCkb: 12,
  brokerFeeBps: 800,
  dispatchImmediately: true,
  paymentHash: keyE.paymentHash,
});
assert(createdE.ok && createdE.data.load.status === "LOCKED", `Scenario E lock failed: ${JSON.stringify(createdE.data)}`);
const loadEId = createdE.data.load.id;
const carrierRpc = process.env.FIBER_CARRIER_RPC ?? "http://127.0.0.1:8247";
const rpc = async (method, params) => {
  const r = await fetch(carrierRpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
};
const t0E = Date.now();
await rpc("settle_invoice", [{ payment_hash: keyE.paymentHash, payment_preimage: keyE.preimage }]);
let invE = null;
for (let i = 0; i < 40; i++) {
  invE = await rpc("get_invoice", [{ payment_hash: keyE.paymentHash }]);
  if (invE.status === "Paid") break;
  await sleep(100);
}
const ownNodeSettleMs = Date.now() - t0E;
assert(invE?.status === "Paid", `Own-node settle did not reach Paid: ${invE?.status}`);
const recordedE = await req("POST", `/api/loads/${loadEId}/settled-own-node`, { preimage: keyE.preimage });
assert(recordedE.ok && recordedE.data.load.settledVia === "own-node", `Own-node record failed: ${JSON.stringify(recordedE.data)}`);
console.log(`[5/5] Own-node settle OK: #${loadEId} Paid on carrier node in ${ownNodeSettleMs}ms; receipt ${recordedE.data.load.ckbReceiptTxHash}`);
proof.scenarios.carrierOwnNodeSettle = {
  loadId: loadEId,
  carrierNodeInvoiceStatus: invE.status,
  carrierNodeSettleMs: ownNodeSettleMs,
  settledVia: recordedE.data.load.settledVia,
  ckbReceiptTxHash: recordedE.data.load.ckbReceiptTxHash,
};

// 6. Scenario F: the same dock-first flow, settled in nUSD (xUDT) instead of CKB.
// Amounts are whole nUSD; the fee is exactly 8% of 200 = 16, so the shipper locks 216.
assert(Array.isArray(health.data.assets) && health.data.assets.includes("nUSD"), `nUSD is not available on this server (assets: ${JSON.stringify(health.data.assets)}). Open the three nUSD channels (scripts/nusd-spike.mjs) and restart the API.`);
const nusdChannels = async () => {
  const s = await req("GET", "/api/state");
  const ch = s.data.channels.filter((c) => c.asset === "nUSD");
  assert(ch.length === 3, `Expected 3 nUSD channels in the snapshot, got ${ch.length}`);
  return { shipperBroker: ch.find((c) => c.from === "shipper" && c.to === "broker"), receipts: s.data.receipts };
};
const keyF = dockKey();
const beforeF = (await nusdChannels()).shipperBroker;
const draftF = await req("POST", "/api/loads", {
  ...PARTIES,
  origin: "Houston, TX",
  destination: "Oklahoma City, OK",
  equipment: "53' Dry Van",
  asset: "nUSD",
  carrierNetCkb: 200,
  brokerFeeBps: 800,
  freeTimeSec: 3,
  detentionRateCkbPerTick: 0.5, // 0.5 nUSD per tick
});
assert(draftF.ok && draftF.data.load.status === "DRAFT", `Create nUSD draft failed: ${JSON.stringify(draftF.data)}`);
const loadF = draftF.data.load;
assert(loadF.asset === "nUSD", `Load asset is ${loadF.asset}, expected nUSD`);
assert(loadF.carrierNetCkb === 200 && loadF.brokerFeeCkb === 16 && loadF.shipperTotalCkb === 216, `nUSD economics wrong: ${JSON.stringify({ net: loadF.carrierNetCkb, fee: loadF.brokerFeeCkb, total: loadF.shipperTotalCkb })}`);
const tokensF = draftF.data.tokens;
const registeredF = await req("POST", `/api/loads/${loadF.id}/dock-hash`, { paymentHash: keyF.paymentHash }, tokensF.dock);
assert(registeredF.ok, `nUSD dock hash failed: ${JSON.stringify(registeredF.data)}`);
const lockedF = await req("POST", `/api/loads/${loadF.id}/dispatch`, {}, tokensF.owner);
assert(lockedF.ok && lockedF.data.load.status === "LOCKED", `nUSD dispatch failed: ${JSON.stringify(lockedF.data)}`);
assert(lockedF.data.load.paymentHash === keyF.paymentHash, "nUSD escrow is not locked to the dock's hash");
const heldF = (await nusdChannels()).shipperBroker;
assert(Math.abs(heldF.offeredTlcCkb - beforeF.offeredTlcCkb - 216) < 0.000001, `Expected 216 nUSD held on Shipper -> Broker, in flight went ${beforeF.offeredTlcCkb} -> ${heldF.offeredTlcCkb}`);
console.log(`[6/6] Scenario F locked #${loadF.id} in nUSD: ${lockedF.data.load.shipperTotalCkb} nUSD held (200 carrier net + 16 disclosed broker fee)`);

const arriveF = await req("POST", `/api/loads/${loadF.id}/arrive-dock`, {}, tokensF.dock);
assert(arriveF.ok && arriveF.data.load.status === "AT_DOCK", "nUSD load: expected AT_DOCK");
console.log("      Checked in at dock; waiting 7.5s for live nUSD keysend detention ticks...");
await sleep(7500);
const midF = (await req("GET", "/api/state")).data.loads.find((l) => l.id === loadF.id);
assert(midF.detentionTicksCount >= 1, `Expected >=1 nUSD detention tick, got ${midF.detentionTicksCount}`);
assert(Math.abs(midF.detentionTotalCkb - midF.detentionTicksCount * 0.5) < 0.000001, `Detention total ${midF.detentionTotalCkb} is not ticks x 0.5 nUSD`);
console.log(`      Live nUSD detention: ${midF.detentionTicksCount} ticks (+${midF.detentionTotalCkb} nUSD, 0% broker skim)`);

const rightCarrierF = await req("POST", `/api/loads/${loadF.id}/carrier-check`, { dot: "DOT-99000001" }, tokensF.dock);
assert(rightCarrierF.ok && rightCarrierF.data.load.carrierCheck.match === true, "nUSD load: expected carrier match");
const settledF = await req("POST", `/api/loads/${loadF.id}/reveal-pod`, {
  preimage: keyF.preimage,
  sealNumber: "SL-HOU-214",
  reeferTempF: "Dry Spec OK",
  inspectorName: "T. Ibarra · Gate 3",
});
assert(settledF.ok && settledF.data.load.status === "SETTLED", `nUSD settle failed: ${JSON.stringify(settledF.data)}`);
const afterF = await nusdChannels();
assert(Math.abs(afterF.shipperBroker.offeredTlcCkb - beforeF.offeredTlcCkb) < 0.000001, "nUSD hold was not released on Shipper -> Broker after settle");
const receiptF = afterF.receipts.find((r) => r.loadId === loadF.id);
assert(receiptF, "No receipt recorded for the nUSD load");
assert(receiptF.asset === "nUSD", `Receipt asset is ${receiptF.asset}, expected nUSD`);
assert(receiptF.shipperPaidCkb === 216 && receiptF.brokerFeeCkb === 16 && receiptF.carrierNetCkb === 200, `Receipt amounts wrong: ${JSON.stringify(receiptF)}`);
assert(receiptF.detentionTotalCkb === settledF.data.load.detentionTotalCkb, "Receipt detention differs from the load's");
const cellTxF = settledF.data.load.ckbReceiptTxHash;
assert(cellTxF && cellTxF.startsWith("0x"), "Missing receipt cell tx hash for the nUSD load");
console.log(`      Settled in ${settledF.data.load.settleElapsedMs}ms | receipt asset=${receiptF.asset} | cell ${cellTxF}`);

// The cell on Pudge must say nUSD too, and R must still hash to H.
let verifiedF = null;
for (let i = 0; i < 12; i++) {
  await sleep(3000);
  const v = await req("GET", `/api/receipts/verify/${cellTxF}`);
  if (v.ok && v.data.sha256Valid) {
    verifiedF = v.data;
    if (v.data.txStatus === "committed") break;
  }
}
assert(verifiedF && verifiedF.sha256Valid, "Could not verify the nUSD receipt cell via Pudge RPC");
assert(verifiedF.payload.asset === "nUSD", `On-chain cell asset is ${verifiedF.payload.asset}, expected nUSD`);
assert(verifiedF.payload.carrierNetCkb === 200 && verifiedF.payload.shipperPaidCkb === 216, "On-chain cell amounts differ from the load");
console.log(`      RPC Verified: status=${verifiedF.txStatus}, sha256Valid=${verifiedF.sha256Valid}, cell asset=${verifiedF.payload.asset}`);

proof.scenarios.nusdStablecoinSettlement = {
  loadId: loadF.id,
  asset: settledF.data.load.asset,
  carrierNet: loadF.carrierNetCkb,
  brokerFeeBps: 800,
  brokerFee: loadF.brokerFeeCkb,
  shipperTotalHeld: heldF.offeredTlcCkb - beforeF.offeredTlcCkb,
  detentionTicks: settledF.data.load.detentionTicksCount,
  detentionTotal: settledF.data.load.detentionTotalCkb,
  settleElapsedMs: settledF.data.load.settleElapsedMs,
  receiptAsset: receiptF.asset,
  ckbReceiptTxHash: cellTxF,
  ckbTxStatus: verifiedF.txStatus,
  cellAsset: verifiedF.payload.asset,
  sha256Valid: verifiedF.sha256Valid,
  dockKeyMadeByClient: true,
};

// 7. Scenario G: wallet funding with a real deposit from a separate wallet, then payout on settle and refund on cancel.
const ROOT = path.resolve(import.meta.dirname, "..");
const userKeyFile = path.join(ROOT, ".neto-nodes", "user-wallet", "raw-privkey.hex");
assert(fs.existsSync(userKeyFile), "No user test wallet. Run: node scripts/make-test-wallet.mjs --fund 600");
const chain = new ccc.ClientPublicTestnet();
const user = new ccc.SignerCkbPrivateKey(chain, `0x${fs.readFileSync(userKeyFile, "utf8").trim().replace(/^0x/, "")}`);
const userAddress = await user.getRecommendedAddress();
const deposit = health.data.deposit;
assert(deposit?.address, "The API reports no deposit address (health.deposit is null)");
assert(userAddress !== deposit.address, "The user wallet must be a different wallet from the deposit wallet");

// A carrier address nobody has used: its balance starts at zero, so the payout is the whole balance.
const freshCarrier = new ccc.SignerCkbPrivateKey(chain, `0x${crypto.randomBytes(32).toString("hex")}`);
const carrierAddress = await freshCarrier.getRecommendedAddress();
const carrierLock = (await ccc.Address.fromString(carrierAddress, chain)).script;
const balanceOf = (lock) => chain.getBalance([lock]);

/**
 * The user wallet pays the deposit address on chain, as a connected wallet would.
 * Sends exactly the load's fundingRequiredShannons as one output: the server refuses any other amount.
 */
async function sendDeposit(load) {
  assert(typeof load.fundingRequiredShannons === "string", `The load has no fundingRequiredShannons: ${JSON.stringify(load)}`);
  const capacity = BigInt(load.fundingRequiredShannons);
  const exact = `${capacity / 100_000_000n}.${String(capacity % 100_000_000n).padStart(8, "0")}`;
  assert(load.fundingRequiredCkbExact === exact, `fundingRequiredCkbExact ${load.fundingRequiredCkbExact} does not match ${exact}`);
  const to = (await ccc.Address.fromString(deposit.address, chain)).script;
  const tx = ccc.Transaction.from({ outputs: [{ lock: to, capacity }], outputsData: ["0x"] });
  await tx.completeInputsByCapacity(user);
  await tx.completeFeeBy(user, 1500);
  const txHash = await user.sendTransaction(tx);
  const done = await chain.waitTransaction(txHash, 0, 120_000);
  assert(done?.status === "committed", `Deposit ${txHash} did not commit: ${done?.status}`);
  return txHash;
}

/** Posts the deposit hash until the server has verified it (202 means not in a block yet from its side). */
async function verifyDeposit(loadId, ownerToken, txHash) {
  for (let i = 0; i < 10; i++) {
    const r = await req("POST", `/api/loads/${loadId}/funding`, { txHash }, ownerToken);
    if (r.status === 200) return r.data.load;
    assert(r.status === 202, `Funding verify failed: ${r.status} ${JSON.stringify(r.data)}`);
  }
  throw new Error("Deposit still pending after 10 tries");
}

async function waitForState(loadId, ready, what) {
  for (let i = 0; i < 40; i++) {
    const l = (await req("GET", "/api/state")).data.loads.find((x) => x.id === loadId);
    if (ready(l)) return l;
    await sleep(3000);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const userBefore = await balanceOf((await user.getRecommendedAddressObj()).script);
const G_PARTIES = { ...PARTIES, fundingMode: "wallet" };
const draftG = await req("POST", "/api/loads", {
  ...G_PARTIES,
  origin: "Denver, CO",
  destination: "Salt Lake City, UT",
  equipment: "53' Dry Van",
  carrierNetCkb: 100,
  brokerFeeBps: 600,
  freeTimeSec: 3,
  detentionRateCkbPerTick: 0.5,
  // No payout address from the dispatcher: the carrier confirms it from its own link below.
});
assert(draftG.ok && draftG.data.load.fundingMode === "wallet", `Create wallet draft failed: ${JSON.stringify(draftG.data)}`);
const loadG = draftG.data.load;
const tokensG = draftG.data.tokens;
assert(loadG.fundingRequiredCkb === 107, `Expected 107 CKB to fund (106 total, rounded up, +1), got ${loadG.fundingRequiredCkb}`);
// The exact amount is 107 CKB plus a random 1 to 9,999,999 shannons, unique to this load.
assert(/^107\.\d{8}$/.test(loadG.fundingRequiredCkbExact), `Expected 107.<8 decimals>, got ${loadG.fundingRequiredCkbExact}`);
assert(BigInt(loadG.fundingRequiredShannons) > 107_00000000n && BigInt(loadG.fundingRequiredShannons) < 107_10000000n, `Unexpected required shannons ${loadG.fundingRequiredShannons}`);

// The gate: no deposit, no lock.
const dockG = dockKey();
await req("POST", `/api/loads/${loadG.id}/dock-hash`, { paymentHash: dockG.paymentHash }, tokensG.dock);
const unfunded = await req("POST", `/api/loads/${loadG.id}/dispatch`, {}, tokensG.owner);
assert(unfunded.status === 409 && unfunded.data.code === "FUNDING_REQUIRED", `Expected 409 FUNDING_REQUIRED, got ${unfunded.status}`);

const depositTxG = await sendDeposit(loadG);
const fundedG = await verifyDeposit(loadG.id, tokensG.owner, depositTxG);
assert(fundedG.funding.status === "verified" && fundedG.funding.funderAddress === userAddress, `Funder is not the user wallet: ${JSON.stringify(fundedG.funding)}`);
const reuse = await req("POST", `/api/loads/${loadG.id}/funding`, { txHash: depositTxG }, tokensG.owner);
assert(reuse.status === 409, `Expected the same deposit refused a second time, got ${reuse.status}`);
console.log(`[7/7] Scenario G funded #${loadG.id} with a real deposit: ${depositTxG}`);

// The carrier, not the dispatcher, says where it gets paid. Funded and with the dock's hash, the lock is still refused.
const unconfirmed = await req("POST", `/api/loads/${loadG.id}/dispatch`, {}, tokensG.owner);
assert(unconfirmed.status === 409 && unconfirmed.data.code === "CARRIER_ADDRESS_UNCONFIRMED", `Expected 409 CARRIER_ADDRESS_UNCONFIRMED, got ${unconfirmed.status} ${JSON.stringify(unconfirmed.data)}`);
const ownerSetsAddress = await req("POST", `/api/loads/${loadG.id}/carrier-address`, { address: carrierAddress }, tokensG.owner);
assert(ownerSetsAddress.status === 403, `The dispatcher's token must not set the payout address, got ${ownerSetsAddress.status}`);
const badAddress = await req("POST", `/api/loads/${loadG.id}/carrier-address`, { address: "not-an-address" }, tokensG.carrier);
assert(badAddress.status === 400 && badAddress.data.code === "INVALID_ADDRESS", `Expected 400 INVALID_ADDRESS, got ${badAddress.status}`);
const claimG = await req("POST", `/api/loads/${loadG.id}/carrier-claim`, {}, tokensG.carrier);
assert(claimG.ok && claimG.data.carrierToken, "Carrier claim failed");
const oldCarrierToken = await req("POST", `/api/loads/${loadG.id}/carrier-address`, { address: carrierAddress }, tokensG.carrier);
assert(oldCarrierToken.status === 403, `The invite token must stop working after the carrier claims, got ${oldCarrierToken.status}`);
const confirmedG = await req("POST", `/api/loads/${loadG.id}/carrier-address`, { address: carrierAddress }, claimG.data.carrierToken);
assert(confirmedG.ok && confirmedG.data.load.carrierAddress === carrierAddress && confirmedG.data.load.carrierAddressConfirmedAt, `Carrier confirm failed: ${JSON.stringify(confirmedG.data)}`);
console.log("      Carrier confirmed its own payout address; the dispatcher's token was refused and the invite token swapped.");

const lockedG = await req("POST", `/api/loads/${loadG.id}/dispatch`, {}, tokensG.owner);
assert(lockedG.ok && lockedG.data.load.status === "LOCKED", `Wallet load dispatch failed: ${JSON.stringify(lockedG.data)}`);
const arriveG = await req("POST", `/api/loads/${loadG.id}/arrive-dock`, {}, tokensG.dock);
assert(arriveG.ok, "Wallet load: arrive failed");
console.log("      Checked in at dock; waiting 7.5s for live detention ticks...");
await sleep(7500);
const carrierCheckG = await req("POST", `/api/loads/${loadG.id}/carrier-check`, { dot: "DOT-99000001" }, tokensG.dock);
assert(carrierCheckG.ok && carrierCheckG.data.load.carrierCheck.match === true, "Wallet load: expected carrier match");
const settledG = await req("POST", `/api/loads/${loadG.id}/reveal-pod`, { preimage: dockG.preimage, sealNumber: "SL-DEN-310", reeferTempF: "Dry Spec OK", inspectorName: "K. Moore · Gate 1" });
assert(settledG.ok && settledG.data.load.status === "SETTLED", `Wallet load settle failed: ${JSON.stringify(settledG.data)}`);
const detentionG = settledG.data.load.detentionTotalCkb;
assert(detentionG > 0, "Expected some detention on the wallet load");

// The payout runs in the background after the receipt cell is in a block.
const paidG = await waitForState(loadG.id, (l) => l?.funding?.payoutTx || l?.funding?.status === "payout_failed", "the payout transaction");
assert(paidG.funding.status === "paid_out", `Payout did not go out: ${paidG.funding.status}; events: ${paidG.events.slice(-2).map((e) => e.title).join(" | ")}`);
const payoutDone = await chain.waitTransaction(paidG.funding.payoutTx, 0, 180_000);
assert(payoutDone?.status === "committed", `Payout tx did not commit: ${payoutDone?.status}`);
const expectedPayout = ccc.fixedPointFrom(String(Number((100 + detentionG).toFixed(2))));
const carrierBalance = await balanceOf(carrierLock);
assert(carrierBalance === expectedPayout, `Carrier address holds ${ccc.fixedPointToString(carrierBalance)} CKB, expected ${ccc.fixedPointToString(expectedPayout)} (100 carrier net + ${detentionG} detention)`);
console.log(`      Payout ${paidG.funding.payoutTx} committed: carrier address now holds ${ccc.fixedPointToString(carrierBalance)} CKB (100 + ${detentionG} detention)`);

// Refund path: a funded draft that is cancelled goes back to the address that paid.
const draftR = await req("POST", "/api/loads", {
  ...G_PARTIES,
  origin: "Reno, NV",
  destination: "Boise, ID",
  equipment: "53' Dry Van",
  carrierNetCkb: 100,
  brokerFeeBps: 600,
  carrierAddress,
});
assert(draftR.ok, `Create refund draft failed: ${JSON.stringify(draftR.data)}`);
const depositTxR = await sendDeposit(draftR.data.load);
await verifyDeposit(draftR.data.load.id, draftR.data.tokens.owner, depositTxR);
const cancelR = await req("POST", `/api/loads/${draftR.data.load.id}/cancel`, {}, draftR.data.tokens.owner);
assert(cancelR.ok && cancelR.data.load.status === "CANCELLED", `Cancel failed: ${JSON.stringify(cancelR.data)}`);
const refundedR = await waitForState(draftR.data.load.id, (l) => l?.funding?.refundTx || l?.funding?.status === "refund_failed", "the refund transaction");
assert(refundedR.funding.status === "refunded", `Refund did not go out: ${refundedR.funding.status}`);
const refundDone = await chain.waitTransaction(refundedR.funding.refundTx, 0, 180_000);
assert(refundDone?.status === "committed", `Refund tx did not commit: ${refundDone?.status}`);
const userLock = (await user.getRecommendedAddressObj()).script;
const refundTx = await chain.getTransaction(refundedR.funding.refundTx);
const refundOut = refundTx.transaction.outputs.find((o) => o.lock.eq(userLock));
const expectedRefund = BigInt(draftR.data.load.fundingRequiredShannons) - 100_000n; // exact deposit minus the 0.001 CKB fee reserve
assert(refundOut && refundOut.capacity === expectedRefund, `Refund output is ${refundOut && ccc.fixedPointToString(refundOut.capacity)} CKB, expected ${ccc.fixedPointToString(expectedRefund)}`);
console.log(`      Cancelled funded draft #${draftR.data.load.id}: refund ${refundedR.funding.refundTx} committed, ${ccc.fixedPointToString(refundOut.capacity)} CKB back to the paying address`);

proof.scenarios.walletFundedPayoutAndRefund = {
  loadId: loadG.id,
  fundingRequiredCkb: loadG.fundingRequiredCkb,
  fundingRequiredCkbExact: loadG.fundingRequiredCkbExact,
  depositTx: depositTxG,
  lockRefusedWithoutDeposit: unfunded.data.code,
  lockRefusedUntilCarrierConfirmed: unconfirmed.data.code,
  dispatcherTokenCannotSetPayoutAddress: ownerSetsAddress.status,
  carrierInviteTokenSwappedOnClaim: oldCarrierToken.status,
  depositReuseRefusedHttpStatus: reuse.status,
  funderIsUserWallet: true,
  payoutTx: paidG.funding.payoutTx,
  carrierNetCkb: 100,
  detentionTotalCkb: detentionG,
  carrierAddressBalanceCkb: ccc.fixedPointToString(carrierBalance),
  refundLoadId: draftR.data.load.id,
  refundDepositTx: depositTxR,
  refundTx: refundedR.funding.refundTx,
  refundOutputCkb: ccc.fixedPointToString(refundOut.capacity),
  userWalletBalanceBeforeCkb: ccc.fixedPointToString(userBefore),
};

// 8. Scenario H: a dock rejection of a wallet-funded load is reviewed before the refund. The carrier can contest,
// and an operator decides. Needs the API to run with NETO_ADMIN_TOKEN (the same value in this script's environment)
// and NETO_DISPUTE_WINDOW_MINUTES=1.
const ADMIN_KEY = process.env.NETO_ADMIN_TOKEN;
assert(ADMIN_KEY, "Set NETO_ADMIN_TOKEN to the value the API runs with, to run scenario H");
async function adminReq(route, body, key = ADMIN_KEY) {
  const res = await fetch(`${API}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { "X-Neto-Admin": key } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, ok: res.ok, data: await res.json() };
}

async function fundedLockedWalletLoad(origin, destination, payoutAddress) {
  const d = await req("POST", "/api/loads", {
    ...G_PARTIES,
    origin,
    destination,
    equipment: "53' Dry Van",
    carrierNetCkb: 100,
    brokerFeeBps: 600,
    freeTimeSec: 3,
    detentionRateCkbPerTick: 0.5,
  });
  assert(d.ok, `Scenario H create failed: ${JSON.stringify(d.data)}`);
  const load = d.data.load;
  const tokens = d.data.tokens;
  const key = dockKey();
  await req("POST", `/api/loads/${load.id}/dock-hash`, { paymentHash: key.paymentHash }, tokens.dock);
  const depositTx = await sendDeposit(load);
  await verifyDeposit(load.id, tokens.owner, depositTx);
  const confirmed = await req("POST", `/api/loads/${load.id}/carrier-address`, { address: payoutAddress }, tokens.carrier);
  assert(confirmed.ok, `Scenario H carrier confirm failed: ${JSON.stringify(confirmed.data)}`);
  const locked = await req("POST", `/api/loads/${load.id}/dispatch`, {}, tokens.owner);
  assert(locked.ok && locked.data.load.status === "LOCKED", `Scenario H lock failed: ${JSON.stringify(locked.data)}`);
  const arrived = await req("POST", `/api/loads/${load.id}/arrive-dock`, {}, tokens.dock);
  assert(arrived.ok, "Scenario H arrive failed");
  return { load, tokens, depositTx };
}

// H1: the dock rejects, the carrier contests, the operator decides for the carrier, and the carrier is paid on chain.
const carrierH = new ccc.SignerCkbPrivateKey(chain, `0x${crypto.randomBytes(32).toString("hex")}`);
const addressH = await carrierH.getRecommendedAddress();
const lockH = (await ccc.Address.fromString(addressH, chain)).script;
const h1 = await fundedLockedWalletLoad("Tulsa, OK", "Wichita, KS", addressH);
const rejH = await req("POST", `/api/loads/${h1.load.id}/reject-load`, { reason: "Pallets crushed at the door" }, h1.tokens.dock);
assert(rejH.ok && rejH.data.load.status === "CANCELLED", `Scenario H reject failed: ${JSON.stringify(rejH.data)}`);
await sleep(4000);
const reviewH = (await req("GET", "/api/state")).data.loads.find((l) => l.id === h1.load.id);
assert(reviewH.funding.status === "in_review" && !reviewH.funding.refundTx, `Expected the refund to wait, got ${reviewH.funding.status} ${reviewH.funding.refundTx}`);
assert(reviewH.funding.dispute.reason === "Pallets crushed at the door", "The dock's reason was not recorded");
const ownerContest = await req("POST", `/api/loads/${h1.load.id}/contest`, { note: "unfair" }, h1.tokens.owner);
assert(ownerContest.status === 403, `The dispatcher must not contest for the carrier, got ${ownerContest.status}`);
const contestH = await req("POST", `/api/loads/${h1.load.id}/contest`, { note: "Cargo was fine at the door, photos taken" }, h1.tokens.carrier);
assert(contestH.ok, `Contest failed: ${JSON.stringify(contestH.data)}`);
// Evidence: both sides attach notes (the dock with a photo), the dispatcher cannot, and the people on the load and the operator can read it.
const PNG_1PX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const evDock = await req("POST", `/api/loads/${h1.load.id}/evidence`, { note: "Photo of the crushed pallets", image: PNG_1PX }, h1.tokens.dock);
assert(evDock.ok, `Dock evidence failed: ${JSON.stringify(evDock.data)}`);
const evCarrier = await req("POST", `/api/loads/${h1.load.id}/evidence`, { note: "Loaded and strapped at pickup, signed BOL" }, h1.tokens.carrier);
assert(evCarrier.ok, `Carrier evidence failed: ${JSON.stringify(evCarrier.data)}`);
const evOwner = await req("POST", `/api/loads/${h1.load.id}/evidence`, { note: "dispatcher note" }, h1.tokens.owner);
assert(evOwner.status === 403, `The dispatcher must not add evidence for either side, got ${evOwner.status}`);
const evRead = await req("GET", `/api/loads/${h1.load.id}/evidence`, undefined, h1.tokens.owner);
assert(evRead.ok && evRead.data.items.length === 2 && evRead.data.items[0].imageDataUrl === PNG_1PX, "The people on the load must read both evidence items");
const evStranger = await req("GET", `/api/loads/${h1.load.id}/evidence`, undefined, "f".repeat(64));
assert(evStranger.status === 403, `A stranger must not read evidence, got ${evStranger.status}`);
const evOperator = await fetch(`${API}/api/loads/${h1.load.id}/evidence`, { headers: { "X-Neto-Admin": ADMIN_KEY } });
assert(evOperator.status === 200, `The operator must read evidence, got ${evOperator.status}`);
const noKeyH = await adminReq(`/api/loads/${h1.load.id}/resolve-dispute`, { outcome: "pay_carrier" }, "wrong-key");
assert(noKeyH.status === 401, `A wrong operator key must be refused, got ${noKeyH.status}`);
const decideH = await adminReq(`/api/loads/${h1.load.id}/resolve-dispute`, { outcome: "pay_carrier", note: "Photos show intact cargo" });
assert(decideH.ok, `Operator decision failed: ${JSON.stringify(decideH.data)}`);
const paidH = await waitForState(h1.load.id, (l) => l?.funding?.payoutTx || l?.funding?.status === "disputed" && l.funding.error, "the dispute payout");
assert(paidH.funding.status === "paid_out", `Dispute payout failed: ${paidH.funding.status} ${paidH.funding.error}`);
const payoutH = await chain.waitTransaction(paidH.funding.payoutTx, 0, 180_000);
assert(payoutH?.status === "committed", `Dispute payout tx did not commit: ${payoutH?.status}`);
const balanceH = await balanceOf(lockH);
assert(balanceH === ccc.fixedPointFrom("100"), `Carrier holds ${ccc.fixedPointToString(balanceH)} CKB, expected 100`);
console.log(`[8/8] Scenario H1: rejected, contested, operator paid the carrier ${paidH.funding.payoutTx} (100 CKB on chain)`);

// H2: the dock rejects and nobody contests. The refund goes out when the window ends.
const h2 = await fundedLockedWalletLoad("Omaha, NE", "Des Moines, IA", carrierAddress);
const rejH2 = await req("POST", `/api/loads/${h2.load.id}/reject-load`, { reason: "Seal number did not match" }, h2.tokens.dock);
assert(rejH2.ok, `Scenario H2 reject failed: ${JSON.stringify(rejH2.data)}`);
const refundedH2 = await waitForState(h2.load.id, (l) => l?.funding?.refundTx || l?.funding?.status === "refund_failed", "the refund after the review window");
assert(refundedH2.funding.status === "refunded", `Refund after review failed: ${refundedH2.funding.status}`);
assert(refundedH2.funding.dispute.resolution === "no_contest", `Expected no_contest, got ${refundedH2.funding.dispute.resolution}`);
const refundDoneH2 = await chain.waitTransaction(refundedH2.funding.refundTx, 0, 180_000);
assert(refundDoneH2?.status === "committed", "Refund after review did not commit");
const refundTxH2 = await chain.getTransaction(refundedH2.funding.refundTx);
const refundOutH2 = refundTxH2.transaction.outputs.find((o) => o.lock.eq(userLock));
assert(refundOutH2 && refundOutH2.capacity === BigInt(h2.load.fundingRequiredShannons) - 100_000n, "Refund after review has the wrong amount");
console.log(`      Scenario H2: no contest, refund ${refundedH2.funding.refundTx} sent after the window`);

proof.scenarios.rejectionReview = {
  contestedLoadId: h1.load.id,
  depositTx: h1.depositTx,
  heldDuringReview: reviewH.funding.status,
  dispatcherContestRefusedHttpStatus: ownerContest.status,
  evidenceItemsRead: evRead.data.items.length,
  dispatcherEvidenceRefusedHttpStatus: evOwner.status,
  strangerEvidenceReadRefusedHttpStatus: evStranger.status,
  wrongOperatorKeyRefusedHttpStatus: noKeyH.status,
  operatorOutcome: "pay_carrier",
  disputePayoutTx: paidH.funding.payoutTx,
  carrierBalanceCkb: ccc.fixedPointToString(balanceH),
  uncontestedLoadId: h2.load.id,
  uncontestedDepositTx: h2.depositTx,
  uncontestedRefundTx: refundedH2.funding.refundTx,
  uncontestedResolution: refundedH2.funding.dispute.resolution,
};

const outPath = path.resolve("evidence/p5-e2e-proof.json");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(proof, null, 2));
console.log(`\nALL P5 LIVE PUDGE E2E & FAILURE-MODE CHECKS PASSED -> ${outPath}`);
