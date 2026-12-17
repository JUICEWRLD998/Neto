import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  ShieldCheck,
  Truck,
  XCircle,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { QRCodeSVG } from "qrcode.react";
import { netoApi } from "@/lib/api";
import { claimUrl, createDockKey, getDockKey } from "@/lib/dock-key";
import { cn, formatCkb, formatUsd, shortHash } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface LoadRoleViewProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

type RoleTab = "shipper" | "broker" | "carrier" | "dock";

function QrPass({ value, label, hint }: { value: string; label: string; hint: string }) {
  return (
    <div className="flex items-center gap-4 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
      <div className="shrink-0 rounded-[6px] bg-white p-2">
        <QRCodeSVG value={value} size={112} level="M" marginSize={2} title={label} />
      </div>
      <div className="min-w-0 space-y-1 text-[13px]">
        <div className="font-medium text-[var(--text-primary)]">{label}</div>
        <p className="text-[12px] text-[var(--text-secondary)]">{hint}</p>
      </div>
    </div>
  );
}

export function LoadRoleView({ snapshot, onSnapshot }: LoadRoleViewProps) {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const [role, setRole] = useState<RoleTab>(() => {
    const requested = searchParams.get("role");
    return requested === "shipper" ||
      requested === "broker" ||
      requested === "carrier" ||
      requested === "dock"
      ? requested
      : "carrier";
  });
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [doorDot, setDoorDot] = useState("");

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-md px-4 py-12 text-[14px] text-[var(--text-secondary)]">
        Loading…
      </div>
    );
  }

  const load = snapshot.loads.find((l) => l.id === id) ?? snapshot.loads[0];
  const inFlight = ["LOCKED", "AT_DOCK", "DETENTION"].includes(load.status);
  const atDock = load.status === "AT_DOCK" || load.status === "DETENTION";
  const dockKey = load.paymentHash ? getDockKey(load.id, load.paymentHash) : null;
  const carrierBlocked = !!load.carrierCheck && !load.carrierCheck.match;
  const carrierVerified = !!load.carrierCheck && load.carrierCheck.match;

  const run = async (fn: () => Promise<{ state: SystemSnapshot }>) => {
    setBusy(true);
    setErrMsg(null);
    try {
      const res = await fn();
      onSnapshot(res.state);
    } catch (err) {
      setErrMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 pt-6 pb-28 space-y-4">
      <div className="flex items-center justify-between">
        <Link
          to={`/live?load=${load.id}`}
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to load
        </Link>
        <Badge variant="neutral">#{load.id}</Badge>
      </div>

      <div
        role="tablist"
        aria-label="Party role"
        className="grid grid-cols-4 gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1"
      >
        {(
          [
            { key: "shipper", label: "Shipper" },
            { key: "broker", label: "Broker" },
            { key: "carrier", label: "Driver" },
            { key: "dock", label: "Dock" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            role="tab"
            type="button"
            aria-selected={role === tab.key}
            onClick={() => setRole(tab.key)}
            className={cn(
              "neto-press min-h-[38px] rounded-[6px] text-[13px] font-medium transition-colors cursor-pointer",
              role === tab.key
                ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {errMsg && (
        <div className="rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-danger-text)]">
          {errMsg}
        </div>
      )}

      <Card>
        <CardHeader className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[12px] text-[var(--text-secondary)]">
              {role === "carrier"
                ? load.carrierName
                : role === "dock"
                ? load.dockName
                : role === "broker"
                ? load.brokerName
                : load.shipperName}
            </div>
            <h1 className="mt-0.5 text-[17px] font-semibold text-[var(--text-primary)]">
              {load.origin} → {load.destination}
            </h1>
          </div>
          <Badge
            variant={
              load.status === "SETTLED"
                ? "settled"
                : load.status === "DETENTION"
                ? "detention"
                : load.status === "CANCELLED"
                ? "rejected"
                : inFlight
                ? "held"
                : "neutral"
            }
          >
            {load.status}
          </Badge>
        </CardHeader>

        <CardContent className="space-y-4">
          {role === "carrier" && (
            <QrPass
              value={`${window.location.origin}/loads/${encodeURIComponent(load.id)}`}
              label="Load pass"
              hint="Show at the gate. It opens this load on the dock's screen. After inspection, scan the dock's release code to get paid."
            />
          )}

          {role === "dock" && atDock && dockKey && (
            <form
              className="space-y-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3.5 py-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (doorDot.trim()) void run(() => netoApi.carrierCheck(load.id, doorDot.trim()));
              }}
            >
              <label htmlFor="door-dot" className="block text-[13px] font-medium text-[var(--text-primary)]">
                Carrier at the door
              </label>
              <div className="flex gap-2">
                <input
                  id="door-dot"
                  value={doorDot}
                  onChange={(e) => setDoorDot(e.target.value)}
                  placeholder="USDOT on the truck, e.g. 3910421"
                  inputMode="numeric"
                  autoComplete="off"
                  className="min-w-0 flex-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface,transparent)] px-3 py-2 font-mono text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
                <Button type="submit" size="md" variant="secondary" disabled={busy || !doorDot.trim()}>
                  Check
                </Button>
              </div>
              <p className="text-[12px] text-[var(--text-secondary)]">
                {carrierVerified
                  ? `${load.carrierCheck!.presentedDot} matches the payee. You can release the key.`
                  : "Release stays locked until the USDOT number on the truck matches the payee carrier."}
              </p>
            </form>
          )}

          {role === "dock" && inFlight && dockKey && carrierVerified && (
            <QrPass
              value={claimUrl(load.id, dockKey.preimage)}
              label="Release code (show after inspection)"
              hint="Carries this dock's release key. The driver scans it and the carrier settles. Only this device holds the key."
            />
          )}

          {role === "dock" && inFlight && !dockKey && (
            <div className="rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-[13px] text-[var(--text-secondary)]">
              This device does not hold the release key for this load. Only the device that locked it
              can release payment.
            </div>
          )}

          {role === "dock" && carrierBlocked && (
            <div className="rounded-[6px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-danger-text)]">
              Carrier at the door ({load.carrierCheck!.presentedDot}) is not the payee (
              {load.carrierCheck!.expectedDot}). Key withheld. Re-check the carrier or reject the load.
            </div>
          )}

          {load.status === "DETENTION" && (
            <div className="flex items-center justify-between rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-warning-text)] tabular-nums">
              <span className="flex items-center gap-1.5 font-medium">
                <Zap className="h-4 w-4" />
                Detention ({load.detentionTicksCount} ticks)
              </span>
              <strong>+{formatCkb(load.detentionTotalCkb)}</strong>
            </div>
          )}

          {load.status === "SETTLED" && (
            <div className="flex items-center justify-between rounded-[6px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-success-text)] tabular-nums">
              <span className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="h-4 w-4" />
                {load.settleElapsedMs != null ? `Cleared in ${load.settleElapsedMs}ms` : "Settled"}
              </span>
              <Link to="/receipts" className="underline underline-offset-2">
                View receipt
              </Link>
            </div>
          )}

          <div className="divide-y divide-[var(--border-subtle)] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 text-[13px] tabular-nums">
            <div className="flex justify-between py-2.5">
              <span className="text-[var(--text-secondary)]">Carrier net</span>
              <span className="font-medium text-[var(--text-primary)]">
                {formatCkb(load.carrierNetCkb)} ({formatUsd(load.carrierNetCkb, load.usdPerCkb)})
              </span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[var(--text-secondary)]">Broker fee</span>
              <span className="font-medium text-[var(--text-primary)]">
                {formatCkb(load.brokerFeeCkb)} ({(load.brokerFeeBps / 100).toFixed(1)}%)
              </span>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[var(--text-secondary)]">Detention</span>
              <span className="font-medium text-[var(--text-primary)]">
                {formatCkb(load.detentionTotalCkb)}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      <div
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 pt-3"
        style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
      >
        <div className="mx-auto max-w-md flex gap-2">
          {role === "shipper" && (
            <Button
              size="lg"
              className="w-full"
              disabled={load.status !== "DRAFT" || busy}
              onClick={() =>
                run(async () => {
                  const key = await createDockKey(load.id);
                  return netoApi.dispatchLoad(load.id, key.paymentHash);
                })
              }
            >
              <Lock className="h-4 w-4" />
              Lock escrow ({formatCkb(load.shipperTotalCkb)})
            </Button>
          )}

          {role === "broker" && (
            <Button
              size="lg"
              variant="secondary"
              className="w-full"
              disabled={!inFlight || busy}
              onClick={() => run(() => netoApi.simulateBrokerAttack(load.id))}
            >
              <ShieldCheck className="h-4 w-4" />
              Test broker lock
            </Button>
          )}

          {role === "carrier" && (
            <Button size="lg" variant="secondary" className="w-full" disabled>
              <Truck className="h-4 w-4" />
              {load.status === "AT_DOCK"
                ? `Free time: 00:${String(load.freeTimeRemainingSec).padStart(2, "0")}`
                : load.status === "DETENTION"
                ? `Detention paid: +${formatCkb(load.detentionTotalCkb)}`
                : load.status === "LOCKED"
                ? "In escrow · dock starts the clock"
                : load.status === "SETTLED"
                ? "Paid"
                : load.status === "CANCELLED"
                ? "Cancelled"
                : "Waiting for shipper"}
            </Button>
          )}

          {role === "dock" && (
            <>
              {load.status === "LOCKED" ? (
                <Button
                  size="lg"
                  className="flex-1"
                  disabled={busy}
                  onClick={() => run(() => netoApi.arriveAtDock(load.id))}
                >
                  <Truck className="h-4 w-4" />
                  Truck at door
                </Button>
              ) : (
                <Button
                  size="lg"
                  variant="emerald"
                  className="flex-1"
                  disabled={!atDock || !dockKey || !carrierVerified || busy}
                  onClick={() =>
                    dockKey && run(() => netoApi.revealPod(load.id, dockKey.preimage))
                  }
                >
                  <KeyRound className="h-4 w-4" />
                  Sign POD &amp; release
                </Button>
              )}
              <Button
                size="lg"
                variant="dangerOutline"
                disabled={!inFlight || busy}
                aria-label="Reject cargo"
                onClick={() => run(() => netoApi.rejectLoad(load.id))}
              >
                <XCircle className="h-4 w-4" />
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
