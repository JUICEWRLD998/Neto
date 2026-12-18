# Trust model

This document says who can do what in Neto, what each party can see, which attacks the design considers, and what it does not stop. It describes the code as it is today. Everything runs on CKB Pudge testnet on nodes we operate. Nothing here has been tested against an independent adversary.

Terms: **R** is the release key, 32 random bytes. **H** is SHA256(R), the payment hash the escrow is locked to. The **dock** is the receiving facility. The **dispatcher** is whoever creates the load in the console (broker or shipper side).

## The core rule

The payment is locked to H. Only a party that knows R can settle it. R is made on the dock's device. Neto's server learns H when the dock registers it and learns R only when R is presented at release. The server refuses any R that does not hash to the load's H (`ConsigneeVault.assertRelease`, `server/src/domain/consignee-vault.ts`). The Fiber nodes also refuse it: the live run shows `Hash mismatch` for a forged key.

## Who can do what

Access is by tokens and by R. There are no user accounts.

| Action | Route | Who can do it |
|---|---|---|
| Create a load | `POST /api/loads` | Anyone who can reach the API, limited to `NETO_MAX_LOADS_PER_HOUR` per client IP (default 20). The caller receives the owner token and the dock token once. |
| Register the dock's H | `POST /api/loads/:id/dock-hash` | Dock token, only while the load is a draft |
| Swap the carrier invite token | `POST /api/loads/:id/carrier-claim` | Carrier invite token. Returns a fresh token, so the link the dispatcher holds stops working. |
| Confirm the payout address | `POST /api/loads/:id/carrier-address` | Carrier token, only while the load is a draft. The dispatcher's owner token is refused. |
| Contest a rejection | `POST /api/loads/:id/contest` | Carrier token, only while the rejection is in its review window |
| Add evidence to a rejection | `POST /api/loads/:id/evidence` | Dock or carrier token, only while the rejection is under review or contested. The dispatcher's owner token is refused. |
| Read the evidence | `GET /api/loads/:id/evidence` | Owner, dock or carrier token, or the operator key. Anyone else is refused. |
| Decide a contested rejection | `POST /api/loads/:id/resolve-dispute` | Operator key (`NETO_ADMIN_TOKEN`). Refused when no key is configured, even with demo tools on. |
| Lock escrow | `POST /api/loads/:id/dispatch` | Owner token. Refused with `DOCK_HASH_MISSING` until H exists. |
| Confirm arrival | `POST /api/loads/:id/arrive-dock` | Dock token |
| Check the carrier at the door | `POST /api/loads/:id/carrier-check` | Dock token |
| Reject cargo | `POST /api/loads/:id/reject-load` | Dock token |
| Release and settle on the hosted node | `POST /api/loads/:id/reveal-pod` | Anyone who presents R, if the last carrier check matched |
| Record a settle done on the carrier's own node | `POST /api/loads/:id/settled-own-node` | Anyone who presents R (the carrier node must already have settled) |
| Read state, receipts, treasury, FMCSA, passport | `GET` routes | Anyone, no token |
| Register, list, delete or ping webhooks | `/api/webhooks` routes | Anyone, no token (a known gap) |
| Attack-broker, reset, rebalance | three test routes | Nobody, unless the server runs with `NETO_DEMO_TOOLS=1` |

Tokens are 32 random bytes in hex. The server stores only their SHA-256 hashes in the `load_tokens` table and compares in constant time (`checkToken` in `server/src/engine.ts`). A missing token gives 401 `TOKEN_REQUIRED`. A wrong token, a token for another role, a token of another load, or an unknown load id gives 403 `TOKEN_INVALID`. Loads created before tokens existed have none, so the gated routes refuse them. Tokens never appear in load records, the state snapshot, the event stream, or webhook payloads (unit test in `server/test/access.test.ts`).

The dock invite link carries the token in the URL fragment (`/dock/:id#t=...`), which a browser does not send to a server. The dock page stores the token in the browser's local storage and removes the fragment from the address bar. The release QR code carries R the same way (`/claim/:id#r=...`).

## What each party can see

| Party | Sees | Does not see |
|---|---|---|
| Dock | R and H on its own device; the load terms; the registered hash | Other loads' tokens |
| Dispatcher | Load terms, H, both tokens of loads it created | R, unless the dock shows it |
| Driver | R, after scanning the dock's QR code | |
| Broker node | A hash-locked payment passing through, the amount it forwards, its own fee | R, until settlement |
| Neto's server | H, token hashes, all load data, R at release | R before release |
| Any visitor | Everything `GET /api/state` returns for every load: parties, amounts, H, status, events, and R once the load is settled | Tokens |
| Anyone with the chain | The receipt cell: load data, amounts, H, and R | |

R becomes public after settlement by design. It appears in the load record and in the receipt cell. A used R protects nothing afterward.

## Attacks considered

### Rogue broker claims the payment

The broker node forwards a payment locked to H. It has no invoice for H and does not know R. In the live run its `settle_invoice` call was refused with `Invoice not found`, and a forged key sent to the carrier node was refused with `Hash mismatch` (`evidence/p5-e2e-proof.json`, `rogueBrokerRpcError`). The server also checks that the broker's outgoing amount equals the carrier net amount and that the shipper's lock equals carrier net plus the disclosed fee, and cancels the lock if not (`assertZeroBrokerCustody`, `server/src/domain/load-machine.ts`).

Limits of this evidence: we operate the broker node, so the test shows how Fiber behaves when our own broker node tries. A broker that refuses to forward the payment, or goes offline, makes the lock fail or stall. The failure path for a stalled hop was not tested.

### Wrong carrier at the door

The dock types the USDOT number shown on the truck. Release on the hosted node is refused until the last check matched the payee USDOT on the load (`assertReleasable` in `server/src/engine.ts`). The live run shows a wrong number refused with HTTP 400 while the mismatch stood, then the right number accepted. With `FMCSA_WEBKEY` set, a matching number whose FMCSA record is INACTIVE or not found is also refused. Without a key the authority is UNVERIFIED and release is not blocked. If the FMCSA service errors, the lookup is skipped and release is not blocked.

The server enforces the check only on the hosted-node path. On the own-node path the carrier calls `settle_invoice` on its own node, so the check is a matter of the dock not handing over R until it is satisfied. The `settled-own-node` route checks R and records the result. It does not re-run the carrier check.

### Double-brokering: what this stops and what it does not

Stops: a fraudster books a load under carrier A's USDOT number, then sends a different hauler B. B's number does not match, the dock keeps R, and nobody is paid. The shipper can reject the load and book the real hauler.

Does not stop:

- A dispatcher who types a payee USDOT number that is not the real payee. Neto does not verify that the number belongs to the person who receives the money.
- The payee node is not bound to the USDOT number. In the hosted path the money lands on a node Neto operates, whatever the name on the load.
- A truck showing a valid number it does not own, forged paperwork, or a dock employee who colludes.
- FMCSA authority status describes a number. It does not prove the person at the door holds it.

The claim Neto can support is narrower than "double-brokering is impossible": money moves only after the dock confirms that the truck at the door matches the payee the dispatcher declared.

### Forged or wrong release key

`assertRelease` rejects any value that is not 32 bytes of hex or does not hash to H. The live run shows HTTP 400 `Release key does not match load`. Fiber also checks the hash at settlement.

### Lost release key

R lives in the dock browser's local storage (`neto.dockKey.<loadId>`, `client/src/lib/dock-key.ts`). If it is cleared or the device is lost, nobody can settle. The server never held R and cannot recover it. The ways out are: the dock rejects the cargo with its token, which cancels the hold and unlocks the shipper, or nothing happens and the hold's 24 hour final expiry returns the funds through Fiber. The carrier is not paid for that load either way. The 24 hour expiry has not been waited out on testnet.

### Token theft

An owner token lets someone lock escrow for that load. A dock token lets someone register H while the load is a draft, confirm arrival, run the carrier check, or reject cargo. Neither lets anyone release funds, because release needs R. A stolen dock token is still serious: while the load is a draft, the thief can replace the registered H with its own, and during escrow it can reject the cargo. Tokens sit in browser local storage, so script injection into the page would expose them. There is no token expiry or revocation. Tokens for a load stop mattering once it is settled or cancelled.

### The dispatcher holds both tokens

`POST /api/loads` returns the owner token and the dock token to the same caller. The dispatcher's browser keeps both and builds the dock invite link from the dock token. The server cannot tell which device used the dock token. A dispatcher who registers its own H with its own R, and never forwards the invite, defeats the dock-first design: it holds R and can release. The timeline would still say the dock registered the hash from its own device.

What exists to catch this: the dock page compares its local key with the registered hash and says "A key was registered ... from another device" when they differ (`client/src/pages/DockPage.tsx`). It warns a dock that has opened the page. It does not stop the dispatcher. A stronger design would issue the dock token to the dock only, for example by a one-time claim of the invite. That is not built.

### Reuse of an old H

Locking is refused if the same H is already in escrow on another load in flight. A settled load's R is public, and the server does not check settled loads. Someone with the dock token could register the H of an old load, whose R everyone can read. Whether the carrier node would accept a second invoice with that hash was not tested. This falls under the previous item: only the dispatcher holds the dock token before the dock opens the link.

### Hosted node custody

In the hosted path, the carrier's hold invoice sits on a carrier node that Neto operates, and `settle_invoice` is called by Neto's server with R from the dock. The carrier's money arrives in a channel balance on Neto's node. There is no payout or withdrawal step in the code, and the carrier must trust Neto to pass funds on. This custody is limited to that last step. Before release, Neto's node cannot settle without R. After release, the carrier's balance is under Neto's control. The own-node path removes this: the carrier runs `scripts/own-carrier-settle.mjs` against its own `fnn` node, and Neto only records the result. Both paths ran live. The own-node path needs the carrier to run a node.

## Abuse limits

- Load creation: counted per client IP over a sliding hour. Every attempt counts, including refused ones. Behind a proxy, start with `NETO_TRUST_PROXY=1`, or all visitors share the proxy's address.
- Webhooks: at most 10. Targets pointing at localhost or private ranges are refused unless `NETO_ALLOW_PRIVATE_WEBHOOKS=1`. The check resolves DNS once at registration; it does not stop a host that later resolves to a private address.
- Test tools are off by default and answer 403 `DEMO_TOOLS_DISABLED`.
- Load amounts are bounded: carrier net 1 to 300 CKB, broker fee 1 to 20 percent.

## Residual risks

1. **Webhook routes have no access control.** Any visitor can register a webhook and receive `load.settled` and `load.cancelled` payloads for every load (reference, route, amounts, settle path, receipt hash; no party names and no R), or delete other webhooks.
2. **All load data is public to anyone who can reach the API.** There is no read access control.
3. **The dispatcher can act as the dock** (see above). The design relies on the dock noticing.
4. **Identity is a typed number.** See the double-brokering section.
5. **Hosted custody** for the last step, and one operator for all three nodes.
6. **Stalled hop and expiry were run once each, not at scale.** A broker node stopped before and after a lock was run live on 2026-12-18 (see `docs/FAILURE-MODES.md`), and a hold expiry with a 1 minute limit; the 23 hour wait and a long outage were not.
7. **Testnet.** No mainnet funds have moved and no independent security review has been done.

## Wallet funding and custody

A shipper funds a wallet-funded CKB load with one on-chain transfer to Neto's deposit address. From that moment Neto's nodes hold the money until the dock releases the key or the load is rejected. This is custody, in the same way a Lightning service provider holds funds for a payment to work. It is the one step in Neto that asks the shipper to trust the operator.

What limits that custody:

- The server accepts a deposit only after it reads the transaction from a CKB node: committed, one output paid to the deposit address of exactly the amount that belongs to this load, not used for another load. The paying address is read from the first input, because the refund goes back there.
- The money cannot move to the carrier without the dock's key R, which the server never holds before release. The broker never holds it at all.
- A rejected or cancelled load is refunded on chain to the paying address, minus detention already streamed and a 0.001 CKB fee reserve. A refund that fails is retried three times and then shown as failed with a retry endpoint.
- After a hosted settle, Neto sends the carrier's net plus detention on chain to the payout address the carrier confirmed. A wallet-funded load cannot lock until it has (`409 CARRIER_ADDRESS_UNCONFIRMED`), and the address cannot change after the lock (`409 CARRIER_ADDRESS_LOCKED`). A dispatcher may propose an address at creation, but the carrier still has to confirm it. This stops a dispatcher from routing the carrier's pay to their own wallet. It does not prove the wallet belongs to the carrier's company: whoever opens the carrier link first types the address. If a dispatcher opens it first, the real carrier's later open is refused by the token swap, and the carrier page then says the link was already used and shows the address the load pays, so the carrier can refuse the load before any money moves. Detection depends on the carrier opening the link and reading the page. Prevention would need an identity source outside Neto. A failed payout never undoes the Fiber settlement.

What it does not limit:

- The operator can still refuse or fail to pay out. There is no on-chain escrow script holding the deposit. A production design would replace this step with non-custodial funding, such as the shipper opening a channel from their own node.
- Each wallet load has its own exact deposit amount (a unique tail of up to 9,999,999 shannons), and a deposit of any other size is refused. This stops someone who sees a deposit on chain from posting its hash for their own load. Posting someone else's deposit to that same load is harmless, because the refund goes to the address that paid. The remaining chance is a collision: an attacker would have to create a load whose random tail equals the victim's, about 1 in 10 million per attempt, and load creation is rate limited. The exact amounts are part of the public load record.
- A hold that nobody releases is cancelled and refunded after 23 hours by default (`NETO_HOLD_TTL_MINUTES`).
- Anyone can check the books. `GET /api/custody` (and the Custody check card on the Trust proof page) compares what Neto owes depositors with what the shipper node wallet and its channels hold. It is a snapshot of our own nodes, not an independent audit, and our own test funds count toward holdings.
- Deposits held at once are capped (`NETO_MAX_CUSTODY_CKB`, default 3,000 CKB on testnet), and a single deposit is limited by the per-load maximum, so the exposure is bounded.
- Deposits, payouts and refunds are on chain, so each must be at least 61 CKB. Wallet-funded loads start at 100 CKB carrier pay.
- nUSD loads are funded from Neto's own test pool, not from a wallet.

The dock link is also single use: when the dock opens it, the server swaps the invite token for a fresh one and the old one stops working. A dispatcher who opens the link first can still act as the dock, but the real dock then finds a dead link.
