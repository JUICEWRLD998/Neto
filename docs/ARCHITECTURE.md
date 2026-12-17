# Architecture

Neto has one API process, three Fiber nodes, a React web app, a SQLite file, and the CKB chain. Everything runs on CKB Pudge testnet with `fnn v0.10.1`. We operate all three nodes on one machine.

## Components

| Component | What it is | Where |
|---|---|---|
| API server | Fastify app. Routes, role guards, rate limit, event stream. | `server/src/app.ts` (`buildApp`), started by `server/src/index.ts` |
| Coordinator | Load state machine, tokens, door check, settlement, receipts, detention meter. | `server/src/engine.ts` (`NetoCoordinator`) |
| Fiber gateway | JSON-RPC to the three `fnn` nodes: lock, settle, cancel, keysend. A sandbox gateway exists for tests and offline mode. | `server/src/fiber/gateway.ts`, `server/src/fiber/client.ts` |
| Fiber nodes | Three `fnn v0.10.1` processes named shipper, broker and carrier, with RPC on ports 8227, 8237 and 8247 by default. | started by `scripts/nodes-setup.ps1` |
| Receipt minter | Writes the receipt cell with `@ckb-ccc/core` and reads it back. | `server/src/ckb/pod-cell.ts` |
| FMCSA client | QCMobile carrier lookup, cached 10 minutes. | `server/src/fmcsa.ts` |
| Webhooks | HMAC-signed `load.settled` and `load.cancelled`. | `server/src/webhooks.ts` |
| Passport | Carrier history computed from stored receipts. | `server/src/passport.ts` |
| Database | SQLite through `node:sqlite`. | `server/src/db.ts`, file `server/data/neto.db` |
| Web app | React, Vite. Dispatcher console, dock page, driver claim page, receipts, treasury and others. | `client/src` |
| CLI for own-node settle | Checks SHA256(R) = H, then calls `settle_invoice` on the carrier's own node and tells Neto. | `scripts/own-carrier-settle.mjs` |

## Diagram

```
 Dispatcher laptop            Dock phone                  Driver phone
 /dispatch, /live             /dock/:id#t=<dock token>    /claim/:id#r=<R>
 holds owner + dock tokens    makes R, holds R            checks SHA256(R)=H
        |                            |                          |
        | owner token                | dock token               | R in body
        v                            v                          v
 +--------------------------------------------------------------------------+
 | Neto API (Fastify)   NetoCoordinator          SQLite (loads, events,     |
 |  guards: owner, dock,   state machine          ticks, receipts, token    |
 |  R-as-capability        door check             hashes, webhooks)         |
 +-------------+--------------------------------------+---------------------+
               | JSON-RPC                              | @ckb-ccc/core
               v                                       v
   +-----------+-----------+  channels   +-------------------------+
   | fnn shipper           |<----------->| CKB Pudge testnet       |
   | fnn broker            |  funding    |  channel funding cells  |
   | fnn carrier (hosted)  |  txs        |  receipt cell (R, H)    |
   +-----------------------+             +-------------------------+
   shipper -> broker -> carrier : hold payment locked to H (3 hops)
   shipper -> carrier           : detention keysend (direct channel)

 Web app <-- GET /api/stream (server-sent events, full state snapshot) -- API
```

## Data flow by step

Authority column: which credential the route needs. "R" means the request must carry the key that hashes to the load's H.

| Step | Request | Authority | What the server does |
|---|---|---|---|
| Create | `POST /api/loads` | none, rate limited per IP | Validates parties, USDOT, amounts and optional carrier address. Creates a `DRAFT` load. Returns `{ load, state, tokens }`. The tokens are returned once. Only their SHA-256 hashes are stored. With `dispatchImmediately` and a `paymentHash` it also locks. |
| Dock registers H | `POST /api/loads/:id/dock-hash` | dock token | While `DRAFT` only. Stores `dockHash`, source `dock-device`. Adds an event. A second call replaces the first. |
| Lock | `POST /api/loads/:id/dispatch` | owner token | Needs a dock hash, or one in the body (integration path, stored with source `integration`). Calls `lockThreeHopHoldInvoice`: checks liquidity, sets the broker's channel fee, creates the hold invoice on the carrier node with `payment_hash` = H, builds the route, runs `send_payment` with `dry_run` to check the fee, sends the real payment, and waits until the carrier invoice is `Received`. The coordinator then checks the amounts held on each hop against carrier net and fee, and cancels if they differ. Status becomes `LOCKED`. |
| Arrive | `POST /api/loads/:id/arrive-dock` | dock token | Status `AT_DOCK`. Starts the detention meter. At the end of free time the status becomes `DETENTION` and the shipper sends one `keysend` per tick to the carrier, with `custom_records` for load ID, tick label and timestamp. |
| Carrier check | `POST /api/loads/:id/carrier-check` | dock token | Normalizes the number the dock typed, compares it to the payee USDOT read from the carrier name on the load, and calls the FMCSA client. Stores the result on the load. |
| Release (hosted) | `POST /api/loads/:id/reveal-pod` | R | `assertReleasable`: transition allowed, R hashes to H, a matching carrier check exists, FMCSA does not show INACTIVE or not found. Then the carrier node runs `settle_invoice(H, R)` and the gateway waits for the shipper's payment to show `Success`. `finalizeSettlement` stores R and the inspection fields, mints the receipt, emits the webhook. Status `SETTLED`. |
| Release (own node) | `POST /api/loads/:id/settled-own-node` | R | The carrier already called `settle_invoice` on its own node. The server checks R, waits for the shipper's payment to show `Success`, then runs `finalizeSettlement`. It reports no settle time. It does not re-run the carrier check. |
| Reject | `POST /api/loads/:id/reject-load` | dock token | Carrier node `cancel_invoice`, wait for the shipper's payment to show `Failed`. Status `CANCELLED`. No receipt. |
| Receipt | inside `finalizeSettlement` | none | `LiveCkbPodCellMinter` builds one cell with the JSON payload as data, locked to the carrier's address if one was given, otherwise to the minter wallet. Sends it, then watches in the background until the transaction is committed. On error it stores a labelled simulated receipt instead. |
| Verify | `GET /api/receipts/verify/:txHash` | none | Reads the transaction from the CKB RPC, decodes output 0, and checks SHA256(R) = H. |

Read-only routes, all public: `GET /api/health`, `/api/state`, `/api/stream`, `/api/receipts`, `/api/treasury`, `/api/fmcsa/:dot`, `/api/passport/:dot`.

Webhook routes, public (no guard): `POST`, `GET` `/api/webhooks`, `DELETE /api/webhooks/:id`, `POST /api/webhooks/:id/test`.

Test routes, off unless `NETO_DEMO_TOOLS=1`: `POST /api/loads/:id/attack-broker`, `POST /api/loads/:id/reset`, `POST /api/channels/rebalance`.

## Load states

```
DRAFT -> LOCKED -> AT_DOCK -> DETENTION -> SETTLED
            |          |          |
            +----------+----------+-----> CANCELLED
LOCKED and AT_DOCK can also go straight to SETTLED.
```

The transitions are in `server/src/domain/load-machine.ts`.

## Where state lives

| State | Location | Notes |
|---|---|---|
| Loads, events, detention ticks, receipts | SQLite, `server/data/neto.db` (relative to the API's working directory) | Loaded into memory at start (`hydrate`). |
| Token hashes | SQLite table `load_tokens` | The tokens themselves are never stored on the server. |
| Webhooks and secrets | SQLite table `webhooks` | The secret is shown once at creation and not listed afterward. |
| H | SQLite (`dockHash`, `paymentHash`) | |
| R | The dock's browser local storage (`neto.dockKey.<loadId>`). On the server only after release, in the load record and the receipt. | |
| Owner and dock tokens | The creator's browser local storage (`neto.tokens.<loadId>`); the dock's browser after it opens the invite | |
| Held payments, invoices, channel balances | The three `fnn` node stores (`.neto-nodes/`, not committed) | The server reads them over RPC. |
| Receipt cell | CKB Pudge testnet | Public. Contains R after settlement. |
| Meter timers, rate-limit counters, FMCSA cache, event stream listeners | API process memory | Lost on restart. The meter does not resume. |
| Evidence | `evidence/*.json` | Written by scripts. The coordinator also loads the first spike's receipt from `p0-spike-proof.json` as a stored receipt on start. |

## Modes

- **Live** (`LIVE_FIBER_TESTNET`): the three nodes answered and three ready CKB channels were found. If `NETO_MODE=live` and they are not, the API refuses to start.
- **Sandbox Replay** (`P1_SANDBOX_STUB`): in memory, no network. Used by unit tests and when the nodes are unreachable and `NETO_MODE` is not `live`. The UI labels it. Receipts in this mode are simulated.

## Client routes

`/` home, `/dispatch` shipments and new-load form, `/live` load console, `/dock/:id` dock page, `/claim/:id` driver page, `/receipts`, `/treasury`, `/money`, `/docs/:id` (rate confirmation, bill of lading, proof of delivery), `/passport/:dot`, `/integrations` (webhooks and API notes), `/trust-proof` (rogue broker demo, needs test tools). `/loads/:id` redirects to `/live?load=:id`. `/developers` redirects to `/integrations`. `/security` redirects to `/trust-proof`. The app reads state from `GET /api/state` and `GET /api/stream`.

## Funding, payout and refund

```
 shipper wallet --(1 on-chain transfer)--> Neto deposit address (shipper node wallet)
                                                     |
        POST /api/loads/:id/funding  <-- tx hash     |  server reads tx from a CKB node
                                                     v
                                          load_funding row: verified
                                                     |
                 owner locks escrow ---> Fiber hold invoice (3 hops)
                                                     |
                                    dock releases R -> settle
                                                     |
           carrier node wallet --(on-chain payout)--> carrier address
           shipper node wallet --(refund on reject/cancel)--> paying address
```

State lives in the `load_funding` table in `server/data/neto.db`: load id, deposit tx hash (unique), paying address, amount, status, payout tx, refund tx, error. Code: `server/src/funding.ts` (verification, payout, refund, retries), `server/src/ckb/transfer.ts` (CKB transfers and deposit reads). Endpoints: `POST /api/loads/:id/funding`, `/cancel`, `/payout-retry`, `/refund-retry`. The browser side is `client/src/components/FundPanel.tsx` (wallet connect and the transfer) and `MoneyTrail.tsx`.
