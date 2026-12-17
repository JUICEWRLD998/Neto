# Neto

**Freight payment that only the receiving dock can release.**

Neto locks a brokered freight payment across Shipper → Broker → Carrier on the Fiber Network. Nobody can claim it (not the broker, not the carrier, not Neto's server) until the receiving dock inspects the load and releases a key that only the dock holds. When it does, the carrier and the broker are paid in one atomic step, dock detention has already been streamed to the carrier minute by minute, and a receipt is written to CKB.

Built for the *Show Me the Use Case: Fiber Network Product Hackathon* (Nervos CKB, December 2026). Everything below runs on CKB Pudge testnet with `fnn v0.10.1`.

## The problem

Small trucking carriers in the US spot market:

- **Wait 30–60 days to get paid**, or give 1.5–3.5% of every invoice to a factoring company to get paid this week.
- **Collect under half of their detention invoices.** Drivers were held at docks on 39.3% of stops in 2023; the industry lost $3.6B in direct costs and $11.5B in productivity ([ATRI, 2024](https://truckingresearch.org/2024/09/10/new-research-documents-substantial-financial-and-safety-impacts-from-truck-driver-detention/)).
- **Lose loads to double-brokering.** A fraudster books a load as a "carrier", re-brokers it to a real hauler, collects the payment and disappears. TriumphPay estimates $500–700M a year goes to double brokers ([FreightWaves](https://www.freightwaves.com/news/the-700-million-load-board-fraud-epidemic)).

## How it works

| Step | Who | What happens on Fiber / CKB |
|---|---|---|
| 1. Book | Receiving dock | The dock's device creates a random key **R** and shares only **H = SHA256(R)**. R never leaves the dock's device. |
| 2. Lock | Shipper | Shipper pays a 3-hop hold invoice Shipper → Broker → Carrier, locked to H. The broker's commission is its Fiber routing fee, checked with `dry_run` before locking (8% in the demo). The broker never holds the carrier's money: it only forwards an HTLC it cannot settle. |
| 3. Arrive | Dock | Dock confirms the truck at the door. After free time, detention streams to the carrier every tick as a Fiber `keysend` (with `custom_records` carrying load ID and timestamp) over a direct channel: 0% broker cut. |
| 4. Check carrier | Dock | Dock types the USDOT number on the truck at the door. Release stays locked until it matches the payee carrier on the load. A mismatch (the double-broker case) keeps the key withheld. |
| 5. Release | Dock → Driver | After inspection the dock shows a QR code holding R. The driver's phone checks SHA256(R) = H locally, then the carrier settles: one tap on Neto's hosted carrier node, or `settle_invoice` on the carrier's **own** `fnn` node. Carrier and broker are paid in the same atomic settle. |
| 6. Receipt | Neto | A receipt cell (load, H, R, fee split, detention total, inspection data) is written to CKB and can be checked by anyone against `testnet.ckb.dev`. |
| Reject | Dock | Damaged cargo: the carrier's hold invoice is cancelled and the shipper's funds unlock in about 110–140ms. If the dock's key is lost, the hold expires (24h) and Fiber refunds the shipper automatically. |

### Who can move the money

| Party | Can it take the payment early? | Why not |
|---|---|---|
| Broker | No | It forwards an HTLC locked to H. Settling needs R. (Tried live: `Invoice not found` / `Hash mismatch`.) |
| Carrier | No | Its hold invoice needs R, which only the dock has. |
| Neto's server | No | It only ever receives H at lock time. It sees R when the dock or driver presents it at delivery, and refuses any R that does not hash to H. |
| Double-broker posing as the carrier | No, if the dock checks the carrier | The real hauler at the door does not match the payee, so the dock keeps R. The shipper rejects the load and pays the real hauler. |

What Neto does **not** do: verify carrier identity by itself. The double-broker protection depends on the dock checking the truck at the door against the payee carrier, which docks already do with the bill of lading. Neto turns that check into the moment money can move.

## Fiber and CKB features used

- **Multi-hop hold invoice** (`new_invoice` with a dock-supplied `payment_hash`, trampoline `send_payment`, `settle_invoice`, `cancel_invoice`) for 3-party escrow with no custodian.
- **Routing fee as the broker's commission**: the broker's channel fee *is* its disclosed cut, checked with `dry_run` before funds lock. Note: with `fnn v0.10.1` trampoline routing the broker node adds ~0.3% relay margin, so the Broker→Carrier channel fee is set to the disclosed rate minus 3,000 ppm; the total the broker earns is exactly the disclosed rate (8.0% in the demo).
- **Keysend with `custom_records`** for per-tick detention payments while the hold invoice is still in flight.
- **`build_router` / `send_payment_with_router`** to pin the route.
- **CKB cell** (`@ckb-ccc/core`) for a receipt anyone can read back and verify.

## Live testnet evidence

From `pnpm p5:verify` against three local `fnn v0.10.1` nodes on Pudge testnet ([`evidence/p5-e2e-proof.json`](./evidence/p5-e2e-proof.json), 2026-12-17):

| Scenario | Result |
|---|---|
| Lock to a dock-made H, broker tries to claim, detention ticks, dock releases R | Settled in **117ms**; receipt cell [`0x0ac7e23d…`](https://pudge.explorer.nervos.org/transaction/0x0ac7e23da3c1e8d3eb2ddaefbf72a274ea9a97922f521380d0cb53a86a3ee2f0) committed, SHA256(R) = H verified from chain |
| Forged release key | Refused: `Release key does not match load … SHA256(key) is not the payment hash the dock published` |
| Wrong carrier at the door (DOT-7777777 vs payee DOT-3910421) | Release refused while the mismatch stands; right carrier then verified and released |
| Carrier settles on its own `fnn` node | Invoice `Paid` in **125ms** on the carrier node; Neto recorded it, receipt [`0x5831bf68…`](https://pudge.explorer.nervos.org/transaction/0x5831bf681be6ea23431794e7b3a9fed5808b80edeff4b12184e4f2e2cbf7074b) |
| Damaged cargo rejected | Shipper funds unlocked in **106ms** (`cancel_invoice`) |
| Load bigger than channel liquidity | HTTP 409 with exact shortfall, no state change |

Channel funding transactions: [Shipper→Broker](https://pudge.explorer.nervos.org/transaction/0x936fa4d1df4f4a70a3ffdfc3728cabfa2941b8a654883ca92b7641314ab3720a), [Broker→Carrier](https://pudge.explorer.nervos.org/transaction/0xf7ac550febec8d360b36efc6c748a3c0cc8fdc53d3c075c7a5945fb040171264), [Shipper→Carrier detention](https://pudge.explorer.nervos.org/transaction/0xd84f411f1a5cefa8f33b7f18dabceac825d3cc4f73df3e9dac073653796d01f1). The first full spike is in [`evidence/p0-spike-proof.json`](./evidence/p0-spike-proof.json).

## What is real and what is simulated

| Real (Pudge testnet) | Simulated or simplified |
|---|---|
| Three `fnn v0.10.1` nodes, three funded channels | All three nodes run on one machine for the demo (each party would run its own node or use an LSP) |
| 3-hop hold invoice, broker fee via routing fee, `dry_run` check | Amounts are in testnet CKB, shown at a display rate of 1 CKB = $15 |
| Detention keysend payments with `custom_records` | Demo clock is accelerated: 5s free time stands for 2h, one 2s tick stands for 1 minute |
| Release key made in the dock's browser; server sees only H until release | One browser can play every party in the console; the role view and driver claim page show the split |
| Driver claim page with real scannable QR and on-phone SHA-256 check | Dock arrival is a button press (production: dock-signed check-in or ELD geofence) |
| Own-node settle script against a real carrier node | Carrier identity check compares USDOT numbers typed by the dock; no FMCSA lookup |
| Receipt cells written to CKB and read back | Receipt is a plain data cell with a readable payload (see roadmap) |

If the `fnn` nodes are not reachable, the API starts in a clearly labelled **Sandbox Replay** mode instead. It never mixes simulated results into live mode.

## Run it

Requirements: Node 22+, pnpm 10, Windows PowerShell for the node setup script (the `fnn` binary is downloaded for you).

```powershell
pnpm install
pnpm p0:setup        # downloads fnn v0.10.1, creates testnet wallets, starts 3 nodes
pnpm p0:spike        # first run only: funds and opens the 3 channels, writes evidence/p0-spike-proof.json
pnpm dev:server      # API on http://127.0.0.1:4000 (LIVE_FIBER_TESTNET when the nodes are up)
pnpm dev:client      # web app on http://localhost:5173
```

Fund the wallets printed by `p0:setup` from <https://faucet.nervos.org> before `p0:spike`.

```powershell
pnpm test            # 11 unit and flow tests (sandbox gateway, no network)
pnpm build           # typecheck and build server and web app
pnpm p5:verify       # live end-to-end run on Pudge; rewrites evidence/p5-e2e-proof.json
node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash 0x<H> --preimage 0x<R> --api http://127.0.0.1:4000 --load <ID>
```

Pages: `/live` (load console), `/loads/:id` (shipper, broker, driver and dock views for a phone), `/claim/:id` (what the driver's phone opens from the dock's QR), `/receipts` (check a receipt cell against CKB), `/treasury` (wallets and channels).

## Architecture

```
React app (Vite)                         Fastify API + SQLite
  dock key: R made in browser,  ──H──▶   NetoCoordinator: load state, detention meter
  only H sent at lock                    LiveFiberGateway ──JSON-RPC──▶ fnn shipper / broker / carrier
  driver claim page: checks R            CKB receipt minter (@ckb-ccc/core) ──▶ Pudge testnet
  against H, then sends R  ──R──▶        SSE stream of state to every open screen
```

## Known limits and roadmap

- **Stablecoins.** Freight is priced in dollars and carriers run on thin margins, so mainnet use needs a UDT stablecoin over Fiber channels instead of CKB.
- **Receipt privacy and cost.** The receipt cell stores readable rates on a public chain and locks about 600 CKB of capacity. Next version: store only the receipt hash on CKB and keep the details encrypted for the parties and an auditor.
- **Liquidity.** A 3-hop lock needs the amount on both hops. The target loads are spot loads with new counterparties, where shippers and brokers already pre-pay or quick-pay. Channel capital comes back at delivery (days), not after net-30/60 terms.
- **Detention route.** The demo streams detention over a direct Shipper→Carrier channel to show the 0% broker cut. A shipper will not open a channel to every spot carrier, so in production detention routes through a liquidity hub (LSP) at a near-zero fee.
- **Detention trigger.** Replace the button with a dock-signed check-in or an ELD geofence event (Samsara, Motive).
- **Carrier identity.** Bind the payee node to the carrier's USDOT number and check it against FMCSA records at booking.
- **Hosted LSP** (`fnn v0.11`) so drivers and small carriers do not need to run a node.

## Business model

A settlement fee per load (target 0.25%, against 1.5–3.5% factoring) plus a monthly seat for brokers that want the receipt archive and TMS export. First market: US spot freight between small carriers and mid-size brokers; next, Indonesian trucking (*ekspedisi*), where the same paper-receipt delays and opaque broker spreads exist.

---

Mustapha Fadhlullah — independent security researcher
