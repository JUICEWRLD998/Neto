import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Check, CheckCircle2, Copy, ExternalLink, KeyRound, ShieldAlert, ShieldCheck, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { preimageFromHash, sha256Hex } from "@/lib/dock-key";
import { explorerTxUrl, formatAmount, shortAddress, shortHash } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface ClaimPageProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

type KeyCheck = "checking" | "match" | "mismatch" | "missing";

/**
 * What the driver's phone opens after scanning the dock's release code.
 * The key arrives in the URL fragment, is checked against the load's payment hash
 * on this phone, and is sent to Neto only when the driver taps "Get paid".
 */
export function ClaimPage({ snapshot, onSnapshot }: ClaimPageProps) {
  const { id } = useParams();
  const [preimage] = useState(() => preimageFromHash(window.location.hash));
  const [keyCheck, setKeyCheck] = useState<KeyCheck>(preimage ? "checking" : "missing");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = snapshot?.loads.find((l) => l.id === id) ?? null;
  const paymentHash = load?.paymentHash ?? null;

  useEffect(() => {
    if (!preimage || !paymentHash) return;
    let live = true;
    sha256Hex(preimage)
      .then((h) => live && setKeyCheck(h.toLowerCase() === paymentHash.toLowerCase() ? "match" : "mismatch"))
      .catch((err: Error) => live && setError(err.message));
    return () => {
      live = false;
    };
  }, [preimage, paymentHash]);

  if (!snapshot) {
    return <div className="mx-auto max-w-md px-4 py-12 text-[14px] text-[var(--text-secondary)]">Loading…</div>;
  }
  if (!load) {
    return (
      <div className="mx-auto max-w-md px-4 py-12 text-[14px] text-[var(--text-secondary)]">
        Load {id} was not found on this Neto server.
      </div>
    );
  }

  const apiBase = import.meta.env.VITE_API_BASE_URL || window.location.origin;
  const ownNodeCmd =
    preimage && paymentHash
      ? `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash ${paymentHash} --preimage ${preimage} --api ${apiBase} --load ${load.id}`
      : "";
  const settled = load.status === "SETTLED";
  const walletFunded = load.fundingMode === "wallet";
  const payoutAmount = formatAmount(load.carrierNetCkb + load.detentionTotalCkb, "CKB");
  const claimable =
    keyCheck === "match" &&
    (load.status === "AT_DOCK" || load.status === "DETENTION" || load.status === "LOCKED");

  const getPaid = async () => {
    if (!preimage) return;
    setBusy(true);
    setError(null);
    try {
      const res = await netoApi.revealPod(load.id, preimage);
      onSnapshot(res.state);
      // The key is public on Fiber once settled; drop it from the address bar anyway.
      window.history.replaceState(null, "", window.location.pathname);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md space-y-4 px-4 pt-6 pb-16">
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-[var(--text-secondary)]">Driver · release code</span>
        <Badge variant="neutral">#{load.id}</Badge>
      </div>

      <Card>
        <CardHeader>
          <div className="text-[12px] text-[var(--text-secondary)]">Pays {load.carrierName}</div>
          <h1 className="mt-0.5 text-[17px] font-semibold text-[var(--text-primary)]">
            {load.origin} → {load.destination}
          </h1>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="divide-y divide-[var(--border-subtle)] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 text-[13px] tabular-nums">
            <div className="flex justify-between py-2.5">
              <span className="text-[var(--text-secondary)]">Freight (held in escrow)</span>
              <span className="font-medium text-[var(--text-primary)]">
                {formatAmount(load.carrierNetCkb, load.asset)}
              </span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[var(--text-secondary)]">Detention already paid</span>
              <span className="font-medium text-[var(--text-primary)]">
                {formatAmount(load.detentionTotalCkb, load.asset)}
              </span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[var(--text-secondary)]">Payment hash H</span>
              <code className="font-mono text-[var(--text-primary)]">
                {shortHash(paymentHash ?? "—", 8, 6)}
              </code>
            </div>
          </div>

          {settled ? (
            <div className="flex items-center gap-2 rounded-[6px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3.5 py-3 text-[14px] font-medium text-[var(--status-success-text)]">
              <CheckCircle2 className="h-4 w-4" />
              {load.settleElapsedMs != null ? `Paid in ${load.settleElapsedMs}ms.` : "Paid."}
              <Link to="/receipts" className="ml-auto text-[13px] underline underline-offset-2">
                Receipt
              </Link>
            </div>
          ) : keyCheck === "match" ? (
            <div className="flex items-start gap-2 text-[13px] text-[var(--status-success-text)]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              Checked on this phone: SHA-256 of the dock's key equals the payment hash. This code can
              release the payment.
            </div>
          ) : keyCheck === "mismatch" ? (
            <div className="flex items-start gap-2 text-[13px] text-[var(--status-danger-text)]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              This code does not match the load's payment hash. Ask the dock to show it again.
            </div>
          ) : keyCheck === "missing" ? (
            <div className="text-[13px] text-[var(--text-secondary)]">
              No release key in this link. Scan the code on the dock's screen after inspection.
            </div>
          ) : (
            <div className="text-[13px] text-[var(--text-secondary)]">Checking the key…</div>
          )}

          {error && (
            <div className="rounded-[6px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-danger-text)]">
              {error}
            </div>
          )}

          {!settled && (
            <Button
              size="lg"
              variant="emerald"
              className="w-full"
              disabled={!claimable || busy}
              onClick={getPaid}
            >
              <KeyRound className="h-4 w-4" />
              {busy ? "Settling on Fiber…" : `Get paid ${formatAmount(load.carrierNetCkb, load.asset)}`}
            </Button>
          )}

          {settled && walletFunded && load.funding && (
            <p className="text-[13px] text-[var(--text-secondary)]" role="status">
              {load.funding.payoutTx ? (
                <>
                  Neto sent {payoutAmount} on chain to {shortAddress(load.carrierAddress)}:{" "}
                  <a
                    href={load.funding.payoutExplorerUrl ?? explorerTxUrl(load.funding.payoutTx)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[var(--accent-text)] hover:underline"
                  >
                    <code>{shortHash(load.funding.payoutTx, 8, 6)}</code>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </>
              ) : load.funding.status === "payout_failed" ? (
                "The on-chain payout did not go through yet. The dispatcher can retry it from the load console."
              ) : load.funding.status === "paid_out" ? (
                "Carrier settled on its own node, no on-chain payout needed"
              ) : (
                "Neto is sending the on-chain payout to the carrier's address."
              )}
            </p>
          )}

          {!settled && (
            <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
              Get paid settles on Neto's hosted carrier node, which acts for the carrier with one tap
              and is custodial for that step.
              {walletFunded && ` Neto then sends ${payoutAmount} on chain to ${shortAddress(load.carrierAddress)}.`} A
              carrier that runs its own fnn node can settle without Neto
              {walletFunded && ", and then no on-chain payout is needed"}.
            </p>
          )}
        </CardContent>
      </Card>

      {!settled && ownNodeCmd && keyCheck === "match" && (
        <Card>
          <CardHeader className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[var(--text-secondary)]" />
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Run your own Fiber node?
            </h2>
          </CardHeader>
          <CardContent className="space-y-3 text-[13px] text-[var(--text-secondary)]">
            <p>Settle on your node instead of Neto's hosted carrier node:</p>
            <pre className="overflow-x-auto rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] text-[var(--text-primary)]">
              {ownNodeCmd}
            </pre>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard?.writeText(ownNodeCmd);
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              }}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy command"}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
