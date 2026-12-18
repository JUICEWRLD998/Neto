import { useState } from "react";
import { Gavel, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { EvidencePanel } from "@/components/EvidencePanel";
import { getAdminKey, netoApi, setAdminKey } from "@/lib/api";
import { cn, formatAmount, shortAddress } from "@/lib/utils";
import type { LoadRecord, SystemSnapshot } from "@/types";

type Outcome = "refund" | "pay_carrier" | "split";

const inputClass =
  "w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-2 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none";

function DisputeRow({ load, onSnapshot }: { load: LoadRecord; onSnapshot: (s: SystemSnapshot) => void }) {
  const dispute = load.funding?.dispute;
  const [outcome, setOutcome] = useState<Outcome>("refund");
  const [split, setSplit] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const decide = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await netoApi.resolveDispute(load.id, {
        outcome,
        note: note.trim() || undefined,
        ...(outcome === "split" ? { carrierPayCkb: Number(split) } : {}),
      });
      onSnapshot(res.state);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const options: Array<{ id: Outcome; label: string; hint: string }> = [
    { id: "refund", label: "Refund the shipper", hint: "The deposit goes back to the address that paid." },
    {
      id: "pay_carrier",
      label: `Pay the carrier ${formatAmount(load.carrierNetCkb, "CKB")}`,
      hint: "The carrier is paid its agreed pay. The rest stays as the broker's disclosed fee.",
    },
    { id: "split", label: "Split", hint: "Pay the carrier part of its pay and refund the rest." },
  ];

  return (
    <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[14px] font-medium text-[var(--text-primary)]">
          {load.origin} to {load.destination}
        </div>
        <Badge variant="neutral">#{load.id}</Badge>
      </div>
      <dl className="grid gap-x-6 gap-y-1.5 text-[13px] sm:grid-cols-2">
        <div>
          <dt className="text-[var(--text-muted)]">The dock rejected the load</dt>
          <dd className="text-[var(--text-primary)]">{dispute?.reason ?? "No reason recorded"}</dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">The carrier says</dt>
          <dd className="text-[var(--text-primary)]">{dispute?.contestNote ?? "No contest note"}</dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Carrier payout address</dt>
          <dd className="font-mono text-[var(--text-primary)]">{shortAddress(load.carrierAddress)}</dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Deposit held</dt>
          <dd className="tabular-nums text-[var(--text-primary)]">{formatAmount(load.funding?.amountCkb ?? 0, "CKB")}</dd>
        </div>
      </dl>

      <EvidencePanel loadId={load.id} as="operator" canAdd={null} evidenceCount={dispute?.evidenceCount ?? 0} />

      <fieldset className="space-y-2">
        <legend className="sr-only">Decision for load {load.id}</legend>
        {options.map((o) => (
          <label
            key={o.id}
            className={cn(
              "flex cursor-pointer items-start gap-2.5 rounded-[8px] border px-3 py-2.5 text-[13px]",
              outcome === o.id
                ? "border-[var(--accent)] bg-[var(--bg-elevated)]"
                : "border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]"
            )}
          >
            <input
              type="radio"
              name={`outcome-${load.id}`}
              checked={outcome === o.id}
              onChange={() => setOutcome(o.id)}
              className="mt-0.5"
            />
            <span>
              <span className="block font-medium text-[var(--text-primary)]">{o.label}</span>
              <span className="block text-[var(--text-secondary)]">{o.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {outcome === "split" && (
        <label className="block space-y-1">
          <span className="text-[12px] text-[var(--text-secondary)]">
            CKB to the carrier (at least 100, less than {load.carrierNetCkb})
          </span>
          <input
            inputMode="decimal"
            value={split}
            onChange={(e) => setSplit(e.target.value)}
            className={inputClass}
            placeholder="150"
          />
        </label>
      )}

      <label className="block space-y-1">
        <span className="text-[12px] text-[var(--text-secondary)]">Reason for the decision (kept on the load)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inputClass} />
      </label>

      {error && (
        <div role="alert" className="text-[13px] text-[var(--status-danger-text)]">
          {error}
        </div>
      )}
      <Button onClick={() => void decide()} disabled={busy || (outcome === "split" && !split.trim())}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gavel className="h-4 w-4" />}
        Decide
      </Button>
    </div>
  );
}

/**
 * The operator's desk for contested rejections. A carrier contests within the review window; the operator then
 * decides. Needs the server's admin key (NETO_ADMIN_TOKEN), which the browser keeps only on this device.
 */
export function DisputeDesk({
  snapshot,
  onSnapshot,
}: {
  snapshot: SystemSnapshot | null;
  onSnapshot: (s: SystemSnapshot) => void;
}) {
  const [key, setKey] = useState(getAdminKey());
  const disputed = (snapshot?.loads ?? []).filter((l) => l.funding?.status === "disputed");
  if (disputed.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
          Rejections waiting for a decision ({disputed.length})
        </h2>
        <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
          The carrier contested these. The deposit stays held until you decide.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="block max-w-sm space-y-1">
          <span className="text-[12px] text-[var(--text-secondary)]">Operator key</span>
          <input
            type="password"
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setAdminKey(e.target.value);
            }}
            autoComplete="off"
            className={inputClass}
          />
        </label>
        {disputed.map((l) => (
          <DisputeRow key={l.id} load={l} onSnapshot={onSnapshot} />
        ))}
      </CardContent>
    </Card>
  );
}
