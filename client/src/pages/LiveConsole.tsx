import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Truck,
  Warehouse,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { ChannelStrip } from "@/components/ChannelStrip";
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

function statusBadge(status: LoadStatus) {
  switch (status) {
    case "DRAFT":
      return <Badge variant="neutral">DRAFT · READY TO DISPATCH</Badge>;
    case "LOCKED":
      return <Badge variant="held">HELD IN TRANSIT · 0% BROKER CUSTODY</Badge>;
    case "AT_DOCK":
      return <Badge variant="held">AT DOCK · FREE TIME COUNTDOWN</Badge>;
    case "DETENTION":
      return <Badge variant="detention">LIVE DETENTION STREAMING</Badge>;
    case "SETTLED":
      return <Badge variant="settled">SETTLED ATOMICALLY</Badge>;
    case "CANCELLED":
      return <Badge variant="rejected">CANCELLED · SHIPPER UNLOCKED</Badge>;
  }
}

export function LiveConsole({ snapshot, onSnapshot }: LiveConsoleProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [ownNodeOpen, setOwnNodeOpen] = useState(false);
  const [ownNodeHandoff, setOwnNodeHandoff] = useState<{
    paymentHash: string;
    preimage: string;
    cliCommand: string;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 py-12 sm:px-6 text-sm text-zinc-500">
        Connecting to Neto settlement coordinator…
      </div>
    );
  }

  const load: LoadRecord =
    snapshot.loads.find((l) => l.id === snapshot.activeLoadId) ?? snapshot.loads[0];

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

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 space-y-5">
      {/* Top Load Header */}
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-semibold tracking-tight text-zinc-950">
              Load #{load.id}
            </h1>
            <span className="text-sm text-zinc-500">
              {load.origin} → {load.destination}
            </span>
            <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600">
              {load.equipment}
            </span>
            {statusBadge(load.status)}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500 tabular-nums">
            <span>
              Total Lock:{" "}
              <strong className="text-zinc-900">
                {formatCkb(load.shipperTotalCkb)} ({formatUsd(load.shipperTotalCkb, usdScale)})
              </strong>
            </span>
            <span>
              Carrier Net:{" "}
              <strong className="text-zinc-900">
                {formatCkb(load.carrierNetCkb)} ({formatUsd(load.carrierNetCkb, usdScale)})
              </strong>
            </span>
            <span>
              Disclosed Broker Fee ({(load.brokerFeeBps / 100).toFixed(1)}%):{" "}
              <strong className="text-zinc-900">
                {formatCkb(load.brokerFeeCkb)} ({formatUsd(load.brokerFeeCkb, usdScale)})
              </strong>
            </span>
            {load.paymentHash && (
              <span className="font-mono text-[11px] text-zinc-500">
                H={shortHash(load.paymentHash, 10, 6)}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setOwnNodeHandoff(null);
              setOwnNodeOpen(true);
            }}
          >
            <Terminal className="h-3.5 w-3.5" />
            Settle with Own fnn Node
          </Button>
          <Link to={`/loads/${load.id}`}>
            <Button variant="secondary" size="sm">
              Single-Role Mobile Views
            </Button>
          </Link>
          <Button
            variant="secondary"
            size="sm"
            disabled={busyAction !== null}
            onClick={() => runAction("reset", () => netoApi.resetLoad(load.id))}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Load
          </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          {actionError}
        </div>
      )}

      {snapshot.engineMode !== "LIVE_FIBER_TESTNET" && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-center justify-between gap-2">
          <span>
            <strong>Sandbox Replay Mode:</strong> Live local <code className="font-mono">fnn v0.10.1</code>{" "}
            nodes are not connected to this API process. Channel links point to real verified P0 Pudge Testnet transactions.
          </span>
        </div>
      )}

      {/* Live Node Pubkeys Strip */}
      <div className="grid grid-cols-1 gap-2 rounded-lg border border-zinc-200/80 bg-zinc-100/60 px-3.5 py-2 text-[11px] sm:grid-cols-3">
        {snapshot.nodes.map((n) => (
          <div key={n.role} className="flex items-center justify-between gap-2 font-mono">
            <span className="font-sans font-medium text-zinc-700 capitalize">
              {n.role} ({n.nodeName} v{n.version})
            </span>
            <span className="text-zinc-500">{shortHash(n.pubkey, 8, 6)}</span>
          </div>
        ))}
      </div>

      {/* 3-Channel Live Fiber Strip */}
      <ChannelStrip channels={snapshot.channels} />

      {/* 4-Party Synchronized Operations Columns */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {/* 1. SHIPPER */}
        <Card className="flex flex-col">
          <CardHeader className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                1 · Shipper
              </div>
              <div className="text-sm font-semibold text-zinc-950">{load.shipperName}</div>
            </div>
            <Badge variant="neutral">Hop 0</Badge>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="rounded-lg border border-zinc-100 bg-zinc-50 p-3 space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-zinc-500">Carrier freight rate</span>
                  <span className="font-medium text-zinc-900">
                    {formatCkb(load.carrierNetCkb)} ({formatUsd(load.carrierNetCkb, usdScale)})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">
                    Broker hop fee ({(load.brokerFeeBps / 100).toFixed(1)}%)
                  </span>
                  <span className="font-medium text-zinc-900">
                    {formatCkb(load.brokerFeeCkb)} ({formatUsd(load.brokerFeeCkb, usdScale)})
                  </span>
                </div>
                <div className="border-t border-zinc-200 pt-1.5 flex justify-between font-semibold">
                  <span className="text-zinc-700">3-Hop Escrow Lock</span>
                  <span className="text-zinc-950">
                    {formatCkb(load.shipperTotalCkb)} ({formatUsd(load.shipperTotalCkb, usdScale)})
                  </span>
                </div>
              </div>

              <div className="text-xs text-zinc-600 space-y-1">
                <div className="flex justify-between">
                  <span className="text-zinc-500">Detention paid (0% skim)</span>
                  <span className="font-mono font-medium text-zinc-900 tabular-nums">
                    {formatCkb(load.detentionTotalCkb)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">Cryptographic POD Proof R</span>
                  <span className="font-mono text-[11px] text-zinc-800">
                    {load.preimageRevealed ? shortHash(load.preimageRevealed, 10, 6) : "Awaiting dock"}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Button
                className="w-full"
                disabled={load.status !== "DRAFT" || busyAction !== null}
                onClick={() => runAction("dispatch", () => netoApi.dispatchLoad(load.id))}
              >
                <Lock className="h-3.5 w-3.5" />
                {load.status === "DRAFT"
                  ? "Dispatch & Lock 3-Hop Escrow"
                  : "Escrow Dispatched"}
              </Button>
              {load.status === "CANCELLED" && (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  Unlocked {formatCkb(load.shipperTotalCkb)} in{" "}
                  <strong>{load.cancelElapsedMs}ms</strong> via <code className="font-mono">cancel_invoice</code>.
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* 2. BROKER */}
        <Card className="flex flex-col">
          <CardHeader className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                2 · Broker (Intermediary)
              </div>
              <div className="text-sm font-semibold text-zinc-950">{load.brokerName}</div>
            </div>
            <Badge variant={load.status === "SETTLED" ? "settled" : "dark"}>
              0% Custody
            </Badge>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="rounded-lg border border-zinc-100 bg-zinc-50 p-3 space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-zinc-500">Channel routing fee</span>
                  <span className="font-mono font-medium text-zinc-900">
                    80,000 ppm (8.0%)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">Custody of Carrier funds</span>
                  <span className="font-semibold text-emerald-700">0.00 CKB</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">Detention skim</span>
                  <span className="font-semibold text-zinc-900">0.00 CKB (bypassed)</span>
                </div>
                <div className="border-t border-zinc-200 pt-1.5 flex justify-between font-semibold">
                  <span className="text-zinc-700">Earned Commission</span>
                  <span
                    className={cn(
                      load.status === "SETTLED" ? "text-emerald-700" : "text-zinc-400"
                    )}
                  >
                    {load.status === "SETTLED"
                      ? `+${formatCkb(load.brokerFeeCkb)} (${formatUsd(load.brokerFeeCkb, usdScale)})`
                      : `Pending POD (${formatCkb(load.brokerFeeCkb)})`}
                  </span>
                </div>
              </div>

              <AnimatePresence>
                {load.lastAttackError && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900 space-y-1"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-red-800">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      Theft Blocked ({load.brokerAttackAttempts}×)
                    </div>
                    <p className="text-[11px] leading-snug text-red-800/90">
                      Broker cannot settle Shipper&apos;s {formatCkb(load.shipperTotalCkb)} without
                      Consignee&apos;s POD secret <code className="font-mono">R</code>.
                    </p>
                    <div className="font-mono text-[10px] text-red-700/80 break-all">
                      {load.lastAttackError}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <Button
              variant="dangerOutline"
              className="w-full"
              disabled={!inFlight || busyAction !== null}
              onClick={() =>
                runAction("attack", () => netoApi.simulateBrokerAttack(load.id))
              }
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Simulate Rogue Broker Theft
            </Button>
          </CardContent>
        </Card>

        {/* 3. CARRIER */}
        <Card className="flex flex-col">
          <CardHeader className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                3 · Carrier (Hauler)
              </div>
              <div className="text-sm font-semibold text-zinc-950">{load.carrierName}</div>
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
          <CardContent className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              {/* Detention Meter Box */}
              <div
                className={cn(
                  "rounded-lg border p-3 transition-colors",
                  load.status === "DETENTION"
                    ? "border-amber-300 bg-amber-50/70"
                    : "border-zinc-100 bg-zinc-50"
                )}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-zinc-700">
                    {load.status === "DETENTION" ? (
                      <Zap className="h-3.5 w-3.5 text-amber-600" />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-zinc-400" />
                    )}
                    Dock Detention Meter
                  </span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-zinc-900">
                    {load.status === "AT_DOCK"
                      ? `Free: 00:0${load.freeTimeRemainingSec}`
                      : load.status === "DETENTION"
                      ? `${load.detentionTicksCount} ticks live`
                      : `${load.detentionTicksCount} ticks`}
                  </span>
                </div>

                <div className="mt-2 flex items-baseline justify-between tabular-nums">
                  <div>
                    <div className="text-xl font-semibold tracking-tight text-zinc-950">
                      +{formatCkb(load.detentionTotalCkb)}
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {formatUsd(load.detentionTotalCkb, usdScale)} settled directly (0% skim)
                    </div>
                  </div>
                  <div className="text-right text-[11px] text-zinc-500">
                    <div>Freight Hold</div>
                    <div className="font-semibold text-zinc-900">
                      {load.status === "SETTLED"
                        ? `+${formatCkb(load.carrierNetCkb)}`
                        : inFlight
                        ? `${formatCkb(load.carrierNetCkb)} held`
                        : "—"}
                    </div>
                  </div>
                </div>

                {load.ticks.length > 0 && (
                  <div className="mt-2.5 max-h-24 overflow-y-auto space-y-1 border-t border-amber-200/70 pt-2">
                    {load.ticks.slice(-3).reverse().map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between font-mono text-[10px] text-zinc-700 tabular-nums"
                      >
                        <span>
                          #{t.tickNumber} keysend +{t.amountCkb} CKB
                        </span>
                        <span className="text-zinc-500">
                          {shortHash(t.paymentHash, 6, 4)} · {t.elapsedMs}ms
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-between text-xs tabular-nums px-0.5">
                <span className="text-zinc-500">Total Carrier Settled</span>
                <strong className="text-emerald-700">
                  {formatCkb(
                    (load.status === "SETTLED" ? load.carrierNetCkb : 0) +
                      load.detentionTotalCkb
                  )}
                </strong>
              </div>
            </div>

            <Button
              variant={load.status === "LOCKED" ? "amber" : "secondary"}
              className="w-full"
              disabled={load.status !== "LOCKED" || busyAction !== null}
              onClick={() => runAction("arrive", () => netoApi.arriveAtDock(load.id))}
            >
              <Truck className="h-3.5 w-3.5" />
              {load.status === "LOCKED"
                ? "Arrived at Dock (Start Clock)"
                : load.status === "AT_DOCK"
                ? `Free Window: ${load.freeTimeRemainingSec}s…`
                : load.status === "DETENTION"
                ? "Detention Streaming Live"
                : "Dock Check-In"}
            </Button>
          </CardContent>
        </Card>

        {/* 4. RECEIVING DOCK (CONSIGNEE) */}
        <Card className="flex flex-col">
          <CardHeader className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                4 · Receiving Dock
              </div>
              <div className="text-sm font-semibold text-zinc-950">{load.dockName}</div>
            </div>
            <Badge variant={load.preimageRevealed ? "settled" : "neutral"}>
              {load.preimageRevealed ? "R Revealed" : "Vault Sealed"}
            </Badge>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="rounded-lg border border-zinc-100 bg-zinc-50 p-3 space-y-2 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-zinc-800">
                  <Warehouse className="h-3.5 w-3.5 text-zinc-500" />
                  Isolated Consignee Key Vault
                </div>
                <div className="space-y-1 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-500">
                    <span>Hash H:</span>
                    <span className="text-zinc-900">{shortHash(load.paymentHash, 10, 6)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-500">
                    <span>Secret R:</span>
                    <span className={load.preimageRevealed ? "text-emerald-700" : "text-zinc-400"}>
                      {load.preimageRevealed
                        ? shortHash(load.preimageRevealed, 10, 6)
                        : load.status === "DRAFT"
                        ? "Not generated"
                        : "SEALED (Dock Only)"}
                    </span>
                  </div>
                </div>
              </div>

              {load.status === "SETTLED" && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-1.5 text-xs text-emerald-900"
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Settled atomically in {load.settleElapsedMs}ms
                  </div>
                  <p className="text-[11px] text-emerald-800">
                    Detention halted · Carrier +{formatCkb(load.carrierNetCkb)} · Broker +
                    {formatCkb(load.brokerFeeCkb)}.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <Link
                      to="/receipts"
                      className="font-medium underline underline-offset-2 text-emerald-900"
                    >
                      Verify FMCSA 371.3 Receipt
                    </Link>
                    {load.ckbExplorerUrl && (
                      <a
                        href={load.ckbExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-800 hover:underline"
                      >
                        Pudge Cell
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </motion.div>
              )}
            </div>

            <div className="space-y-2">
              <Button
                variant="emerald"
                className="w-full"
                disabled={!inFlight || busyAction !== null}
                onClick={() => runAction("reveal", () => netoApi.revealPod(load.id))}
              >
                <KeyRound className="h-3.5 w-3.5" />
                Verify Cargo &amp; Reveal POD Key (R)
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="w-full text-zinc-600"
                disabled={!inFlight || busyAction !== null}
                onClick={() => runAction("reject", () => netoApi.rejectLoad(load.id))}
              >
                <XCircle className="h-3.5 w-3.5" />
                Reject Damaged Load (cancel_invoice)
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Live Protocol Audit Log */}
      <Card>
        <CardHeader className="flex items-center justify-between">
          <div className="text-sm font-semibold text-zinc-950">
            Live Settlement &amp; Protocol Event Feed
          </div>
          <span className="font-mono text-xs text-zinc-500">
            {load.events.length} events · SSE synced
          </span>
        </CardHeader>
        <CardContent>
          {load.events.length === 0 ? (
            <div className="py-4 text-center text-xs text-zinc-500">
              Click <strong>Dispatch &amp; Lock 3-Hop Escrow</strong> on the Shipper column to begin
              the live 4-party flow.
            </div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {[...load.events].reverse().map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5">
                      {ev.kind === "attack_blocked" ? (
                        <AlertTriangle className="h-4 w-4 text-red-600" />
                      ) : ev.kind === "settled" || ev.kind === "receipt" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : ev.kind === "detention" ? (
                        <Zap className="h-4 w-4 text-amber-600" />
                      ) : (
                        <Lock className="h-3.5 w-3.5 text-zinc-400" />
                      )}
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-zinc-900">
                        <span className="mr-2 rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-600">
                          {ev.actor}
                        </span>
                        {ev.title}
                      </div>
                      <p className="mt-0.5 text-xs text-zinc-600">{ev.detail}</p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-zinc-400 tabular-nums">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      {/* Non-Custodial Own-Node Carrier Settle Modal */}
      {ownNodeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4">
          <div className="w-full max-w-xl rounded-xl border border-zinc-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-4">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-zinc-900" />
                <h2 className="text-sm font-semibold text-zinc-950">
                  Non-Custodial Carrier Settlement (Own fnn v0.10.1 Node)
                </h2>
              </div>
              <button
                onClick={() => setOwnNodeOpen(false)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-5 text-xs text-zinc-600">
              <p className="leading-relaxed">
                In production, carriers run their own self-custodial <code className="font-mono">fnn</code>{" "}
                node and never share private keys with Neto. The Receiving Dock releases preimage{" "}
                <code className="font-mono">R</code> directly to the driver, who executes{" "}
                <code className="font-mono">settle_invoice(H, R)</code> locally:
              </p>

              <div className="rounded-lg border border-zinc-200 bg-zinc-950 p-3.5 font-mono text-[11px] text-zinc-100 overflow-x-auto">
                {ownNodeHandoff?.cliCommand ??
                  (load.paymentHash && load.preimageRevealed
                    ? `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash ${load.paymentHash} --preimage ${load.preimageRevealed}`
                    : `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --api http://127.0.0.1:4000 --load ${load.id}`)}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const cmd =
                        ownNodeHandoff?.cliCommand ??
                        (load.paymentHash && load.preimageRevealed
                          ? `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash ${load.paymentHash} --preimage ${load.preimageRevealed}`
                          : `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --api http://127.0.0.1:4000 --load ${load.id}`);
                      void navigator.clipboard?.writeText(cmd);
                      setCopiedCmd(true);
                      setTimeout(() => setCopiedCmd(false), 1800);
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedCmd ? "Copied Command" : "Copy CLI Command"}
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
          </div>
        </div>
      )}
    </div>
  );
}
