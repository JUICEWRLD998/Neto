import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  KeyRound,
  Lock,
  QrCode,
  ShieldCheck,
  ShieldAlert,
  Smartphone,
  Terminal,
  Truck,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { QRCodeSVG } from "qrcode.react";
import { ChannelStrip } from "@/components/ChannelStrip";
import { RoleInvite } from "@/components/RoleInvite";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { claimUrl, createDockKey, getDockKey } from "@/lib/dock-key";
import { cn, formatCkb, formatUsd, shortHash } from "@/lib/utils";
import type { LoadRecord, LoadStatus, SystemSnapshot } from "@/types";

interface LiveConsoleProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
  apiError?: string | null;
  onRetry?: () => void;
}

const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1];

const STEPS: Array<{ id: string; label: string }> = [
  { id: "dispatch", label: "Dispatch" },
  { id: "transit", label: "In escrow" },
  { id: "dock", label: "At dock" },
  { id: "settled", label: "Settled" },
];

function currentStepIndex(status: LoadStatus): number {
  switch (status) {
    case "DRAFT":
      return 0;
    case "LOCKED":
      return 1;
    case "AT_DOCK":
    case "DETENTION":
      return 2;
    case "SETTLED":
    case "CANCELLED":
      return 3;
  }
}

function statusBadge(status: LoadStatus) {
  switch (status) {
    case "DRAFT":
      return <Badge variant="neutral">Draft</Badge>;
    case "LOCKED":
      return <Badge variant="held">In escrow</Badge>;
    case "AT_DOCK":
      return <Badge variant="held">At dock</Badge>;
    case "DETENTION":
      return <Badge variant="detention">Detention live</Badge>;
    case "SETTLED":
      return <Badge variant="settled">Settled</Badge>;
    case "CANCELLED":
      return <Badge variant="rejected">Cancelled</Badge>;
  }
}

export function LiveConsole({ snapshot, onSnapshot, apiError, onRetry }: LiveConsoleProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [ownNodeOpen, setOwnNodeOpen] = useState(false);
  const [releaseQrOpen, setReleaseQrOpen] = useState(false);
  const [presentedDot, setPresentedDot] = useState("DOT-3910421");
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
      <div className="mx-auto max-w-[1160px] px-4 py-12 sm:px-8">
        <Card>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="text-[14px] font-medium text-[var(--text-primary)]">
                {apiError ? "Unable to connect to Neto settlement API" : "Loading shipment…"}
              </div>
              {apiError && (
                <p className="text-[13px] text-[var(--text-secondary)]">{apiError}</p>
              )}
            </div>
            {onRetry && (
              <Button size="sm" variant="secondary" onClick={onRetry}>
                Retry connection
              </Button>
            )}
          </CardContent>
        </Card>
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
  const stepIdx = currentStepIndex(load.status);
  const usdScale = load.usdPerCkb;
  const matchedReceipt = snapshot.receipts.find((r) => r.txHash === load.ckbReceiptTxHash);

  // The release key R lives only on the device that locked the load (the dock's device).
  const dockKey = load.paymentHash ? getDockKey(load.id, load.paymentHash) : null;
  const apiBase = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:4000";
  const ownNodeCmd = dockKey
    ? `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash ${dockKey.paymentHash} --preimage ${dockKey.preimage} --api ${apiBase} --load ${load.id}`
    : `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash <H from the dock's QR> --preimage <R from the dock's QR> --api ${apiBase} --load ${load.id}`;
  const lastCheck = load.carrierCheck ?? null;
  const carrierBlocked = !!lastCheck && !lastCheck.match;
  const carrierVerified = !!lastCheck && lastCheck.match;
  const canRelease = !!dockKey && carrierVerified;

  const inputClass =
    "w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-2 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none";

  const passportDot = /DOT-?(\d{5,8})/i.exec(load.carrierName ?? "")?.[1] ?? null;

  return (
    <div className="mx-auto max-w-[1160px] px-4 py-8 sm:px-8 space-y-6">
      {/* Top Bar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            <Link
              to="/dispatch"
              className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Shipments
            </Link>
            <span>/</span>
            <span>{load.reference}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Load #{load.id}
            </h1>
            <span className="text-[15px] text-[var(--text-secondary)]">
              {load.origin} → {load.destination}
            </span>
            {statusBadge(load.status)}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {snapshot.loads.length > 1 && (
            <select
              aria-label="Switch active shipment"
              value={load.id}
              onChange={(e) => setSearchParams({ load: e.target.value })}
              className="h-9 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              {snapshot.loads.map((l) => (
                <option key={l.id} value={l.id}>
                  #{l.id} · {l.origin} → {l.destination}
                </option>
              ))}
            </select>
          )}
          <Button
            variant="secondary"
            size="md"
            onClick={() => setOwnNodeOpen(true)}
          >
            <Terminal className="h-4 w-4 text-[var(--text-secondary)]" />
            Own node
          </Button>
          <Link to={`/docs/${load.id}`}>
            <Button variant="secondary" size="md">
              <FileText className="h-4 w-4 text-[var(--text-secondary)]" />
              Documents
            </Button>
          </Link>
          {passportDot && (
            <Link to={`/passport/${passportDot}`}>
              <Button variant="secondary" size="md">
                <ShieldCheck className="h-4 w-4 text-[var(--text-secondary)]" />
                Carrier passport
              </Button>
            </Link>
          )}
          <Link to={`/loads/${load.id}`}>
            <Button variant="secondary" size="md">
              <Smartphone className="h-4 w-4 text-[var(--text-secondary)]" />
              Driver pass
            </Button>
          </Link>
        </div>
      </div>

      {actionError && (
        <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-[13px] text-[var(--status-danger-text)] sm:flex-row sm:items-center sm:justify-between">
          <span>{actionError}</span>
          {actionError.toLowerCase().includes("liquidity") && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busyAction !== null}
              onClick={() => runAction("rebalance", () => netoApi.rebalanceChannels())}
            >
              Rebalance channels
            </Button>
          )}
        </div>
      )}

      {/* Clean Horizontal 4-Step Progress Bar */}
      <div className="grid grid-cols-2 gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:grid-cols-4">
        {STEPS.map((step, idx) => {
          const done = idx < stepIdx || load.status === "SETTLED";
          const current = idx === stepIdx && load.status !== "SETTLED";
          return (
            <div key={step.id} className="flex items-center gap-2.5 px-2 py-1">
              <span
                className={cn(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                  done
                    ? "bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
                    : current
                    ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-default)]"
                )}
              >
                {done ? <Check className="h-3 w-3" /> : idx + 1}
              </span>
              <span
                className={cn(
                  "text-[13px] font-medium truncate",
                  done || current ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
                )}
              >
                {step.label}
              </span>
            </div>
          );
        })}
      </div>

      {/* Main 2-Column SaaS Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* LEFT COLUMN (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                {load.status === "DRAFT"
                  ? "Step 1 · Dispatch & lock escrow"
                  : load.status === "LOCKED"
                  ? "Step 2 · In transit"
                  : load.status === "AT_DOCK" || load.status === "DETENTION"
                  ? "Step 3 · Receiving dock inspection"
                  : load.status === "SETTLED"
                  ? "Settlement complete"
                  : "Shipment cancelled"}
              </h2>
              <span className="text-[12px] text-[var(--text-secondary)]">
                {load.equipment} · {load.dockName}
              </span>
            </CardHeader>

            <CardContent className="space-y-5">
              {load.status === "DRAFT" && (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[14px] text-[var(--text-secondary)] max-w-[46ch]">
                    Lock{" "}
                    <strong className="text-[var(--text-primary)]">
                      {formatCkb(load.shipperTotalCkb)}
                    </strong>{" "}
                    across Shipper → Broker ({(load.brokerFeeBps / 100).toFixed(1)}%) → Carrier.
                    Funds stay locked until the receiving dock releases its key at delivery.
                    The key is created on this device; Neto only receives its hash.
                  </p>
                  <Button
                    size="lg"
                    disabled={busyAction !== null}
                    onClick={() =>
                      runAction("dispatch", async () => {
                        const key = await createDockKey(load.id);
                        return netoApi.dispatchLoad(load.id, key.paymentHash);
                      })
                    }
                  >
                    <Lock className="h-4 w-4" />
                    {busyAction === "dispatch" ? "Locking escrow…" : "Lock escrow"}
                  </Button>
                </div>
              )}

              {inFlight && (
                <>
                  {(load.status === "AT_DOCK" || load.status === "DETENTION") && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-4 py-3 tabular-nums">
                      <div className="flex items-center gap-2.5 text-[13px]">
                        {load.status === "DETENTION" ? (
                          <Zap className="h-4 w-4 text-[var(--status-warning)]" />
                        ) : (
                          <Clock className="h-4 w-4 text-[var(--text-secondary)]" />
                        )}
                        <span className="font-medium text-[var(--text-primary)]">
                          {load.status === "DETENTION"
                            ? "Detention streaming directly to carrier"
                            : "Free unloading window"}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-[13px]">
                        <span className="text-[var(--text-secondary)]">
                          {load.status === "AT_DOCK"
                            ? `00:${String(load.freeTimeRemainingSec).padStart(2, "0")} left`
                            : `${load.detentionTicksCount} ticks`}
                        </span>
                        <strong className="font-semibold text-[var(--status-warning-text)]">
                          +{formatCkb(load.detentionTotalCkb)}
                        </strong>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="space-y-1">
                      <span className="text-[12px] text-[var(--text-secondary)]">Trailer seal</span>
                      <input
                        value={sealNumber}
                        onChange={(e) => setSealNumber(e.target.value)}
                        className={cn(inputClass, "font-mono")}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        Temperature / spec
                      </span>
                      <input
                        value={reeferTempF}
                        onChange={(e) => setReeferTempF(e.target.value)}
                        className={inputClass}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        Dock inspector
                      </span>
                      <input
                        value={inspectorName}
                        onChange={(e) => setInspectorName(e.target.value)}
                        className={inputClass}
                      />
                    </label>
                  </div>

                  <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        Carrier at the door
                      </div>
                      <span className="text-[12px] text-[var(--text-muted)]">
                        Payee: {load.carrierName}
                      </span>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        aria-label="USDOT number of the truck at the door"
                        value={presentedDot}
                        onChange={(e) => setPresentedDot(e.target.value)}
                        className={cn(inputClass, "font-mono sm:max-w-[200px]")}
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busyAction !== null}
                        onClick={() =>
                          runAction("carrier-check", () => netoApi.carrierCheck(load.id, presentedDot))
                        }
                      >
                        {busyAction === "carrier-check" ? "Checking…" : "Check carrier"}
                      </Button>
                      <span className="text-[12px] text-[var(--text-muted)]">
                        {lastCheck
                          ? "Try a different DOT to see a double-brokered load caught."
                          : "Release stays locked until the carrier at the door is checked."}
                      </span>
                    </div>
                    {lastCheck && (
                      <div
                        className={cn(
                          "flex items-start gap-2 text-[13px]",
                          lastCheck.match
                            ? "text-[var(--status-success-text)]"
                            : "text-[var(--status-danger-text)]"
                        )}
                      >
                        {lastCheck.match ? (
                          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                        ) : (
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                        )}
                        <span>
                          {lastCheck.match
                            ? `${lastCheck.presentedDot} matches the payee. The dock can release its key.`
                            : `${lastCheck.presentedDot} is not the payee (${lastCheck.expectedDot}). Possible double-brokered load: the dock keeps its key, so nobody can claim the payment. Reject to refund the shipper.`}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    {load.status === "LOCKED" ? (
                      <>
                        <Button
                          size="md"
                          disabled={busyAction !== null}
                          onClick={() => runAction("arrive", () => netoApi.arriveAtDock(load.id))}
                        >
                          <Truck className="h-4 w-4" />
                          {busyAction === "arrive" ? "Starting clock…" : "Dock: truck at door"}
                        </Button>
                        <Button
                          variant="secondary"
                          size="md"
                          disabled={busyAction !== null || !canRelease}
                          onClick={() =>
                            dockKey &&
                            runAction("reveal", () =>
                              netoApi.revealPod(load.id, dockKey.preimage, {
                                sealNumber,
                                reeferTempF,
                                inspectorName,
                              })
                            )
                          }
                        >
                          <KeyRound className="h-4 w-4" />
                          {busyAction === "reveal" ? "Settling…" : "Sign POD & settle"}
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="md"
                        variant="emerald"
                        disabled={busyAction !== null || !canRelease}
                        onClick={() =>
                          dockKey &&
                          runAction("reveal", () =>
                            netoApi.revealPod(load.id, dockKey.preimage, {
                              sealNumber,
                              reeferTempF,
                              inspectorName,
                            })
                          )
                        }
                      >
                        <KeyRound className="h-4 w-4" />
                        {busyAction === "reveal"
                          ? "Settling & minting receipt…"
                          : "Sign POD & release payment"}
                      </Button>
                    )}

                    <Button
                      variant="secondary"
                      size="md"
                      disabled={busyAction !== null}
                      onClick={() =>
                        runAction("attack", () => netoApi.simulateBrokerAttack(load.id))
                      }
                    >
                      <ShieldCheck className="h-4 w-4 text-[var(--text-secondary)]" />
                      {busyAction === "attack" ? "Testing…" : "Test broker lock"}
                    </Button>

                    <Button
                      variant="dangerOutline"
                      size="md"
                      disabled={busyAction !== null}
                      onClick={() =>
                        runAction("reject", () =>
                          netoApi.rejectLoad(load.id, {
                            reason: `Seal ${sealNumber} / cargo rejected`,
                            inspectorName,
                          })
                        )
                      }
                    >
                      <XCircle className="h-4 w-4" />
                      Reject cargo
                    </Button>

                    {dockKey && (
                      <Button
                        variant="secondary"
                        size="md"
                        disabled={busyAction !== null || !carrierVerified}
                        onClick={() => setReleaseQrOpen((v) => !v)}
                      >
                        <QrCode className="h-4 w-4 text-[var(--text-secondary)]" />
                        {releaseQrOpen ? "Hide release QR" : "Release QR for driver"}
                      </Button>
                    )}
                  </div>

                  {!dockKey && (
                    <div className="rounded-[8px] border border-[var(--status-warning-border,var(--border-default))] bg-[var(--bg-elevated)] p-3.5 text-[13px] text-[var(--text-secondary)]">
                      <span className="font-medium text-[var(--text-primary)]">
                        This browser is not the receiving dock for this load.
                      </span>{" "}
                      The release key exists only on the device that locked it, so payment can be
                      released from that device only. Neto's server cannot release it either. If the
                      key is lost, reject the load to refund the shipper, or wait for the hold to
                      expire (24h), when Fiber refunds it automatically.
                    </div>
                  )}

                  {releaseQrOpen && dockKey && carrierVerified && (
                    <div className="flex flex-col gap-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-4 sm:flex-row sm:items-center">
                      <div className="shrink-0 rounded-[6px] bg-white p-2.5">
                        <QRCodeSVG
                          value={claimUrl(load.id, dockKey.preimage)}
                          size={168}
                          level="M"
                          marginSize={2}
                          title={`Release key for load ${load.id}`}
                        />
                      </div>
                      <div className="space-y-1.5 text-[13px] text-[var(--text-secondary)]">
                        <div className="font-medium text-[var(--text-primary)]">
                          Driver scans this after inspection
                        </div>
                        <p>
                          The code carries the dock's release key. The driver's phone checks it
                          against the locked payment hash, then the carrier settles: on Neto's hosted
                          node with one tap, or on its own fnn node.
                        </p>
                        <p className="text-[12px] text-[var(--text-muted)]">
                          The key travels in the link fragment (#), which browsers do not send to
                          servers.
                        </p>
                      </div>
                    </div>
                  )}

                  {load.lastAttackError && (
                    <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-3.5 space-y-1 text-[13px]">
                      <div className="flex items-center gap-2 font-medium text-[var(--status-success-text)]">
                        <ShieldCheck className="h-4 w-4" />
                        Broker claim blocked by Fiber ({load.brokerAttackAttempts}× verified)
                      </div>
                      <div className="font-mono text-[12px] text-[var(--text-secondary)] break-all">
                        <code>{load.lastAttackError}</code>
                      </div>
                    </div>
                  )}
                </>
              )}

              {load.status === "SETTLED" && (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-[15px] font-semibold text-[var(--status-success-text)]">
                      <CheckCircle2 className="h-4 w-4" />
                      {load.settleElapsedMs != null
                        ? `Cleared atomically in ${load.settleElapsedMs}ms`
                        : "Settled atomically"}
                      {load.settledVia === "own-node" && (
                        <span className="text-[12px] font-normal text-[var(--text-secondary)]">
                          · carrier's own node
                        </span>
                      )}
                    </div>
                    <p className="text-[13px] text-[var(--text-secondary)]">
                      {load.inspection
                        ? `Seal ${load.inspection.sealNumber} · ${load.inspection.reeferTempF} · ${load.inspection.inspectorName}`
                        : "Carrier freight net and broker commission settled on Fiber."}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Link to="/receipts">
                      <Button size="md">Verify receipt</Button>
                    </Link>
                    {load.ckbExplorerUrl && (
                      <a href={load.ckbExplorerUrl} target="_blank" rel="noreferrer">
                        <Button variant="secondary" size="md">
                          Explorer
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Button>
                      </a>
                    )}
                  </div>
                </div>
              )}

              {load.status === "CANCELLED" && (
                <div className="text-[14px] text-[var(--text-secondary)]">
                  Cargo rejected at dock. Shipper escrow ({formatCkb(load.shipperTotalCkb)})
                  unlocked in{" "}
                  <strong className="text-[var(--text-primary)]">{load.cancelElapsedMs}ms</strong>.
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Payment breakdown
              </h2>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-[var(--border-subtle)] text-[13px] tabular-nums">
                <div className="flex items-center justify-between px-5 py-3">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">Carrier net</div>
                    <div className="text-[12px] text-[var(--text-muted)]">{load.carrierName}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-medium text-[var(--text-primary)]">
                      {formatCkb(load.carrierNetCkb)}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {formatUsd(load.carrierNetCkb, usdScale)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between px-5 py-3">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">
                      Broker hop fee ({(load.brokerFeeBps / 100).toFixed(1)}%)
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {load.brokerName} · 0 CKB custody
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-medium text-[var(--text-primary)]">
                      {formatCkb(load.brokerFeeCkb)}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {formatUsd(load.brokerFeeCkb, usdScale)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between px-5 py-3">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">Dock detention</div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {load.detentionTicksCount} direct ticks · 0% broker skim
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-medium text-[var(--text-primary)]">
                      {formatCkb(load.detentionTotalCkb)}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {formatUsd(load.detentionTotalCkb, usdScale)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between bg-[var(--bg-elevated)] px-5 py-3.5 font-semibold">
                  <span className="text-[var(--text-primary)]">Shipper total escrow</span>
                  <span className="text-[var(--text-primary)]">
                    {formatCkb(load.shipperTotalCkb)} ({formatUsd(load.shipperTotalCkb, usdScale)})
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Activity</h2>
              <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                {load.events.length} events
              </span>
            </CardHeader>
            <CardContent className="p-0">
              {load.events.length === 0 ? (
                <div className="px-5 py-8 text-center text-[13px] text-[var(--text-muted)]">
                  Lock escrow to start the settlement log.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {[...load.events].reverse().map((ev) => (
                    <div
                      key={ev.id}
                      className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          {ev.title}
                        </div>
                        <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                          {ev.detail}
                        </p>
                      </div>
                      <span className="shrink-0 text-[12px] text-[var(--text-muted)] tabular-nums">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* RIGHT RAIL (4 cols) */}
        <div className="lg:col-span-4 space-y-6">
          <Card>
            <CardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Route &amp; custody
              </h2>
            </CardHeader>
            <CardContent className="space-y-3 text-[13px]">
              {[
                {
                  role: "Shipper",
                  name: load.shipperName,
                  meta: formatCkb(load.shipperTotalCkb),
                  active: inFlight || load.status === "SETTLED",
                },
                {
                  role: "Broker relay",
                  name: load.brokerName,
                  meta: "0 CKB custody",
                  active: inFlight || load.status === "SETTLED",
                },
                {
                  role: "Carrier",
                  name: load.carrierName,
                  meta: formatCkb(load.carrierNetCkb),
                  active: load.status === "SETTLED",
                },
                {
                  role: "CKB L1 receipt",
                  name: matchedReceipt?.txStatus
                    ? `Status: ${matchedReceipt.txStatus}`
                    : "Pending POD",
                  meta: "FMCSA 371.3",
                  active: load.status === "SETTLED",
                },
              ].map((hop) => (
                <div key={hop.role} className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={cn(
                        "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                        hop.active ? "bg-[var(--status-success)]" : "bg-[var(--border-strong)]"
                      )}
                    />
                    <div className="min-w-0">
                      <div className="text-[12px] text-[var(--text-muted)]">{hop.role}</div>
                      <div className="truncate font-medium text-[var(--text-primary)]">
                        {hop.name}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 text-[12px] text-[var(--text-secondary)] tabular-nums">
                    {hop.meta}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>

          <RoleInvite loadId={load.id} />

          <Card>
            <CardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Settlement proof
              </h2>
            </CardHeader>
            <CardContent className="space-y-2.5 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">Hash H</span>
                {load.paymentHash ? (
                  <button
                    type="button"
                    onClick={() => copyValue("h", load.paymentHash!)}
                    className="inline-flex items-center gap-1 font-mono text-[var(--text-primary)] hover:text-[var(--accent-text)] cursor-pointer"
                  >
                    <code>{shortHash(load.paymentHash, 8, 6)}</code>
                    {copiedId === "h" ? (
                      <Check className="h-3 w-3 text-[var(--status-success)]" />
                    ) : (
                      <Copy className="h-3 w-3 text-[var(--text-muted)]" />
                    )}
                  </button>
                ) : (
                  <span className="text-[var(--text-muted)]">—</span>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">Release key R</span>
                {load.preimageRevealed ? (
                  <button
                    type="button"
                    onClick={() => copyValue("r", load.preimageRevealed!)}
                    className="inline-flex items-center gap-1 font-mono text-[var(--status-success-text)] hover:underline cursor-pointer"
                  >
                    <code>{shortHash(load.preimageRevealed, 8, 6)}</code>
                    {copiedId === "r" ? (
                      <Check className="h-3 w-3 text-[var(--status-success)]" />
                    ) : (
                      <Copy className="h-3 w-3 text-[var(--text-muted)]" />
                    )}
                  </button>
                ) : (
                  <span className="text-[var(--text-muted)]">
                    {load.status === "DRAFT"
                      ? "—"
                      : dockKey
                      ? "On this dock device"
                      : "On the dock's device"}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">CKB cell</span>
                {load.ckbReceiptTxHash && load.ckbExplorerUrl ? (
                  <a
                    href={load.ckbExplorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[var(--accent-text)] hover:underline"
                  >
                    <code>{shortHash(load.ckbReceiptTxHash, 8, 6)}</code>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-[var(--text-muted)]">—</span>
                )}
              </div>
            </CardContent>
          </Card>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-[13px] font-medium text-[var(--text-secondary)]">
                Active channels
              </h2>
              <Link to="/treasury" className="text-[12px] text-[var(--accent-text)] hover:underline">
                Manage →
              </Link>
            </div>
            <ChannelStrip channels={snapshot.channels} loadStatus={load.status} compact />
          </div>
        </div>
      </div>

      {/* Own fnn Node Modal */}
      <AnimatePresence>
        {ownNodeOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15, ease: EASE_OUT }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
            onClick={(e) => {
              if (e.target === e.currentTarget) setOwnNodeOpen(false);
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="own-node-title"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.97)" }}
              animate={{ opacity: 1, transform: "scale(1)" }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.97)" }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
              className="w-full max-w-xl rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
                <h2
                  id="own-node-title"
                  className="text-[15px] font-semibold text-[var(--text-primary)]"
                >
                  Settle on your own Fiber node
                </h2>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setOwnNodeOpen(false)}
                  className="rounded-[6px] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-4 p-5 text-[13px] text-[var(--text-secondary)]">
                <p>
                  A carrier with its own <code className="font-mono text-[var(--text-primary)]">fnn</code>{" "}
                  node settles without Neto's hosted node. The hash and key come from the dock's
                  release QR. The script checks SHA256(R) = H, calls{" "}
                  <code className="font-mono text-[var(--text-primary)]">settle_invoice</code> on the
                  carrier's node, then tells Neto so it can write the receipt cell.
                </p>

                <pre className="rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-3.5 font-mono text-[12px] text-[var(--text-primary)] overflow-x-auto">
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
                        <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "cli" ? "Copied" : "Copy command"}
                    </Button>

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
