import type { ReactNode } from "react";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { explorerTxUrl, formatAmount, shortAddress, shortHash, wasHoldExpired } from "@/lib/utils";
import type { LoadRecord } from "@/types";

interface MoneyTrailProps {
  load: LoadRecord;
  isOwner: boolean;
  busy: boolean;
  onRetryPayout: () => void;
  onRetryRefund: () => void;
}

type Tone = "done" | "wait" | "fail" | "none";

interface Step {
  id: string;
  label: string;
  tone: Tone;
  text: ReactNode;
  /** Shown in red under the row, with a retry button. */
  failure?: { message: string; onRetry: () => void };
}

function TxLink({ hash, url }: { hash: string; url?: string | null }) {
  return (
    <a
      href={url ?? explorerTxUrl(hash)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-[var(--accent-text)] hover:underline"
    >
      <code>{shortHash(hash, 8, 6)}</code>
      <ExternalLink className="h-3 w-3" />
    </a>
  );
}

/** The reason a payout or refund failed: the funding record's own error, else the newest matching timeline event. */
function failureReason(load: LoadRecord, kind: "payout" | "refund"): string {
  const own = load.funding?.error;
  if (own) return own;
  const word = kind === "payout" ? "payout" : "refund";
  const ev = [...load.events].reverse().find((e) => /fail/i.test(`${e.title} ${e.detail}`) && e.title.toLowerCase().includes(word));
  return ev ? (ev.detail || ev.title) : `The ${word} did not go through.`;
}

function dot(tone: Tone): string {
  if (tone === "done") return "bg-[var(--status-success)]";
  if (tone === "fail") return "bg-[var(--status-danger)]";
  if (tone === "wait") return "bg-[var(--status-warning)]";
  return "bg-[var(--border-strong)]";
}

export function MoneyTrail({ load, isOwner, busy, onRetryPayout, onRetryRefund }: MoneyTrailProps) {
  const f = load.funding;
  const wallet = load.fundingMode === "wallet";
  const locked = load.status !== "DRAFT" && !!load.paymentHash;
  const settled = load.status === "SETTLED";
  const cancelled = load.status === "CANCELLED";
  const expired = wasHoldExpired(load);
  const steps: Step[] = [];

  // 1. The deposit.
  if (!wallet) {
    steps.push({
      id: "deposit",
      label: "Deposit",
      tone: "none",
      text: "None needed. This load is funded from Neto's test pool.",
    });
  } else if (f) {
    steps.push({
      id: "deposit",
      label: "Deposit",
      tone: "done",
      text: (
        <>
          {formatAmount(f.amountCkb, "CKB")} from {shortAddress(f.funderAddress)} <TxLink hash={f.txHash} url={f.explorerTxUrl} />
        </>
      ),
    });
  } else {
    steps.push({
      id: "deposit",
      label: "Deposit",
      tone: cancelled ? "none" : "wait",
      text: cancelled ? "No deposit was made." : "Waiting for the shipper's deposit.",
    });
  }

  // 2. The escrow lock on Fiber.
  steps.push({
    id: "lock",
    label: "Escrow lock",
    tone: locked ? "done" : "none",
    text: locked
      ? `Locked on Fiber to hash ${shortHash(load.paymentHash, 8, 6)}.`
      : cancelled
      ? "Never locked."
      : "Not locked yet.",
  });

  // 3. Settlement.
  steps.push({
    id: "settle",
    label: "Settlement",
    tone: settled ? "done" : "none",
    text: settled
      ? load.settleElapsedMs != null
        ? `Released by the dock and settled in ${load.settleElapsedMs}ms${load.settledVia === "own-node" ? " on the carrier's own node" : ""}.`
        : "Released by the dock and settled."
      : expired
      ? "Not settled. The hold expired before the dock released the key, so the payment was cancelled."
      : cancelled
      ? "Not settled. The load was rejected or cancelled."
      : "Waits for the dock to release the key.",
  });

  // 4. The on-chain payout to the carrier (wallet loads that settled).
  if (wallet && settled) {
    if (f?.status === "payout_failed") {
      steps.push({
        id: "payout",
        label: "Carrier payout",
        tone: "fail",
        text: "The Fiber payment settled, but the on-chain payout to the carrier did not go through.",
        failure: { message: failureReason(load, "payout"), onRetry: onRetryPayout },
      });
    } else if (f?.payoutTx) {
      steps.push({
        id: "payout",
        label: "Carrier payout",
        tone: "done",
        text: (
          <>
            {formatAmount(load.carrierNetCkb + load.detentionTotalCkb, "CKB")} to {shortAddress(load.carrierAddress)}{" "}
            <TxLink hash={f.payoutTx} url={f.payoutExplorerUrl} />
          </>
        ),
      });
    } else if (f?.status === "paid_out") {
      steps.push({
        id: "payout",
        label: "Carrier payout",
        tone: "done",
        text: "Carrier settled on its own node, no on-chain payout needed",
      });
    } else {
      steps.push({ id: "payout", label: "Carrier payout", tone: "wait", text: "Sending the on-chain payout to the carrier." });
    }
  }

  // 5. The on-chain refund to the shipper (wallet loads that were rejected or cancelled after funding).
  if (wallet && cancelled && f) {
    if (f.status === "in_review") {
      steps.push({
        id: "refund",
        label: "Shipper refund",
        tone: "wait",
        text: f.dispute
          ? `The dock rejected the load (${f.dispute.reason}). The refund waits until ${new Date(f.dispute.reviewUntil).toLocaleString()} so the carrier can contest.`
          : "The rejection is under review before the refund is sent.",
      });
    } else if (f.status === "disputed") {
      steps.push({
        id: "refund",
        label: "Shipper refund",
        tone: "wait",
        text: "The carrier contested the rejection. The deposit is held until an operator decides.",
      });
    } else if (f.status === "paid_out") {
      steps.push({
        id: "refund",
        label: "Carrier payout after dispute",
        tone: "done",
        text: (
          <>
            {f.dispute?.carrierPaidCkb ?? load.carrierNetCkb} CKB to {shortAddress(load.carrierAddress)}
            {f.payoutTx && (
              <>
                {" "}
                <TxLink hash={f.payoutTx} url={f.payoutExplorerUrl} />
              </>
            )}
          </>
        ),
      });
    } else if (f.status === "refund_failed") {
      steps.push({
        id: "refund",
        label: "Shipper refund",
        tone: "fail",
        text: "The on-chain refund to the shipper did not go through.",
        failure: { message: failureReason(load, "refund"), onRetry: onRetryRefund },
      });
    } else if (f.refundTx) {
      steps.push({
        id: "refund",
        label: "Shipper refund",
        tone: "done",
        text: (
          <>
            {expired ? "Hold expired, returned to " : "Returned to "}
            {shortAddress(f.funderAddress)} <TxLink hash={f.refundTx} url={f.refundExplorerUrl} />
          </>
        ),
      });
    } else {
      steps.push({
        id: "refund",
        label: "Shipper refund",
        tone: "wait",
        text: expired
          ? "The hold expired. Sending the deposit back on chain to the address that paid."
          : "Sending the on-chain refund to the address that paid.",
      });
    }
  }

  // 6. The receipt cell.
  steps.push({
    id: "receipt",
    label: "Receipt cell",
    tone: load.ckbReceiptTxHash ? "done" : "none",
    text: load.ckbReceiptTxHash ? (
      <TxLink hash={load.ckbReceiptTxHash} url={load.ckbExplorerUrl} />
    ) : (
      "Written to CKB after settlement."
    ),
  });

  return (
    <Card>
      <CardHeader>
        <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Money trail</h2>
      </CardHeader>
      <CardContent className="p-0">
        <ol className="divide-y divide-[var(--border-subtle)] text-[13px]">
          {steps.map((s) => (
            <li key={s.id} className="px-5 py-3">
              <div className="flex items-start gap-3">
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot(s.tone)}`} aria-hidden="true" />
                <div className="grid min-w-0 flex-1 gap-0.5 sm:grid-cols-[130px_1fr] sm:gap-3">
                  <div className="font-medium text-[var(--text-primary)]">{s.label}</div>
                  <div className="min-w-0 break-words text-[var(--text-secondary)]">{s.text}</div>
                </div>
              </div>
              {s.failure && (
                <div className="mt-2.5 ml-5 flex flex-col gap-2 rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-3 text-[var(--status-danger-text)] sm:flex-row sm:items-center sm:justify-between">
                  <span className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="break-words">{s.failure.message}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !isOwner}
                    onClick={s.failure.onRetry}
                    title={isOwner ? undefined : "Only the browser that created the load can retry"}
                  >
                    Retry
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
