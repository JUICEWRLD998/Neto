import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  RotateCcw,
  ShieldAlert,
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
      return <Badge variant="held">Held in transit · 0% broker custody</Badge>;
    case "AT_DOCK":
      return <Badge variant="held">At dock · Free time counting</Badge>;
    case "DETENTION":
      return <Badge variant="detention">Detention streaming live</Badge>;
    case "SETTLED":
      return <Badge variant="settled">Settled atomically</Badge>;
    case "CANCELLED":
      return <Badge variant="rejected">Cancelled · Shipper unlocked</Badge>;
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
  const [copiedId, setCopiedId] = useState<string | null>(null);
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
      <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6 text-sm text-[#666666]">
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
  const totalCarrierSettled =
    (load.status === "SETTLED" ? load.carrierNetCkb : 0) + load.detentionTotalCkb;

  const ownNodeCmd =
    ownNodeHandoff?.cliCommand ??
    (load.paymentHash && load.preimageRevealed
      ? `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash ${load.paymentHash} --preimage ${load.preimageRevealed}`
      : `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --api http://127.0.0.1:4000 --load ${load.id}`);

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 space-y-4">
      {/* Explicit Fallback Disclosure Banner when fnn nodes offline */}
      {snapshot.engineMode !== "LIVE_FIBER_TESTNET" && (
        <div className="rounded-[8px] border border-[#f6d58e] bg-[#fffbeb] px-4 py-2.5 text-xs text-[#92400e]">
          <strong>Sandbox Replay Mode:</strong> Local <code className="font-mono">fnn v0.10.1</code>{" "}
          nodes are offline on this API host. Channel funding &amp; POD receipt links point to
          verified CKB Pudge Testnet transactions.
        </div>
      )}

      {/* Title & Load Scope Row (Achromatic Ledger) */}
      <div className="flex flex-col gap-3 rounded-[8px] border border-[#e6e6e6] bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#0a0a0a]">
              Load #{load.id}
            </h1>
            <span className="text-sm text-[#525252]">
              {load.origin} → {load.destination}
            </span>
            <span className="rounded-[4px] bg-[#eeeeee] px-2 py-0.5 text-xs text-[#3d3d3d]">
              {load.equipment}
            </span>
            {statusBadge(load.status)}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#666666] tabular-nums">
            <span>
              3-Hop Lock{" "}
              <strong className="font-semibold text-[#0a0a0a]">
                {formatCkb(load.shipperTotalCkb)} ({formatUsd(load.shipperTotalCkb, usdScale)})
              </strong>
            </span>
            <span className="text-[#d4d4d4]">·</span>
            <span>
              Carrier Net{" "}
              <strong className="font-semibold text-[#0a0a0a]">
                {formatCkb(load.carrierNetCkb)}
              </strong>
            </span>
            <span className="text-[#d4d4d4]">·</span>
            <span>
              Broker Hop ({(load.brokerFeeBps / 100).toFixed(1)}%){" "}
              <strong className="font-semibold text-[#0a0a0a]">
                {formatCkb(load.brokerFeeCkb)}
              </strong>
            </span>
            {load.paymentHash && (
              <>
                <span className="text-[#d4d4d4]">·</span>
                <button
                  type="button"
                  title={`Copy payment hash ${load.paymentHash}`}
                  onClick={() => copyValue("hash", load.paymentHash!)}
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-[#525252] hover:text-[#0a0a0a] cursor-pointer"
                >
                  H={shortHash(load.paymentHash, 10, 6)}
                  {copiedId === "hash" ? (
                    <Check className="h-3 w-3 text-[#15803d]" />
                  ) : (
                    <Copy className="h-3 w-3 text-[#a3a3a3]" />
                  )}
                </button>
              </>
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
            Own fnn Node
          </Button>
          <Link to={`/loads/${load.id}`}>
            <Button variant="secondary" size="sm">
              <Smartphone className="h-3.5 w-3.5" />
              Driver / Dock QR
            </Button>
          </Link>
          <Button
            variant="secondary"
            size="sm"
            disabled={busyAction !== null}
            onClick={() => runAction("reset", () => netoApi.resetLoad(load.id))}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-[8px] border border-[#f5c2c0] bg-[#ffedea] px-4 py-2.5 text-xs text-[#831c1e]">
          {actionError}
        </div>
      )}

      {/* Signature 3-Hop Route Banner + Connected Node Pubkeys */}
      <div className="rounded-[8px] border border-[#e6e6e6] bg-white px-4 py-2.5 flex flex-col gap-2 md:flex-row md:items-center md:justify-between text-xs">
        <div className="flex flex-wrap items-center gap-2 font-medium text-[#0a0a0a] tabular-nums">
          <span className="rounded-[4px] bg-[#f8f8f8] border border-[#e6e6e6] px-2 py-0.5">
            Meridian (Shipper)
          </span>
          <ArrowRight className="h-3.5 w-3.5 text-[#a3a3a3]" />
          <span
            className={cn(
              "rounded-[4px] border px-2 py-0.5",
              inFlight
                ? "border-[#c7ddf9] bg-[#eef5ff] text-[#144794]"
                : "border-[#e6e6e6] bg-[#f8f8f8] text-[#0a0a0a]"
            )}
          >
            Apex (Broker · {(load.brokerFeeBps / 100).toFixed(1)}% · 0% Custody)
          </span>
          <ArrowRight className="h-3.5 w-3.5 text-[#a3a3a3]" />
          <span
            className={cn(
              "rounded-[4px] border px-2 py-0.5",
              load.status === "SETTLED"
                ? "border-[#b7efc5] bg-[#dcfae5] text-[#04250e]"
                : "border-[#e6e6e6] bg-[#f8f8f8] text-[#0a0a0a]"
            )}
          >
            Kofi Haulage (Carrier)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[#666666]">
          {snapshot.nodes.map((n) => (
            <span key={n.role} title={`${n.nodeName} v${n.version}: ${n.pubkey}`}>
              {n.role}:{shortHash(n.pubkey, 6, 4)}
            </span>
          ))}
        </div>
      </div>

      {/* Live 3-Channel Fiber Liquidity Strip */}
      <ChannelStrip channels={snapshot.channels} loadStatus={load.status} />

      {/* 4-Party Synchronized Operations Columns — Equal height, zero ragged rows */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4 items-stretch">
        {/* 1. SHIPPER */}
        <Card className="flex flex-col">
          <CardHeader className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs text-[#666666]">Shipper</div>
              <div className="truncate text-sm font-semibold text-[#0a0a0a]">
                {load.shipperName}
              </div>
            </div>
            <Badge variant={inFlight ? "held" : "neutral"}>Hop 0</Badge>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="divide-y divide-[#f0f0f0] rounded-[6px] border border-[#e6e6e6] bg-[#f8f8f8] px-3 text-[13px] tabular-nums">
                <div className="flex justify-between py-2">
                  <span className="text-[#595959]">Carrier freight net</span>
                  <span className="font-medium text-[#0a0a0a]">
                    {formatCkb(load.carrierNetCkb)}
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#595959]">
                    Broker hop ({(load.brokerFeeBps / 100).toFixed(1)}%)
                  </span>
                  <span className="font-medium text-[#0a0a0a]">
                    {formatCkb(load.brokerFeeCkb)}
                  </span>
                </div>
                <div className="flex justify-between py-2 font-semibold">
                  <span className="text-[#0a0a0a]">Total escrow lock</span>
                  <span className="text-[#0a0a0a]">
                    {formatCkb(load.shipperTotalCkb)}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5 text-[13px] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#595959]">USD display equiv.</span>
                  <span className="font-medium text-[#0a0a0a]">
                    {formatUsd(load.shipperTotalCkb, usdScale)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#595959]">Direct detention paid</span>
                  <span className="font-medium text-[#0a0a0a]">
                    {formatCkb(load.detentionTotalCkb)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#595959]">POD proof R</span>
                  <span
                    title={load.preimageRevealed ?? "Awaiting dock reveal"}
                    className="font-mono text-xs text-[#0a0a0a]"
                  >
                    {load.preimageRevealed ? shortHash(load.preimageRevealed, 8, 6) : "—"}
                  </span>
                </div>
              </div>

              {load.status === "CANCELLED" && (
                <div className="rounded-[6px] border border-[#b7efc5] bg-[#dcfae5] px-3 py-2 text-xs text-[#04250e]">
                  Unlocked {formatCkb(load.shipperTotalCkb)} in{" "}
                  <strong>{load.cancelElapsedMs}ms</strong> via{" "}
                  <code className="font-mono">cancel_invoice</code>.
                </div>
              )}
            </div>

            <Button
              className="w-full"
              disabled={load.status !== "DRAFT" || busyAction !== null}
              onClick={() => runAction("dispatch", () => netoApi.dispatchLoad(load.id))}
            >
              <Lock className="h-3.5 w-3.5" />
              {busyAction === "dispatch"
                ? "Locking 3-Hop Escrow…"
                : load.status === "DRAFT"
                ? "Dispatch & Lock 3-Hop Escrow"
                : "Escrow Dispatched"}
            </Button>
          </CardContent>
        </Card>

        {/* 2. BROKER */}
        <Card
          key={`broker-card-${load.brokerAttackAttempts}`}
          className={cn(
            "flex flex-col",
            load.brokerAttackAttempts > 0 && "animate-neto-shake"
          )}
        >
          <CardHeader className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs text-[#666666]">Broker (Intermediary)</div>
              <div className="truncate text-sm font-semibold text-[#0a0a0a]">
                {load.brokerName}
              </div>
            </div>
            <Badge variant={load.status === "SETTLED" ? "settled" : "dark"}>
              0% Custody
            </Badge>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="divide-y divide-[#f0f0f0] rounded-[6px] border border-[#e6e6e6] bg-[#f8f8f8] px-3 text-[13px] tabular-nums">
                <div className="flex justify-between py-2">
                  <span className="text-[#595959]">Channel fee rate</span>
                  <span className="font-mono text-xs font-medium text-[#0a0a0a]">
                    80,000 ppm (8.0%)
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#595959]">Custody of carrier funds</span>
                  <span className="font-semibold text-[#15803d]">0.00 CKB</span>
                </div>
                <div className="flex justify-between py-2 font-semibold">
                  <span className="text-[#0a0a0a]">Commission earned</span>
                  <span
                    className={cn(
                      load.status === "SETTLED" ? "text-[#15803d]" : "text-[#595959]"
                    )}
                  >
                    {load.status === "SETTLED"
                      ? `+${formatCkb(load.brokerFeeCkb)}`
                      : `Pending (${formatCkb(load.brokerFeeCkb)})`}
                  </span>
                </div>
              </div>

              <div className="flex justify-between text-[13px] tabular-nums">
                <span className="text-[#595959]">Detention skim</span>
                <span className="font-medium text-[#0a0a0a]">0.00 CKB (bypassed)</span>
              </div>

              <AnimatePresence mode="wait">
                {load.lastAttackError ? (
                  <motion.div
                    key={load.brokerAttackAttempts}
                    initial={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, transform: "scale(0.97)" }
                    }
                    animate={{ opacity: 1, transform: "scale(1)" }}
                    transition={{ duration: 0.18, ease: EASE_OUT }}
                    className="rounded-[6px] border border-[#f5c2c0] bg-[#ffedea] p-2.5 text-xs text-[#831c1e] space-y-1"
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      Theft Blocked ({load.brokerAttackAttempts}×)
                    </div>
                    <p className="text-[11px] leading-snug">
                      Broker cannot claim {formatCkb(load.shipperTotalCkb)} without dock secret{" "}
                      <code className="font-mono">R</code>.
                    </p>
                    <div className="font-mono text-[10px] opacity-85 break-all">
                      {load.lastAttackError}
                    </div>
                  </motion.div>
                ) : (
                  <div className="rounded-[6px] border border-[#e6e6e6] bg-[#f8f8f8] px-3 py-2.5 text-xs text-[#666666]">
                    Test double-brokering protection while the 3-hop Hold TLC is in transit.
                  </div>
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
              {busyAction === "attack"
                ? "Testing RPC Rejection…"
                : "Simulate Rogue Broker Theft"}
            </Button>
          </CardContent>
        </Card>

        {/* 3. CARRIER */}
        <Card className="flex flex-col">
          <CardHeader className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs text-[#666666]">Carrier (Hauler)</div>
              <div className="truncate text-sm font-semibold text-[#0a0a0a]">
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
          <CardContent className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              {/* Dock Detention Meter */}
              <div
                className={cn(
                  "rounded-[6px] border p-3 transition-colors",
                  load.status === "DETENTION"
                    ? "border-[#f6d58e] bg-[#fffbeb]"
                    : "border-[#e6e6e6] bg-[#f8f8f8]"
                )}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-[#0a0a0a]">
                    {load.status === "DETENTION" ? (
                      <Zap className="h-3.5 w-3.5 text-[#b45309]" />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-[#666666]" />
                    )}
                    Dock Detention Meter
                  </span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[#0a0a0a]">
                    {load.status === "AT_DOCK"
                      ? `Free 00:0${load.freeTimeRemainingSec}`
                      : `${load.detentionTicksCount} ticks`}
                  </span>
                </div>

                <div className="mt-2 flex items-baseline justify-between tabular-nums">
                  <div>
                    <div className="text-2xl font-bold tracking-tight text-[#0a0a0a]">
                      +{formatCkb(load.detentionTotalCkb)}
                    </div>
                    <div className="text-[11px] text-[#666666]">
                      {formatUsd(load.detentionTotalCkb, usdScale)} · 0% broker skim
                    </div>
                  </div>
                  <div className="text-right text-[11px] text-[#666666]">
                    <div>Freight hold</div>
                    <div className="font-semibold text-[#0a0a0a]">
                      {load.status === "SETTLED"
                        ? `+${formatCkb(load.carrierNetCkb)}`
                        : inFlight
                        ? `${formatCkb(load.carrierNetCkb)} held`
                        : "—"}
                    </div>
                  </div>
                </div>

                {load.ticks.length > 0 && (
                  <div className="mt-2.5 max-h-24 overflow-y-auto space-y-1 border-t border-[#e6e6e6] pt-2">
                    {load.ticks
                      .slice(-3)
                      .reverse()
                      .map((t) => (
                        <div
                          key={t.id}
                          title={`keysend ${t.paymentHash}`}
                          className="flex items-center justify-between font-mono text-[10px] text-[#3d3d3d] tabular-nums"
                        >
                          <span>
                            #{t.tickNumber} +{t.amountCkb} CKB
                          </span>
                          <span className="text-[#666666]">
                            {shortHash(t.paymentHash, 6, 4)} · {t.elapsedMs}ms
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5 text-[13px] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#595959]">Free unloading window</span>
                  <span className="font-medium text-[#0a0a0a]">2h (5s demo)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#595959]">Detention stream rate</span>
                  <span className="font-medium text-[#0a0a0a]">0.50 CKB / tick</span>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-[#f0f0f0]">
                  <span className="text-[#595959]">Total settled to carrier</span>
                  <strong
                    className={cn(
                      "font-bold",
                      totalCarrierSettled > 0 ? "text-[#15803d]" : "text-[#0a0a0a]"
                    )}
                  >
                    {formatCkb(totalCarrierSettled)}
                  </strong>
                </div>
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
          <CardHeader className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs text-[#666666]">Receiving Dock</div>
              <div className="truncate text-sm font-semibold text-[#0a0a0a]">
                {load.dockName}
              </div>
            </div>
            <Badge variant={load.preimageRevealed ? "settled" : "neutral"}>
              {load.preimageRevealed ? "R Revealed" : "Vault Sealed"}
            </Badge>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="rounded-[6px] border border-[#e6e6e6] bg-[#f8f8f8] p-3 space-y-2 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-[#0a0a0a]">
                  <Warehouse className="h-3.5 w-3.5 text-[#666666]" />
                  Isolated Consignee Key Vault
                </div>
                <div className="space-y-1 font-mono text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-[#666666]">Hash H:</span>
                    <span title={load.paymentHash ?? ""} className="text-[#0a0a0a]">
                      {shortHash(load.paymentHash, 8, 6)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#666666]">Secret R:</span>
                    <span
                      title={load.preimageRevealed ?? "Sealed strictly on Receiving Dock"}
                      className={
                        load.preimageRevealed ? "text-[#15803d] font-medium" : "text-[#666666]"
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

              <div className="space-y-1.5 text-[13px] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#595959]">Bill of lading ref</span>
                  <span className="font-medium text-[#0a0a0a]">{load.reference}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#595959]">FMCSA 371.3 receipt</span>
                  <span className="font-medium text-[#0a0a0a]">Auto-mint CKB Cell</span>
                </div>
              </div>

              {load.status === "SETTLED" && (
                <motion.div
                  initial={
                    reduceMotion
                      ? { opacity: 0 }
                      : { opacity: 0, transform: "scale(0.97)" }
                  }
                  animate={{ opacity: 1, transform: "scale(1)" }}
                  transition={{ duration: 0.2, ease: EASE_OUT }}
                  className="rounded-[6px] border border-[#b7efc5] bg-[#dcfae5] p-3 space-y-1.5 text-xs text-[#04250e]"
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-[#15803d]" />
                    Cleared atomically in {load.settleElapsedMs}ms
                  </div>
                  <p className="text-[11px]">
                    Carrier +{formatCkb(load.carrierNetCkb)} · Broker +{formatCkb(load.brokerFeeCkb)}{" "}
                    · Detention halted.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <Link
                      to="/receipts"
                      className="neto-link-underline font-semibold underline underline-offset-2"
                    >
                      Verify Cell
                    </Link>
                    {load.ckbExplorerUrl && (
                      <a
                        href={load.ckbExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[11px] hover:underline"
                      >
                        Pudge Explorer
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
                {busyAction === "reveal"
                  ? "Settling + Minting Cell…"
                  : "Verify Cargo & Reveal POD Key (R)"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="w-full text-[#525252]"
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

      {/* Live Settlement & Protocol Audit Ledger */}
      <Card>
        <CardHeader className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#0a0a0a]">
            Settlement &amp; Protocol Event Ledger
          </h2>
          <span className="text-xs text-[#666666] tabular-nums">
            {load.events.length} events · live SSE
          </span>
        </CardHeader>
        <CardContent>
          {load.events.length === 0 ? (
            <div className="py-5 text-center text-xs text-[#666666]">
              Click <strong className="text-[#0a0a0a]">Dispatch &amp; Lock 3-Hop Escrow</strong> on
              the Shipper panel to begin the live 4-party settlement flow.
            </div>
          ) : (
            <div className="divide-y divide-[#f0f0f0]">
              {[...load.events].reverse().map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5 shrink-0">
                      {ev.kind === "attack_blocked" ? (
                        <AlertTriangle className="h-4 w-4 text-[#b91c1c]" />
                      ) : ev.kind === "settled" || ev.kind === "receipt" ? (
                        <CheckCircle2 className="h-4 w-4 text-[#15803d]" />
                      ) : ev.kind === "detention" ? (
                        <Zap className="h-4 w-4 text-[#b45309]" />
                      ) : (
                        <Lock className="h-3.5 w-3.5 text-[#a3a3a3]" />
                      )}
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-[#0a0a0a]">
                        <span className="mr-2 rounded-[4px] bg-[#eeeeee] px-1.5 py-0.5 text-[11px] font-medium capitalize text-[#3d3d3d]">
                          {ev.actor}
                        </span>
                        {ev.title}
                      </div>
                      <p className="mt-0.5 text-xs text-[#525252]">{ev.detail}</p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-[#666666] tabular-nums">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Centered Modal: Non-Custodial Own-Node Carrier Settlement */}
      <AnimatePresence>
        {ownNodeOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setOwnNodeOpen(false);
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="own-node-title"
              initial={
                reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.96)" }
              }
              animate={{ opacity: 1, transform: "scale(1)" }}
              exit={
                reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.96)" }
              }
              transition={{ duration: 0.2, ease: EASE_OUT }}
              className="w-full max-w-xl rounded-[8px] border border-[#d4d4d4] bg-white shadow-xl"
            >
              <div className="flex items-center justify-between border-b border-[#f0f0f0] px-5 py-4">
                <div className="flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-[#0a0a0a]" />
                  <h2 id="own-node-title" className="text-sm font-semibold text-[#0a0a0a]">
                    Non-Custodial Carrier Settlement (Own fnn v0.10.1 Node)
                  </h2>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setOwnNodeOpen(false)}
                  className="rounded-[4px] p-1 text-[#666666] hover:bg-[#eeeeee] hover:text-[#0a0a0a] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-4 p-5 text-xs text-[#525252]">
                <p className="leading-relaxed">
                  Carriers running their own self-custodial <code className="font-mono">fnn</code>{" "}
                  node never share private keys with Neto. Release preimage{" "}
                  <code className="font-mono">R</code> from the Receiving Dock and run{" "}
                  <code className="font-mono">settle_invoice(H, R)</code> locally:
                </p>

                <pre className="rounded-[6px] border border-[#262626] bg-[#141414] p-3.5 font-mono text-[11px] text-[#f8f8f8] overflow-x-auto">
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
                        <Check className="h-3.5 w-3.5 text-[#15803d]" />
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
