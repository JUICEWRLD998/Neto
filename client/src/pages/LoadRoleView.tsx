import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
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
import { netoApi } from "@/lib/api";
import { cn, formatCkb, formatUsd, shortHash } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface LoadRoleViewProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

type RoleTab = "shipper" | "broker" | "carrier" | "dock";

function DockQrPass({ seed, label }: { seed: string; label: string }) {
  const cells = useMemo(() => {
    const size = 21;
    const grid: boolean[][] = Array.from({ length: size }, () =>
      Array.from({ length: size }, () => false)
    );
    const drawFinder = (r0: number, c0: number) => {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const inner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          grid[r0 + r][c0 + c] = border || inner;
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if ((r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8)) continue;
        h ^= (r * 31 + c * 17) & 0xff;
        h = Math.imul(h, 16777619);
        grid[r][c] = (h >>> 28) % 2 === 0;
      }
    }
    return grid;
  }, [seed]);

  return (
    <div className="flex items-center gap-4 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
      <div className="shrink-0 rounded-[6px] border border-[var(--border-subtle)] bg-white p-2">
        <svg
          viewBox="0 0 21 21"
          className="h-20 w-20"
          shapeRendering="crispEdges"
          role="img"
          aria-label={label}
        >
          <rect width="21" height="21" fill="#ffffff" />
          {cells.map((row, r) =>
            row.map((on, c) =>
              on ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#090A0D" /> : null
            )
          )}
        </svg>
      </div>
      <div className="min-w-0 space-y-1 text-[13px]">
        <div className="font-medium text-[var(--text-primary)]">{label}</div>
        <p className="text-[12px] text-[var(--text-secondary)]">
          Scan at receiving bay to record arrival or release payment.
        </p>
        <div className="font-mono text-[12px] text-[var(--text-muted)] truncate">
          <code>{shortHash(seed, 12, 6)}</code>
        </div>
      </div>
    </div>
  );
}

export function LoadRoleView({ snapshot, onSnapshot }: LoadRoleViewProps) {
  const { id } = useParams();
  const [role, setRole] = useState<RoleTab>("carrier");
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-md px-4 py-12 text-[14px] text-[var(--text-secondary)]">
        Loading…
      </div>
    );
  }

  const load = snapshot.loads.find((l) => l.id === id) ?? snapshot.loads[0];
  const inFlight = ["LOCKED", "AT_DOCK", "DETENTION"].includes(load.status);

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
                ? "bg-[var(--accent)] text-white"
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
          {(role === "carrier" || role === "dock") && (
            <DockQrPass
              seed={`${load.id}:${load.paymentHash ?? "draft"}:${role}`}
              label={role === "carrier" ? "Driver check-in pass" : "Dock POD scan pass"}
            />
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
                Cleared in {load.settleElapsedMs}ms
              </span>
              <Link to="/receipts" className="underline underline-offset-2">
                Receipt →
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
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/95 px-4 pt-3 backdrop-blur-md"
        style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
      >
        <div className="mx-auto max-w-md flex gap-2">
          {role === "shipper" && (
            <Button
              size="lg"
              className="w-full"
              disabled={load.status !== "DRAFT" || busy}
              onClick={() => run(() => netoApi.dispatchLoad(load.id))}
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
            <Button
              size="lg"
              className="w-full"
              disabled={load.status !== "LOCKED" || busy}
              onClick={() => run(() => netoApi.arriveAtDock(load.id))}
            >
              <Truck className="h-4 w-4" />
              {load.status === "AT_DOCK"
                ? `Free time: 00:${String(load.freeTimeRemainingSec).padStart(2, "0")}`
                : load.status === "DETENTION"
                ? "Detention streaming"
                : "Check in at dock"}
            </Button>
          )}

          {role === "dock" && (
            <>
              <Button
                size="lg"
                variant="emerald"
                className="flex-1"
                disabled={!inFlight || busy}
                onClick={() => run(() => netoApi.revealPod(load.id))}
              >
                <KeyRound className="h-4 w-4" />
                Sign POD &amp; release
              </Button>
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
