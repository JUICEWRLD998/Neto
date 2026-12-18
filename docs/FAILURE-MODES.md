# Failure modes

For each failure: what triggers it, what the code does, what the evidence shows, and what has not been tested. Evidence means `evidence/p5-e2e-proof.json`, produced by `scripts/p5-e2e-verify.mjs` on 2026-12-17 against three `fnn v0.10.1` nodes that we operate on Pudge testnet. Unit tests are in `server/test`.

## Rogue broker tries to claim the payment

**Trigger.** The broker node calls `settle_invoice` for the held payment with no key, or with a forged one.

**Behaviour.** The broker has no invoice for H, so the node refuses. A forged key sent to the carrier node is refused because it does not hash to H. The load stays held and the event log records "Broker node tried to claim the payment without the dock's key: rejected" (`simulateRogueBrokerAttack` in `server/src/engine.ts`, `attemptRogueBrokerClaim` in `server/src/fiber/gateway.ts`). The route is a test tool and answers 403 unless the API runs with `NETO_DEMO_TOOLS=1`.

**Evidence.** `happyPathAndRogueBroker.rogueBrokerRejected` is true. The recorded errors are `Fiber RPC [settle_invoice] (-32000): Invoice not found | Fiber RPC [settle_invoice] (-32000): Hash mismatch`.

**Tested live on 2026-12-18 by stopping the broker node.** Not tested: a broker that is online but refuses to forward. See "A node on the route goes offline" below for the two cases that were run.

## Wrong carrier at the door

**Trigger.** The dock types a USDOT number that differs from the payee carrier on the load, or the FMCSA record for a matching number is INACTIVE or not found.

**Behaviour.** The check is stored on the load. On a mismatch the event log shows "Carrier mismatch at the door" and the broker-attack counter increments. `reveal-pod` then refuses with a message naming both numbers. A later correct check replaces the stored result and release becomes possible. Release is also refused if no check was made. A forged key is refused with a separate message.

**Evidence.** `doubleBrokerCaughtAtDock`: wrong carrier `DOT-7777777` against payee `DOT-99000001`, release refused with HTTP 400, forged key refused with HTTP 400, right carrier then verified.

**Limits.** The FMCSA branch has a unit test with a stubbed response only (`server/test/integrations.test.ts`). It has not run against the live FMCSA API. If the FMCSA call fails, the check proceeds without it. The own-node settle path does not re-run the carrier check; see `docs/TRUST-MODEL.md`.

## Cargo rejected at the dock

**Trigger.** The dock token holder presses reject while the load is locked, at the dock, or in detention.

**Behaviour.** The detention meter stops. The carrier node cancels the hold invoice (`cancel_invoice`). The gateway waits until the shipper's payment shows `Failed`, up to 20 seconds, so the shipper's locked funds are free again. The load becomes `CANCELLED`, the inspection record says `DAMAGED` with the reason, and the `load.cancelled` webhook fires. No receipt cell is written (`rejectDamagedLoad`).

**Review window (wallet-funded loads).** The dock must give a reason. The Fiber payment is cancelled at once, but the on-chain refund of the deposit waits `NETO_DISPUTE_WINDOW_MINUTES` (default 60). The funding status is `in_review`. The carrier, with its own token, can contest with a written reason, and the status becomes `disputed`. A contested rejection is never refunded by the timer. The operator, with `NETO_ADMIN_TOKEN` (demo tools do not replace it), decides: `refund` sends the deposit back, `pay_carrier` pays the carrier its agreed pay and keeps the rest as the broker's disclosed fee, and `split` pays the carrier a chosen part (at least 100 CKB, less than the agreed pay) and refunds the rest, which must be at least 63 CKB. With no contest, the watcher refunds when the window ends and records `no_contest`. A window of 0 refunds at once. Tests: `server/test/funding.test.ts`, "Rejection review, contest and operator decision".

**Evidence.** `rejectedCargoCancelInvoice`: status `CANCELLED`, 120 ms, 27 CKB unlocked for the shipper.

**Limits.** The decision is made by a person at Neto, so disputes are not trustless: a carrier and a shipper both trust the operator. Neto has no evidence upload and no appeal. Pool-funded loads (testnet only) have no deposit and no review window. Detention ticks already sent by keysend are final payments and are not reversed. If the dock leaves the reason blank, the server writes a default reason and a default inspector name (`rejectDamagedLoad`). Treat those fields as unreliable unless the dock filled them in.

## Insufficient channel liquidity

**Trigger.** The shipper-to-broker channel cannot cover carrier net plus fee, or the broker-to-carrier channel cannot cover carrier net.

**Behaviour.** Before any invoice exists, the gateway reads channel balances. On a shortfall it throws `InsufficientLiquidityError`, and the API answers 409 with `code`, `channelLabel`, `requiredCkb`, `availableCkb`, `shortfallCkb` and `hasInFlightTlc`. No invoice is created, the load stays a draft, and the dock's registered hash is kept, so the dispatcher can retry after the balance changes. Before checking, the lock path tries to rebalance our own channels, but only when no payment is in flight (`rebalanceForDemo`). That step exists only because one operator runs all three nodes.

**Evidence.** `insufficientLiquidityGraceful`: HTTP 409, `Shipper -> Broker`, required 318.6 CKB, available 119.94 CKB, shortfall 198.66 CKB. A unit test (`load-machine.test.ts`) checks that state is unchanged.

## Dock key lost

**Trigger.** The dock's browser storage is cleared or the device is lost before release. R existed only there.

**Behaviour.** Neto cannot recover R: the server never stored it. Release is impossible. The dock can still reject the cargo with its token, which cancels the hold and unlocks the shipper (see "Cargo rejected"). The carrier is not paid for that load. If nobody acts, the hold expires (next section).

**Evidence.** None for this exact case. It follows from the code (`client/src/lib/dock-key.ts`, `rejectDamagedLoad`). If R was lost but the dock token is also gone, the dock needs a fresh link from the dispatcher, who holds a copy of the dock token.

## Hold expiry

**Trigger.** The hold stays unsettled and uncancelled past `holdExpiresAt`. The default limit is 23 hours (`NETO_HOLD_TTL_MINUTES`, 1380), set under Fiber's own 24 hour final expiry.

**Behaviour.** The invoice and the route are created with a 24 hour final expiry (`FINAL_EXPIRY_DELTA_MS` in `server/src/fiber/gateway.ts`). A watcher in the server checks every 30 seconds. For a load still `LOCKED`, `AT_DOCK` or `DETENTION` past its limit it stops the detention stream, runs `cancel_invoice`, sets the load to `CANCELLED`, writes a "Hold expired" event, refunds a wallet deposit on chain to the paying address (minus detention already streamed and a 0.001 CKB reserve) and sends the `load.cancelled` webhook. If the cancel fails at the node, the load stays in escrow, the timeline says so once and the next sweep tries again. Fiber's own 24 hour expiry stays as a backstop.

**Evidence.** Live run with a 1 minute limit: the load was locked at 19:16:53 and cancelled at 19:18:18 UTC with the "Hold expired" event, and the Fiber payment was unlocked. Unit tests in `server/test/hold-expiry.test.ts` cover refunds, settled loads left alone and a single run per load. Margin read from a live node on 2026-12-18: a locked hold carries `final_htlc_minimum_expiry_delta` 0x5265c00, which is 86,400,000 ms or 24 hours, and Neto's limit is 23 hours, so the watcher fires one hour before Fiber's own expiry. Not run on testnet: the full 23 hour wait, and an expiry of a wallet-funded load (the refund path is the one a reject uses).

## Receipt cell mint fails

**Trigger.** The CKB RPC is unreachable, the minter wallet has too little capacity, or the transaction is rejected.

**Behaviour.** The Fiber settlement has already succeeded. The server catches the mint error, mints a simulated receipt instead (`SimulatedCkbPodCellMinter`, source `SIMULATED_P1_STUB`), and adds the event "CKB L1 receipt broadcast deferred". The simulated hash is a SHA-256 of the load id and key and is not a real transaction. There is no retry. The load shows `SETTLED` with that hash as its receipt reference, and the `load.settled` webhook carries it. In live mode, the next API start deletes receipts marked simulated from the receipts table (`purgeSimulatedReceipts`), while the load keeps the fake hash. The passport ignores simulated receipts.

Receipt mints run one at a time, and each waits up to 90 seconds for the previous transaction before choosing inputs (`LiveCkbPodCellMinter`). A later receipt is delayed, not dropped.

**Evidence.** The happy path and own-node scenarios each produced a receipt hash (`0x7b034132…7a87` and `0x85de022b…20aa`). The first was read back from the chain with status `committed`. The failure branch is not covered by a test.

## Minter wallet runs dry

**Trigger.** The wallet that pays for receipt cells does not have enough free CKB.

**Behaviour.** By default the minter key is the carrier node's wallet (`CKB_MINTER_PRIVATE_KEY` overrides it). A receipt cell holds its data on chain, and a CKB cell needs one CKB of capacity per byte it occupies. The first two receipts from the 2026-12-17 live run held 583 and 585 bytes of data and locked 644 and 646 CKB (read from the chain with `get_transaction`). The current compact format (version 2) holds 134 bytes for a typical load id and locks about 195 CKB. When a receipt is locked to the carrier's own address the capacity goes to the carrier and not to the minter. When `completeInputsByCapacity` cannot find enough, the mint fails and the previous section applies. The evidence runs did not pass a carrier address, so those receipts are locked to the minter wallet. The Treasury page shows wallet balances.

**Evidence.** Not exercised on purpose. Check balances before a long run.

## Server restarts while loads are in escrow

**Behaviour.** In live mode a load with a payment hash stays in its state after restart. The hold lives on the Fiber nodes and H is in SQLite. The release key is still on the dock's device, so release still works. The detention meter restarts from the saved free time and tick count; the time the server was down is not counted, and the load log says so. In sandbox mode in-flight loads go back to draft because the sandbox keeps holds only in memory (`hydrate` in `server/src/engine.ts`).

**Evidence.** Live run on 2026-12-18: a load was locked and at the dock with 3 detention ticks, the API was killed and started again, the load came back in DETENTION with the same hold expiry, and the dock released it afterwards (SETTLED, receipt cell on chain). The resume numbering has unit tests (`server/test/meter-resume.test.ts`). A restart in the middle of a payout is covered by unit tests only.

## A node on the route goes offline

**Before the lock.** With the broker node stopped, locking a load is refused with "The broker Fiber node did not answer. Nothing was changed." The load stays a draft and no hold exists. Run live on 2026-12-18.

**After the lock, at release.** With the broker stopped, the dock's release is answered with "The carrier node accepted the key, but the payment has not finished crossing the network." The load stays in DETENTION; Neto does not mark it settled. When the broker came back, the carrier node already showed the invoice as paid, and releasing again finished the settlement (SETTLED, receipt cell on chain). Before the fix of 2026-12-18 that second release failed with "Invoice is already paid" and the load stayed stuck; the settle step now checks the invoice first and only waits for the payment.

**Long outage, run once.** On 2026-12-18 the broker node was stopped for 12 minutes while a load was in `DETENTION`. The load stayed in `DETENTION` and the detention meter paused. When the broker came back, the dock's release settled the load in 231 ms and wrote the 134 byte receipt. **Not tested.** A route node that stays offline until the 23 hour hold limit, and a force close of a channel.

## Lock fails after the invoice was created

**Trigger.** `dry_run` returns a fee different from the disclosed fee, the route cannot be built, or the shipper's payment fails.

**Behaviour.** The error is returned and the load stays a draft. In this branch the code does not cancel the invoice it already created on the carrier node. Only the custody-invariant check cancels the hold. Whether a retry with the same hash is accepted by the node was not tested.

## Detention stream stalls

**Behaviour.** If a keysend tick fails, the load log shows "Detention tick paused" with the error, and the meter stops sending further ticks. Ticks also stop at a cap of 12 (`DEFAULT_MAX_DETENTION_TICKS`) to preserve channel balance in the demo. Release and reject still work.

## Fields the dock leaves blank

At settlement, if the request omits the seal number, reefer temperature or inspector name, the server writes defaults (`finalizeSettlement` in `server/src/engine.ts`): a seal number derived from the load id, an inspector name, and a temperature text that depends on the equipment. These defaults go into the receipt. A receipt with blank dock input is therefore not evidence that an inspection took place. This should be changed so blanks stay blank.

Evidence: the own-node receipt `0x85de022b…20aa` (`NT-5742`) carries seal `SL-57428`, temperature `Ambient (Dry)` and inspector `D. Okafor · Bay B-14`. The script that made it sent no inspection fields, so those values are the server's defaults and not data from a dock.

## Database damaged or lost

| Failure | What the code does |
|---|---|
| A bad write or a deleted row | The server copies the whole database every `NETO_BACKUP_EVERY_MINUTES` (default 6 hours) with SQLite's `VACUUM INTO`, which makes a consistent snapshot while the server runs, and keeps the newest `NETO_BACKUP_KEEP` files. To restore, stop the server and copy a file from `data/backups` over `data/neto.db`. |
| A backup cannot be written (disk full, folder missing) | The error is recorded and shown as `backup.lastError` on `GET /api/health`. The server keeps running. |
| The machine itself is lost | Not covered. The backups are on the same disk. Copy `data/backups` off the machine. A restore also needs the Fiber nodes' own data, which Neto does not back up. |

Evidence: `server/test/backup.test.ts` checks that a snapshot opens and holds the tables, that old files are removed, and that a failed write is reported instead of thrown. The first backup was also written by the running server on 2026-12-18.

## Funding, payout and refund failures

| Failure | What the code does |
|---|---|
| Deposit transaction is still pending | `POST /api/loads/:id/funding` waits about 20 seconds, then answers 202 and the client asks again. |
| Deposit is not the exact amount, goes to the wrong address, or the paying address cannot be read | 400 with `DEPOSIT_AMOUNT_MISMATCH`, `DEPOSIT_NOT_FOUND` or `FUNDER_UNKNOWN`. Nothing is recorded. |
| Same deposit posted for a second load | 409 `DEPOSIT_ALREADY_USED`. |
| Lock before funding | 409 `FUNDING_REQUIRED`. |
| Carrier payout fails after settle | Fiber settlement stands. The payout is retried three times, then shown as `payout_failed` with the reason. `POST /api/loads/:id/payout-retry` tries again. |
| Refund fails after reject or cancel | Retried three times, then `refund_failed`. `POST /api/loads/:id/refund-retry` tries again. |
| Carrier wallet has too little CKB for a payout or a receipt | Payout shows failed with "Insufficient CKB"; the receipt step reports that no on-chain receipt exists. Each receipt cell locks about 195 CKB. |
| Receipt cell cannot be written | Retried three times. In live mode the load then says no receipt exists. A simulated receipt is never stored. |

Evidence: scenario G of `scripts/p5-e2e-verify.mjs` ran a real deposit, a committed payout of 101 CKB (100 plus 1 detention) and a committed refund. The paths for a stalled payout and for a restart in the middle of a payout have unit tests only.
