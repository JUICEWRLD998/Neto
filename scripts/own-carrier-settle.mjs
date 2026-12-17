#!/usr/bin/env node
/**
 * Neto Non-Custodial Carrier Settle CLI
 *
 * For a carrier that runs its OWN fnn v0.10.1 node. The driver scans the dock's
 * release QR, which carries the dock's key R. This script checks SHA256(R) == H
 * locally and calls settle_invoice(H, R) on the carrier's node. Neto never holds
 * the carrier's node keys and never held R before the dock released it.
 *
 * Usage:
 *   node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash 0x... --preimage 0x...
 *   # also tell Neto, so it records the receipt once the shipper's payment shows Success:
 *   node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash 0x... --preimage 0x... \
 *     --api http://127.0.0.1:4000 --load NT-4091
 */
import crypto from "node:crypto";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith("--")) {
      args[key.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
}

let rpcId = 1;
async function fnnRpc(rpcUrl, method, params = []) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} calling ${method}`);
  const json = await res.json();
  if (json.error) throw new Error(`RPC error [${method}]: ${JSON.stringify(json.error)}`);
  return json.result;
}

function sha256Hex(preimageHex) {
  const clean = preimageHex.replace(/^0x/, "");
  return "0x" + crypto.createHash("sha256").update(Buffer.from(clean, "hex")).digest("hex");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const rpcUrl = args.rpc ?? process.env.CARRIER_FNN_RPC ?? "http://127.0.0.1:8247";
  const paymentHash = args.hash;
  const preimage = args.preimage;

  if (!paymentHash || !preimage) {
    console.error("Usage:");
    console.error("  node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash <0xH> --preimage <0xR> [--api <url> --load <id>]");
    console.error("The hash and key are on the dock's release QR (the driver's claim page shows both).");
    process.exit(1);
  }

  // 1. Local cryptographic verification before touching the node
  const computedH = sha256Hex(preimage);
  if (computedH.toLowerCase() !== paymentHash.toLowerCase()) {
    throw new Error(`Cryptographic check FAILED: SHA256(R)=${computedH} !== H=${paymentHash}`);
  }
  console.log(`[OK] Local cryptographic proof verified: SHA256(R) == ${paymentHash}`);

  // 2. Connect directly to Carrier's own fnn v0.10.1 node
  const info = await fnnRpc(rpcUrl, "node_info", []);
  console.log(`[OK] Connected to own Carrier node: ${info.node_name} v${info.version} (${info.pubkey})`);

  const invBefore = await fnnRpc(rpcUrl, "get_invoice", [{ payment_hash: paymentHash }]);
  console.log(`[OK] Hold Invoice status before settle: ${invBefore.status}`);
  if (invBefore.status === "Paid") {
    console.log("[INFO] Invoice is already Paid.");
    process.exit(0);
  }
  if (invBefore.status !== "Received") {
    throw new Error(`Expected Hold Invoice status "Received", got "${invBefore.status}"`);
  }

  // 3. Call settle_invoice(H, R) directly on Carrier's own fnn node
  const t0 = Date.now();
  await fnnRpc(rpcUrl, "settle_invoice", [
    { payment_hash: paymentHash, payment_preimage: preimage },
  ]);

  let invAfter = invBefore;
  for (let i = 0; i < 40; i++) {
    invAfter = await fnnRpc(rpcUrl, "get_invoice", [{ payment_hash: paymentHash }]);
    if (invAfter.status === "Paid") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const elapsedMs = Date.now() - t0;

  if (invAfter.status !== "Paid") {
    throw new Error(`Invoice did not transition to Paid (status=${invAfter.status})`);
  }

  const { channels } = await fnnRpc(rpcUrl, "list_channels", [{}]);
  const totalLocalCkb = channels.reduce(
    (sum, c) => sum + Number(BigInt(c.local_balance ?? "0x0")) / 1e8,
    0
  );

  console.log(`\n===============================================================`);
  console.log(`  NON-CUSTODIAL SETTLEMENT COMPLETE IN ${elapsedMs}ms`);
  console.log(`  Payment Hash : ${paymentHash}`);
  console.log(`  Preimage R   : ${preimage}`);
  console.log(`  Invoice State: ${invAfter.status}`);
  console.log(`  Carrier Total Local Channel Balance: ${totalLocalCkb.toFixed(2)} CKB`);
  console.log(`===============================================================`);

  if (args.api && args.load) {
    const res = await fetch(`${args.api}/api/loads/${args.load}/settled-own-node`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preimage }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error(`[WARN] Settled on Fiber, but Neto could not record it: ${data.error ?? res.status}`);
    } else {
      console.log(`[OK] Neto recorded the settlement. Receipt cell: ${data.load?.ckbReceiptTxHash ?? "pending"}`);
    }
  }
}

main().catch((err) => {
  console.error("\nOWN-NODE SETTLE FAILED:", err.message);
  process.exit(1);
});
