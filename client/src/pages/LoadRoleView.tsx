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
    <div className="flex items-center gap-4 rounded-[12px] border border-[#00E5FF]/30 bg-[#070C1B] p-4">
      <div className="shrink-0 rounded-[8px] bg-white p-2 shadow-[0_0_20px_-4px_rgba(0,229,255,0.4)]">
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
              on ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#050814" /> : null
            )
          )}
        </svg>
      </div>
      <div className="min-w-0 space-y-1.5 text-[13px]">
        <div className="flex items-center gap-1.5 font-display font-semibold text-white">
          <QrCode className="h-4 w-4 text-[#00E5FF]" />
          {label}
        </div>
        <p className="text-[#98A9CC] leading-snug">
          Present at receiving bay to bind trailer arrival timestamp or release POD preimage{" "}
          <code className="font-mono text-[#00E599]">R</code>.
        </p>
        <div className="font-mono text-[12px] text-[#67F0FF] truncate">
          {shortHash(seed, 14, 6)}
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
      <div className="mx-auto max-w-xl px-4 py-12 text-[14px] text-[#98A9CC]">Loading pass…</div>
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
          to={`/live?load=${load.id}`}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#98A9CC] hover:text-[#67F0FF]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Settlement Room
        </Link>
        <Badge variant="held">Load #{load.id}</Badge>
      </div>

      {/* Mobile-friendly 44px touch target role switcher */}
      <div
        role="tablist"
        aria-label="Party role"
        className="neto-glass grid grid-cols-4 gap-1 rounded-[10px] p-1"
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
              "neto-press min-h-[42px] rounded-[8px] text-[13px] font-semibold transition-colors cursor-pointer",
              role === tab.key
                ? "bg-gradient-to-r from-[#00E5FF] to-[#38BDF8] text-[#04101F]"
                : "text-[#98A9CC] hover:bg-slate-400/10 hover:text-white"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {errMsg && (
        <div className="rounded-[10px] border border-[#FF4D6D]/45 bg-[#FF4D6D]/14 px-3.5 py-2.5 text-[13px] text-[#FFB3C1]">
          {errMsg}
        </div>
      )}

      <Card className="relative overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E5FF] via-[#818CF8] to-[#00E599]" />
        <CardHeader className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[13px] text-[#98A9CC]">
              {role === "carrier"
                ? load.carrierName
                : role === "dock"
                ? load.dockName
                : role === "broker"
                ? load.brokerName
                : load.shipperName}
            </div>
            <h1 className="mt-0.5 font-display text-xl font-bold tracking-tight text-white">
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

          {load.status === "DETENTION" && (
            <div className="flex items-center justify-between rounded-[10px] border border-[#FFB020]/45 bg-[#FFB020]/14 px-3.5 py-3 text-[13px] text-[#FFD173] tabular-nums">
              <span className="flex items-center gap-1.5 font-semibold">
                <Zap className="h-4 w-4" />
                Detention live ({load.detentionTicksCount} ticks)
              </span>
              <strong className="font-display text-base">+{formatCkb(load.detentionTotalCkb)}</strong>
            </div>
          )}

          {load.status === "SETTLED" && (
            <div className="flex items-center justify-between rounded-[10px] border border-[#00E599]/45 bg-[#00E599]/14 px-3.5 py-3 text-[13px] text-[#6BFFC8] tabular-nums">
              <span className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-[#00E599]" />
                Cleared in {load.settleElapsedMs}ms
              </span>
              <Link to="/receipts" className="font-semibold text-[#00E5FF] underline underline-offset-2">
                Verify POD Cell →
              </Link>
            </div>
          )}

          <div className="divide-y divide-slate-400/12 rounded-[10px] border border-slate-400/15 bg-[#070C1B] px-3.5 text-[13px] tabular-nums">
            <div className="flex justify-between py-2.5">
              <span className="text-[#98A9CC]">Carrier freight net</span>
              <strong className="text-white">
                {formatCkb(load.carrierNetCkb)} ({formatUsd(load.carrierNetCkb, load.usdPerCkb)})
              </strong>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[#98A9CC]">Disclosed broker hop fee</span>
              <strong className="text-[#C7D2FE]">
                {formatCkb(load.brokerFeeCkb)} ({(load.brokerFeeBps / 100).toFixed(1)}%)
              </strong>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[#98A9CC]">Detention settled (0% skim)</span>
              <strong className="text-[#FFD173]">{formatCkb(load.detentionTotalCkb)}</strong>
            </div>
            <div className="flex justify-between py-2.5">
              <span className="text-[#98A9CC]">POD Hash H</span>
              <span className="font-mono text-[#67F0FF]">{shortHash(load.paymentHash, 10, 6)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Mobile-Native Sticky Thumb-Reach Bottom Action Bar */}
      <div
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-400/18 bg-[#050814]/92 px-4 pt-3 backdrop-blur-xl"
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
              Audit Non-Custody Lock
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
                : "Check In at Dock"}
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
                Sign POD &amp; Release R
              </Button>
              <Button
                size="lg"
                variant="dangerOutline"
                disabled={!inFlight || busy}
                aria-label="Reject damaged load"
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
