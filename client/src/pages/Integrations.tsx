import { Fragment, useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Webhook,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { getAdminKey, netoApi, setAdminKey } from "@/lib/api";
import { CUSTODY_SENTENCE } from "@/lib/utils";
import type { WebhookRecord } from "@/types";

/* ---------- syntax-styled code block ---------- */

const TOKEN_RE =
  /(#.*$|\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(curl|const|let|await|return|import|from|function|if|new|true|false|null)\b|(\b\d+(?:\.\d+)?\b)/gm;

function highlight(code: string) {
  const out: React.ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of code.matchAll(TOKEN_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(<Fragment key={key++}>{code.slice(last, idx)}</Fragment>);
    const cls = m[1]
      ? "text-[var(--text-muted)] italic"
      : m[2]
        ? "text-[var(--status-success-text)]"
        : m[3]
          ? "text-[var(--accent-text)]"
          : "text-[var(--status-warning-text)]";
    out.push(
      <span key={key++} className={cls}>
        {m[0]}
      </span>
    );
    last = idx + m[0].length;
  }
  if (last < code.length) out.push(<Fragment key={key++}>{code.slice(last)}</Fragment>);
  return out;
}

function CodeBlock({ code, label }: { code: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="relative">
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy ${label}`}
        className="absolute right-2 top-2 z-10 inline-flex h-7 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        {copied ? (
          <Check className="h-3 w-3 text-[var(--status-success)]" />
        ) : (
          <Copy className="h-3 w-3" />
        )}
        {copied ? "Copied" : "Copy"}
      </button>
      <pre
        tabIndex={0}
        aria-label={label}
        className="overflow-x-auto rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 pr-20 font-mono text-[12px] leading-relaxed text-[var(--text-primary)]"
      >
        <code>{highlight(code)}</code>
      </pre>
    </div>
  );
}

/* ---------- endpoint reference ---------- */

interface Endpoint {
  id: string;
  method: "GET" | "POST" | "DELETE";
  path: string;
  summary: string;
  /** Which access token the route needs, if any. */
  auth?: string;
  body?: string;
  curl: string;
  response: string;
}

const LOAD_SNIPPET = `{
  "load": {
    "id": "1042",
    "status": "LOCKED",
    "paymentHash": "0x9f2c…e1",
    "carrierNetCkb": 60,
    "brokerFeeBps": 750
  },
  "state": { "…": "full system snapshot" }
}`;

const ENDPOINTS: Endpoint[] = [
  {
    id: "create-load",
    method: "POST",
    path: "/api/loads",
    summary:
      "Create a load. It starts as a draft that waits for a verified deposit and for the dock to register its release hash. CKB loads are wallet-funded by default: carrierAddress (a ckt1 testnet address) is optional because the carrier confirms its own payout address, carrierNetCkb must be at least 100, and the response carries the exact deposit: fundingRequiredShannons (a string, 1 CKB = 100000000) and fundingRequiredCkbExact (the same with 8 decimals). The shipper sends exactly that, see the deposit rule below. nUSD loads are funded from Neto's test pool. The response carries the load's three access tokens (owner, dock and carrier) once; the server keeps only their hashes. dispatchImmediately with paymentHash (H = SHA256(R) generated on the dock's device) is for pool-funded loads: a wallet-funded load has no deposit yet, so create it as a draft. The server never sees R.",
    body: `{
  "shipperName": "<shipper legal name>",
  "brokerName": "<your brokerage>",
  "carrierName": "<carrier legal name>",
  "carrierDot": "1234567",    // payee USDOT, checked at the door
  "carrierAddress": "ckt1q…", // optional proposal. The carrier confirms its own payout address before the lock
  "origin": "Dallas, TX",
  "destination": "Memphis, TN",
  "equipment": "53' Dry Van",
  "dockName": "<receiving dock>",
  "asset": "CKB",             // optional: "CKB" (default) or "nUSD" (test stablecoin)
  "fundingMode": "wallet",    // optional: "wallet" (default for CKB) or "pool" (nUSD, or test servers)
  "carrierNetCkb": 120,       // in the asset: CKB 100 to 300 when wallet-funded, nUSD 1 to 5000 (2 decimals)
  "brokerFeeBps": 750,        // 100 to 2000
  "detentionFreeHours": 2,
  "detentionRateCkbPerHour": 30  // per hour, in the asset (up to 600)
}`,
    curl: `curl -X POST $NETO/api/loads \\
  -H "Content-Type: application/json" \\
  -d @load.json`,
    response: `{
  "load": {
    "id": "1042",
    "status": "DRAFT",
    "dockHash": null,
    "fundingMode": "wallet",
    "fundingRequiredCkb": 110,
    "fundingRequiredShannons": "10900004819",
    "fundingRequiredCkbExact": "109.00004819",
    "holdExpiresAt": null,
    "funding": null
  },
  "state": { "…": "full system snapshot", "deposit": { "address": "ckt1q…", "minCkb": 100, "network": "pudge-testnet" } },
  "tokens": { "owner": "9a41…", "dock": "c07e…" }
}`,
  },
  {
    id: "funding",
    method: "POST",
    path: "/api/loads/:id/funding",
    auth: "Owner token",
    summary:
      "Tell Neto which transaction paid the deposit. The shipper sends exactly fundingRequiredShannons to the deposit address (in GET /api/health and the state snapshot) as one transfer from any CKB testnet wallet, then posts the transaction hash here. Neto reads the transaction from the chain and accepts it only if one output to the deposit address has exactly that amount. A 202 with status pending means the transaction is not confirmed yet: post the same hash again after a few seconds. Errors: DEPOSIT_AMOUNT_MISMATCH, DEPOSIT_NOT_FOUND, FUNDER_UNKNOWN (400), DEPOSIT_ALREADY_USED (409). Neto's nodes hold this deposit until the dock releases it or the load is rejected. Nobody else can move it, and a rejected load is refunded on chain to the address that paid.",
    body: `{ "txHash": "0x…64 hex chars" }`,
    curl: `curl -X POST $NETO/api/loads/1042/funding \\
  -H "Content-Type: application/json" \\
  -H "X-Neto-Token: $OWNER_TOKEN" \\
  -d '{"txHash":"0x…"}'`,
    response: `{
  "load": {
    "id": "1042",
    "funding": {
      "status": "verified",
      "txHash": "0x7d3a…",
      "funderAddress": "ckt1q…",
      "amountCkb": 109.00004819,
      "explorerTxUrl": "https://pudge.explorer.nervos.org/transaction/0x7d3a…"
    }
  },
  "state": { "…": "snapshot" }
}`,
  },
  {
    id: "cancel",
    method: "POST",
    path: "/api/loads/:id/cancel",
    auth: "Owner token",
    summary:
      "Cancel a draft. If the load was funded, Neto refunds the deposit on chain to the address that paid, minus a small network fee. Only works while the load is a draft.",
    curl: `curl -X POST $NETO/api/loads/1042/cancel \\
  -H "X-Neto-Token: $OWNER_TOKEN"`,
    response: `{ "load": { "id": "1042", "status": "CANCELLED", "funding": { "status": "refunded", "refundTx": "0x…" } }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "payout-retry",
    method: "POST",
    path: "/api/loads/:id/payout-retry",
    auth: "Owner token",
    summary:
      "A wallet-funded load pays the carrier on chain after the Fiber payment settles. If that transfer failed (funding.status is payout_failed), this tries it again. The Fiber settlement itself is never undone by a failed payout.",
    curl: `curl -X POST $NETO/api/loads/1042/payout-retry \\
  -H "X-Neto-Token: $OWNER_TOKEN"`,
    response: `{ "load": { "id": "1042", "funding": { "status": "paid_out", "payoutTx": "0x…" } }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "refund-retry",
    method: "POST",
    path: "/api/loads/:id/refund-retry",
    auth: "Owner token",
    summary:
      "If the on-chain refund to the shipper failed after a reject or cancel (funding.status is refund_failed), this tries it again.",
    curl: `curl -X POST $NETO/api/loads/1042/refund-retry \\
  -H "X-Neto-Token: $OWNER_TOKEN"`,
    response: `{ "load": { "id": "1042", "funding": { "status": "refunded", "refundTx": "0x…" } }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "contest",
    method: "POST",
    path: "/api/loads/:id/contest",
    auth: "Carrier token",
    summary:
      "When the dock rejects a wallet-funded load, the refund waits for a review window (NETO_DISPUTE_WINDOW_MINUTES, default 60) and funding.status is in_review. The carrier can contest in that time with a written reason of 3 to 500 characters. The status becomes disputed and the deposit stays held until the operator decides. After the window, or without a token, it returns 409 NOT_CONTESTABLE or 403.",
    body: `{ "note": "Cargo was fine at the door, photos taken" }`,
    curl: `curl -X POST $NETO/api/loads/1042/contest \\
  -H "Content-Type: application/json" \\
  -H "X-Neto-Token: $CARRIER_TOKEN" \\
  -d '{"note":"Cargo was fine at the door, photos taken"}'`,
    response: `{ "load": { "id": "1042", "funding": { "status": "disputed", "dispute": { "contestNote": "…" } } }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "dispute-evidence",
    method: "POST",
    path: "/api/loads/:id/evidence",
    auth: "Dock or carrier token",
    summary:
      "Adds a note (3 to 500 characters) and an optional photo while a rejection is under review or contested. The photo is a png, jpeg or webp data URL of at most 300 KB. Each side can add 5 items. The dispatcher's owner token is refused (403). After the decision the route answers 409 NOT_UNDER_REVIEW. Read the items with GET /api/loads/:id/evidence, using any role token or the operator key.",
    body: `{ "note": "Photo of the crushed pallets", "image": "data:image/jpeg;base64,/9j/4AAQ…" }`,
    curl: `curl -X POST $NETO/api/loads/1042/evidence \\
  -H "Content-Type: application/json" \\
  -H "X-Neto-Token: $DOCK_TOKEN" \\
  -d '{"note":"Photo of the crushed pallets"}'`,
    response: `{ "load": { "id": "1042", "funding": { "dispute": { "evidenceCount": 1 } } }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "resolve-dispute",
    method: "POST",
    path: "/api/loads/:id/resolve-dispute",
    auth: "Operator key",
    summary:
      "The operator decides a contested rejection. outcome is refund (deposit back to the payer), pay_carrier (the carrier gets its agreed pay, the rest stays as the broker's disclosed fee) or split (carrierPayCkb to the carrier, at least 100 and less than the agreed pay, and the rest back to the payer, at least 63). Needs the X-Neto-Admin header, and NETO_ADMIN_TOKEN must be set on the server: demo tools do not open this route.",
    body: `{ "outcome": "split", "carrierPayCkb": 150, "note": "Half the pallets were damaged" }`,
    curl: `curl -X POST $NETO/api/loads/1042/resolve-dispute \\
  -H "Content-Type: application/json" \\
  -H "X-Neto-Admin: $NETO_ADMIN_TOKEN" \\
  -d '{"outcome":"refund","note":"Photos show crushed pallets"}'`,
    response: `{ "load": { "id": "1042", "funding": { "status": "refunded", "dispute": { "resolution": "refund" } } }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "carrier-address",
    method: "POST",
    path: "/api/loads/:id/carrier-address",
    auth: "Carrier token",
    summary:
      "The carrier says where it gets paid. Only while the load is a draft; calling again replaces the address. The dispatcher's owner token is refused (403). A wallet-funded load cannot lock until this has been called: dispatch returns 409 CARRIER_ADDRESS_UNCONFIRMED. An invalid address returns 400 INVALID_ADDRESS. After the lock the address is fixed (409 CARRIER_ADDRESS_LOCKED). The carrier's invite link is /carrier/:id#t=<token>; opening it calls POST /api/loads/:id/carrier-claim, which swaps the invite token for a fresh one.",
    body: `{ "address": "ckt1q…" }`,
    curl: `curl -X POST $NETO/api/loads/1042/carrier-address \\
  -H "Content-Type: application/json" \\
  -H "X-Neto-Token: $CARRIER_TOKEN" \\
  -d '{"address":"ckt1q…"}'`,
    response: `{ "load": { "id": "1042", "carrierAddress": "ckt1q…", "carrierAddressConfirmedAt": "2026-12-18T10:00:00.000Z" }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "dock-hash",
    method: "POST",
    path: "/api/loads/:id/dock-hash",
    auth: "Dock token",
    summary:
      "The receiving dock registers H = SHA256(R) from its own device. Only while the load is a draft; calling again replaces the hash. R stays on the dock's device.",
    body: `{ "paymentHash": "0x9f2c…e1" }`,
    curl: `curl -X POST $NETO/api/loads/1042/dock-hash \\
  -H "Content-Type: application/json" \\
  -H "X-Neto-Token: $DOCK_TOKEN" \\
  -d '{"paymentHash":"0x9f2c…e1"}'`,
    response: `{ "load": { "id": "1042", "dockHash": "0x9f2c…e1", "dockHashSource": "dock-device" }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "dispatch",
    method: "POST",
    path: "/api/loads/:id/dispatch",
    auth: "Owner token",
    summary:
      "Lock the shipper payment in escrow across the broker hop, using the hash the dock registered. A dispatching system that gets H from the dock elsewhere can send it as paymentHash instead. A wallet-funded load needs a verified deposit first: otherwise 409 FUNDING_REQUIRED. Returns 409 DOCK_HASH_MISSING when no hash is known, and 409 with shortfall details if channel liquidity is too low. The response has holdExpiresAt, the time an unreleased hold is cancelled and refunded.",
    body: `{ "paymentHash": "0x9f2c…e1" }  // optional if the dock already registered one`,
    curl: `curl -X POST $NETO/api/loads/1042/dispatch \\
  -H "Content-Type: application/json" \\
  -H "X-Neto-Token: $OWNER_TOKEN" \\
  -d '{}'`,
    response: LOAD_SNIPPET,
  },
  {
    id: "arrive",
    method: "POST",
    path: "/api/loads/:id/arrive-dock",
    auth: "Dock token",
    summary: "Mark the truck as arrived. Starts the free-time clock; detention accrues after it.",
    curl: `curl -X POST $NETO/api/loads/1042/arrive-dock \\
  -H "X-Neto-Token: $DOCK_TOKEN"`,
    response: `{ "load": { "id": "1042", "status": "AT_DOCK" }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "carrier-check",
    method: "POST",
    path: "/api/loads/:id/carrier-check",
    auth: "Dock token",
    summary:
      "Door check: compare the DOT number on the truck against the payee on the load, plus FMCSA authority. A mismatch blocks release.",
    body: `{ "dot": "1234567" }`,
    curl: `curl -X POST $NETO/api/loads/1042/carrier-check \\
  -H "Content-Type: application/json" \\
  -H "X-Neto-Token: $DOCK_TOKEN" \\
  -d '{"dot":"1234567"}'`,
    response: `{
  "load": {
    "id": "1042",
    "carrierCheck": { "match": true, "fmcsa": { "dot": "1234567", "authority": "ACTIVE" } }
  },
  "state": { "…": "snapshot" }
}`,
  },
  {
    id: "reveal-pod",
    method: "POST",
    path: "/api/loads/:id/reveal-pod",
    summary:
      "The dock presents R. No token is needed: R itself is the capability. The server checks SHA256(R) equals H, then Neto's hosted carrier node settles for the carrier and writes the on-chain receipt. For a wallet-funded load, Neto then sends the carrier's pay plus detention on chain to the carrier's payout address. If that transfer fails, the settlement stands and the owner retries it with payout-retry.",
    body: `{
  "preimage": "0x…64 hex chars",
  "sealNumber": "SL-88213",
  "reeferTempF": "-8",
  "inspectorName": "J. Alvarez",
  "notes": "No damage"
}`,
    curl: `curl -X POST $NETO/api/loads/1042/reveal-pod \\
  -H "Content-Type: application/json" \\
  -d '{"preimage":"0x…","sealNumber":"SL-88213"}'`,
    response: `{ "load": { "id": "1042", "status": "SETTLED", "ckbReceiptTxHash": "0x4be1…" }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "settled-own-node",
    method: "POST",
    path: "/api/loads/:id/settled-own-node",
    summary:
      "For carriers running their own Fiber node: they settled on their node already, without Neto. Neto verifies R and records the receipt once the shipper payment shows Success. No on-chain payout is sent, because the carrier already holds the money on its own node. No token is needed.",
    body: `{ "preimage": "0x…64 hex chars" }`,
    curl: `curl -X POST $NETO/api/loads/1042/settled-own-node \\
  -H "Content-Type: application/json" \\
  -d '{"preimage":"0x…"}'`,
    response: `{ "load": { "id": "1042", "status": "SETTLED", "settledVia": "own-node" }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "reject-load",
    method: "POST",
    path: "/api/loads/:id/reject-load",
    auth: "Dock token",
    summary:
      "Reject a damaged load at the dock. Payment is cancelled and returns to the shipper; detention already earned stays paid. For a wallet-funded load, Neto refunds the rest of the deposit on chain to the address that paid.",
    body: `{ "reason": "Pallets crushed", "inspectorName": "J. Alvarez" }`,
    curl: `curl -X POST $NETO/api/loads/1042/reject-load \\
  -H "Content-Type: application/json" \\
  -H "X-Neto-Token: $DOCK_TOKEN" \\
  -d '{"reason":"Pallets crushed","inspectorName":"J. Alvarez"}'`,
    response: `{ "load": { "id": "1042", "status": "CANCELLED" }, "state": { "…": "snapshot" } }`,
  },
  {
    id: "assistant-status",
    method: "GET",
    path: "/api/assistant/status",
    summary:
      "Whether the built-in assistant is switched on for this server. It is on only when the operator has set an OpenRouter key. model is the model that answers.",
    curl: `curl $NETO/api/assistant/status`,
    response: `{ "enabled": true, "model": "google/gemini-3.8-flash" }`,
  },
  {
    id: "assistant",
    method: "POST",
    path: "/api/assistant",
    summary:
      "Ask the read-only assistant a question. It answers from Neto's docs and, if you send loadId, from that load's public record. It cannot move money, see tokens or keys, or act on a load. message is 1 to 1000 characters; history is at most 6 earlier turns. Errors: ASSISTANT_DISABLED (503), RATE_LIMITED (429, 20 messages per 10 minutes per address), ASSISTANT_UPSTREAM (502, the model provider failed).",
    body: `{
  "message": "What happens if the dock never releases?",
  "history": [{ "role": "user", "content": "What does the dock do?" }, { "role": "assistant", "content": "…" }],
  "loadId": "1042"  // optional
}`,
    curl: `curl -X POST $NETO/api/assistant \\
  -H "Content-Type: application/json" \\
  -d '{"message":"What happens if the dock never releases?","loadId":"1042"}'`,
    response: `{ "reply": "After the hold time runs out, Neto cancels the payment and refunds the deposit on chain…" }`,
  },
  {
    id: "health",
    method: "GET",
    path: "/api/health",
    summary:
      "Server status. deposit is Neto's deposit address for wallet-funded loads, or null when the server has none. The same object is in the state snapshot.",
    curl: `curl $NETO/api/health`,
    response: `{ "ok": true, "deposit": { "address": "ckt1q…", "minCkb": 100, "network": "pudge-testnet" } }`,
  },
  {
    id: "verify",
    method: "GET",
    path: "/api/receipts/verify/:txHash",
    summary:
      "Read the proof-of-delivery cell straight from CKB and check SHA256(R) equals H. Public, no auth needed.",
    curl: `curl $NETO/api/receipts/verify/0x4be1…`,
    response: `{
  "txHash": "0x4be1…",
  "sha256Valid": true,
  "payload": { "paymentHash": "0x9f2c…e1", "preimage": "0x…" }
}`,
  },
  {
    id: "fmcsa",
    method: "GET",
    path: "/api/fmcsa/:dot",
    summary:
      "FMCSA authority lookup. source is FMCSA_QCMOBILE with a web key configured. Without one, authority is UNVERIFIED and source NOT_CONFIGURED.",
    curl: `curl $NETO/api/fmcsa/1234567`,
    response: `{
  "dot": "1234567",
  "legalName": "ACME FREIGHT LLC",
  "mc": "MC-654321",
  "authority": "ACTIVE",
  "source": "FMCSA_QCMOBILE",
  "checkedAt": "2026-12-17T10:22:41.000Z"
}`,
  },
  {
    id: "passport",
    method: "GET",
    path: "/api/passport/:dot",
    summary:
      "Public carrier track record, computed only from settled on-chain receipts. Human page at /passport/:dot.",
    curl: `curl $NETO/api/passport/1234567`,
    response: `{
  "dot": "1234567",
  "legalName": "ACME FREIGHT LLC",
  "loadsDelivered": 3,
  "totalFreightCkb": 180,
  "detentionEarnedCkb": 4.5,
  "avgSettleMs": 6200,
  "ownNodeSettles": 1,
  "receipts": [{ "loadId": "1042", "txHash": "0x4be1…", "explorerUrl": "https://…" }]
}`,
  },
  {
    id: "webhooks-list",
    method: "GET",
    path: "/api/webhooks",
    summary: "List registered webhook endpoints. Secrets are never returned here.",
    curl: `curl $NETO/api/webhooks`,
    response: `{ "webhooks": [{ "id": "wh_1", "url": "https://tms.example.com/neto", "lastStatus": 200 }] }`,
  },
  {
    id: "webhooks-create",
    method: "POST",
    path: "/api/webhooks",
    summary: "Register an endpoint. The signing secret is returned once, in this response only.",
    body: `{ "url": "https://tms.example.com/neto" }`,
    curl: `curl -X POST $NETO/api/webhooks \\
  -H "Content-Type: application/json" \\
  -d '{"url":"https://tms.example.com/neto"}'`,
    response: `{ "id": "wh_1", "url": "https://tms.example.com/neto", "secret": "whsec_…shown once" }`,
  },
  {
    id: "webhooks-test",
    method: "POST",
    path: "/api/webhooks/:id/test",
    summary: "Send a signed test ping to the endpoint.",
    curl: `curl -X POST $NETO/api/webhooks/wh_1/test`,
    response: `{ "id": "wh_1", "lastStatus": 200, "lastDeliveryAt": "2026-12-17T10:30:00.000Z" }`,
  },
  {
    id: "webhooks-delete",
    method: "DELETE",
    path: "/api/webhooks/:id",
    summary: "Remove an endpoint. Returns 2xx with no body.",
    curl: `curl -X DELETE $NETO/api/webhooks/wh_1`,
    response: `(empty, 2xx)`,
  },
];

const EVENT_EXAMPLE = `POST /neto HTTP/1.1
Content-Type: application/json
X-Neto-Timestamp: 1765967400
X-Neto-Signature: sha256=3c1f…a9

{
  "event": "load.settled",
  "loadId": "1042",
  "txHash": "0x4be1…",
  "asset": "CKB",
  "carrierNetCkb": 60,
  "settledAt": "2026-12-17T10:30:00.000Z"
}`;

const VERIFY_SNIPPET = `import crypto from "node:crypto";

// Use the RAW request body string, not re-serialized JSON.
export function verifyNeto(rawBody, headers, secret) {
  const ts = headers["x-neto-timestamp"];
  const sig = headers["x-neto-signature"]; // "sha256=<hex>"
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // replay window
  const expected =
    "sha256=" +
    crypto.createHmac("sha256", secret).update(\`\${ts}.\${rawBody}\`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(sig ?? "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}`;

function MethodPill({ method }: { method: Endpoint["method"] }) {
  const cls =
    method === "GET"
      ? "bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]"
      : method === "POST"
        ? "bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent-border)]"
        : "bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-border)]";
  return (
    <span className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${cls}`}>
      {method}
    </span>
  );
}

/* ---------- webhook manager ---------- */

function WebhookManager() {
  const [hooks, setHooks] = useState<WebhookRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<{ id: string; value: string } | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setHooks(await netoApi.listWebhooks());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
      setHooks((cur) => cur ?? []);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    setError(null);
    try {
      const created = await netoApi.createWebhook(url.trim());
      if (created.secret) setSecret({ id: created.id, value: created.secret });
      setUrl("");
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAdding(false);
    }
  };

  const ping = async (id: string) => {
    setBusyId(id);
    setNotice(null);
    try {
      const res = await netoApi.testWebhook(id);
      setNotice(
        res.lastStatus !== null
          ? `Test ping delivered, endpoint answered ${res.lastStatus}.`
          : "Test ping sent."
      );
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm("Delete this webhook? Events will stop being delivered to it.")) return;
    setBusyId(id);
    try {
      await netoApi.deleteWebhook(id);
      if (secret?.id === id) setSecret(null);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const copySecret = () => {
    if (!secret) return;
    void navigator.clipboard?.writeText(secret.value);
    setSecretCopied(true);
    setTimeout(() => setSecretCopied(false), 1500);
  };

  return (
    <Card id="webhook-manager">
      <CardHeader className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Webhook manager</h2>
        <Button size="sm" variant="ghost" onClick={() => void refresh()} aria-label="Refresh webhooks">
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label htmlFor="admin-key" className="text-[13px] text-[var(--text-secondary)]">
            Admin key
          </label>
          <input
            id="admin-key"
            type="password"
            defaultValue={getAdminKey()}
            onChange={(e) => setAdminKey(e.target.value.trim())}
            onBlur={() => void refresh()}
            placeholder="Set by the operator as NETO_ADMIN_TOKEN"
            autoComplete="off"
            className="h-9 flex-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 font-mono text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>
        <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="webhook-url" className="sr-only">
            Webhook endpoint URL
          </label>
          <input
            id="webhook-url"
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://tms.example.com/neto"
            autoCapitalize="none"
            spellCheck={false}
            className="h-9 flex-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 font-mono text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <Button type="submit" disabled={adding || !url.trim()}>
            {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Add endpoint
          </Button>
        </form>

        {secret && (
          <div
            role="status"
            className="space-y-2 rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-3.5 text-[13px] text-[var(--status-warning-text)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Copy your signing secret now. It will not be shown again.
              </div>
              <button
                type="button"
                onClick={() => setSecret(null)}
                aria-label="Dismiss secret"
                className="cursor-pointer rounded p-0.5 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <code className="min-w-0 flex-1 break-all rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-2 font-mono text-[12px] text-[var(--text-primary)]">
                {secret.value}
              </code>
              <Button size="md" variant="secondary" onClick={copySecret}>
                {secretCopied ? (
                  <Check className="h-4 w-4 text-[var(--status-success)]" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                {secretCopied ? "Copied" : "Copy secret"}
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[6px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-danger-text)]"
          >
            {error}
          </div>
        )}
        {notice && !error && (
          <div role="status" className="text-[12px] text-[var(--text-secondary)]">
            {notice}
          </div>
        )}

        {hooks === null ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-[6px] bg-[var(--bg-elevated)]" />
            ))}
          </div>
        ) : hooks.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 rounded-[8px] border border-dashed border-[var(--border-default)] px-4 py-8 text-center">
            <Webhook className="h-6 w-6 text-[var(--text-muted)]" />
            <div className="text-[13px] font-medium text-[var(--text-primary)]">
              No webhooks registered
            </div>
            <p className="max-w-xs text-[12px] text-[var(--text-secondary)]">
              Add an HTTPS endpoint to get a signed event when a load locks, reaches the dock or
              settles.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)] rounded-[8px] border border-[var(--border-subtle)]">
            {hooks.map((h) => (
              <li
                key={h.id}
                className="flex flex-col gap-2 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate font-mono text-[13px] text-[var(--text-primary)]">
                    {h.url}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                    <span>Added {new Date(h.createdAt).toLocaleDateString()}</span>
                    {h.lastStatus !== null ? (
                      <Badge variant={h.lastStatus >= 200 && h.lastStatus < 300 ? "settled" : "rejected"}>
                        Last delivery {h.lastStatus}
                      </Badge>
                    ) : (
                      <Badge variant="neutral">No deliveries yet</Badge>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" variant="secondary" disabled={busyId === h.id} onClick={() => void ping(h.id)}>
                    {busyId === h.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Send test ping
                  </Button>
                  <Button
                    size="sm"
                    variant="dangerOutline"
                    disabled={busyId === h.id}
                    onClick={() => void remove(h.id)}
                    aria-label={`Delete webhook ${h.url}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------- page ---------- */

export function Integrations() {
  return (
    <div className="mx-auto max-w-[1160px] space-y-8 px-4 py-8 sm:px-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
          Integrations
        </h1>
        <p className="mt-1 max-w-2xl text-[14px] text-[var(--text-secondary)]">
          Connect a TMS or broker portal to Neto. JSON over HTTPS, with one access token per role
          on each load. Examples use <code className="font-mono text-[13px]">$NETO</code> for your
          API base URL.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <nav aria-label="API sections" className="hidden lg:col-span-3 lg:block">
          <ul className="sticky top-6 space-y-0.5 text-[13px]">
            {[
              ["trust", "Trust model"],
              ["access", "Access tokens"],
              ["rules", "Deposit and hold rules"],
              ...ENDPOINTS.map((e) => [e.id, `${e.method} ${e.path.replace("/api", "")}`]),
              ["webhooks", "Webhooks"],
              ["webhook-manager", "Webhook manager"],
            ].map(([id, label]) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="block truncate rounded-[6px] px-2.5 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-6 lg:col-span-9">
          <Card id="trust">
            <CardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Trust model</h2>
            </CardHeader>
            <CardContent>
              <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                <li>The dock generates a secret release key R on its own device.</li>
                <li>The server only ever sees H = SHA256(R), and the payment locks to H.</li>
                <li>
                  The shipper sends CKB to Neto's deposit address and Neto verifies it on chain.
                  {" "}
                  {CUSTODY_SENTENCE}
                </li>
                <li>
                  Once locked, the escrow sits in Fiber channel HTLCs. The broker relays the payment
                  and never holds it in transit, yet its fee is paid in the same payment.
                </li>
                <li>The carrier is paid only when the dock reveals R at delivery.</li>
                <li>
                  Neto's hosted carrier node settles for the carrier with one tap and is custodial for
                  that step. Neto then pays the carrier on chain to the address on the load. A carrier
                  that runs its own fnn node can settle without Neto, call{" "}
                  <code className="font-mono text-[12px]">settled-own-node</code>, and needs no
                  on-chain payout.
                </li>
                <li>
                  The receipt on CKB stores R and H, so anyone can re-check SHA256(R) == H without
                  trusting Neto.
                </li>
              </ol>
            </CardContent>
          </Card>

          <Card id="access">
            <CardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Access tokens</h2>
            </CardHeader>
            <CardContent className="space-y-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              <p>
                Creating a load returns two random tokens once: <code className="font-mono text-[12px]">owner</code>{" "}
                (post the deposit, lock escrow, cancel a draft, retry a payout or refund) and <code className="font-mono text-[12px]">dock</code> (register the
                release hash, confirm arrival, check the carrier, reject cargo). Send one as{" "}
                <code className="font-mono text-[12px]">X-Neto-Token</code>. The server keeps only a
                hash of each, so a lost token cannot be shown again. The owner can open a load on another device with a
                recovery link that carries the owner token after the <code className="font-mono text-[12px]">#o=</code>,
                which browsers do not send to servers. Keep that link private.
              </p>
              <p>
                A missing token returns 401 TOKEN_REQUIRED. A wrong token or wrong role returns 403
                TOKEN_INVALID. Releasing payment needs no token, because only the holder of R can do
                it. Reading state, receipts and passports is public.
              </p>
            </CardContent>
          </Card>

          <Card id="rules" className="scroll-mt-6">
            <CardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Deposit and hold rules</h2>
            </CardHeader>
            <CardContent className="space-y-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              <p>
                Every wallet load has its own exact deposit: the escrow total rounded up, plus 1 CKB for the
                network, plus a small unique number of shannons. Neto accepts a deposit only when one output to
                the deposit address equals that amount exactly. A transaction for any other amount is refused
                with <code className="font-mono text-[12px]">DEPOSIT_AMOUNT_MISMATCH</code>. A deposit
                transaction is public on chain, so tying it to one amount stops anyone else from claiming it for
                their own load.
              </p>
              <p>
                <code className="font-mono text-[12px]">holdExpiresAt</code> is set when escrow locks. If nobody
                releases the key before then, Neto cancels the payment, refunds the deposit on chain to the
                address that paid, and sends a <code className="font-mono text-[12px]">load.cancelled</code>{" "}
                webhook. It is null before the lock and for finished loads.
              </p>
            </CardContent>
          </Card>

          {ENDPOINTS.map((e) => (
            <Card key={e.id} id={e.id} className="scroll-mt-6">
              <CardHeader className="flex flex-wrap items-center gap-2.5">
                <MethodPill method={e.method} />
                <code className="break-all font-mono text-[13px] font-medium text-[var(--text-primary)]">
                  {e.path}
                </code>
                {e.auth && <Badge variant="neutral">{e.auth}</Badge>}
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  {e.summary}
                </p>
                {e.body && (
                  <div className="space-y-1">
                    <div className="text-[12px] font-medium text-[var(--text-muted)]">
                      Request body
                    </div>
                    <CodeBlock code={e.body} label={`${e.path} request body`} />
                  </div>
                )}
                <div className="space-y-1">
                  <div className="text-[12px] font-medium text-[var(--text-muted)]">
                    Example
                  </div>
                  <CodeBlock code={e.curl} label={`${e.path} curl example`} />
                </div>
                <div className="space-y-1">
                  <div className="text-[12px] font-medium text-[var(--text-muted)]">
                    Response
                  </div>
                  <CodeBlock code={e.response} label={`${e.path} example response`} />
                </div>
              </CardContent>
            </Card>
          ))}

          <Card id="webhooks" className="scroll-mt-6">
            <CardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Webhook events and signatures
              </h2>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
                Every delivery is a JSON POST signed with HMAC-SHA256 over{" "}
                <code className="font-mono text-[12px]">{"${timestamp}.${body}"}</code> using your
                endpoint secret. Verify the signature against the raw body and reject stale
                timestamps.
              </p>
              <CodeBlock code={EVENT_EXAMPLE} label="Webhook delivery example" />
              <CodeBlock code={VERIFY_SNIPPET} label="Node signature verification snippet" />
            </CardContent>
          </Card>

          <WebhookManager />
        </div>
      </div>
    </div>
  );
}
