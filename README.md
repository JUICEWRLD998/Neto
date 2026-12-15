# Neto

**3-hop Fiber Network freight escrow that kills double-brokering and streams dock detention live.**

Neto settles brokered freight loads atomically across a 3-hop Fiber payment channel route (`Shipper -> Broker -> Carrier`) locked to the Receiving Dock's Proof-of-Delivery secret `R`, enforces the broker's exact disclosed commission natively via Fiber's `tlc_fee_proportional_millionths` + Trampoline Hold Invoices, streams live per-minute dock detention directly to the carrier with zero broker skim (`keysend` + `custom_records`), and anchors an immutable FMCSA 49 CFR 371.3 POD Receipt Cell on Nervos CKB.

## P0 Verified Pudge Testnet Proof (`fnn v0.10.1` + `@ckb-ccc/core`)

All core protocol mechanics are verified live on **CKB Pudge Testnet** (full JSON bundle in [`evidence/p0-spike-proof.json`](./evidence/p0-spike-proof.json)):

| Check | Result | Pudge Testnet Proof |
|---|---|---|
| `Shipper -> Broker` Public Channel (500 CKB) | `ChannelReady` | [`0x936fa4d1...ab3720a`](https://pudge.explorer.nervos.org/transaction/0x936fa4d1df4f4a70a3ffdfc3728cabfa2941b8a654883ca92b7641314ab3720a) |
| `Broker -> Carrier` Public Channel (500 CKB, `80,000 ppm` = 8.0%) | `ChannelReady` | [`0xf7ac550f...0171264`](https://pudge.explorer.nervos.org/transaction/0xf7ac550febec8d360b36efc6c748a3c0cc8fdc53d3c075c7a5945fb040171264) |
| `Shipper -> Carrier` Private Detention Channel (200 CKB, 0% skim) | `ChannelReady` | [`0xd84f411f...796d01f1`](https://pudge.explorer.nervos.org/transaction/0xd84f411f1a5cefa8f33b7f18dabceac825d3cc4f73df3e9dac073653796d01f1) |
| 3-Hop Hold Invoice `dry_run` + Lock | Exact **8.0% (`8 CKB`)** upfront broker fee; `108 CKB -> 100 CKB` held in-flight | `H = 0x7154f1a3...7adbda8` |
| Rogue Broker Double-Brokering Attempt | Cryptographically rejected (`Invoice not found` / `Hash mismatch`) | Verified live on Broker & Carrier RPC |
| Concurrent `keysend` + `custom_records` Detention (3 ticks) | All 3 settled (`0.50 CKB` each, `0 CKB` fee, ~330ms) while Hold TLC stayed `Received` | `0x170c1a...`, `0xbfc99c...`, `0x90be59...` |
| Atomic 3-Hop `settle_invoice(H, R)` | **156ms** (`Shipper -108`, `Broker +8`, `Carrier +100` + `+1.5` detention) | `SHA256(R) == H` verified |
| Damaged Load `cancel_invoice` Unlock | **174ms** full unlock back to Shipper | `status = Failed` (funds returned) |
| FMCSA 49 CFR 371.3 POD Receipt Cell (CKB L1) | Committed & read back from Pudge RPC (`SHA256(R) == H` valid) | [`0xd30bda9b...fba0a57`](https://pudge.explorer.nervos.org/transaction/0xd30bda9b1d0b05ef303fb51757183d87a4253f517e5ed96c06f491943fba0a57) |

## Running Locally

### 1. Start the Web App & Live Fiber Settlement API

```powershell
pnpm install
pnpm p0:setup     # downloads fnn v0.10.1, creates wallets, starts 3 Pudge Testnet nodes
pnpm dev:server   # Fastify API + LiveFiberGateway + SQLite + SSE on http://127.0.0.1:4000
pnpm dev:client   # React + Tailwind v4 + Vite UI on http://127.0.0.1:5173
```

When the 3 local `fnn v0.10.1` nodes are running, the server automatically connects in **`LIVE_FIBER_TESTNET`** mode. If nodes are offline, it activates an explicitly labelled `Sandbox Replay` fallback (never silently mocked).

### 2. Run Automated Tests, Non-Custodial Own-Node Settle & Pudge Smoke

```powershell
pnpm test           # Unit + state-machine + vault isolation + detention + own-node tests
pnpm smoke:testnet  # Live 3-hop Hold + Detention + Settle + Cancel cycle -> evidence/pudge-run.json
pnpm p0:spike       # Full channel-open + CKB L1 POD Receipt Cell spike -> evidence/p0-spike-proof.json

# Non-custodial Carrier settlement directly on your own fnn v0.10.1 node:
node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --api http://127.0.0.1:4000 --load NT-4091
```

Verified live CKB Pudge Testnet FMCSA 49 CFR 371.3 POD Receipt Cells (independently decodable in `/receipts` via `https://testnet.ckb.dev/rpc`):
- P0 Proof Cell: [`0xd30bda9b...fba0a57`](https://pudge.explorer.nervos.org/transaction/0xd30bda9b1d0b05ef303fb51757183d87a4253f517e5ed96c06f491943fba0a57)
- P3 Live App Cell: [`0xd8d21a98...14db6f`](https://pudge.explorer.nervos.org/transaction/0xd8d21a98bc702624cca54eeec3b6fa68e483a1679b6737b48a2a434b2714db6f)
