import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { carrierLinkWasAlreadyUsed, getToken, ingestCarrierInvite, netoApi } from "@/lib/api";
import { cn, formatAmount, looksLikeTestnetAddress, shortAddress } from "@/lib/utils";
import type { LoadRecord, SystemSnapshot } from "@/types";

interface CarrierPageProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

const inputClass =
  "w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-2.5 font-mono text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none";

/**
 * The carrier's page, built for a phone. The carrier says where it gets paid. The dispatcher cannot set or change this
 * address, so a rogue dispatcher cannot route the money to a wallet of their own. Opened from /carrier/:id#t=<token>.
 */
export function CarrierPage({ snapshot, onSnapshot }: CarrierPageProps) {
  const { id = "" } = useParams();
  // Opening the invite swaps its token for a fresh one on the server. Wait for that before any action.
  const [claim] = useState(() => ingestCarrierInvite(id));
  const [claimed, setClaimed] = useState(claim === null);
  useEffect(() => {
    if (!claim) return;
    let live = true;
    void claim.finally(() => live && setClaimed(true));
    return () => {
      live = false;
    };
  }, [claim]);
  const linkAlreadyUsed = claimed && carrierLinkWasAlreadyUsed(id);
  const hasToken = claimed && !linkAlreadyUsed && !!getToken(id, "carrier");

  const [address, setAddress] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shell = (body: ReactNode) => <div className="mx-auto max-w-md space-y-4 px-4 pt-6 pb-16">{body}</div>;

  if (!snapshot) {
    return shell(
      <p className="flex items-center gap-2 text-[14px] text-[var(--text-secondary)]" role="status">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading
      </p>
    );
  }
  const load: LoadRecord | undefined = snapshot.loads.find((l) => l.id === id);
  if (!load) {
    return shell(<p className="text-[14px] text-[var(--text-secondary)]">Load {id} was not found on this Neto server.</p>);
  }

  const confirmed = !!load.carrierAddressConfirmedAt && !!load.carrierAddress;
  const isDraft = load.status === "DRAFT";
  const value = address.trim();
  const invalid = value !== "" && !looksLikeTestnetAddress(value);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!looksLikeTestnetAddress(value)) {
      setError("That is not a CKB testnet address. It starts with ckt1.");
      return;
    }
    setBusy(true);
    try {
      const res = await netoApi.confirmCarrierAddress(load.id, value);
      onSnapshot(res.state);
      setEditing(false);
      setAddress("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <div className="flex items-center justify-between">
      <span className="text-[13px] text-[var(--text-secondary)]">Carrier</span>
      <Badge variant="neutral">#{load.id}</Badge>
    </div>
  );

  const summary = (
    <Card>
      <CardHeader>
        <div className="text-[12px] text-[var(--text-secondary)]">{load.carrierName}</div>
        <h1 className="mt-0.5 text-[17px] font-semibold text-[var(--text-primary)]">
          {load.origin} to {load.destination}
        </h1>
        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">{load.equipment}</div>
      </CardHeader>
      <CardContent className="space-y-2 text-[13px]">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[var(--text-secondary)]">You are paid</span>
          <span className="tabular-nums text-[var(--text-primary)]">{formatAmount(load.carrierNetCkb, load.asset)}</span>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[var(--text-secondary)]">Detention, per tick after free time</span>
          <span className="tabular-nums text-[var(--text-primary)]">
            {formatAmount(load.detentionRateCkbPerTick, load.asset)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[var(--text-secondary)]">Broker fee, paid by the shipper</span>
          <span className="tabular-nums text-[var(--text-primary)]">{(load.brokerFeeBps / 100).toFixed(1)}%</span>
        </div>
        <p className="pt-1 text-[12px] text-[var(--text-muted)]">
          You are paid when the receiving dock releases the load. The broker never holds your money.
        </p>
      </CardContent>
    </Card>
  );

  const confirmedCard = confirmed && (
    <div className="flex items-start gap-2 rounded-[8px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3.5 py-3 text-[13px] leading-relaxed text-[var(--status-success-text)]">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">
        You get paid at <span className="font-mono">{shortAddress(load.carrierAddress)}</span>.{" "}
        {isDraft
          ? "The dispatcher cannot change this. You can still change it yourself until the load is locked."
          : "The load is locked, so this address is now fixed."}
      </div>
    </div>
  );

  if (linkAlreadyUsed) {
    return shell(
      <>
        {header}
        {summary}
        <div
          role="alert"
          className="rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-3 text-[13px] leading-relaxed text-[var(--status-danger-text)]"
        >
          This carrier link was already opened on another device. If that was not you, someone else may have set where
          this load pays.{" "}
          {confirmed ? (
            <>
              It currently pays <span className="font-mono">{shortAddress(load.carrierAddress)}</span>. If that is not
              your wallet, do not accept this load. Ask the broker or shipper to cancel it and create a new one.
            </>
          ) : (
            "No payout address is set yet. Do not accept this load until you can confirm your own address."
          )}
        </div>
      </>
    );
  }

  if (!hasToken) {
    return shell(
      <>
        {header}
        {summary}
        {confirmedCard}
        <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
          This device does not have the carrier link for this load. Open the link the dispatcher sent you on this device
          to set or change where you get paid.
        </p>
      </>
    );
  }

  const showForm = isDraft && (!confirmed || editing);

  return shell(
    <>
      {header}
      {summary}
      {confirmedCard}

      {showForm ? (
        <form onSubmit={submit} className="space-y-3">
          <label className="block space-y-1.5">
            <span className="text-[13px] font-medium text-[var(--text-primary)]">
              {confirmed ? "New payout address" : "Where should you be paid?"}
            </span>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="ckt1…"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={invalid}
              aria-describedby="carrier-address-help"
              className={cn(inputClass, invalid && "border-[var(--status-danger-border)]")}
            />
            <span
              id="carrier-address-help"
              className={cn("block text-[12px]", invalid ? "text-[var(--status-danger-text)]" : "text-[var(--text-muted)]")}
            >
              {invalid
                ? "That is not a CKB testnet address. It starts with ckt1."
                : "Your own CKB testnet wallet address. Neto sends your pay there on chain when the dock releases the load."}
            </span>
          </label>
          {error && (
            <div role="alert" className="text-[13px] text-[var(--status-danger-text)]">
              {error}
            </div>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || value === "" || invalid}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              Confirm where I get paid
            </Button>
            {confirmed && (
              <Button type="button" variant="secondary" onClick={() => setEditing(false)} disabled={busy}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      ) : (
        confirmed &&
        isDraft && (
          <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
            Use a different address
          </Button>
        )
      )}

      {!isDraft && !confirmed && (
        <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
          This load is already past the point where a payout address can be set.
        </p>
      )}
    </>
  );
}
