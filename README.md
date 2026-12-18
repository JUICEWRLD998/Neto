# Neto

**Freight payment that only the receiving dock can release.** The shipper locks the payment on the Fiber Network
before the truck moves. The carrier is paid the moment the dock accepts the freight, the broker's fee is paid in the
same step, and nobody, the broker included, holds the money in between.

**Live demo:** https://neto-murex.vercel.app (CKB Pudge testnet) · **Try it in two minutes:** https://neto-murex.vercel.app/try · **Demo video:** VIDEO_URL ·
**Market and plan:** [docs/MARKET.md](./docs/MARKET.md)

![The Try it live page: the dispatcher locks the load, the broker's attempt to take the money is refused, and the dock's phone checks the carrier while detention is paid](./docs/screenshots/try-at-dock.png)

*Above: a run on the Try it live page. The broker node tried to settle the payment and Fiber refused it
(`Invoice not found`, `Hash mismatch`). The truck is at the dock and detention is being paid to the carrier.*

## The problem

US truckload carriers are usually paid 30 to 45 days after they invoice, or they give up 1% to 5% of the load for
"quick pay". In between, the money sits with the broker, and that gap is where freight fraud works: a double broker
takes the load, collects the payment and disappears. Detention at the dock is common and is often never paid.

- Drivers were detained at 39.3% of stops in 2023, and fleets were paid for fewer than half of the detention invoices
  they sent ([ATRI, 2024](https://truckingresearch.org/2024/09/10/new-research-documents-substantial-financial-and-safety-impacts-from-truck-driver-detention/)).
- TriumphPay estimates that $500 million to $700 million of freight payments go to double brokers each year
  ([FreightWaves](https://www.freightwaves.com/news/the-700-million-load-board-fraud-epidemic)).
- Truckstop reported $455 million of losses to cargo fraud in its 2024 report, and CargoNet counted 3,625 cargo theft
  incidents in 2024, up 27% ([sources in MARKET.md](./docs/MARKET.md#3-fraud-double-brokering-and-identity-theft)).

## What Neto does

1. **Lock.** The shipper's payment is locked on Fiber before the truck leaves. It is locked to a key that the
   receiving dock creates on its own phone. Nobody else has that key: not the broker, not the carrier, not Neto.
2. **Wait, and get paid for waiting.** When the truck reaches the dock and free time runs out, detention is paid to
   the carrier minute by minute, as it accrues. The broker takes no cut of it.
3. **Release.** The dock checks the carrier's USDOT number against the load and inspects the freight. The driver
   scans the dock's code, and the carrier and the broker are both paid in one Fiber settlement, in about 120 ms.
4. **Record.** A receipt cell is written to CKB: the load, the payment hash, the released key, the fee split and the
   detention paid. Anyone can read it and check that the dock's key matches the lock.

If the dock rejects the freight, the lock is cancelled and the shipper's money goes back.

## Try it in two minutes

Open **https://neto-murex.vercel.app/try**. You play all three parties on one screen: the dispatcher on the left, the receiving dock's
phone and the driver's phone on the right. Each step on the page is a real call to three Fiber nodes on CKB Pudge
testnet:

1. Book a load (four real US lanes to choose from, priced in nUSD, a test dollar token).
2. The dock's phone makes its release key. Only the hash leaves the phone.
3. Lock the shipper's payment across shipper, broker and carrier.
4. Press **Steal it as the broker**. The broker node calls `settle_invoice` and Fiber refuses it.
5. The truck arrives. The dock enters the USDOT number on the truck, and detention starts to pay.
6. Scan the dock's code with the driver's phone and release the payment. The page shows the settle time, the
   split, and a link to the receipt cell on the CKB explorer.

![A finished run: paid in 130 ms, carrier and broker amounts, and the receipt cell on CKB](./docs/screenshots/try-paid.png)

You can use your own phone as the dock or the driver: each phone panel has a QR code.

## Why Fiber, and not a bank escrow

- **No custodian.** Every escrow on bank rails needs someone to hold the money: the broker, a factor or an escrow
  agent. That holder is what a double broker attacks. A Fiber hold invoice is a payment that is locked but not
  spent: it sits in payment channels, and only the holder of the key can complete it.
- **The broker's fee is part of the payment.** Neto routes the payment through the broker's node, and the broker's
  fee is its routing fee on that hop. The broker is paid if and only if the carrier is paid, and the shipper sees
  the fee (checked with `dry_run`) before locking.
- **Payments small enough for detention.** Detention is paid as one Fiber `keysend` per minute. Bank transfers take a
  day or more and charge per transfer, so paying by the minute is not practical on them.
- **A receipt that the parties do not control.** The receipt is a CKB cell. It holds the released key R and the
  hash H, so anyone can check SHA256(R) = H from chain data, without trusting Neto's database.

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant D as Dock phone
    participant N as Neto API
    participant S as Shipper node
    participant B as Broker node
    participant C as Carrier node
    participant K as CKB (Pudge)

    D->>D: make random key R, compute H = SHA256(R)
    D->>N: register H (R never leaves the phone)
    N->>C: new_invoice with payment_hash = H (hold invoice)
    N->>S: send_payment, trampoline through the broker, max fee = broker fee
    S->>B: payment locked to H
    B->>C: payment locked to H
    Note over B: The broker cannot settle: it has no R
    loop each minute of detention after free time
        S->>C: keysend with load id and time in custom_records
    end
    D->>N: driver's phone presents R at release
    N->>C: settle_invoice(R): carrier and broker paid in one step
    N->>K: write receipt cell (H, R, fee split, detention)
```

Who can move the money before the dock releases it:

| Party | Can it take the payment early? | Why not |
|---|---|---|
| Broker | No | It forwards a payment locked to H. Settling needs R. Live runs show `Invoice not found` and `Hash mismatch` when the broker node tries. |
| Carrier | No | Its hold invoice needs R, which only the dock holds. |
| Dispatcher or shipper | No | It can lock and cannot release. It never holds R. |
| Neto's server | No | It sees H at registration and R only when R is presented at release. It refuses any R that does not hash to H. |
| Someone posing as the carrier | Not through Neto, if the dock checks the truck | The USDOT number on the truck does not match the payee, so the dock keeps R. |

Neto does not prove who the payee carrier really is: the dispatcher types the payee's USDOT number, and the dock
checks the truck against it. [docs/TRUST-MODEL.md](./docs/TRUST-MODEL.md) explains what this stops and what it does
not.

### The full flow, step by step

| Step | Who | What happens |
|---|---|---|
| 1. Draft | Dispatcher | Creates the load (parties, carrier USDOT number, carrier pay, broker fee, detention terms). The server returns an owner, a dock and a carrier token once, and stores only their SHA-256 hashes. |
| 2. Dock key | Dock | Opens the dock link on its own device (`/dock/:id#t=<token>`). The device makes R and sends only H. R stays in that browser. |
| 2b. Funding | Shipper | nUSD loads are paid from Neto's test pool. A CKB load can instead be funded from the shipper's own browser wallet (JoyID, MetaMask, UniSat and others through CCC): the server checks the deposit on chain before it allows the lock. This path is custodial while the load is in flight. |
| 3. Lock | Dispatcher | One hold invoice on the carrier node, paid by the shipper through the broker as a trampoline hop. The broker fee is checked with `dry_run` first. Locking is refused until H exists (and, for a wallet load, until the deposit is verified and the carrier has confirmed its payout address). |
| 4. Arrive | Dock | Confirms the truck at the door. After free time, detention streams to the carrier as one `keysend` per tick over a direct shipper-to-carrier channel. |
| 5. Carrier check | Dock | Types the USDOT number on the truck. Release is refused until it matches the payee on the load. |
| 6. Release | Dock, driver | The dock shows a QR code carrying R in the URL fragment. The driver's phone checks SHA256(R) = H, then one tap settles on Neto's hosted carrier node. A carrier can instead run `settle_invoice` on its own `fnn` node. |
| 7. Receipt | Neto | A receipt cell is written to CKB with `@ckb-ccc/core`, locked to the carrier's address when one was given. If the CKB node does not answer, Neto retries in the background for about four minutes. |
| Reject | Dock | Damaged freight: the hold invoice is cancelled and the shipper's money is unlocked (or refunded on chain for a wallet load, after a review window in which the carrier can contest). |

## Fiber and CKB features used

| Feature | Where |
|---|---|
| Hold invoice with an external `payment_hash` (`new_invoice`, `settle_invoice`, `cancel_invoice`) | `lockThreeHopHoldInvoice`, `settleHoldInvoice`, `cancelHoldInvoice` in [server/src/fiber/gateway.ts](./server/src/fiber/gateway.ts) |
| Trampoline routing through the broker (`send_payment` with `trampoline_hops`) | [server/src/fiber/gateway.ts](./server/src/fiber/gateway.ts) |
| Routing fee as the broker's commission, verified with a `dry_run` before funds lock; `max_fee_amount` set to the disclosed fee | `ensureBrokerFeeRate` and `lockThreeHopHoldInvoice` in [server/src/fiber/gateway.ts](./server/src/fiber/gateway.ts) |
| `keysend` with `custom_records` for detention, routed with `build_router` and `send_payment_with_router` | `sendDetentionTick`, `directKeysend` in [server/src/fiber/gateway.ts](./server/src/fiber/gateway.ts) |
| UDT channels: nUSD, a test xUDT issued for this project, alongside CKB channels | [server/src/assets.ts](./server/src/assets.ts), [scripts](./scripts) |
| Receipt cell on CKB L1, written with `@ckb-ccc/core` and read back with `GET /api/receipts/verify/:txHash` | [server/src/ckb/pod-cell.ts](./server/src/ckb/pod-cell.ts) |

## Live testnet evidence

All of it ran on CKB Pudge testnet with `fnn v0.10.1`, on three Fiber nodes run by the author. Across 46 timed
settlements, the median time from the dock's release to a settled payment was 118 ms.

**Loads on real US lanes, run through the Try it live page and the API on 2026-12-18:**

| Load | Lane | Carrier pay | Settled in | Detention paid | Receipt cell |
|---|---|---|---|---|---|
| NT-1407 | Dallas, TX to Atlanta, GA | 1,650 nUSD | 117 ms | 15.00 nUSD | [`0xdd13ce12…ad131a`](https://pudge.explorer.nervos.org/transaction/0xdd13ce1257ad1acdb203472d7e812ae803419bd252f4be970aa8932d07ad131a) |
| NT-7882 | Dallas, TX to Atlanta, GA | 1,650 nUSD | 130 ms | 3.75 nUSD | [`0xdf680abb…e7f86c`](https://pudge.explorer.nervos.org/transaction/0xdf680abbe9c8da39115818e78e335967dae41104849ecb15d4352b5de1e7f86c) |
| NT-8294 | Laredo, TX to Memphis, TN | 1,800 nUSD | 124 ms | 7.50 nUSD | [`0xeb5933dd…70531e`](https://pudge.explorer.nervos.org/transaction/0xeb5933dd04659c96acbf72db7ea63511c418d854cb462ec334fd184c5e70531e) |
| NT-3418 | Chicago, IL to Columbus, OH | 950 nUSD | 121 ms | none | [`0x69c9f972…4fae`](https://pudge.explorer.nervos.org/transaction/0x69c9f972a3082aedb4a5b9675de7adc491a834c3c89e30cb8c37465d5e0b4fae) |
| NT-8967 | Ontario, CA to Phoenix, AZ | 900 nUSD | 138 ms | 3.75 nUSD | [`0x738914f5…0925`](https://pudge.explorer.nervos.org/transaction/0x738914f58f3c942fccdaddd13f963062b8133e6be7a0cef0d33ad46f05f20925) |

Each load paid an 8% broker fee in the same settlement. The shipper and carrier names on these loads are samples.

**The scripted end-to-end suite** (`pnpm p5:verify`, raw record in [evidence/p5-e2e-proof.json](./evidence/p5-e2e-proof.json)):

| Scenario | Result |
|---|---|
| Lock to a dock-registered H, rogue broker tries to claim, 3 detention ticks, release | Rogue claim refused (`Invoice not found`, `Hash mismatch`). Settled in 113 ms. Receipt [`0x7b034132…7a87`](https://pudge.explorer.nervos.org/transaction/0x7b034132961a414dff6fb68efa576fa9d69f47922c028250348c4905500e7a87) committed; SHA256(R) = H checked from chain data. |
| Dispatch without a token, with the dock token, and before the dock registered H | 401, 403, and `DOCK_HASH_MISSING`. |
| Wrong carrier at the door (DOT-7777777, payee DOT-99000001) | Release refused while the mismatch stands. Forged key refused. Right carrier then verified. |
| Carrier settles on its own `fnn` node | Invoice `Paid` on the carrier node in 121 ms. Receipt [`0x85de022b…20aa`](https://pudge.explorer.nervos.org/transaction/0x85de022b379f3529a6f741637096490879b18a6fba69b4a37d24fbe4373520aa). |
| Freight rejected | `CANCELLED` in 120 ms; the shipper's payment unlocked. |
| Load larger than channel liquidity | HTTP 409 `INSUFFICIENT_LIQUIDITY` with the exact shortfall, and no state change. |
| nUSD load, 200 nUSD, 8% broker fee | Settled in 118 ms; receipt [`0x532acecf…dfdd`](https://pudge.explorer.nervos.org/transaction/0x532acecf9ad93bf4d8b249ca5befc04851bbb60b61ed098461f355ad3a9edfdd) records asset nUSD. |
| Wallet-funded CKB load: real deposit, carrier confirms its own address, on-chain payout | Lock refused without the deposit (`FUNDING_REQUIRED`) and until the carrier confirms (`CARRIER_ADDRESS_UNCONFIRMED`). Deposit [`0xa8b018a7…f205`](https://pudge.explorer.nervos.org/transaction/0xa8b018a7505550c922930ab33e600080952af6844fd5a30cb55f1fd4291cf205), payout [`0xf99eb3c7…5580`](https://pudge.explorer.nervos.org/transaction/0xf99eb3c7df056a1b573e2dc6f87b84abf132d927ff94f3502f2c2de047925580). |
| Wallet-funded load cancelled | Refund [`0x36c06923…1df5`](https://pudge.explorer.nervos.org/transaction/0x36c069234a381459ade85d3f92f1ef1add23daded4715c1b4c935e0843871df5) to the paying address. |
| Rejection contested by the carrier, operator pays the carrier | Payout [`0xfb0e81f2…5a14`](https://pudge.explorer.nervos.org/transaction/0xfb0e81f2bb88f8ff372c8b35b301cc65b6c4b4212618b6c80e2b525cace95a14). The dispatcher's contest and evidence are refused (403). |
| Rejection, nobody contests | Refunded when the review window ended, [`0x0c2616cb…bb7b`](https://pudge.explorer.nervos.org/transaction/0x0c2616cbd16365c7c2386c4705b9876935ea105b03bcb1cf30cc49f2f116bb7b). |

Channel funding transactions: [shipper to broker](https://pudge.explorer.nervos.org/transaction/0x936fa4d1df4f4a70a3ffdfc3728cabfa2941b8a654883ca92b7641314ab3720a),
[broker to carrier](https://pudge.explorer.nervos.org/transaction/0xf7ac550febec8d360b36efc6c748a3c0cc8fdc53d3c075c7a5945fb040171264),
[shipper to carrier (detention)](https://pudge.explorer.nervos.org/transaction/0xd84f411f1a5cefa8f33b7f18dabceac825d3cc4f73df3e9dac073653796d01f1).

## What works, what is simulated, what is not done

| Item | Status | Detail |
|---|---|---|
| Three-hop hold invoice locked to the dock's H | Working | Live runs above. |
| Broker fee as a Fiber routing fee, checked with `dry_run` | Working | 6% and 8% fees run live. |
| Broker cannot settle | Working | Run live on every Try it live run. The button that makes the broker try is a test tool (`NETO_DEMO_TOOLS=1`). |
| Dock creates R on its own device; the server gets only H | Working | [client/src/lib/dock-key.ts](./client/src/lib/dock-key.ts), [client/src/pages/DockPage.tsx](./client/src/pages/DockPage.tsx). |
| Try it live page | Working | Two full runs in a browser on 2026-12-18 (NT-1407, NT-7882). The two phones on the page share one browser; the QR codes move either role to a real phone. |
| Door check against the payee USDOT | Working | Run live: wrong USDOT refused, right USDOT released. |
| Detention by `keysend` with `custom_records` | Working, on a compressed clock | 5 seconds of free time stand for 2 hours; one 2-second tick stands for 1 minute. Automatic ticks stop after 12 to save test channel capacity. The stream uses a direct shipper-to-carrier channel, which exists only because one operator runs all three nodes. |
| nUSD, a test dollar token | Working, test token | Issued on Pudge for this project and paid from Neto's test pool. It is not a real stablecoin. Mainnet needs a USD stablecoin issued as a UDT on CKB. |
| Wallet funding, on-chain payout and refund (CKB loads) | Working on testnet, custodial | Neto's wallet holds the deposit while the load is in flight. A custody check (`GET /api/custody`) compares what Neto owes with what it holds, and deposits are capped. |
| Receipt cell on CKB L1 | Working | Read back and checked live. A failed write is retried 3 times, then in the background for about 4 minutes on loads without an on-chain payout. After that the load says no receipt exists; a simulated receipt is never stored in live mode. |
| Settle on the carrier's own `fnn` node | Working | [scripts/own-carrier-settle.mjs](./scripts/own-carrier-settle.mjs), run live. |
| Reject freight, hold expiry, node offline, API restart mid-load | Working on testnet | Run live on 2026-12-18. Fiber's own 24-hour final expiry is configured but was never waited out. |
| Rejection review and carrier contest | Working on testnet | A person at Neto decides a contested rejection. It is not decided by code. |
| CSV import of loads, role links sent by text or WhatsApp, key-file recovery | Working | No live connection to any freight software. Neto sends no messages itself. |
| FMCSA authority lookup | Written and unit-tested, not run live | The open data host answered 403 from the author's machine and no web key was available. Without a provider the authority shows UNVERIFIED and does not block release. |
| Webhooks (`load.settled`, `load.cancelled`) | Unit tests only | HMAC-signed. Never delivered to a real external endpoint. |
| Rate confirmation, bill of lading, proof of delivery pages | Rendered documents | Printable views of the load data. Not signed and not legally binding. |
| Hosted link | Testnet, while the author's PC is on | The web app is on Vercel. The API and the three Fiber nodes run on the author's PC and are reached through a tunnel. |
| Mainnet | Not done | Pudge testnet only. No real money has moved. |
| Nodes run by independent parties | Not done | All three `fnn` nodes run on one machine, run by the author. |
| Customer interviews | Not done | None yet. Pricing and go-to-market in [docs/MARKET.md](./docs/MARKET.md) are plans to test. |

If the Fiber nodes cannot be reached and `NETO_MODE` is not `live`, the API starts in a labelled Sandbox Replay
mode. It never mixes simulated results into live mode.

## Market and go-to-market

[docs/MARKET.md](./docs/MARKET.md) has the problem with sources, and the plan, each line marked as a plan or an
assumption. In short:

- **First users.** Small carriers (91.5% of US carriers run 10 or fewer trucks, per ATA via FleetOwner), paid by
  brokers that already pay fast to win capacity, on spot loads with carriers they have not used before.
- **The carrier needs nothing.** No app, no wallet, no sign-up: a link with the load and a USDOT number.
- **Pricing (untested).** 0.5% of the freight charge per settled load, paid by the broker: $7.50 on a $1,500 load,
  against $15 to $75 the carrier pays today for quick pay.
- **Reach.** Through broker software (Neto already has a load API, role tokens and signed webhooks), starting with
  one lane type, and through broker fraud programmes such as TIA's.
- **Path to mainnet.** A USD stablecoin UDT on CKB, a regulated on-ramp and off-ramp partner, nodes run by brokers
  and larger carriers, and a legal review of the payment terms.

## Screenshots

| | |
|---|---|
| ![Landing page](./docs/screenshots/home.png) | ![Load console for NT-8294 with the money trail and settlement proof](./docs/screenshots/load-console.png) |
| Landing page | Load console: money trail, payment breakdown and the receipt cell |
| ![Shipments board](./docs/screenshots/shipments.png) | ![A finished Try it live run](./docs/screenshots/try-paid.png) |
| Shipments board | A finished Try it live run |

## Run it locally

Requirements: Node 22 or later (the server uses `node:sqlite`), pnpm 10, and Windows PowerShell for the node setup
script, which downloads `fnn v0.10.1`.

```powershell
pnpm install
pnpm p0:setup        # downloads fnn v0.10.1, creates testnet wallets, starts 3 nodes
pnpm p0:spike        # first run only: opens the channels, writes evidence/p0-spike-proof.json
pnpm dev:server      # API on http://127.0.0.1:4000
pnpm dev:client      # web app on http://localhost:5173 (proxies /api to port 4000)
```

Fund the wallet addresses printed by `p0:setup` from <https://faucet.nervos.org> before `p0:spike`. To run the
whole app without nodes, set `$env:NETO_MODE = "sandbox"` before `pnpm dev:server`: it uses the labelled sandbox
gateway.

```powershell
pnpm test            # 192 unit tests in server/test (sandbox gateway, no network)
pnpm typecheck
pnpm build
pnpm p5:verify       # live end-to-end suite on Pudge (start the API with NETO_DEMO_TOOLS=1 first)
```

### Hosting the testnet demo

The web app is static and goes on Vercel ([vercel.json](./vercel.json) is in the repo). Set `VITE_API_BASE_URL` to the
public URL of the API.

The API and the Fiber nodes run on one machine and are reached through a tunnel, for example
`cloudflared tunnel --url http://localhost:4000`. Cloudflare quick tunnels buffer server-sent events, so when no live
update arrives within 5 seconds the web app polls `/api/state` every 2 seconds instead. Large JSON replies are
gzipped. Put these in `server/.env` for a public demo:

```
NETO_MODE=live
NETO_DEMO_TOOLS=1          # the "Steal it as the broker" button and channel rebalancing
NETO_TRUST_PROXY=1         # rate limits use the visitor's IP, not the tunnel's
NETO_HOLD_TTL_MINUTES=15   # an abandoned run gives its channel balance back after 15 minutes
```

### Environment variables

| Variable | Effect |
|---|---|
| `NETO_MODE` | `live` fails at start if the nodes are unreachable. `sandbox` forces Sandbox Replay. Unset: try live, fall back to sandbox. |
| `NETO_DEMO_TOOLS` | `1` enables the test tools `attack-broker`, `reset` and `rebalance`. Off by default (403 `DEMO_TOOLS_DISABLED`). |
| `NETO_TRUST_PROXY` | `1` when the API sits behind a proxy or tunnel, so the client IP comes from `X-Forwarded-For`. |
| `NETO_MAX_LOADS_PER_HOUR` | Load creations allowed per client IP per hour. Default 20. |
| `NETO_HOLD_TTL_MINUTES` | How long a lock may wait for the dock before it is cancelled. Default 1380 (23 hours). |
| `NETO_DISPUTE_WINDOW_MINUTES` | How long the refund of a rejected wallet load waits for a carrier contest. Default 60. |
| `NETO_ADMIN_TOKEN` | Operator key for the webhook and dispute routes, sent as `X-Neto-Admin`. |
| `NETO_MAX_CUSTODY_CKB` | Most wallet deposits Neto holds at once. Default 3000. |
| `NETO_BACKUP_EVERY_MINUTES`, `NETO_BACKUP_KEEP`, `NETO_BACKUP_DIR` | Database backups. Defaults 360 minutes, 14 copies, `data/backups`. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Switch on the read-only "Ask Neto" assistant. Server side only, in `server/.env`. |
| `FMCSA_WEBKEY`, `FMCSA_SOCRATA_TOKEN`, `FMCSA_CENSUS_CSV` | FMCSA authority lookup providers. All optional. |
| `NETO_ALLOW_PRIVATE_WEBHOOKS` | `1` lets webhooks point at private addresses. Local testing only. |
| `FIBER_SHIPPER_RPC`, `FIBER_BROKER_RPC`, `FIBER_CARRIER_RPC` | Node RPC URLs. Defaults `http://127.0.0.1:8227`, `8237`, `8247`. |
| `CKB_MINTER_PRIVATE_KEY`, `NETO_CKB_MINT=off` | Key that pays for receipt cells (default: the carrier node wallet), or turn live receipts off. |
| `PORT`, `HOST` | API listen address. Defaults 4000 and `0.0.0.0`. |

## Repository map

| Path | What it is |
|---|---|
| [server/src/engine.ts](./server/src/engine.ts) | Load state machine, tokens, door check, settlement, receipts |
| [server/src/fiber/gateway.ts](./server/src/fiber/gateway.ts) | Fiber JSON-RPC: lock, settle, cancel, keysend, rebalance; the sandbox gateway |
| [server/src/ckb/pod-cell.ts](./server/src/ckb/pod-cell.ts) | Receipt cell writing and on-chain read-back |
| [server/src/app.ts](./server/src/app.ts) | HTTP routes, role guards, rate limit, gated test tools |
| `server/src/fmcsa.ts`, `webhooks.ts`, `passport.ts` | FMCSA lookup, signed webhooks, carrier passport |
| [server/test](./server/test) | 192 unit tests |
| [client/src/pages/TryPage.tsx](./client/src/pages/TryPage.tsx) | The Try it live page |
| `client/src/pages` | The other screens: shipments, load console, dock and driver phone pages, receipts, treasury |
| [scripts](./scripts) | Node setup, channel opening, live end-to-end suite, own-node settle CLI |
| [evidence](./evidence) | Raw outputs from live runs |
| [docs](./docs) | [Market](./docs/MARKET.md), [trust model](./docs/TRUST-MODEL.md), [failure modes](./docs/FAILURE-MODES.md), [architecture](./docs/ARCHITECTURE.md) |

For automated reviewers, [AGENT.md](./AGENT.md) maps each judging criterion to a file, a test or a transaction.

## Limits and roadmap

Limits today:

- **Testnet, one operator.** All three nodes are run by the author. A real deployment needs the shipper, broker and
  carrier to run their own nodes or use a hosted node provider.
- **Identity is a typed number.** Neto checks that the truck's USDOT number equals the one on the load. It does not
  prove the payee owns that number or the receiving wallet.
- **Reads are public.** Anyone who can reach the API can read load records and receipts. Actions need role tokens.
- **Detention is a demo.** The clock is compressed and the arrival is a button. Production needs a check-in signed by
  the dock or an ELD event, and routing through a liquidity provider instead of a direct channel.
- **Liquidity.** A lock needs the full amount on both hops. Before a lock, Neto moves balance between its own nodes
  when needed, which cannot happen between independent parties.
- **Receipt privacy.** The receipt cell holds readable amounts and the released key. Seal, temperature and inspector
  details stay off chain; a hash of the full record is on chain. Each receipt locks about 195 CKB.
- **One server, one database.** A single process on a single SQLite file, with timed local backups. No failover.

Roadmap, in order:

1. Interview brokers, carriers and dock staff, and record what they say, with permission.
2. Run the FMCSA lookup against a live provider and record the result.
3. Replace the detention button with a dock-signed check-in.
4. Move to a USD stablecoin UDT on CKB, with an on-ramp and off-ramp partner.
5. Let brokers and larger carriers run their own Fiber nodes.

## Team

Mustapha Fadhlullah, solo. Independent security researcher who builds Web3 products. Neto was designed, built and
tested by one person for the Show Me the Use Case: Fiber Network Product Hackathon.

## Licence

MIT. See [LICENSE](./LICENSE).

---

Mustapha Fadhlullah — independent security researcher
