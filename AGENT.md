# AGENT.md: Neto for automated review

Human-readable story and setup: [README.md](./README.md). This file is the evidence map: each claim, where it is in the repository, and how to check it.

Neto is a freight escrow on the Fiber Network. A shipper locks a payment across shipper, broker and carrier with a hold invoice tied to a hash H that the receiving dock registers from its own device. The dock releases the key R, the carrier settles, and the broker's disclosed routing fee is paid in the same settlement. A receipt cell on CKB records the result. It runs on CKB Pudge testnet on three Fiber nodes that the author operates. No mainnet funds have moved.

Pointer note: line numbers are given for files that were not being edited at the time of writing. For `server/src/engine.ts`, `server/src/app.ts`, `server/src/fiber/gateway.ts` and `server/src/ckb/pod-cell.ts` the pointer is the file plus the function name, because those files were changing. Search for the name.

## Fast facts

| Item | Value |
|---|---|
| Network | CKB Pudge testnet, Fiber `fnn v0.10.1` |
| Contract addresses | None. There is no custom contract. The receipt is a data cell with a standard lock. |
| Live URL | https://neto-murex.vercel.app (the Try it live page is https://neto-murex.vercel.app/try). Web app on Vercel; API and nodes on the author's PC through a tunnel, so it answers only while that PC is on. |
| Video | VIDEO_URL |
| Licence | MIT, [LICENSE](./LICENSE) |
| Author | Mustapha Fadhlullah, solo entry |
| Commit dates | First 2026-12-15 (`git log`) |
| Event | Show Me the Use Case: Fiber Network Product Hackathon, window 2026-12-04 to 2026-12-18 23:59 UTC. Single prize pool. |
| Live evidence | `evidence/p5-e2e-proof.json`, `verifiedAt` 2026-12-17T14:18:22Z |
| Realistic loads, 2026-12-18 | Five nUSD loads on US lanes (NT-1407, NT-7882, NT-8294, NT-3418, NT-8967), settled in 117 to 138 ms, receipts listed in README.md "Live testnet evidence". Median over 46 timed settlements: 118 ms. |
| Receipt transactions | [`0x7b034132…7a87`](https://pudge.explorer.nervos.org/transaction/0x7b034132961a414dff6fb68efa576fa9d69f47922c028250348c4905500e7a87), [`0x85de022b…20aa`](https://pudge.explorer.nervos.org/transaction/0x85de022b379f3529a6f741637096490879b18a6fba69b4a37d24fbe4373520aa) |
| Channel funding transactions | in `evidence/p0-spike-proof.json`, `channels.*.explorerUrl` |

## Verify in 5 minutes

Steps 1 to 3 need no keys, no server and no nodes.

1. Open `evidence/p5-e2e-proof.json`. Check `scenarios.happyPathAndRogueBroker.rogueBrokerRejected` is `true` (line 8), `settleElapsedMs` is 108 (line 12), `dockHashSource` is `dock-device` (line 18).
2. Open the two receipt transactions above on the Pudge explorer. Output 0 holds the receipt data.
3. Check a receipt against the chain yourself. Save as `verify.mjs`, run `node verify.mjs 0x7b034132961a414dff6fb68efa576fa9d69f47922c028250348c4905500e7a87`:

```js
import crypto from "node:crypto";
const res = await fetch("https://testnet.ckb.dev/rpc", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "get_transaction", params: [process.argv[2]] }),
});
const t = (await res.json()).result;
const data = t.transaction.outputs_data[0];
const p = JSON.parse(Buffer.from(data.slice(2), "hex").toString("utf8"));
const h = "0x" + crypto.createHash("sha256").update(Buffer.from(p.preimage.slice(2), "hex")).digest("hex");
console.log(t.tx_status.status, p.loadId, "sha256(preimage) == paymentHash:", h === p.paymentHash);
```

   Output observed when this snippet logic was run on 2026-12-17 for the first receipt: status `committed`, load `NT-5133`, match `true`. The data is 583 bytes and the cell capacity is 644 CKB. That is the first receipt format (a JSON text). Newer receipts use a compact binary format (version byte 0x02, 134 bytes for a typical load id); the same check applies: read R and H from the cell and compare SHA256(R) with H.
4. Run the unit tests (no nodes, no network): `pnpm install` then `pnpm test`. Test files are `server/test/access.test.ts`, `integrations.test.ts`, `load-machine.test.ts`.
5. To reproduce the live run you need three funded testnet nodes. See "Run it" and README.

## Requirements checklist

Names are the event's required deliverables. The CKBoost form fields are filled outside this repository; this table shows what the repository contains.

| Required item | Where | Status |
|---|---|---|
| Project summary | README.md, first section | Done |
| Target audience, market research, product-market fit, and user acquisition strategy | README.md "The problem" (two cited sources). `design/OUTREACH.md` holds unsent outreach drafts. | Partial. No customer interviews. No acquisition plan in the repository. |
| Team name and members | Author line above | Solo |
| Hosted product interface | `Dockerfile`, `fly.toml` exist | Not deployed |
| Video demonstration | none | Not in repository |
| Technical breakdown (including how the project uses Fiber) | README.md "Fiber and CKB features used", `docs/ARCHITECTURE.md` | Done |
| Future roadmap and go-to-market strategy | README.md "Limits and roadmap" | Roadmap yes. Go-to-market is one line: a per-load fee, untested. |
| AI allowance claim | none | Not made here |
| Distinguish working versus mocked or simulated | README.md table "What is working, simulated, and not yet"; section "What is simulated" below | Done |

## Rubric map

The event lists nine criteria and has not published weights. Same names as the announcement.

### Functional completeness

- Claim: the flow from draft to settlement, rejection and receipt works end to end on testnet.
- Evidence: `evidence/p5-e2e-proof.json`, scenarios `happyPathAndRogueBroker` (line 5), `doubleBrokerCaughtAtDock` (26), `rejectedCargoCancelInvoice` (36), `insufficientLiquidityGraceful` (42), `carrierOwnNodeSettle` (108), `nusdStablecoinSettlement` (115), `walletFundedPayoutAndRefund` (132). Driver: `scripts/p5-e2e-verify.mjs`.
- Check: read the JSON. The run requires the API with `NETO_DEMO_TOOLS=1` and live nodes.
- Gaps: FMCSA live lookup and webhook delivery to a real endpoint were never run on testnet. Hold expiry ran live with a 1 minute limit; a stopped broker node and an API restart mid-load ran live on 2026-12-18.

### User flow and experience

- Claim: three devices, each with its own page: dispatcher console, dock page, driver claim page.
- Evidence: `client/src/App.tsx` routes `/live`, `/dock/:id`, `/claim/:id`. Dock page `client/src/pages/DockPage.tsx`, driver page `client/src/pages/ClaimPage.tsx`.
- Check: read the pages. Running them needs the API and nodes. There is no automated browser test.

### Relevance to Fiber Network and CKB

- Claim: hold invoice with an externally supplied hash, trampoline routing with a fee verified by `dry_run`, keysend with `custom_records`, `build_router`, `send_payment_with_router`, and a CKB data cell as receipt.
- Evidence: `server/src/fiber/gateway.ts` functions `lockThreeHopHoldInvoice` (hold invoice, `trampoline_hops`, `dry_run`), `directKeysend` and `sendDetentionTick` (`keysend`, `custom_records`, router), `settleHoldInvoice`, `cancelHoldInvoice`. Receipt: `server/src/ckb/pod-cell.ts` `LiveCkbPodCellMinter`, `verifyPodCellOnChain`.
- Check: the receipt read-back above; the node RPC names appear in `server/src/fiber/client.ts`.

### Technical soundness

- Claim: the release key is made on the dock's device; the server sees H and sees R only at release; the server refuses an R that does not hash to H; tokens are stored as hashes.
- Evidence: key creation `client/src/lib/dock-key.ts:43` (`createDockKey`). Key check `server/src/domain/consignee-vault.ts:41` (`assertRelease`). Token issue and check: `issueTokens`, `checkToken` in `server/src/engine.ts`. Guards: `requireRole` in `server/src/app.ts`. Tests: `server/test/access.test.ts:70` (role tokens), `:177` (dock-first hash), `:145` (release is tokenless, R is the capability).
- Check: `pnpm test`.
- Gaps: `docs/TRUST-MODEL.md` "Residual risks". The dispatcher receives all three tokens at creation: owner, dock and carrier. The dock and carrier links are single use, so a dispatcher who opens one first can pose as that role. For the carrier that means the dispatcher could enter their own payout address. The real carrier who opens the same link afterwards is told the link was already used and shown the address it pays, with the advice to refuse the load if that is not its wallet. This makes the hijack visible to the carrier. It does not prevent it. Webhook routes need `NETO_ADMIN_TOKEN`.

### User friendliness

- Claim: the dock completes its steps from a phone link, with the token and the key kept in the browser and not typed by the user.
- Evidence: `client/src/lib/api.ts` (`dockInviteUrl`, `ingestDockInvite`), `client/src/lib/dock-key.ts:78` (`claimUrl`).
- Check: read the code. No usability testing was done.

### Market viability

- Claim: the problem is documented. Detention is rarely paid, and double-brokering diverts freight payments.
- Evidence: the two sources cited in README.md "The problem" (ATRI, 2024-09-10; FreightWaves).
- Gaps: no customer interviews, no pricing test, no pilot. Revenue model is a stated intention only.

### Documentation quality

- Evidence: `README.md`, `docs/TRUST-MODEL.md`, `docs/FAILURE-MODES.md`, `docs/ARCHITECTURE.md`, this file. Each table of status lists untested items by name.

### Practical usefulness

- Claim: the broker never touches the money, yet still earns a disclosed fee in the same payment, and the carrier is paid when the dock signs.
- Evidence: broker fee as routing fee verified before locking (`lockThreeHopHoldInvoice`, `assertZeroBrokerCustody` at `server/src/domain/load-machine.ts:68`). Live: the rogue broker claim is refused (`evidence/p5-e2e-proof.json:8-9`).
- Gaps: the hosted settlement path is custodial for the carrier's money. The own-node path is not. See `docs/TRUST-MODEL.md`.

### Potential for further development

- Evidence: README.md "Limits and roadmap" lists six steps in order. Integration surface: `POST /api/loads` with `dispatchImmediately` and `paymentHash`, signed webhooks (`server/src/webhooks.ts:11`), `GET /api/passport/:dot`.

## Claims and their proof

| Claim | Proof | How to check |
|---|---|---|
| A broker node cannot settle the held payment | `evidence/p5-e2e-proof.json:8-9` (`Invoice not found`, `Hash mismatch`) | Read the file |
| Wrong USDOT at the door blocks release | same file, `doubleBrokerCaughtAtDock` (line 26); test `server/test/load-machine.test.ts:259` | Read; `pnpm test` |
| A forged release key is refused | same scenario, `forgedKeyError`; `server/src/domain/consignee-vault.ts:41` | Read |
| The server stores only token hashes | `server/src/db.ts:50` (`load_tokens`); `server/test/access.test.ts:71` | `pnpm test` |
| Dispatch needs the owner token and a dock hash | `evidence/p5-e2e-proof.json:20-24` (`tokenChecks`: 401, 403, `DOCK_HASH_MISSING`); `access.test.ts:177` | Read; `pnpm test` |
| Reject cargo unlocks the shipper | `evidence/p5-e2e-proof.json:36-41` (120 ms, 27 CKB) | Read |
| Liquidity shortfall returns 409 with no state change | `evidence/p5-e2e-proof.json:42-48`; `load-machine.test.ts:281` | Read; `pnpm test` |
| Carrier can settle on its own node | `evidence/p5-e2e-proof.json:87-92`; `scripts/own-carrier-settle.mjs:84` | Read |
| The receipt cell is on chain and SHA256(R) = H | explorer links above; snippet in "Verify in 5 minutes" | Step 3 |
| FMCSA INACTIVE blocks release | `server/test/integrations.test.ts:62` (stubbed response only) | `pnpm test`. Not run against live FMCSA. |
| Test tools are off by default | `server/src/config.ts:6`; `server/test/access.test.ts:318` | `pnpm test` |
| Load creation is rate limited per IP | `server/src/rate-limit.ts:5`; `server/test/access.test.ts:352` | `pnpm test` |
| Webhooks are signed and retried | `server/src/webhooks.ts:11`, `:9`; `server/test/integrations.test.ts:101` | `pnpm test`. Delivered to local stubs only. |
| Passport ignores simulated receipts | `server/src/passport.ts:25`; `server/test/integrations.test.ts:182` | `pnpm test` |

## What is simulated

- **Nodes.** All three `fnn` nodes run on one machine and are operated by the author. No independent party runs a node.
- **Clock.** Free time is 5 seconds for 2 hours, and one 2 second tick for 1 minute (`getSnapshot` in `server/src/engine.ts`, `demoClockLabel`).
- **Detention channel.** The detention stream uses a direct shipper-to-carrier channel that exists because one operator runs both nodes.
- **Channel rebalance.** `lockThreeHopHoldInvoice` calls `rebalanceForDemo`, which moves balance between our own channels before locking.
- **Arrival.** Dock arrival is a button press, not a signed check-in or an ELD event.
- **Parties in the live run.** The live script uses labelled test parties and USDOT number `99000001`, which no carrier holds (`scripts/p5-e2e-verify.mjs`, `PARTIES`).
- **Dock in the live run.** The script plays the dock: it makes R and sends only H. No browser drove the live suite.
- **Hosted nodes and wallet funding.** Neto holds the shipper's deposit while a load is in flight and pays the carrier on chain after a hosted settle.
- **FMCSA.** Not run against the live service.
- **Documents.** Rate confirmation, bill of lading and proof of delivery pages are rendered views, not signed documents.
- **Inspection defaults.** A blank seal, temperature or inspector is filled by the server. The own-node receipt `0x85de022b…20aa` shows this on chain. See `docs/FAILURE-MODES.md`.
- **Sandbox mode.** When nodes are unreachable and `NETO_MODE` is not `live`, an in-memory gateway runs and receipts are simulated and labelled `SIMULATED_P1_STUB`.

## Known limits

- Testnet only. One operator.
- The payee's USDOT number is typed by the dispatcher and is not bound to the payee's wallet or node.
- The dispatcher receives both the owner token and the dock token, so a dispatcher can register its own hash. The dock page shows when a hash came from another device. It does not prevent it.
- Read routes are public. Webhook routes need the admin key.
- `server/test/receipt-retry.test.ts` covers a failed receipt mint (delayed, then written in the background; or given up). It was not forced live. Hold expiry, a stopped broker node and an API restart were each run live once by hand (scratch scripts, not committed); resume numbering and expiry have unit tests.
- The own-node settle path does not re-run the carrier check on the server.
- Receipt cells are public, contain R after settlement, and lock about 195 CKB each (644 CKB for the first two, which used the old format).
- No customer interviews. The hosted link depends on the author's PC staying on.

## Repo map

| Path | Purpose |
|---|---|
| `server/src/app.ts` | Routes, guards, rate limit |
| `server/src/engine.ts` | Coordinator: states, tokens, door check, settlement |
| `server/src/fiber/gateway.ts`, `client.ts` | Fiber RPC and sandbox gateway |
| `server/src/ckb/pod-cell.ts` | Receipt mint and read-back |
| `server/src/domain` | Key check, state machine, detention meter |
| `server/src/fmcsa.ts`, `webhooks.ts`, `passport.ts` | Integrations |
| `server/test` | Unit tests |
| `client/src` | React app |
| `scripts` | Node setup, spike, live suite, own-node CLI |
| `evidence` | Raw live-run outputs |
| `docs` | Trust model, failure modes, architecture |
| `design` | Working notes, not part of the product (may be untracked) |

## Run it

```
pnpm install
pnpm test              # unit tests, no network
pnpm p0:setup          # Windows PowerShell; downloads fnn v0.10.1, creates wallets, starts 3 nodes
pnpm p0:spike          # opens the 3 channels (needs faucet-funded wallets)
pnpm dev:server        # API on port 4000
pnpm dev:client        # web app on port 5173
pnpm p5:verify         # live suite; API must run with NETO_DEMO_TOOLS=1
```

Environment names: `NETO_MODE`, `NETO_DEMO_TOOLS`, `NETO_MAX_LOADS_PER_HOUR`, `NETO_HOLD_TTL_MINUTES`, `NETO_DISPUTE_WINDOW_MINUTES`, `NETO_ADMIN_TOKEN`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `NETO_TRUST_PROXY`, `FMCSA_WEBKEY`, `NETO_ALLOW_PRIVATE_WEBHOOKS`, `FIBER_SHIPPER_RPC`, `FIBER_BROKER_RPC`, `FIBER_CARRIER_RPC`, `CKB_MINTER_PRIVATE_KEY`, `NETO_CKB_MINT`, `PORT`, `HOST`. Meanings are in README.md.

Expected: `GET /api/health` returns `engineMode` `LIVE_FIBER_TESTNET` when the nodes are up. The live suite prints each scenario and rewrites `evidence/p5-e2e-proof.json`.
