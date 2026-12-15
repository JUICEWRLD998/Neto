import { ccc } from "@ckb-ccc/core";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROLES = [
  { id: "shipper", name: "Meridian Cold Logistics (Shipper)", p2pPort: 8228, rpcPort: 8227 },
  { id: "broker", name: "Apex Freight Brokerage (Broker)", p2pPort: 8238, rpcPort: 8237 },
  { id: "carrier", name: "Kofi Haulage LLC (Carrier)", p2pPort: 8248, rpcPort: 8247 },
];

const NODES_DIR = path.resolve(process.cwd(), ".neto-nodes");

export async function ensureWallets() {
  fs.mkdirSync(NODES_DIR, { recursive: true });
  const client = new ccc.ClientPublicTestnet();
  const wallets = [];

  for (const role of ROLES) {
    const roleDir = path.join(NODES_DIR, role.id);
    const ckbDir = path.join(roleDir, "ckb");
    const keyPath = path.join(ckbDir, "key");
    const backupKeyPath = path.join(roleDir, "raw-privkey.hex");
    fs.mkdirSync(ckbDir, { recursive: true });

    let privKeyHex;
    if (fs.existsSync(backupKeyPath)) {
      privKeyHex = fs.readFileSync(backupKeyPath, "utf8").trim().replace(/^0x/, "");
    } else if (fs.existsSync(keyPath)) {
      const content = fs.readFileSync(keyPath, "utf8").trim();
      if (/^(0x)?[0-9a-fA-F]{64}$/.test(content)) {
        privKeyHex = content.replace(/^0x/, "");
        fs.writeFileSync(backupKeyPath, privKeyHex + "\n", "utf8");
      } else {
        throw new Error(
          `Existing ${keyPath} is already encrypted by fnn and ${backupKeyPath} is missing.`
        );
      }
    } else {
      privKeyHex = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(backupKeyPath, privKeyHex + "\n", "utf8");
      fs.writeFileSync(keyPath, privKeyHex + "\n", "utf8");
    }

    const signer = new ccc.SignerCkbPrivateKey(client, `0x${privKeyHex}`);
    const address = await signer.getRecommendedAddress();
    const { script: lockScript } = await signer.getRecommendedAddressObj();
    const balanceShannons = await client.getBalance([lockScript]);

    wallets.push({
      ...role,
      address,
      lockScript,
      balanceShannons: balanceShannons.toString(),
      balanceCkb: Number(balanceShannons) / 1e8,
    });
  }

  fs.writeFileSync(
    path.join(NODES_DIR, "wallets.json"),
    JSON.stringify(wallets, null, 2),
    "utf8"
  );

  return wallets;
}

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const wallets = await ensureWallets();
  console.log("\n=== Neto Pudge Testnet Wallets ===");
  for (const w of wallets) {
    console.log(
      `${w.id.padEnd(8)} | ${w.address} | ${w.balanceCkb.toFixed(2)} CKB | RPC :${w.rpcPort} P2P :${w.p2pPort}`
    );
  }
  process.exit(0);
}
