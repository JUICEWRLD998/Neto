// Issues "nUSD", a test dollar token (xUDT, 6 decimals) on CKB Pudge testnet.
// The shipper wallet is the issuer (its lock hash is the xUDT args). Tokens are minted
// straight into the shipper and broker wallets so those fnn nodes can fund UDT channels.
// Usage: node scripts/nusd-issue.mjs            (refuses to run twice)
//        node scripts/nusd-issue.mjs --force    (mint more, same token)
import fs from "node:fs";
import path from "node:path";
import { ccc } from "@ckb-ccc/core";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "evidence", "nusd-token.json");
const DECIMALS = 6;
const UNIT = 10n ** BigInt(DECIMALS);
const MINT = { shipper: 100_000n * UNIT, broker: 50_000n * UNIT };

if (fs.existsSync(OUT) && !process.argv.includes("--force")) {
  console.error(`nUSD already issued (${OUT}). Pass --force to mint more of the same token.`);
  process.exit(1);
}

const readKey = (role) => {
  const raw = fs.readFileSync(path.join(ROOT, ".neto-nodes", role, "raw-privkey.hex"), "utf8").trim().replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) throw new Error(`Bad private key file for ${role}`);
  return `0x${raw}`;
};

const client = new ccc.ClientPublicTestnet();
const shipper = new ccc.SignerCkbPrivateKey(client, readKey("shipper"));
const broker = new ccc.SignerCkbPrivateKey(client, readKey("broker"));
const { script: shipperLock } = await shipper.getRecommendedAddressObj();
const { script: brokerLock } = await broker.getRecommendedAddressObj();

const known = await client.getKnownScript(ccc.KnownScript.XUdt);
console.log(`xUDT on Pudge: code_hash=${known.codeHash} hash_type=${known.hashType}`);

const typeScript = ccc.Script.from({
  codeHash: known.codeHash,
  hashType: known.hashType,
  args: shipperLock.hash(),
});

const amountData = (n) => ccc.hexFrom(ccc.numLeToBytes(n, 16));
const tx = ccc.Transaction.from({
  outputs: [
    { lock: shipperLock, type: typeScript },
    { lock: brokerLock, type: typeScript },
  ],
  outputsData: [amountData(MINT.shipper), amountData(MINT.broker)],
});
await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.XUdt);
await tx.completeInputsByCapacity(shipper);
await tx.completeFeeBy(shipper, 1500);

const txHash = await shipper.sendTransaction(tx);
console.log(`Issue tx sent: ${txHash}`);

const status = await client.waitTransaction(txHash, 0, 120_000);
console.log(`Issue tx status: ${status?.status ?? "unknown"}`);
if (status?.status !== "committed") throw new Error(`Issue tx did not commit: ${JSON.stringify(status)}`);

// Read the balances back from the chain so the evidence is not just what we meant to mint.
const udtBalance = async (lock) => {
  let sum = 0n;
  for await (const cell of client.findCells({
    script: lock,
    scriptType: "lock",
    scriptSearchMode: "exact",
    filter: { script: typeScript },
    withData: true,
  })) {
    sum += ccc.numLeFromBytes(ccc.bytesFrom(cell.outputData).slice(0, 16));
  }
  return sum;
};
const shipperBal = await udtBalance(shipperLock);
const brokerBal = await udtBalance(brokerLock);
console.log(`On-chain nUSD: shipper=${Number(shipperBal) / 1e6} broker=${Number(brokerBal) / 1e6}`);
if (shipperBal < MINT.shipper || brokerBal < MINT.broker) throw new Error("On-chain nUSD balance is lower than the minted amount");

const evidence = {
  name: "nUSD",
  decimals: DECIMALS,
  network: "CKB Pudge testnet",
  typeScript: { code_hash: typeScript.codeHash, hash_type: typeScript.hashType, args: typeScript.args },
  issuerLockHash: shipperLock.hash(),
  issueTxHash: txHash,
  minted: { shipper: MINT.shipper.toString(), broker: MINT.broker.toString() },
  onChain: { shipper: shipperBal.toString(), broker: brokerBal.toString() },
  issuedAt: new Date().toISOString(),
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2));
console.log(`Wrote ${OUT}`);

process.exit(0);
