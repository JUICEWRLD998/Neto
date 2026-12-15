import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  Plus,
  ShieldCheck,
  Smartphone,
  Terminal,
  Truck,
  Warehouse,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChannelStrip } from "@/components/ChannelStrip";
import { FiberRouteVisualizer } from "@/components/FiberRouteVisualizer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { cn, formatCkb, formatUsd, shortHash } from "@/lib/utils";
import type { LoadRecord, LoadStatus, SystemSnapshot } from "@/types";

interface LiveConsoleProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

function statusBadge(status: LoadStatus) {
  switch (status) {
    case "DRAFT":
      return <Badge variant="neutral">Draft · Ready to dispatch</Badge>;
    case "LOCKED":
      return <Badge variant="held">In transit · 0% broker custody</Badge>;
    case "AT_DOCK":
      return <Badge variant="held">At dock · Free unloading window</Badge>;
    case "DETENTION":
      return <Badge variant="detention">Detention streaming live</Badge>;
    case "SETTLED":
      return <Badge variant="settled">Cleared atomically</Badge>;
    case "CANCELLED":
      return <Badge variant="rejected">Cargo rejected · Escrow unlocked</Badge>;
  }
}

export function LiveConsole({ snapshot, onSnapshot }: LiveConsoleProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [ownNodeOpen, setOwnNodeOpen] = useState(false);
  const [ownNodeHandoff, setOwnNodeHandoff] = useState<{
    paymentHash: string;
    preimage: string;
    cliCommand: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [sealNumber, setSealNumber] = useState("SL-88412");
  const [reeferTempF, setReeferTempF] = useState("-9.2°F (In Spec)");
  const [inspectorName, setInspectorName] = useState("D. Okafor · Bay B-14");

  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!ownNodeOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOwnNodeOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ownNodeOpen]);

  const copyValue = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
  };

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6 text-[14px] text-[#98A9CC]">
        Connecting to Neto optical settlement coordinator…
      </div>
    );
  }

  const requestedId = searchParams.get("load");
  const load: LoadRecord =
    snapshot.loads.find((l) => l.id === requestedId) ??
    snapshot.loads.find((l) => l.id === snapshot.activeLoadId) ??
    snapshot.loads[0];

  const runAction = async (key: string, fn: () => Promise<{ state: SystemSnapshot }>) => {
    setBusyAction(key);
    setActionError(null);
    try {
      const res = await fn();
      onSnapshot(res.state);
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const inFlight = ["LOCKED", "AT_DOCK", "DETENTION"].includes(load.status);
  const usdScale = load.usdPerCkb;
  const totalCarrierSettled =
    (load.status === "SETTLED" ? load.carrierNetCkb : 0) + load.detentionTotalCkb;

  const ownNodeCmd =
    ownNodeHandoff?.cliCommand ??
    (load.paymentHash && load.preimageRevealed
      ? `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash ${load.paymentHash} --preimage ${load.preimageRevealed}`
      : `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --api http://127.0.0.1:4000 --load ${load.id}`);

  const matchedReceipt = snapshot.receipts.find((r) => r.txHash === load.ckbReceiptTxHash);

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 space-y-5">
      {snapshot.engineMode !== "LIVE_FIBER_TESTNET" && (
        <div className="rounded-[10px] border border-[#FFB020]/40 bg-[#FFB020]/12 px-4 py-3 text-[13px] text-[#FFD173]">
          <strong>Offline Replay Mode:</strong> Local{" "}
          <code className="font-mono text-white">fnn v0.10.1</code> nodes are not connected to this
          API host. Start nodes via <code className="font-mono text-white">pnpm p0:setup</code> to
          execute live Pudge Testnet channel settlements.
        </div>
      )}

      {/* Top Shipment Command Header */}
      <div className="neto-glass relative overflow-hidden rounded-[14px] p-4 sm:p-5">
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E5FF] via-[#818CF8] to-[#00E599]" />
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to="/dispatch"
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#98A9CC] hover:text-[#67F0FF]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Shipments
              </Link>
              <span className="text-slate-600">/</span>
              <h1 className="font-display text-2xl font-bold tracking-[-0.025em] text-white">
                Load #{load.id}
              </h1>
              <span className="text-[15px] font-medium text-[#B8C7E6]">
                {load.origin} → {load.destination}
              </span>
              <span className="rounded-full border border-slate-400/20 bg-[#070C1B] px-2.5 py-0.5 text-[12px] text-[#B8C7E6]">
                {load.equipment}
              </span>
              {statusBadge(load.status)}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[#98A9CC] tabular-nums">
              <span>
                3-Hop Lock{" "}
                <strong className="font-semibold text-[#67F0FF]">
                  {formatCkb(load.shipperTotalCkb)} ({formatUsd(load.shipperTotalCkb, usdScale)})
                </strong>
              </span>
              <span className="text-slate-600">·</span>
              <span>
                Carrier Net{" "}
                <strong className="font-semibold text-white">
                  {formatCkb(load.carrierNetCkb)}
                </strong>
              </span>
              <span className="text-slate-600">·</span>
              <span>
                Disclosed Hop ({(load.brokerFeeBps / 100).toFixed(1)}%){" "}
                <strong className="font-semibold text-[#C7D2FE]">
                  {formatCkb(load.brokerFeeCkb)}
                </strong>
              </span>
              {load.paymentHash && (
                <>
                  <span className="text-slate-600">·</span>
                  <button
                    type="button"
                    title={`Copy payment hash ${load.paymentHash}`}
                    onClick={() => copyValue("hash", load.paymentHash!)}
                    className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[#B8C7E6] hover:text-[#67F0FF] cursor-pointer"
                  >
                    H={shortHash(load.paymentHash, 10, 6)}
                    {copiedId === "hash" ? (
                      <Check className="h-3.5 w-3.5 text-[#00E599]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-[#7F91B5]" />
                    )}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {snapshot.loads.length > 1 && (
              <select
                aria-label="Switch active shipment"
                value={load.id}
                onChange={(e) => setSearchParams({ load: e.target.value })}
                className="h-8 rounded-[8px] border border-slate-400/25 bg-[#070C1B] px-2.5 text-[12px] font-medium text-white focus:border-[#00E5FF] focus:outline-none"
              >
                {snapshot.loads.map((l) => (
                  <option key={l.id} value={l.id}>
                    #{l.id} · {l.origin} → {l.destination} ({l.status})
                  </option>
                ))}
              </select>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setOwnNodeHandoff(null);
                setOwnNodeOpen(true);
              }}
            >
              <Terminal className="h-3.5 w-3.5 text-[#00E5FF]" />
              Own fnn Node
            </Button>
            <Link to={`/loads/${load.id}`}>
              <Button variant="secondary" size="sm">
                <Smartphone className="h-3.5 w-3.5 text-[#C7D2FE]" />
                Driver / Dock Pass
              </Button>
            </Link>
            <Link to="/dispatch">
              <Button size="sm">
                <Plus className="h-3.5 w-3.5" />
                New Load
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {actionError && (
        <div className="rounded-[10px] border border-[#FF4D6D]/45 bg-[#FF4D6D]/14 px-4 py-3 text-[13px] text-[#FFB3C1]">
          {actionError}
        </div>
      )}

      {/* SIGNATURE CENTERPIECE: Live Animated Optical 3-Hop Fiber Clearing Diagram */}
      <FiberRouteVisualizer
        status={load.status}
        shipperTotalCkb={load.shipperTotalCkb}
        brokerFeeCkb={load.brokerFeeCkb}
        brokerFeeBps={load.brokerFeeBps}
        carrierNetCkb={load.carrierNetCkb}
        detentionTotalCkb={load.detentionTotalCkb}
        detentionTicksCount={load.detentionTicksCount}
        brokerAttackAttempts={load.brokerAttackAttempts}
        settleElapsedMs={load.settleElapsedMs}
      />

      {/* Live 3-Channel Fiber Liquidity Strip */}
      <ChannelStrip channels={snapshot.channels} loadStatus={load.status} />

      {/* 4-Party Synchronized Operations Columns (items-start prevents vertical panel voids) */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 items-start">
        {/* 1. SHIPPER */}
        <Card className="relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E5FF] to-[#38BDF8]" />
          <CardHeader className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-[#67F0FF]">Shipper · Hop 0</div>
              <div className="truncate font-display text-[15px] font-semibold text-white">
                {load.shipperName}
              </div>
            </div>
            <Badge variant={inFlight ? "held" : "neutral"}>Origin</Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="divide-y divide-slate-400/12 rounded-[10px] border border-slate-400/15 bg-[#070C1B] px-3.5 text-[13px] tabular-nums">
              <div className="flex justify-between py-2.5">
                <span className="text-[#98A9CC]">Carrier freight net</span>
                <span className="font-semibold text-white">{formatCkb(load.carrierNetCkb)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#98A9CC]">
                  Broker hop ({(load.brokerFeeBps / 100).toFixed(1)}%)
                </span>
                <span className="font-semibold text-[#C7D2FE]">{formatCkb(load.brokerFeeCkb)}</span>
              </div>
              <div className="flex justify-between py-2.5 font-semibold">
                <span className="text-white">Total escrow lock</span>
                <span className="text-[#67F0FF]">{formatCkb(load.shipperTotalCkb)}</span>
              </div>
            </div>

            <div className="space-y-2 text-[13px] tabular-nums">
              <div className="flex justify-between">
                <span className="text-[#98A9CC]">Bill of lading</span>
                <span className="font-mono text-[12px] text-white">{load.reference}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#98A9CC]">USD display equiv.</span>
                <span className="font-medium text-white">
                  {formatUsd(load.shipperTotalCkb, usdScale)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#98A9CC]">Direct detention paid</span>
                <span className="font-medium text-[#FFD173]">
                  {formatCkb(load.detentionTotalCkb)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#98A9CC]">POD preimage R</span>
                <span
                  title={load.preimageRevealed ?? "Awaiting dock reveal"}
                  className="font-mono text-[12px] text-[#00E599]"
                >
                  {load.preimageRevealed ? shortHash(load.preimageRevealed, 8, 6) : "—"}
                </span>
              </div>
            </div>

            {load.status === "CANCELLED" && (
              <div className="rounded-[8px] border border-[#00E599]/35 bg-[#00E599]/12 px-3 py-2.5 text-[13px] text-[#6BFFC8]">
                Unlocked {formatCkb(load.shipperTotalCkb)} in{" "}
                <strong>{load.cancelElapsedMs}ms</strong> via{" "}
                <code className="font-mono">cancel_invoice</code>.
              </div>
            )}

            <Button
              className="w-full"
              disabled={load.status !== "DRAFT" || busyAction !== null}
              onClick={() => runAction("dispatch", () => netoApi.dispatchLoad(load.id))}
            >
              <Lock className="h-4 w-4" />
              {busyAction === "dispatch"
                ? "Locking 3-Hop Escrow…"
                : load.status === "DRAFT"
                ? "Dispatch & Lock 3-Hop Escrow"
                : "Escrow Dispatched"}
            </Button>
          </CardContent>
        </Card>

        {/* 2. BROKER DESK */}
        <Card
          key={`broker-card-${load.brokerAttackAttempts}`}
          className={cn(
            "relative overflow-hidden",
            load.brokerAttackAttempts > 0 && "animate-neto-shake border-[#FF4D6D]/50 neto-glow-crimson"
          )}
        >
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#6366F1] to-[#A855F7]" />
          <CardHeader className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-[#C7D2FE]">Broker Desk · Hop 1</div>
              <div className="truncate font-display text-[15px] font-semibold text-white">
                {load.brokerName}
              </div>
            </div>
            <Badge variant={load.status === "SETTLED" ? "settled" : "dark"}>0% Custody</Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="divide-y divide-slate-400/12 rounded-[10px] border border-slate-400/15 bg-[#070C1B] px-3.5 text-[13px] tabular-nums">
              <div className="flex justify-between py-2.5">
                <span className="text-[#98A9CC]">Channel hop rate</span>
                <span className="font-mono text-[12px] font-semibold text-[#C7D2FE]">
                  {(load.brokerFeeBps * 100).toLocaleString()} ppm (
                  {(load.brokerFeeBps / 100).toFixed(1)}%)
                </span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#98A9CC]">Custody of carrier funds</span>
                <span className="font-semibold text-[#00E599]">0.00 CKB</span>
              </div>
              <div className="flex justify-between py-2.5 font-semibold">
                <span className="text-white">Commission earned</span>
                <span
                  className={cn(
                    load.status === "SETTLED" ? "text-[#00E599]" : "text-[#98A9CC]"
                  )}
                >
                  {load.status === "SETTLED"
                    ? `+${formatCkb(load.brokerFeeCkb)}`
                    : `Pending (${formatCkb(load.brokerFeeCkb)})`}
                </span>
              </div>
            </div>

            <div className="flex justify-between text-[13px] tabular-nums">
              <span className="text-[#98A9CC]">Detention skim</span>
              <span className="font-semibold text-white">0.00 CKB (bypassed)</span>
            </div>

            <AnimatePresence mode="wait">
              {load.lastAttackError ? (
                <motion.div
                  key={load.brokerAttackAttempts}
                  initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.97)" }}
                  animate={{ opacity: 1, transform: "scale(1)" }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                  className="rounded-[10px] border border-[#FF4D6D]/45 bg-[#1B0812] p-3 text-[13px] text-[#FFB3C1] space-y-1.5"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[#FF8097]">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    Non-Custody Proven ({load.brokerAttackAttempts}× RPC Rejected)
                  </div>
                  <p className="text-[12px] leading-snug text-[#FFD6DE]">
                    Live <code className="font-mono text-white">fnn</code> rejected early broker
                    claim without dock preimage <code className="font-mono text-white">R</code>.
                  </p>
                  <div className="font-mono text-[12px] text-[#FF94A8] break-all">
                    {load.lastAttackError}
                  </div>
                </motion.div>
              ) : (
                <div className="rounded-[10px] border border-slate-400/15 bg-[#070C1B] px-3.5 py-3 text-[13px] text-[#98A9CC]">
                  Verifies live against <code className="font-mono text-[#C7D2FE]">neto-broker</code>{" "}
                  RPC that intermediate hops cannot claim in-flight shipper TLCs.
                </div>
              )}
            </AnimatePresence>

            <Button
              variant="dangerOutline"
              className="w-full"
              disabled={!inFlight || busyAction !== null}
              onClick={() => runAction("attack", () => netoApi.simulateBrokerAttack(load.id))}
            >
              <ShieldCheck className="h-4 w-4" />
              {busyAction === "attack" ? "Auditing Broker RPC…" : "Audit Non-Custody Lock"}
            </Button>
          </CardContent>
        </Card>

        {/* 3. CARRIER */}
        <Card
          className={cn(
            "relative overflow-hidden",
            load.status === "DETENTION" && "border-[#FFB020]/50 neto-glow-amber"
          )}
        >
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#FFB020] to-[#F97316]" />
          <CardHeader className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-[#FFD173]">Carrier · Hauler</div>
              <div className="truncate font-display text-[15px] font-semibold text-white">
                {load.carrierName}
              </div>
            </div>
            <Badge
              variant={
                load.status === "DETENTION"
                  ? "detention"
                  : load.status === "SETTLED"
                  ? "settled"
                  : "neutral"
              }
            >
              {load.status === "DETENTION"
                ? "Meter Live"
                : load.status === "SETTLED"
                ? "Paid"
                : "Ready"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <div
              className={cn(
                "rounded-[10px] border p-3.5 transition-colors",
                load.status === "DETENTION"
                  ? "border-[#FFB020]/50 bg-[#FFB020]/10"
                  : "border-slate-400/15 bg-[#070C1B]"
              )}
            >
              <div className="flex items-center justify-between text-[13px]">
                <span className="flex items-center gap-1.5 font-semibold text-white">
                  {load.status === "DETENTION" ? (
                    <Zap className="h-4 w-4 text-[#FFB020]" />
                  ) : (
                    <Clock className="h-4 w-4 text-[#98A9CC]" />
                  )}
                  Dock Detention Meter
                </span>
                <span className="font-mono text-[12px] font-semibold tabular-nums text-[#FFD173]">
                  {load.status === "AT_DOCK"
                    ? `Free 00:${String(load.freeTimeRemainingSec).padStart(2, "0")}`
                    : `${load.detentionTicksCount} ticks`}
                </span>
              </div>

              <div className="mt-2.5 flex items-baseline justify-between tabular-nums">
                <div>
                  <div className="font-display text-2xl font-bold tracking-tight text-[#FFD173]">
                    +{formatCkb(load.detentionTotalCkb)}
                  </div>
                  <div className="text-[12px] text-[#98A9CC]">
                    {formatUsd(load.detentionTotalCkb, usdScale)} · 0% broker skim
                  </div>
                </div>
                <div className="text-right text-[12px] text-[#98A9CC]">
                  <div>Freight hold</div>
                  <div className="font-semibold text-white">
                    {load.status === "SETTLED"
                      ? `+${formatCkb(load.carrierNetCkb)}`
                      : inFlight
                      ? `${formatCkb(load.carrierNetCkb)} held`
                      : "—"}
                  </div>
                </div>
              </div>

              {load.ticks.length > 0 && (
                <div className="mt-3 max-h-28 overflow-y-auto space-y-1.5 border-t border-slate-400/15 pt-2.5">
                  {load.ticks
                    .slice(-3)
                    .reverse()
                    .map((t) => (
                      <div
                        key={t.id}
                        title={`keysend ${t.paymentHash}`}
                        className="flex items-center justify-between font-mono text-[12px] text-[#FFD173] tabular-nums"
                      >
                        <span>
                          #{t.tickNumber} +{t.amountCkb} CKB
                        </span>
                        <span className="text-[#98A9CC]">
                          {shortHash(t.paymentHash, 6, 4)} · {t.elapsedMs}ms
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>

            <div className="space-y-2 text-[13px] tabular-nums">
              <div className="flex justify-between">
                <span className="text-[#98A9CC]">Free unloading window</span>
                <span className="font-medium text-white">{load.freeTimeTotalSec}s</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#98A9CC]">Detention stream rate</span>
                <span className="font-medium text-white">
                  {load.detentionRateCkbPerTick} CKB / tick
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-400/15 pt-2">
                <span className="text-[#98A9CC]">Total settled to carrier</span>
                <strong
                  className={cn(
                    "font-bold",
                    totalCarrierSettled > 0 ? "text-[#00E599]" : "text-white"
                  )}
                >
                  {formatCkb(totalCarrierSettled)}
                </strong>
              </div>
            </div>

            <Button
              variant={load.status === "LOCKED" ? "amber" : "secondary"}
              className="w-full"
              disabled={load.status !== "LOCKED" || busyAction !== null}
              onClick={() => runAction("arrive", () => netoApi.arriveAtDock(load.id))}
            >
              <Truck className="h-4 w-4" />
              {load.status === "LOCKED"
                ? "Check In at Receiving Bay"
                : load.status === "AT_DOCK"
                ? `Free Window: ${load.freeTimeRemainingSec}s…`
                : load.status === "DETENTION"
                ? "Detention Streaming Live"
                : "Dock Check-In"}
            </Button>
          </CardContent>
        </Card>

        {/* 4. RECEIVING DOCK GATE */}
        <Card
          className={cn(
            "relative overflow-hidden",
            load.status === "SETTLED" && "border-[#00E599]/50 neto-glow-emerald"
          )}
        >
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E599] to-[#10B981]" />
          <CardHeader className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-[#6BFFC8]">Receiving Dock Gate</div>
              <div className="truncate font-display text-[15px] font-semibold text-white">
                {load.dockName}
              </div>
            </div>
            <Badge variant={load.preimageRevealed ? "settled" : "neutral"}>
              {load.preimageRevealed ? "R Released" : "Vault Sealed"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-[10px] border border-slate-400/15 bg-[#070C1B] p-3 space-y-2 text-[13px]">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Warehouse className="h-4 w-4 text-[#00E599]" />
                Consignee Key Vault
              </div>
              <div className="space-y-1.5 font-mono text-[12px]">
                <div className="flex justify-between gap-2">
                  <span className="text-[#98A9CC]">Hash H:</span>
                  <span title={load.paymentHash ?? ""} className="text-[#E6EEFF]">
                    {shortHash(load.paymentHash, 8, 6)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#98A9CC]">Secret R:</span>
                  <span
                    title={load.preimageRevealed ?? "Sealed strictly on Receiving Dock"}
                    className={
                      load.preimageRevealed ? "text-[#00E599] font-semibold" : "text-[#98A9CC]"
                    }
                  >
                    {load.preimageRevealed
                      ? shortHash(load.preimageRevealed, 8, 6)
                      : load.status === "DRAFT"
                      ? "—"
                      : "SEALED (Dock only)"}
                  </span>
                </div>
              </div>
            </div>

            {inFlight && (
              <div className="space-y-2.5 text-[13px]">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[12px] font-medium text-[#98A9CC]">Trailer Seal #</span>
                    <input
                      value={sealNumber}
                      onChange={(e) => setSealNumber(e.target.value)}
                      className="w-full rounded-[8px] border border-slate-400/25 bg-[#070C1B] px-2.5 py-1.5 font-mono text-[13px] text-white focus:border-[#00E599] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] font-medium text-[#98A9CC]">Temp / Spec</span>
                    <input
                      value={reeferTempF}
                      onChange={(e) => setReeferTempF(e.target.value)}
                      className="w-full rounded-[8px] border border-slate-400/25 bg-[#070C1B] px-2.5 py-1.5 text-[13px] text-white focus:border-[#00E599] focus:outline-none"
                    />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-[#98A9CC]">Dock Inspector</span>
                  <input
                    value={inspectorName}
                    onChange={(e) => setInspectorName(e.target.value)}
                    className="w-full rounded-[8px] border border-slate-400/25 bg-[#070C1B] px-2.5 py-1.5 text-[13px] text-white focus:border-[#00E599] focus:outline-none"
                  />
                </label>
              </div>
            )}

            {!inFlight && load.status !== "SETTLED" && (
              <div className="space-y-2 text-[13px] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#98A9CC]">Seal verification</span>
                  <span className="font-medium text-white">Required before R</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#98A9CC]">FMCSA 371.3 cell</span>
                  <span className="font-medium text-[#6BFFC8]">Auto-mint on POD</span>
                </div>
              </div>
            )}

            {load.status === "SETTLED" && (
              <motion.div
                initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.97)" }}
                animate={{ opacity: 1, transform: "scale(1)" }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                className="rounded-[10px] border border-[#00E599]/45 bg-[#00E599]/12 p-3.5 space-y-2 text-[13px] text-[#E6FFF5]"
              >
                <div className="flex items-center justify-between gap-1.5 font-semibold">
                  <span className="flex items-center gap-1.5 text-[#00E599]">
                    <CheckCircle2 className="h-4 w-4" />
                    Cleared in {load.settleElapsedMs}ms
                  </span>
                  {matchedReceipt?.txStatus && (
                    <span className="rounded-full border border-[#00E599]/40 bg-[#050814]/80 px-2 py-0.5 font-mono text-[12px] uppercase text-[#6BFFC8]">
                      {matchedReceipt.txStatus}
                    </span>
                  )}
                </div>
                {load.inspection && (
                  <div className="font-mono text-[12px] text-[#B8F7DF]">
                    Seal {load.inspection.sealNumber} · {load.inspection.reeferTempF}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link
                    to="/receipts"
                    className="font-semibold text-[#00E5FF] underline underline-offset-4"
                  >
                    Verify FMCSA Cell
                  </Link>
                  {load.ckbExplorerUrl && (
                    <a
                      href={load.ckbExplorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-[12px] text-[#6BFFC8] hover:underline"
                    >
                      Pudge Explorer
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </motion.div>
            )}

            <div className="space-y-2">
              <Button
                variant="emerald"
                className="w-full"
                disabled={!inFlight || busyAction !== null}
                onClick={() =>
                  runAction("reveal", () =>
                    netoApi.revealPod(load.id, { sealNumber, reeferTempF, inspectorName })
                  )
                }
              >
                <KeyRound className="h-4 w-4" />
                {busyAction === "reveal"
                  ? "Settling + Minting CKB Cell…"
                  : "Sign POD & Release Secret R"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="w-full text-[#B8C7E6]"
                disabled={!inFlight || busyAction !== null}
                onClick={() =>
                  runAction("reject", () =>
                    netoApi.rejectLoad(load.id, {
                      reason: `Seal ${sealNumber} / cargo rejected at dock`,
                      inspectorName,
                    })
                  )
                }
              >
                <XCircle className="h-3.5 w-3.5 text-[#FF4D6D]" />
                Reject Damaged Cargo (cancel_invoice)
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Live Settlement & Protocol Audit Ledger */}
      <Card>
        <CardHeader className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-white">
            Settlement &amp; Protocol Event Ledger
          </h2>
          <span className="font-mono text-[12px] text-[#98A9CC] tabular-nums">
            {load.events.length} events · live SSE
          </span>
        </CardHeader>
        <CardContent>
          {load.events.length === 0 ? (
            <div className="py-6 text-center text-[14px] text-[#98A9CC]">
              Click <strong className="text-white">Dispatch &amp; Lock 3-Hop Escrow</strong> on the
              Shipper panel to lock funds across live Fiber channels.
            </div>
          ) : (
            <div className="divide-y divide-slate-400/12">
              {[...load.events].reverse().map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 shrink-0">
                      {ev.kind === "attack_blocked" ? (
                        <AlertTriangle className="h-4 w-4 text-[#FF4D6D]" />
                      ) : ev.kind === "settled" || ev.kind === "receipt" ? (
                        <CheckCircle2 className="h-4 w-4 text-[#00E599]" />
                      ) : ev.kind === "detention" ? (
                        <Zap className="h-4 w-4 text-[#FFB020]" />
                      ) : (
                        <Lock className="h-4 w-4 text-[#00E5FF]" />
                      )}
                    </span>
                    <div>
                      <div className="text-[14px] font-semibold text-white">
                        <span className="mr-2 rounded-full border border-slate-400/20 bg-[#070C1B] px-2 py-0.5 text-[12px] font-medium capitalize text-[#B8C7E6]">
                          {ev.actor}
                        </span>
                        {ev.title}
                      </div>
                      <p className="mt-0.5 text-[13px] text-[#98A9CC]">{ev.detail}</p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[12px] text-[#7F91B5] tabular-nums">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Non-Custodial Own-Node Carrier Settlement Modal */}
      <AnimatePresence>
        {ownNodeOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#02050F]/80 p-4 backdrop-blur-md"
            onClick={(e) => {
              if (e.target === e.currentTarget) setOwnNodeOpen(false);
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="own-node-title"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.96)" }}
              animate={{ opacity: 1, transform: "scale(1)" }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.96)" }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              className="neto-glass neto-glow-cyan w-full max-w-xl overflow-hidden rounded-[14px]"
            >
              <div className="h-[2px] w-full bg-gradient-to-r from-[#00E5FF] via-[#818CF8] to-[#00E599]" />
              <div className="flex items-center justify-between border-b border-slate-400/15 px-5 py-4">
                <div className="flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-[#00E5FF]" />
                  <h2 id="own-node-title" className="font-display text-base font-bold text-white">
                    Non-Custodial Carrier Settlement (Own fnn v0.10.1 Node)
                  </h2>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setOwnNodeOpen(false)}
                  className="rounded-[8px] p-1.5 text-[#98A9CC] hover:bg-slate-400/15 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-4 p-5 text-[13px] text-[#B8C7E6]">
                <p className="leading-relaxed">
                  Carriers running their own self-custodial{" "}
                  <code className="font-mono text-[#67F0FF]">fnn</code> node never share private
                  keys with Neto. Release preimage <code className="font-mono text-[#00E599]">R</code>{" "}
                  from the Receiving Dock and execute{" "}
                  <code className="font-mono text-white">settle_invoice(H, R)</code> directly on
                  your local node:
                </p>

                <pre className="rounded-[10px] border border-[#00E5FF]/30 bg-[#040814] p-4 font-mono text-[12px] text-[#67F0FF] overflow-x-auto">
                  {ownNodeCmd}
                </pre>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => copyValue("cli", ownNodeCmd)}
                    >
                      {copiedId === "cli" ? (
                        <Check className="h-3.5 w-3.5 text-[#00E599]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "cli" ? "Copied" : "Copy CLI Command"}
                    </Button>

                    {inFlight && (
                      <Button
                        size="sm"
                        variant="emerald"
                        disabled={busyAction !== null}
                        onClick={async () => {
                          setBusyAction("release-key");
                          try {
                            const res = await netoApi.releaseKeyOnly(load.id);
                            setOwnNodeHandoff(res.handoff);
                            onSnapshot(res.state);
                          } catch (err) {
                            setActionError((err as Error).message);
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Release Secret R (No Hosted Settle)
                      </Button>
                    )}
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setOwnNodeOpen(false)}>
                    Close
                  </Button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
