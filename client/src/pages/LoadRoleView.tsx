import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  QrCode,
  ShieldAlert,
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

/** Deterministic crisp 21×21 QR-style pass matrix derived from Load ID + Payment Hash H */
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
        const inTopLeft = r < 8 && c < 8;
        const inTopRight = r < 8 && c >= size - 8;
        const inBottomLeft = r >= size - 8 && c < 8;
        if (inTopLeft || inTopRight || inBottomLeft) continue;
        h ^= (r * 31 + c * 17) & 0xff;
        h = Math.imul(h, 16777619);
        grid[r][c] = (h >>> 28) % 2 === 0;
      }
    }
    return grid;
  }, [seed]);

  return (
    <div className="flex items-center gap-4 rounded-[8px] border border-[#e6e6e6] bg-[#f8f8f8] p-3.5">
      <div className="shrink-0 rounded-[6px] border border-[#e6e6e6] bg-white p-2">
        <svg
          viewBox="0 0 21 21"
          className="h-24 w-24"
          shapeRendering="crispEdges"
          role="img"
          aria-label={`Dock scan pass for ${label}`}
        >
          <rect width="21" height="21" fill="#ffffff" />
          {cells.map((row, r) =>
            row.map((on, c) =>
              on ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#0a0a0a" /> : null
            )
          )}
        </svg>
      </div>
      <div className="min-w-0 space-y-1 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-[#0a0a0a]">
          <QrCode className="h-3.5 w-3.5 text-[#1d5fbf]" />
          {label}
        </div>
        <p className="text-[#525252] leading-snug">
          Present at receiving bay to bind trailer arrival timestamp or release POD preimage{" "}
          <code className="font-mono text-[#0a0a0a]">R</code>.
        </p>
        <div className="font-mono text-[11px] text-[#666666] truncate">{shortHash(seed, 14, 6)}</div>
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
      <div className="mx-auto max-w-xl px-4 py-12 text-sm text-[#666666]">Loading load…</div>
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
    <div className="mx-auto max-w-xl px-4 pt-6 pb-28 space-y-4">
      <div className="flex items-center justify-between">
        <Link
          to="/live"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525252] hover:text-[#0a0a0a]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to 4-Party Console
        </Link>
        <Badge variant="neutral">Load #{load.id}</Badge>
      </div>

      {/* Mobile-friendly 44px touch target role switcher */}
      <div
        role="tablist"
        aria-label="Party role"
        className="grid grid-cols-4 gap-1 rounded-[8px] border border-[#e6e6e6] bg-white p-1"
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
              "neto-press min-h-[40px] rounded-[6px] text-xs font-medium transition-colors cursor-pointer",
              role === tab.key
                ? "bg-[#141414] text-white"
                : "text-[#525252] hover:bg-[#eeeeee] hover:text-[#0a0a0a]"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {errMsg && (
        <div className="rounded-[8px] border border-[#f5c2c0] bg-[#ffedea] px-3.5 py-2.5 text-xs text-[#831c1e]">
          {errMsg}
        </div>
      )}

      <Card>
        <CardHeader className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs text-[#666666]">
              {role === "carrier"
                ? load.carrierName
                : role === "dock"
                ? load.dockName
                : role === "broker"
                ? load.brokerName
                : load.shipperName}
            </div>
            <h1 className="mt-0.5 text-lg font-semibold tracking-tight text-[#0a0a0a]">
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
              label={role === "carrier" ? "Driver Dock Check-In Pass" : "Consignee POD Scan Pass"}
            />
          )}

          {/* Live Detention Status Banner for Driver / Dock */}
          {load.status === "DETENTION" && (
            <div className="flex items-center justify-between rounded-[6px] border border-[#f6d58e] bg-[#fffbeb] px-3.5 py-2.5 text-xs text-[#92400e] tabular-nums">
              <span className="flex items-center gap-1.5 font-semibold">
                <Zap className="h-3.5 w-3.5" />
                Detention live ({load.detentionTicksCount} ticks)
              </span>
              <strong className="text-sm">+{formatCkb(load.detentionTotalCkb)}</strong>
            </div>
          )}

          {load.status === "SETTLED" && (
            <div className="flex items-center justify-between rounded-[6px] border border-[#b7efc5] bg-[#dcfae5] px-3.5 py-2.5 text-xs text-[#04250e] tabular-nums">
              <span className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-[#15803d]" />
                Cleared in {load.settleElapsedMs}ms
              </span>
              <Link to="/receipts" className="font-semibold underline underline-offset-2">
                Verify POD Cell →
              </Link>
            </div>
          )}

          <div className="divide-y divide-[#f0f0f0] rounded-[6px] border border-[#e6e6e6] bg-[#f8f8f8] px-3.5 text-xs tabular-nums">
            <div className="flex justify-between py-2.5">
              <span className="text-[#666666]">Carrier freight net</span>
              <strong className="text-[#0a0a0a]">
                {formatCkb(load.carrierNetCkb)} ({formatUsd(load.carrierNetCkb, load.usdPerCkb)})
              </strong>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[#666666]">Disclosed broker hop fee</span>
              <strong className="text-[#0a0a0a]">
                {formatCkb(load.brokerFeeCkb)} ({(load.brokerFeeBps / 100).toFixed(1)}%)
              </strong>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[#666666]">Detention settled (0% skim)</span>
              <strong className="text-[#92400e]">{formatCkb(load.detentionTotalCkb)}</strong>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[#666666]">POD Hash H</span>
              <span className="font-mono text-[#0a0a0a]">{shortHash(load.paymentHash, 10, 6)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Mobile-Native Sticky Thumb-Reach Bottom Action Bar */}
      <div
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[#e6e6e6] bg-white px-4 pt-3"
        style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
      >
        <div className="mx-auto max-w-xl flex gap-2">
          {role === "shipper" && (
            <Button
              size="lg"
              className="w-full"
              disabled={load.status !== "DRAFT" || busy}
              onClick={() => run(() => netoApi.dispatchLoad(load.id))}
            >
              <Lock className="h-4 w-4" />
              Dispatch &amp; Lock {formatCkb(load.shipperTotalCkb)}
            </Button>
          )}

          {role === "broker" && (
            <Button
              size="lg"
              variant="dangerOutline"
              className="w-full"
              disabled={!inFlight || busy}
              onClick={() => run(() => netoApi.simulateBrokerAttack(load.id))}
            >
              <ShieldAlert className="h-4 w-4" />
              Simulate Rogue Broker Claim
            </Button>
          )}

          {role === "carrier" && (
            <Button
              size="lg"
              variant="amber"
              className="w-full"
              disabled={load.status !== "LOCKED" || busy}
              onClick={() => run(() => netoApi.arriveAtDock(load.id))}
            >
              <Truck className="h-4 w-4" />
              {load.status === "AT_DOCK"
                ? `Free Time: 00:0${load.freeTimeRemainingSec}`
                : load.status === "DETENTION"
                ? "Detention Streaming Live"
                : "Arrived at Dock B-14"}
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
                Verify &amp; Reveal R
              </Button>
              <Button
                size="lg"
                variant="secondary"
                disabled={!inFlight || busy}
                aria-label="Reject damaged load"
                onClick={() => run(() => netoApi.rejectLoad(load.id))}
              >
                <XCircle className="h-4 w-4 text-[#b91c1c]" />
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
