import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  KeyRound,
  ShieldAlert,
  Truck,
  XCircle,
  Zap,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { EvidencePanel } from "@/components/EvidencePanel";
import { getToken, ingestDockInvite, netoApi } from "@/lib/api";
import { claimUrl, createDockKey, getDockKey } from "@/lib/dock-key";
import { cn, formatAmount, shortHash } from "@/lib/utils";
import type { LoadRecord, SystemSnapshot } from "@/types";

interface DockPageProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

type StepState = "done" | "current" | "todo";

const inputClass =
  "w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-2.5 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none";

function Step({
  n,
  title,
  state,
  summary,
  children,
}: {
  n: number;
  title: string;
  state: StepState;
  summary?: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex gap-3 py-4 first:pt-0 last:pb-0">
      <span
        className={cn(
          "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold",
          state === "done"
            ? "bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
            : state === "current"
            ? "bg-[var(--accent)] text-[var(--accent-ink)]"
            : "border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
        )}
      >
        {state === "done" ? <Check className="h-3.5 w-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2.5">
        <div>
          <div
            className={cn(
              "text-[14px] font-medium",
              state === "todo" ? "text-[var(--text-muted)]" : "text-[var(--text-primary)]"
            )}
          >
            {title}
          </div>
          {summary && (
            <div className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{summary}</div>
          )}
        </div>
        {state === "current" && children}
      </div>
    </li>
  );
}

function Notice({
  tone,
  children,
}: {
  tone: "info" | "warning" | "danger" | "success";
  children: ReactNode;
}) {
  const toneClass = {
    info: "border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
    warning:
      "border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]",
    danger:
      "border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]",
    success:
      "border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-text)]",
  }[tone];
  return (
    <div className={cn("rounded-[8px] border px-3.5 py-3 text-[13px] leading-relaxed", toneClass)}>
      {children}
    </div>
  );
}

/**
 * The receiving dock's page, built for a phone. The dock makes its own release key R here,
 * sends Neto only H = SHA256(R), and later releases payment with R. Opened from the invite
 * link /dock/:id#t=<token>.
 */
export function DockPage({ snapshot, onSnapshot }: DockPageProps) {
  const { id = "" } = useParams();
  // Opening the invite swaps its token for a fresh one on the server. Wait for that before any action.
  const [claim] = useState(() => ingestDockInvite(id));
  const [claimed, setClaimed] = useState(claim === null);
  useEffect(() => {
    if (!claim) return;
    let live = true;
    void claim.finally(() => live && setClaimed(true));
    return () => {
      live = false;
    };
  }, [claim]);
  const hasToken = claimed && !!getToken(id, "dock");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [presentedDot, setPresentedDot] = useState("");
  const [sealNumber, setSealNumber] = useState("");
  const [reeferTempF, setReeferTempF] = useState("");
  const [inspectorName, setInspectorName] = useState("");
  const [confirmReject, setConfirmReject] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  // Bumped after this device creates a key, so the localStorage read below runs again.
  const [, bumpKey] = useState(0);

  const shell = (body: ReactNode) => (
    <div className="mx-auto max-w-md space-y-4 px-4 pt-6 pb-16">{body}</div>
  );

  if (!snapshot) {
    return shell(<p className="text-[14px] text-[var(--text-secondary)]">Loading…</p>);
  }
  const load: LoadRecord | undefined = snapshot.loads.find((l) => l.id === id);
  if (!load) {
    return shell(
      <p className="text-[14px] text-[var(--text-secondary)]">
        Load {id} was not found on this Neto server.
      </p>
    );
  }

  const status = load.status;
  const inFlight = status === "LOCKED" || status === "AT_DOCK" || status === "DETENTION";
  const atDock = status === "AT_DOCK" || status === "DETENTION";
  const registered = !!load.dockHash;
  const dockKey = getDockKey(load.id, load.dockHash ?? load.paymentHash);
  const keyElsewhere = registered && !dockKey;
  const lastCheck = load.carrierCheck ?? null;
  const carrierVerified = !!lastCheck && lastCheck.match;
  const carrierBlocked = !!lastCheck && !lastCheck.match;

  const run = async (key: string, fn: () => Promise<{ state: SystemSnapshot }>) => {
    setBusy(key);
    setError(null);
    try {
      const res = await fn();
      onSnapshot(res.state);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const registerKey = () =>
    run("register", async () => {
      // R is made here, on this device. Only its hash goes to the server.
      const key = await createDockKey(load.id);
      bumpKey((v) => v + 1);
      return netoApi.dockHash(load.id, key.paymentHash);
    });

  const header = (
    <div className="flex items-center justify-between">
      <span className="text-[13px] text-[var(--text-secondary)]">Receiving dock</span>
      <Badge variant="neutral">#{load.id}</Badge>
    </div>
  );

  const summaryCard = (
    <Card>
      <CardHeader>
        <div className="text-[12px] text-[var(--text-secondary)]">{load.dockName}</div>
        <h1 className="mt-0.5 text-[17px] font-semibold text-[var(--text-primary)]">
          {load.origin} → {load.destination}
        </h1>
        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
          {load.equipment} · carrier {load.carrierName}
        </div>
      </CardHeader>
    </Card>
  );

  if (status === "SETTLED" || status === "CANCELLED") {
    return shell(
      <>
        {header}
        {summaryCard}
        <Card>
          <CardContent className="space-y-3">
            {status === "SETTLED" ? (
              <>
                <div className="flex items-center gap-2 text-[15px] font-semibold text-[var(--status-success-text)]">
                  <CheckCircle2 className="h-4 w-4" />
                  Payment released
                </div>
                <p className="text-[13px] text-[var(--text-secondary)]">
                  {load.settleElapsedMs != null
                    ? `The carrier was paid in ${load.settleElapsedMs} ms. `
                    : "The carrier was paid. "}
                  Nothing more to do on this load.
                </p>
                <Link
                  to="/receipts"
                  className="text-[13px] text-[var(--accent-text)] underline underline-offset-2"
                >
                  View the receipt
                </Link>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 text-[15px] font-semibold text-[var(--status-danger-text)]">
                  <XCircle className="h-4 w-4" />
                  Cargo rejected
                </div>
                <p className="text-[13px] text-[var(--text-secondary)]">
                  The shipper's escrow of {formatAmount(load.shipperTotalCkb, load.asset)} was unlocked
                  {load.cancelElapsedMs != null ? ` in ${load.cancelElapsedMs} ms` : ""}. Nothing more
                  to do on this load.
                </p>
              </>
            )}
          </CardContent>
        </Card>
        {status === "CANCELLED" && load.funding?.dispute && (
          <EvidencePanel
            loadId={load.id}
            as="dock"
            canAdd={
              hasToken && (load.funding.status === "in_review" || load.funding.status === "disputed") ? "dock" : null
            }
            evidenceCount={load.funding.dispute.evidenceCount}
          />
        )}
      </>
    );
  }

  const registerSummary = registered
    ? dockKey
      ? `Key made on this device. Neto holds only ${shortHash(load.dockHash, 8, 6)}.`
      : `A key was registered (${shortHash(load.dockHash, 8, 6)}) from another device.`
    : undefined;

  const waitingForLock = status === "DRAFT" && registered && !!dockKey;

  return shell(
    <>
      {header}
      {summaryCard}

      {!hasToken && (
        <Notice tone="warning">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              This device has no dock access for this load. Ask the dispatcher for the dock invite
              (a link or QR code from their load console) and open it on this device. Until then you
              can watch progress, but you cannot register a key, confirm arrival, check the carrier
              or reject cargo.
            </span>
          </div>
        </Notice>
      )}

      {keyElsewhere && (
        <Notice tone="warning">
          The release key for this load was not made on this device, or this browser's storage was
          cleared. Only the device that registered it can release payment, and Neto cannot release it
          for you.{" "}
          {status === "DRAFT"
            ? "Escrow is not locked yet, so you can register a new key from this device below."
            : "You can still reject the cargo, which sends the shipper's escrow back."}
        </Notice>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-3 text-[13px] text-[var(--status-danger-text)]"
        >
          {error}
        </div>
      )}

      <Card>
        <CardContent>
          <ol className="divide-y divide-[var(--border-subtle)]">
            <Step
              n={1}
              title="Register the release key"
              state={status === "DRAFT" && (!registered || keyElsewhere) ? "current" : "done"}
              summary={registerSummary}
            >
              <p className="text-[13px] text-[var(--text-secondary)]">
                This phone creates a secret release key and keeps it. Neto only receives the key's
                hash, so nobody else can release the payment.
              </p>
              <Button
                size="lg"
                className="w-full"
                disabled={!hasToken || busy !== null}
                onClick={() => void registerKey()}
              >
                <KeyRound className="h-4 w-4" />
                {busy === "register"
                  ? "Registering…"
                  : registered
                  ? "Register a new key on this device"
                  : "Create key on this device"}
              </Button>
            </Step>

            <Step
              n={2}
              title="Wait for the dispatcher to lock escrow"
              state={status !== "DRAFT" ? "done" : waitingForLock ? "current" : "todo"}
              summary={
                status !== "DRAFT"
                  ? `Escrow of ${formatAmount(load.shipperTotalCkb, load.asset)} is locked to your key.`
                  : undefined
              }
            >
              <p className="text-[13px] text-[var(--text-secondary)]">
                Your key is registered. This page updates by itself when the dispatcher locks
                escrow.
              </p>
            </Step>

            <Step
              n={3}
              title="Truck at the door"
              state={status === "LOCKED" ? "current" : atDock ? "done" : "todo"}
              summary={atDock ? "Arrival confirmed. The free time clock is running." : undefined}
            >
              <Button
                size="lg"
                className="w-full"
                disabled={!hasToken || busy !== null}
                onClick={() => void run("arrive", () => netoApi.arriveAtDock(load.id))}
              >
                <Truck className="h-4 w-4" />
                {busy === "arrive" ? "Starting the clock…" : "Truck has arrived"}
              </Button>
            </Step>

            <Step
              n={4}
              title="Check the carrier"
              state={atDock && !carrierVerified ? "current" : carrierVerified ? "done" : "todo"}
              summary={
                carrierVerified
                  ? `USDOT ${lastCheck?.presentedDot} matches the payee.`
                  : undefined
              }
            >
              {atDock && (
                <div
                  className={cn(
                    "flex items-center justify-between rounded-[8px] border px-3.5 py-2.5 text-[13px] tabular-nums",
                    status === "DETENTION"
                      ? "border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]"
                      : "border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                  )}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {status === "DETENTION" ? (
                      <Zap className="h-4 w-4" />
                    ) : (
                      <Clock className="h-4 w-4" />
                    )}
                    {status === "DETENTION"
                      ? `Detention, ${load.detentionTicksCount} ticks`
                      : `Free time, ${load.freeTimeRemainingSec} s left`}
                  </span>
                  {status === "DETENTION" && <strong>+{formatAmount(load.detentionTotalCkb, load.asset)}</strong>}
                </div>
              )}
              <form
                className="space-y-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const dot = presentedDot.trim();
                  if (dot) void run("check", () => netoApi.carrierCheck(load.id, dot));
                }}
              >
                <label
                  htmlFor="door-dot"
                  className="block text-[13px] text-[var(--text-secondary)]"
                >
                  USDOT number on the truck. The payee is {load.carrierName}.
                </label>
                <input
                  id="door-dot"
                  value={presentedDot}
                  onChange={(e) => setPresentedDot(e.target.value)}
                  placeholder="USDOT on the truck door"
                  inputMode="numeric"
                  autoComplete="off"
                  className={cn(inputClass, "font-mono")}
                />
                <Button
                  type="submit"
                  size="lg"
                  variant="secondary"
                  className="w-full"
                  disabled={!hasToken || busy !== null || !presentedDot.trim()}
                >
                  {busy === "check" ? "Checking…" : "Check carrier"}
                </Button>
              </form>
              {carrierBlocked && lastCheck && (
                <Notice tone="danger">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      {lastCheck.presentedDot} is not the payee ({lastCheck.expectedDot}). This may be
                      a double-brokered load. Keep your key, so nobody can claim the payment. Check
                      again, or reject the cargo.
                    </span>
                  </div>
                </Notice>
              )}
            </Step>

            <Step
              n={5}
              title="Inspect and release payment"
              state={atDock && carrierVerified ? "current" : "todo"}
            >
              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="text-[13px] text-[var(--text-secondary)]">Trailer seal</span>
                  <input
                    value={sealNumber}
                    onChange={(e) => setSealNumber(e.target.value)}
                    placeholder="Seal number on the trailer"
                    autoComplete="off"
                    className={cn(inputClass, "font-mono")}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[13px] text-[var(--text-secondary)]">
                    Temperature or spec
                  </span>
                  <input
                    value={reeferTempF}
                    onChange={(e) => setReeferTempF(e.target.value)}
                    placeholder="What the reefer reads, or spec met"
                    autoComplete="off"
                    className={inputClass}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[13px] text-[var(--text-secondary)]">Inspector</span>
                  <input
                    value={inspectorName}
                    onChange={(e) => setInspectorName(e.target.value)}
                    placeholder="Name of the person signing"
                    autoComplete="name"
                    className={inputClass}
                  />
                </label>
              </div>
              {dockKey ? (
                <Button
                  size="lg"
                  variant="emerald"
                  className="w-full"
                  disabled={busy !== null || !sealNumber.trim() || !inspectorName.trim()}
                  onClick={() =>
                    void run("release", () =>
                      netoApi.revealPod(load.id, dockKey.preimage, {
                        sealNumber,
                        reeferTempF,
                        inspectorName,
                      })
                    )
                  }
                >
                  <KeyRound className="h-4 w-4" />
                  {busy === "release" ? "Releasing…" : "Sign and release payment"}
                </Button>
              ) : (
                <Notice tone="info">
                  The release key is not on this device, so payment cannot be released from here.
                </Notice>
              )}
            </Step>

            <Step
              n={6}
              title="Release code for the driver"
              state={atDock && carrierVerified && dockKey ? "current" : "todo"}
            >
              {dockKey && (
                <div className="space-y-3">
                  <div className="mx-auto w-fit rounded-[8px] bg-white p-3">
                    <QRCodeSVG
                      value={claimUrl(load.id, dockKey.preimage)}
                      size={176}
                      level="M"
                      marginSize={2}
                      title={`Release code for load ${load.id}`}
                    />
                  </div>
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Show this to the driver after inspection. Their phone checks it against the
                    locked payment hash, then the carrier settles. Show it only to the driver of the
                    truck you just checked.
                  </p>
                </div>
              )}
            </Step>
          </ol>
        </CardContent>
      </Card>

      {inFlight && (
        <Card>
          <CardContent className="space-y-3">
            <div className="text-[14px] font-medium text-[var(--text-primary)]">
              Something wrong with the cargo?
            </div>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Rejecting cancels the payment and sends the shipper's escrow back. Detention already
              earned stays paid. The carrier is shown your reason and can contest it before any refund is sent.
            </p>
            {confirmReject ? (
              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="text-[12px] text-[var(--text-secondary)]">What is wrong with the cargo?</span>
                  <input
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    maxLength={200}
                    placeholder="For example: pallets crushed, seal broken"
                    className={inputClass}
                  />
                </label>
              <div className="flex gap-2">
                <Button
                  size="lg"
                  variant="danger"
                  className="flex-1"
                  disabled={!hasToken || busy !== null || rejectReason.trim().length < 5}
                  onClick={() =>
                    void run("reject", () =>
                      netoApi.rejectLoad(load.id, {
                        reason: rejectReason.trim(),
                        inspectorName: inspectorName.trim() || undefined,
                      })
                    )
                  }
                >
                  <XCircle className="h-4 w-4" />
                  {busy === "reject" ? "Rejecting…" : "Yes, reject cargo"}
                </Button>
                <Button
                  size="lg"
                  variant="secondary"
                  disabled={busy !== null}
                  onClick={() => setConfirmReject(false)}
                >
                  Keep
                </Button>
              </div>
              </div>
            ) : (
              <Button
                size="lg"
                variant="dangerOutline"
                className="w-full"
                disabled={!hasToken || busy !== null}
                onClick={() => setConfirmReject(true)}
              >
                <XCircle className="h-4 w-4" />
                Reject cargo
              </Button>
            )}
          </CardContent>
        </Card>
      )}

    </>
  );
}
