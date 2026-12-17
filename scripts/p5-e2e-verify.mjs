/**
 * Neto P5 Full Live Pudge Testnet E2E & Failure-Mode Verification Suite
 *
 * Exercises all four production paths against the live Neto API + 3 fnn v0.10.1 Pudge nodes:
 *  1. Happy Path + Failure Mode 1 (Rogue Broker Theft Rejected) + Live Detention Ticks + Atomic POD + On-chain CKB Cell
 *  2. Failure Mode 2 (Rejected / Damaged Cargo at Dock -> cancel_invoice instant unlock)
 *  3. Failure Mode 3 (Insufficient Channel Liquidity -> HTTP 409 with exact shortfall CKB & zero state corruption)
 *  4. Live Treasury & Off-Chain Channel Rebalance
 *
 * Needs the API started with NETO_DEMO_TOOLS=1: attack-broker and rebalance are test tools that are off by default.
 * Creates 5 loads in total (the API allows 20 per IP per hour; override with NETO_MAX_LOADS_PER_HOUR).
 *
 * Writes verified evidence to evidence/p5-e2e-proof.json.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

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
console.log("NOTE: this suite uses test tools (attack-broker, rebalance). The API must run with NETO_DEMO_TOOLS=1.");
assert(health.data.demoTools === true, "The API has test tools disabled. Restart it with NETO_DEMO_TOOLS=1 and run the suite again.");

// Cleanly settle/rebalance any leftover active holds before running clean suite
await req("POST", "/api/channels/rebalance", {});

// The receiving dock makes R on its own device and gives Neto only H = SHA256(R).
const keyA = dockKey();

// Test parties: labelled as tests, with a USDOT number no real carrier holds.
const PARTIES = {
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
  channels: treasury.data.channels.map((c) => ({ label: c.label, localCkb: c.localCkb, remoteCkb: c.remoteCkb })),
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

const outPath = path.resolve("evidence/p5-e2e-proof.json");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(proof, null, 2));
console.log(`\nALL P5 LIVE PUDGE E2E & FAILURE-MODE CHECKS PASSED -> ${outPath}`);
