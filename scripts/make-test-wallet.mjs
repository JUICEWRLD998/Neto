// Makes the throwaway "user" wallet the live suite pays deposits from (Scenario G of scripts/p5-e2e-verify.mjs).
// The key goes to .neto-nodes/user-wallet/raw-privkey.hex, which .gitignore covers. Only the address is printed.
// It is a different wallet from Neto's three node wallets, so a deposit really is a payment from outside.
//
// Usage:
//   node scripts/make-test-wallet.mjs                 create the wallet if missing, print its address
//   node scripts/make-test-wallet.mjs --fund 600      also send 600 CKB to it from the shipper node wallet
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ccc } from "@ckb-ccc/core";

const ROOT = path.resolve(import.meta.dirname, "..");
const KEY_FILE = path.join(ROOT, ".neto-nodes", "user-wallet", "raw-privkey.hex");
const client = new ccc.ClientPublicTestnet();

const fundIdx = process.argv.indexOf("--fund");
const fundCkb = fundIdx > -1 ? Number(process.argv[fundIdx + 1]) : 0;
if (fundIdx > -1 && !(fundCkb >= 100)) {
  console.error("Usage: node scripts/make-test-wallet.mjs [--fund <ckb, at least 100>]");
  process.exit(1);
}

if (!fs.existsSync(KEY_FILE)) {
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, `${crypto.randomBytes(32).toString("hex")}\n`, { mode: 0o600 });
  console.log("Created a new test wallet.");
}
const key = `0x${fs.readFileSync(KEY_FILE, "utf8").trim().replace(/^0x/, "")}`;
const user = new ccc.SignerCkbPrivateKey(client, key);
console.log(`User test wallet address: ${await user.getRecommendedAddress()}`);

if (fundCkb > 0) {
  const shipperKey = fs.readFileSync(path.join(ROOT, ".neto-nodes", "shipper", "raw-privkey.hex"), "utf8").trim().replace(/^0x/, "");
  const shipper = new ccc.SignerCkbPrivateKey(client, `0x${shipperKey}`);
  const { script } = await user.getRecommendedAddressObj();
  const tx = ccc.Transaction.from({ outputs: [{ lock: script, capacity: ccc.fixedPointFrom(fundCkb) }], outputsData: ["0x"] });
  await tx.completeInputsByCapacity(shipper);
  await tx.completeFeeBy(shipper, 1500);
  const txHash = await shipper.sendTransaction(tx);
  console.log(`Sent ${fundCkb} CKB shipper -> user wallet: ${txHash}`);
  const status = await client.waitTransaction(txHash, 0, 120_000);
  console.log(`Status: ${status?.status ?? "unknown"}`);
}
console.log(`Balance: ${ccc.fixedPointToString(await user.getBalance())} CKB`);
