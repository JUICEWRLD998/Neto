// Moves testnet CKB between the three demo wallets on Pudge.
// Each CKB receipt cell locks about 640 CKB in the carrier wallet, so it drains fast.
// Usage: node scripts/wallet-topup.mjs <from-role> <to-role> <ckb>
//   e.g. node scripts/wallet-topup.mjs shipper carrier 3000
import fs from "node:fs";
import path from "node:path";
import { ccc } from "@ckb-ccc/core";

const ROOT = path.resolve(import.meta.dirname, "..");
const ROLES = ["shipper", "broker", "carrier"];
const [from, to, amountArg] = process.argv.slice(2);
const amount = Number(amountArg);
if (!ROLES.includes(from) || !ROLES.includes(to) || from === to || !(amount >= 100)) {
  console.error("Usage: node scripts/wallet-topup.mjs <shipper|broker|carrier> <other role> <ckb, at least 100>");
  process.exit(1);
}

const key = (role) => {
  const raw = fs.readFileSync(path.join(ROOT, ".neto-nodes", role, "raw-privkey.hex"), "utf8").trim().replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) throw new Error(`Bad key file for ${role}`);
  return `0x${raw}`;
};

const client = new ccc.ClientPublicTestnet();
const sender = new ccc.SignerCkbPrivateKey(client, key(from));
const receiver = new ccc.SignerCkbPrivateKey(client, key(to));
const { script: toLock } = await receiver.getRecommendedAddressObj();

const tx = ccc.Transaction.from({ outputs: [{ lock: toLock, capacity: ccc.fixedPointFrom(amount) }], outputsData: ["0x"] });
await tx.completeInputsByCapacity(sender);
await tx.completeFeeBy(sender, 1500);
const txHash = await sender.sendTransaction(tx);
console.log(`Sent ${amount} CKB ${from} -> ${to}: ${txHash}`);

const status = await client.waitTransaction(txHash, 0, 120_000);
console.log(`Status: ${status?.status ?? "unknown"}`);
console.log(`Balance ${to}: ${ccc.fixedPointToString(await receiver.getBalance())} CKB`);
process.exit(status?.status === "committed" ? 0 : 1);
