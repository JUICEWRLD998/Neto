# Neto

Automated reviewers: start at [AGENT.md](./AGENT.md). Deeper notes: [docs/TRUST-MODEL.md](./docs/TRUST-MODEL.md), [docs/FAILURE-MODES.md](./docs/FAILURE-MODES.md), [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md). The problem, with sources: [docs/MARKET.md](./docs/MARKET.md).

**In plain words.** Standard broker payment terms are commonly 30 days, and a fraudster can divert a payment in between ([sources](./docs/MARKET.md)). Neto pays the carrier the moment the receiving dock accepts the load:

1. The shipper locks the payment before the truck moves. Nobody can spend it yet, not even the broker.
2. The dock accepts the freight on its own phone. That one action releases the payment to the carrier.
3. The broker's fee travels in the same payment and is shown to everyone. The broker never holds the money.
4. If the dock rejects the freight, the money goes back to the shipper. A receipt of every settlement is written to the CKB chain.

It is a working prototype on testnet. The part below says exactly what is proven and what is not.

**Technically:** Neto is a freight escrow on the Fiber Network. A shipper locks the payment for a brokered load across three hops (shipper, broker, carrier). The lock is tied to a key that is created on the receiving dock's own device. When the dock releases that key, the carrier is paid, and the broker's disclosed fee is paid in the same step. The result is written to CKB as a receipt cell. Built for the Show Me the Use Case: Fiber Network Product Hackathon.

**The claim:** the broker never touches the money, yet still earns a disclosed fee in the same payment, and the carrier is paid when the dock signs.

**Status, stated plainly:** everything runs on CKB Pudge testnet with `fnn v0.10.1`, on three Fiber nodes that we operate ourselves. Wallet funding is custodial while a load is in flight. No mainnet money has moved. There are no customer interviews yet. There is no hosted link yet. The table under "What is working, simulated, and not yet" lists every limit.

## The problem

Two problems in US trucking, each with a published source:

- **Detention is rarely paid.** ATRI reported that drivers were detained at 39.3 percent of stops in 2023, that fleets are paid for fewer than 50 percent of the detention invoices they send, and that the industry lost $3.6 billion in direct expenses and $11.5 billion in lost productivity ([ATRI, 2024-09-10](https://truckingresearch.org/2024/09/10/new-research-documents-substantial-financial-and-safety-impacts-from-truck-driver-detention/)).
- **Double-brokering diverts payments.** A fraudster books a load as a carrier, re-brokers it to a real hauler, collects the payment, and disappears. TriumphPay estimates that at least $500 million to $700 million of shippers' and brokers' freight payments go to double brokers each year ([FreightWaves](https://www.freightwaves.com/news/the-700-million-load-board-fraud-epidemic)).
Neto's design answers the second problem: no one in the chain holds the payment before the dock releases it, and the broker's fee travels inside the same payment. It touches the first problem only in demo form (see the limits).

## How it works

Four parties, three devices. The dispatcher (shipper or broker side) uses the console. The receiving dock uses its own phone. The driver uses a phone to claim payment.

| Step | Who | What happens |
|---|---|---|
| 1. Draft | Dispatcher | Creates the load (parties, carrier USDOT number, carrier net amount, broker fee, detention terms). The server returns an owner token and a dock token once, and stores only their SHA-256 hashes. |
| 2. Dock registers its hash | Dock | Opens the dock link on its own device (`/dock/:id#t=<dock token>`). The device makes a random key **R** and sends only **H = SHA256(R)**. R stays in that browser's local storage. |
| 2b. Fund the load | Shipper | Connects a CKB testnet wallet in the browser (JoyID, MetaMask, UniSat and others through the CCC connector) and sends one transfer to Neto's deposit address. The server checks the transaction on chain: committed, paid to the deposit address, large enough, never used before, and it records the paying address for refunds. Every wallet load has its own exact amount (for example 109.00004819 CKB, with a unique tail), and only that exact amount verifies, so nobody can post someone else's deposit for their own load. Neto's nodes hold this deposit until the dock releases it or the load is rejected. This step is custodial. |
| 3. Lock escrow | Dispatcher | Locks the payment to the dock's H: one hold invoice on the carrier node, paid by the shipper through the broker as a trampoline hop. The broker fee is checked with `dry_run` first. The broker forwards a hash-locked payment it cannot settle. Locking is refused until H exists and the deposit is verified. |
| 4. Arrive | Dock | Confirms the truck at the door. After free time, detention streams to the carrier as one Fiber `keysend` per tick, with the load ID and timestamp in `custom_records`, over a direct shipper-to-carrier channel. |
| 5. Check the carrier | Dock | Types the USDOT number shown on the truck. Release is refused until it equals the payee carrier's USDOT on the load. With an FMCSA web key set, release is also refused for an INACTIVE or unknown authority. |
| 6. Release | Dock, driver | After inspection the dock shows a QR code that carries R in the URL fragment. The driver's phone checks SHA256(R) = H locally. Then either one tap settles on Neto's hosted carrier node, or the carrier runs `settle_invoice` on its own `fnn` node. The carrier and the broker are paid in the same settle. On the hosted path Neto then sends the carrier's money on chain to the payout address given when the load was created. |
| 7. Receipt | Neto | A receipt cell (load, H, R, fee split, detention total, inspection data) is written to CKB, locked to the carrier's address when one was given. Anyone can read it back from the chain. |
| Reject | Dock | Damaged cargo: the dock token holder rejects, the hold invoice is cancelled, and the shipper's deposit is refunded on chain to the paying address, minus detention already streamed. If R is lost and nobody acts, the hold has a 24 hour final expiry and Fiber returns the funds. |

Who can move the money:

| Party | Can it take the payment early? | Why not |
|---|---|---|
| Broker | No | It forwards a hash-locked payment. Settling needs R. The live run shows `Invoice not found` and `Hash mismatch` when the broker node tries. |
| Carrier | No | Its hold invoice needs R, which only the dock holds. |
| Dispatcher or shipper | No | It can lock and cannot release. It never holds R. |
| Neto's server | No | It sees H at registration and R only when R is presented at release. It refuses any R that does not hash to H. |
| Someone posing as the carrier | Not through Neto, if the dock checks the truck | The USDOT number on the truck does not match the payee, so the dock keeps R. |

The carrier says where it is paid: for a wallet-funded load the payout address is confirmed by the carrier from its own link, and the dispatcher cannot set or change it. A load cannot lock before that.

What Neto does not do: prove who the payee carrier really is. The dispatcher types the payee's USDOT number. The dock checks the truck against that number. See [docs/TRUST-MODEL.md](./docs/TRUST-MODEL.md) for what this stops and what it does not.

## What is working, simulated, and not yet

| Item | Status | Detail |
|---|---|---|
| Three-hop hold invoice, hash-locked to the dock's H | Working | Run live on Pudge by `scripts/p5-e2e-verify.mjs`; result in `evidence/p5-e2e-proof.json`. |
| Broker fee as a Fiber routing fee, checked with `dry_run` | Working | Live run used a 6 percent fee (`brokerFeeBps` 600). |
| Rogue broker cannot settle | Working | Run live: the broker node's `settle_invoice` is refused. This check is a test tool (needs `NETO_DEMO_TOOLS=1`). |
| Dock creates R on its own device; server gets only H | Working | Dock page `client/src/pages/DockPage.tsx`, key code `client/src/lib/dock-key.ts`. The live script plays the dock and sends only H. No automated browser test covers the dock page. |
| Role tokens (owner, dock, carrier) | Working | Unit tests in `server/test/access.test.ts`; the live run checks the 401 and 403 answers. |
| Door check against the payee USDOT | Working | Run live: wrong USDOT refused, right USDOT then released. |
| FMCSA authority check | Not run live (no key, open data blocked from our machine) | Three providers, in order: the FMCSA QCMobile API (`FMCSA_WEBKEY`), the public open data on data.transportation.gov (no key; `FMCSA_SOCRATA_TOKEN` optional), and a company census CSV you download in your own browser (`FMCSA_CENSUS_CSV`). Covered by unit tests with stubbed answers. From our machine the open data host answers 403, so no provider has run live. With none available the authority shows as UNVERIFIED and does not block release. An INACTIVE answer blocks release; NOT FOUND blocks only when it comes from QCMobile. |
| Rejection review and carrier contest | Working on testnet | When the dock rejects a wallet-funded load, the dock must give a reason and the refund waits `NETO_DISPUTE_WINDOW_MINUTES` (default 60). The carrier can contest in that time. A contested rejection stays held until the operator decides: refund the shipper, pay the carrier its agreed pay, or split. Without a contest the refund goes out when the window ends. Live suite scenario H runs both paths on Pudge: reject, contest, operator pays the carrier 100 CKB on chain; and reject with no contest, refunded when the window ends. Limit: the operator is a person at Neto, so a dispute is decided by a trusted party and not by code. |
| Dispute evidence | Working on testnet, covered by tests | While a rejection is under review, the dock and the carrier can each add up to five notes, with an optional small photo (shrunk in the browser, at most 300 KB, kept in the database and never on chain). The dispatcher cannot add evidence for either side. The people on the load and the operator can read it, and the operator sees it beside the decision. The live suite checks it on Pudge: both sides add evidence, the dispatcher and a stranger are refused, the operator reads it. |
| Sending links to the dock and the carrier | Working | Share buttons open the phone's share sheet, a text message, an email or WhatsApp with the link filled in. Neto sends nothing itself, so no provider key is needed. The token sits after the # in the link, which browsers never send to a server. |
| Access without accounts | Working | There are no accounts. The My loads page (linked from the load console) lists every load this browser holds a key for, and saves them to one key file that restores them on another computer. The dock's release key is never in that file. This is recovery, not login: a person who has the file has access. |
| Import loads from a CSV file | Working | `/import` reads a CSV exported from freight software, shows each row with what is wrong with it, and creates draft loads with their links. It reads a file. There is no live connection to any freight software. |
| Database backups | Working | The server copies its database every `NETO_BACKUP_EVERY_MINUTES` (default 360) into `data/backups` and keeps the newest `NETO_BACKUP_KEEP` (default 14). `/api/health` shows the last backup time and any error. The copies sit on the same disk, so copy the folder off the machine for real protection. |
| Default settlement asset | nUSD in the dispatch form | Freight is priced in dollars, so the form starts on nUSD, a test stablecoin paid from Neto's test pool. CKB is still there for a load you fund from your own wallet, which is the path with a real on-chain deposit, payout and refund. nUSD is a test token, not a real stablecoin. A real one needs mainnet. |
| Carrier confirms its own payout address | Working on testnet | The carrier opens its own link, enters its address, and a wallet-funded load cannot lock until it has. The dispatcher's token is refused. The invite token is swapped on first open. Live suite scenario G checks all of it; 7 server tests cover the rules. Limit: whoever holds the carrier link types the address, so Neto does not prove the wallet belongs to the carrier's company. |
| Custody check and cap | Working | `GET /api/custody` compares deposits owed with what Neto's shipper wallet and channels hold; the Trust proof page shows it. Deposits held at once are capped. A snapshot of our own nodes, not an audit. |
| Node offline during a load, server restart mid-load | Working on testnet | Run live on 2026-12-18: lock refused cleanly with the broker down, release finishes after the broker returns, a load survives an API restart and the detention meter resumes. |
| Detention stream by `keysend` with `custom_records` | Working, on a compressed clock | 5 seconds of free time stands for 2 hours; one 2 second tick stands for 1 minute. The stream uses a direct shipper-to-carrier channel that exists only because we operate all three nodes. |
| Wallet funding: deposit verified on chain | Working on testnet | Scenario G of the live suite sends a real deposit from a separate wallet; the server verifies it, refuses a reused hash, and refuses to lock before funding. The browser wallet picker lists JoyID, MetaMask, OKX, UniSat and UTXO Global. The owner confirmed on 2026-12-18 that signing and sending the deposit from a browser wallet works. That run is not recorded in `evidence/`. |
| Settle on Neto's hosted carrier node, then on-chain payout | Working, custodial | Live run: the carrier address received exactly carrier net plus detention (101 CKB) through a committed payout. If the payout fails it is retried three times and then shown as failed, with a retry endpoint. Settlement never waits on it. |
| On-chain refund on reject or cancel | Working | Live run: a cancelled funded draft was refunded to the paying address, minus a 0.001 CKB fee reserve, in a committed transaction. |
| nUSD, a test stablecoin | Working, test path | A per-load option. nUSD is a token we issued on Pudge for this project, funded from Neto's test pool, not from a wallet. Live run: 216 nUSD locked, two detention keysends, settled, and a receipt cell marked nUSD. Production would use a real USD stablecoin issued as a UDT on CKB. |
| Settle on the carrier's own `fnn` node | Working | `scripts/own-carrier-settle.mjs`; run live. Neto records the result and does not claim a settle time. |
| Reject cargo and unlock the shipper | Working | Run live (`cancel_invoice`). Detention already streamed is not reversed. |
| Hold expiry | Working on testnet | A watcher cancels a hold that nobody released after `NETO_HOLD_TTL_MINUTES` (default 23 hours, under Fiber's 24 hour final expiry), refunds a wallet deposit on chain and records "Hold expired" on the timeline. Live run with a 1 minute limit: cancelled about 85 seconds after the lock. The refund on an expiry cancel uses the same path as a reject. |
| Fiber's own refund at the 24 hour final expiry | Configured, not tested | The expiry is set on the invoice and the route (`FINAL_EXPIRY_DELTA_MS`). We never waited for an expiry on testnet. The refund itself is Fiber's behaviour. |
| Insufficient liquidity | Working | Run live: HTTP 409 with the exact shortfall and no state change. |
| Receipt cell on CKB L1 | Working | Read back and checked live (SHA256(R) = H from chain data). A failed mint is retried three times. After that the load shows that no on-chain receipt exists; a simulated receipt is never stored in live mode. |
| Webhooks (`load.settled`, `load.cancelled`) | Unit tests only | HMAC-signed, retried twice. Never delivered to a real external endpoint. The webhook routes need the operator's admin key (`NETO_ADMIN_TOKEN`). |
| Carrier passport | Computed from stored receipts | Counts only non-simulated receipts for a USDOT. It is a view over this server's own data, not an external credential. |
| Rate confirmation, bill of lading, proof of delivery pages | Rendered documents | Printable views of the load data. They are not signed or legally binding. |
| Hosted product link | Not yet | The repository has a Dockerfile and `fly.toml`. Nothing is deployed. |
| Mainnet | Not yet | Pudge testnet only. |
| Nodes operated by independent parties | Not yet | All three `fnn` nodes run on one machine and are operated by us. |
| Customer interviews | Not yet | None done. |
| Settlement unit | CKB | Amounts are testnet CKB. Nothing in the app converts to a fiat price. |

If the `fnn` nodes are not reachable and `NETO_MODE` is not `live`, the API starts in a labelled Sandbox Replay mode. It never mixes simulated results into live mode.

## Fiber and CKB features used

- **Hold invoice** with a payment hash supplied by the dock: `new_invoice` with `payment_hash`, then `settle_invoice` and `cancel_invoice`. See `lockThreeHopHoldInvoice`, `settleHoldInvoice`, `cancelHoldInvoice` in `server/src/fiber/gateway.ts`.
- **Trampoline routing** through the broker node: `send_payment` with `trampoline_hops` (`server/src/fiber/gateway.ts`).
- **Routing fee as the broker's commission**, verified with a `dry_run` `send_payment` before funds lock. The shipper's `max_fee_amount` is set to exactly the disclosed fee, and the broker-to-carrier channel fee is set below the disclosed rate to leave room for the relay margin that `fnn v0.10.1` adds (`ensureBrokerFeeRate`, comment in `lockThreeHopHoldInvoice`).
- **Keysend with `custom_records`** for per-tick detention (`sendDetentionTick`, `directKeysend`), routed with **`build_router` and `send_payment_with_router`**.
- **Channels:** three CKB channels (shipper to broker, broker to carrier, shipper to carrier), opened by `scripts/p0-spike.mjs`. Funding transactions are in `evidence/p0-spike-proof.json`.
- **CKB cell** written with `@ckb-ccc/core` (`server/src/ckb/pod-cell.ts`), readable by `GET /api/receipts/verify/:txHash`.

## Live testnet evidence

From `scripts/p5-e2e-verify.mjs`, last run in full on 2026-12-18 against the three local nodes. The scenarios in the first table below come from the first run on 2026-12-17. The suite has passed in full since, with the extra scenarios in the second table. The raw record is [`evidence/p5-e2e-proof.json`](./evidence/p5-e2e-proof.json).

| Scenario | Result |
|---|---|
| Lock to a dock-registered H, rogue broker tries to claim, 3 detention ticks (1.5 CKB), release | Rogue claim refused (`Invoice not found`, `Hash mismatch`). Settled in 113 ms. Receipt cell [`0x7b034132…7a87`](https://pudge.explorer.nervos.org/transaction/0x7b034132961a414dff6fb68efa576fa9d69f47922c028250348c4905500e7a87) committed, SHA256(R) = H verified from chain. |
| Dispatch without a token, with the dock token, and before the dock registered H | 401, 403, and `DOCK_HASH_MISSING`. |
| Wrong carrier at the door (DOT-7777777, payee DOT-99000001) | Release refused with HTTP 400 while the mismatch stands. Forged key refused with HTTP 400. Right carrier then verified. |
| Carrier settles on its own `fnn` node | Invoice `Paid` on the carrier node in 121 ms. Receipt [`0x85de022b…20aa`](https://pudge.explorer.nervos.org/transaction/0x85de022b379f3529a6f741637096490879b18a6fba69b4a37d24fbe4373520aa). |
| Cargo rejected | Status `CANCELLED` in 120 ms; the shipper's 27 CKB unlocked. |
| Load larger than channel liquidity | HTTP 409 `INSUFFICIENT_LIQUIDITY`: needed 318.6 CKB, available 119.94 CKB, shortfall 198.66 CKB. |

Added and re-run on 2026-12-18, with the final code:

| Scenario | Result |
|---|---|
| nUSD load, 200 nUSD to the carrier, 8 percent broker fee | Settled in 118 ms, receipt cell [`0x532acecf…dfdd`](https://pudge.explorer.nervos.org/transaction/0x532acecf9ad93bf4d8b249ca5befc04851bbb60b61ed098461f355ad3a9edfdd) records asset nUSD. |
| Wallet-funded load: real deposit, carrier confirms its own address, payout | Lock refused without the deposit (`FUNDING_REQUIRED`) and until the carrier confirms (`CARRIER_ADDRESS_UNCONFIRMED`). The dispatcher's token is refused (403). Deposit [`0xa8b018a7…f205`](https://pudge.explorer.nervos.org/transaction/0xa8b018a7505550c922930ab33e600080952af6844fd5a30cb55f1fd4291cf205), payout [`0xf99eb3c7…5580`](https://pudge.explorer.nervos.org/transaction/0xf99eb3c7df056a1b573e2dc6f87b84abf132d927ff94f3502f2c2de047925580) (the carrier address then holds 102 CKB). |
| Wallet-funded load cancelled | Refund [`0x36c06923…1df5`](https://pudge.explorer.nervos.org/transaction/0x36c069234a381459ade85d3f92f1ef1add23daded4715c1b4c935e0843871df5) sent on chain to the paying address. |
| Rejection, carrier contests, both sides add evidence, operator pays the carrier | Held during review. The dispatcher's contest and evidence are refused (403), a stranger cannot read the evidence (403), a wrong operator key is refused (401). Payout [`0xfb0e81f2…5a14`](https://pudge.explorer.nervos.org/transaction/0xfb0e81f2bb88f8ff372c8b35b301cc65b6c4b4212618b6c80e2b525cace95a14), the carrier holds 100 CKB. |
| Rejection, nobody contests | Refunded when the review window ended, [`0x0c2616cb…bb7b`](https://pudge.explorer.nervos.org/transaction/0x0c2616cbd16365c7c2386c4705b9876935ea105b03bcb1cf30cc49f2f116bb7b), resolution `no_contest`. |

The `serverSawOnlyHashBeforeRelease` field in that file means the load record showed no R before release. The script plays the dock and sends only H, so it shows the API accepts that flow. It is not an independent proof about a browser.

Channel funding transactions: [shipper to broker](https://pudge.explorer.nervos.org/transaction/0x936fa4d1df4f4a70a3ffdfc3728cabfa2941b8a654883ca92b7641314ab3720a), [broker to carrier](https://pudge.explorer.nervos.org/transaction/0xf7ac550febec8d360b36efc6c748a3c0cc8fdc53d3c075c7a5945fb040171264), [shipper to carrier (detention)](https://pudge.explorer.nervos.org/transaction/0xd84f411f1a5cefa8f33b7f18dabceac825d3cc4f73df3e9dac073653796d01f1).

## Run it

Requirements: Node 22 or later (the server uses `node:sqlite`), pnpm 10, Windows PowerShell for the node setup script. The script downloads `fnn v0.10.1`.

```powershell
pnpm install
pnpm p0:setup        # downloads fnn v0.10.1, creates testnet wallets, starts 3 nodes
pnpm p0:spike        # first run only: opens the 3 channels, writes evidence/p0-spike-proof.json
pnpm dev:server      # API on http://127.0.0.1:4000
pnpm dev:client      # web app on http://localhost:5173 (proxies /api to port 4000)
```

Fund the wallet addresses printed by `p0:setup` from <https://faucet.nervos.org> before `p0:spike`.

Environment variables the server reads:

| Variable | Effect |
|---|---|
| `NETO_MODE` | `live` fails at start if the nodes are unreachable. `sandbox` forces Sandbox Replay and a simulated receipt minter. Unset: try live, fall back to sandbox. |
| `NETO_DEMO_TOOLS` | `1` enables the test tools `attack-broker`, `reset` and `rebalance`. Off by default; they answer 403 `DEMO_TOOLS_DISABLED`. |
| `NETO_MAX_LOADS_PER_HOUR` | Load creations allowed per client IP per hour. Default 20. |
| `NETO_DISPUTE_WINDOW_MINUTES` | How long the refund of a rejected wallet load waits so the carrier can contest. Default 60. 0 refunds at once. |
| `NETO_HOLD_TTL_MINUTES` | How long a locked hold may wait for the dock before the watcher cancels it. Default 1380 (23 hours), minimum 1. |
| `NETO_ADMIN_TOKEN` | Operator key for the webhook routes, sent as `X-Neto-Admin`. |
| `NETO_BACKUP_EVERY_MINUTES` | Minutes between database backups. Default 360. 0 switches them off. |
| `NETO_BACKUP_KEEP` | How many backups to keep. Default 14. |
| `NETO_BACKUP_DIR` | Where backups go. Default `data/backups`. |
| `OPENROUTER_API_KEY` | Switches on the read-only assistant. Put it in `server/.env` (gitignored), never in the browser. |
| `OPENROUTER_MODEL` | Model for the assistant. Default `google/gemini-3.8-flash`. |
| `NETO_TRUST_PROXY` | `1` when the API sits behind a reverse proxy, so the client IP comes from `X-Forwarded-For`. |
| `FMCSA_WEBKEY` | FMCSA QCMobile web key. Optional. |
| `FMCSA_SOCRATA_TOKEN` | Optional app token for the open data provider (sent as `X-App-Token`). |
| `FMCSA_CENSUS_CSV` | Path to a company census CSV exported from data.transportation.gov. Used when the other providers do not answer. |
| `NETO_MAX_CUSTODY_CKB` | Most deposits Neto holds at once. Default 3000. |
| `NETO_ALLOW_PRIVATE_WEBHOOKS` | `1` lets webhooks point at localhost or private addresses. For local testing only. |
| `FIBER_SHIPPER_RPC`, `FIBER_BROKER_RPC`, `FIBER_CARRIER_RPC` | Node RPC URLs. Defaults `http://127.0.0.1:8227`, `8237`, `8247`. |
| `CKB_MINTER_PRIVATE_KEY`, `NETO_CKB_MINT=off` | Key that pays for receipt cells (default: the carrier node wallet), or turn live receipts off. |
| `PORT`, `HOST` | API listen address. Defaults 4000 and `0.0.0.0`. |

```powershell
pnpm test            # unit tests in server/test (sandbox gateway, no network)
pnpm build           # typecheck and build server and web app
# Live end-to-end run on Pudge. Start the API with NETO_DEMO_TOOLS=1 first. Rewrites evidence/p5-e2e-proof.json.
pnpm p5:verify
# Carrier settles on its own node
node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash 0x<H> --preimage 0x<R> --api http://127.0.0.1:4000 --load <ID>
```

Screens: `/dispatch` (create loads), `/live` (load console), `/dock/:id` (the dock's phone page), `/claim/:id` (what the driver's phone opens from the dock's QR code), `/receipts`, `/treasury`, `/money`, `/docs/:id`, `/passport/:dot`, `/integrations`, `/trust-proof`.

## Repository map

| Path | What it is |
|---|---|
| `server/src/app.ts` | HTTP routes, role guards, rate limit, gated test tools |
| `server/src/engine.ts` | Load state, token handling, door check, settlement, receipts |
| `server/src/fiber/gateway.ts` | Fiber JSON-RPC: lock, settle, cancel, keysend; sandbox gateway |
| `server/src/ckb/pod-cell.ts` | Receipt cell minting and on-chain read-back |
| `server/src/fmcsa.ts`, `webhooks.ts`, `passport.ts` | FMCSA lookup, signed webhooks, carrier passport |
| `server/test` | 189 unit tests (`access`, `funding`, `backup`, `custody`, `nusd`, `hold-expiry`, `meter-resume`, `fmcsa-providers`, `assistant`, `integrations`, `load-machine`, `pod-cell`) |
| `client/src` | React app: `pages/` for screens, `lib/dock-key.ts` for the dock's key |
| `scripts` | Node setup, channel spike, live suite, own-node settle CLI |
| `evidence` | Raw outputs from live runs |
| `docs` | Trust model, failure modes, architecture |

## Limits and roadmap

Limits today:

- **Testnet and one operator.** All nodes are ours. A real deployment needs the shipper, broker and carrier to run their own nodes, or use a hosted node provider. Wallet funding is custodial: Neto's nodes hold the deposit while the load is in flight, like a Lightning service provider. Deposits, payouts and refunds are on chain, so each must be at least 61 CKB; wallet-funded loads start at 100 CKB carrier pay.
- **Identity is a typed number.** Neto checks that the truck's USDOT number equals the one the dispatcher typed. It does not prove the payee owns that number or the receiving wallet. FMCSA authority checks are written and unit-tested only.
- **Reads are public.** Anyone who can reach the API can read load records and receipts. Load actions need role tokens and webhooks need the admin key.
- **Detention is a demo.** The clock is compressed, the trigger is a button, and the stream needs a direct shipper-to-carrier channel. Production would need a check-in signed by the dock or an ELD event, and routing through a liquidity provider.
- **Liquidity.** A lock needs the full amount available on both hops. The lock path also moves channel balance between our own nodes before locking, which is a demo convenience that cannot exist between independent parties.
- **Receipt cost and privacy.** The receipt is a plain data cell with readable amounts and the released key R. The first two live receipts above hold about 583 bytes of data and lock 644 or 646 CKB of capacity (read from the chain). New receipts use a compact binary format of 127 bytes plus the load id (134 bytes for a typical id) and lock about 195 CKB. They no longer store seal, temperature and inspector text on chain; a hash of the full record is stored instead and the server keeps the details. The wallet that pays for receipts runs dry after enough of them.
- **Receipts from earlier runs.** The own-node receipt `NT-5742` on chain holds inspection values that an older version of the server filled in when the dock left fields blank. Today blank fields are stored as "Not recorded" and the dock must enter seal and inspector before release.
- **One server, one database.** Neto runs as a single process on a single SQLite file. Timed backups protect against a bad write, not against losing the machine. There is no failover and no second copy of the Fiber nodes.
- **No accounts or passwords.** Access is a key kept in the browser, with a key file for recovery. Anyone holding a link or the file can act on that load. Passkeys or accounts are a later step.
- **Links are passed by hand.** Neto helps send them (text, email, WhatsApp) but does not send them itself, and there is no connection to freight software beyond a CSV import.
- **Per-load limits.** Wallet-funded CKB loads need at least 100 CKB carrier pay. The broker fee ranges from 1 to 20 percent.

Roadmap, in the order it would be done:

1. Deploy a hosted link with the API and nodes, labelled as testnet.
2. Run the FMCSA lookup against a live provider (a WebKey, or a census CSV) and record the result.
3. Talk to brokers, carriers and dock staff and record what they say, with permission.
4. Replace the detention button with a dock-signed check-in.
5. Store only a receipt hash on CKB and keep details off-chain for the parties. Done in part: each receipt cell now locks about 195 CKB instead of about 640.

Revenue would come from a per-load settlement fee. No price has been tested with anyone.

## Licence

MIT. See [LICENSE](./LICENSE).

---

Mustapha Fadhlullah — independent security researcher
