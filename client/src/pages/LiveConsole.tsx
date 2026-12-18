import { Suspense, lazy, useEffect, useState } from "react";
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
  Loader2,
  Lock,
  ShieldCheck,
  ShieldAlert,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { QRCodeSVG } from "qrcode.react";
import { ChannelStrip } from "@/components/ChannelStrip";
import { MoneyTrail } from "@/components/MoneyTrail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { carrierInviteUrl, dockInviteUrl, getToken, ingestOwnerRecovery, netoApi, ownerRecoveryUrl } from "@/lib/api";
import {
  CUSTODY_SENTENCE,
  cn,
  explorerTxUrl,
  formatAmount,
  formatHoldCountdown,
  shortAddress,
  shortHash,
  wasHoldExpired,
} from "@/lib/utils";
import type { LoadRecord, LoadStatus, SystemSnapshot } from "@/types";

// The wallet connector is large. It only downloads when a wallet-funded draft is open.
const FundPanel = lazy(() => import("@/components/FundPanel"));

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
  const [searchParams] = useSearchParams();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [ownNodeOpen, setOwnNodeOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const reduceMotion = useReducedMotion();

  // A recovery link (#o=<owner token>) stores the token for this load and strips the fragment.
  const [, setTokenTick] = useState(0);
  const loadParam = searchParams.get("load");
  useEffect(() => {
    if (loadParam && ingestOwnerRecovery(loadParam)) setTokenTick((n) => n + 1);
  }, [loadParam]);

  // Drives the hold countdown. It only shows hours and minutes, so a slow tick is enough.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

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
  const matchedReceipt = snapshot.receipts.find((r) => r.txHash === load.ckbReceiptTxHash);

  // The dispatcher's browser never holds the release key R: the dock makes it on its own device.
  const isOwner = !!getToken(load.id, "owner");
  const inviteUrl = dockInviteUrl(load.id);
  const hashForCmd = load.paymentHash ?? load.dockHash ?? "<H from the dock>";
  const apiBase = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:4000";
  const ownNodeCmd = `node scripts/own-carrier-settle.mjs --rpc http://127.0.0.1:8247 --hash ${hashForCmd} --preimage <R from the dock's release QR> --api ${apiBase} --load ${load.id}`;
  const lastCheck = load.carrierCheck ?? null;
  const clockLabel =
    snapshot.demoClockLabel || "Testnet clock: 2 h of free time = 5 s, one detention tick = one minute";
  const dockReady = !!load.dockHash;
  const walletFunded = load.fundingMode === "wallet";
  const fundingVerified = load.funding?.status === "verified";
  const fundingOk = !walletFunded || fundingVerified;
  // A wallet-funded load pays the carrier on chain, so the carrier confirms the address itself before the lock.
  const carrierConfirmed = !walletFunded || !!load.carrierAddressConfirmedAt;
  const carrierLink = carrierInviteUrl(load.id);
  const canLock = isOwner && dockReady && fundingOk && carrierConfirmed;
  const draftHeading = !fundingOk ? "Fund this load" : !dockReady ? "Waiting for the dock" : "Ready to lock escrow";
  const hashH = load.paymentHash ?? load.dockHash;
  const recoveryUrl = isOwner ? ownerRecoveryUrl(load.id) : null;
  const holdLeft = inFlight && load.holdExpiresAt ? formatHoldCountdown(load.holdExpiresAt, now) : null;
  const holdDue = inFlight && !!load.holdExpiresAt && holdLeft === null;
  const expiredCancel = wasHoldExpired(load);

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
        </div>
      </div>

      {actionError && (
        <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-[13px] text-[var(--status-danger-text)] sm:flex-row sm:items-center sm:justify-between">
          <span>{actionError}</span>
          {actionError.toLowerCase().includes("liquidity") && snapshot.demoTools === true && (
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

      <p className="text-[12px] text-[var(--text-muted)]">{clockLabel}</p>

      {/* Main 2-Column SaaS Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* LEFT COLUMN (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                {load.status === "DRAFT"
                  ? draftHeading
                  : load.status === "LOCKED"
                  ? "In escrow, truck on the way"
                  : load.status === "AT_DOCK" || load.status === "DETENTION"
                  ? "At the receiving dock"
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
                <div className="space-y-5">
                  {walletFunded ? (
                    <section aria-labelledby="fund-title" className="space-y-3">
                      <h3 id="fund-title" className="text-[13px] font-semibold text-[var(--text-primary)]">
                        1. Fund the load
                      </h3>
                      {load.funding ? (
                        <div className="space-y-1.5 rounded-[8px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-[13px] text-[var(--status-success-text)]">
                          <div className="flex items-center gap-2 font-medium">
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            Deposit verified: {formatAmount(load.funding.amountCkb, "CKB")}
                          </div>
                          <a
                            href={load.funding.explorerTxUrl || explorerTxUrl(load.funding.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[12px] hover:underline"
                          >
                            <code>{shortHash(load.funding.txHash, 10, 8)}</code>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <p className="text-[12px] text-[var(--text-secondary)]">{CUSTODY_SENTENCE}</p>
                        </div>
                      ) : (
                        <Suspense
                          fallback={
                            <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]" role="status">
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Loading wallet options…
                            </div>
                          }
                        >
                          <FundPanel load={load} deposit={snapshot.deposit} isOwner={isOwner} onSnapshot={onSnapshot} />
                        </Suspense>
                      )}
                    </section>
                  ) : (
                    <p className="text-[13px] text-[var(--text-secondary)]">
                      {load.asset === "nUSD"
                        ? "nUSD is a test stablecoin funded from Neto's test pool."
                        : "This load is funded from Neto's test pool, so no deposit is needed."}
                    </p>
                  )}

                  <section aria-labelledby="dock-title" className="space-y-3">
                    <h3 id="dock-title" className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {walletFunded ? "2. The dock's release key" : "1. The dock's release key"}
                    </h3>
                    <div
                      className={cn(
                        "flex items-start gap-2 text-[13px]",
                        dockReady ? "text-[var(--status-success-text)]" : "text-[var(--text-secondary)]"
                      )}
                    >
                      {dockReady ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      ) : (
                        <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                      )}
                      <span>
                        {dockReady
                          ? `The dock registered its release key (H ${shortHash(load.dockHash, 8, 6)}).`
                          : "The dock has not registered its release key yet. This page updates by itself when it does."}
                      </span>
                    </div>

                    {inviteUrl ? (
                      <div className="flex flex-col gap-4 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:flex-row sm:items-center">
                        <div className="shrink-0 self-start rounded-[6px] bg-white p-2.5">
                          <QRCodeSVG
                            value={inviteUrl}
                            size={148}
                            level="M"
                            marginSize={2}
                            title={`Dock invite for load ${load.id}`}
                          />
                        </div>
                        <div className="min-w-0 space-y-2.5 text-[13px] text-[var(--text-secondary)]">
                          <div className="font-medium text-[var(--text-primary)]">Dock invite</div>
                          <p>
                            Open this on the receiving dock's phone. It creates the release key there
                            and registers only its hash. The access token sits after the # in the
                            link, which browsers do not send to servers.
                          </p>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => copyValue("dock-invite", inviteUrl)}
                          >
                            {copiedId === "dock-invite" ? (
                              <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedId === "dock-invite" ? "Copied" : "Copy dock link"}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[13px] text-[var(--text-secondary)]">
                        The dock invite is only kept in the browser that created this load. Open the
                        load there to share it.
                      </p>
                    )}
                  </section>

                  {walletFunded && (
                    <section aria-labelledby="carrier-title" className="space-y-3">
                      <h3 id="carrier-title" className="text-[13px] font-semibold text-[var(--text-primary)]">
                        3. Where the carrier gets paid
                      </h3>
                      <div
                        className={`flex items-start gap-2 rounded-[8px] border px-3.5 py-3 text-[13px] ${
                          load.carrierAddressConfirmedAt
                            ? "border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
                            : "border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {load.carrierAddressConfirmedAt ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                        ) : (
                          <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                        )}
                        <span>
                          {load.carrierAddressConfirmedAt
                            ? `The carrier confirmed its payout address (${shortAddress(load.carrierAddress)}). You cannot change it.`
                            : "The carrier has not confirmed where it gets paid. This page updates by itself when it does."}
                        </span>
                      </div>
                      {!load.carrierAddressConfirmedAt &&
                        (carrierLink ? (
                          <div className="space-y-2 text-[13px] text-[var(--text-secondary)]">
                            <p>
                              Send this link to the carrier. The carrier enters its own wallet address there, so the
                              money cannot be sent to an address the dispatcher chose. The token sits after the # in
                              the link, which browsers do not send to servers.
                            </p>
                            <Button size="sm" variant="secondary" onClick={() => copyValue("carrier-invite", carrierLink)}>
                              {copiedId === "carrier-invite" ? (
                                <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              {copiedId === "carrier-invite" ? "Copied" : "Copy carrier link"}
                            </Button>
                          </div>
                        ) : (
                          <p className="text-[13px] text-[var(--text-secondary)]">
                            The carrier link is only kept in the browser that created this load. Open the load there
                            to share it.
                          </p>
                        ))}
                    </section>
                  )}

                  <section aria-labelledby="lock-title" className="space-y-3">
                    <h3 id="lock-title" className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {walletFunded ? "4. Lock escrow" : "2. Lock escrow"}
                    </h3>
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <p className="max-w-[48ch] text-[14px] text-[var(--text-secondary)]">
                        Lock{" "}
                        <strong className="text-[var(--text-primary)]">
                          {formatAmount(load.shipperTotalCkb, load.asset)}
                        </strong>{" "}
                        across Shipper → Broker ({(load.brokerFeeBps / 100).toFixed(1)}%) → Carrier.{" "}
                        {canLock
                          ? "Everything is in place."
                          : !isOwner
                          ? "Only the browser that created the load can lock it."
                          : !fundingOk && !dockReady
                          ? "This needs the verified deposit and the dock's key."
                          : !fundingOk
                          ? "This needs the verified deposit."
                          : !dockReady
                          ? "This needs the dock's key."
                          : "This needs the carrier to confirm where it gets paid."}
                      </p>
                      <Button
                        size="lg"
                        disabled={busyAction !== null || !canLock}
                        onClick={() => runAction("dispatch", () => netoApi.dispatchLoad(load.id))}
                      >
                        <Lock className="h-4 w-4" />
                        {busyAction === "dispatch" ? "Locking escrow…" : "Lock escrow"}
                      </Button>
                    </div>
                  </section>

                  {isOwner && (
                    <div className="border-t border-[var(--border-subtle)] pt-4">
                      {confirmCancel ? (
                        <div className="flex flex-col gap-3 text-[13px] text-[var(--text-secondary)] sm:flex-row sm:items-center sm:justify-between">
                          <span className="max-w-[56ch]">
                            {load.funding
                              ? "Cancel this draft? Neto refunds the deposit on chain to the address that paid, minus a small network fee."
                              : "Cancel this draft? Nothing has been paid, so nothing needs refunding."}
                          </span>
                          <div className="flex shrink-0 gap-2">
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busyAction !== null}
                              onClick={() => {
                                void runAction("cancel", () => netoApi.cancelLoad(load.id)).then(() =>
                                  setConfirmCancel(false)
                                );
                              }}
                            >
                              {busyAction === "cancel" ? "Cancelling…" : "Cancel draft"}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setConfirmCancel(false)}>
                              Keep it
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="dangerOutline"
                          disabled={busyAction !== null}
                          onClick={() => setConfirmCancel(true)}
                        >
                          Cancel draft
                        </Button>
                      )}
                    </div>
                  )}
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
                          +{formatAmount(load.detentionTotalCkb, load.asset)}
                        </strong>
                      </div>
                    </div>
                  )}

                  {load.holdExpiresAt && (
                    <div className="flex items-start gap-2.5 rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-[13px] text-[var(--status-warning-text)]">
                      <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                      <div className="space-y-0.5">
                        <div className="font-medium tabular-nums" role="timer">
                          {holdLeft ? `Hold expires in ${holdLeft}` : "The hold has run out"}
                        </div>
                        <p className="text-[12px]">
                          {holdDue
                            ? "Neto is cancelling the payment now and refunding the deposit."
                            : "If the dock has not released the key by then, Neto cancels the payment and refunds the deposit."}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        Carrier at the door
                      </div>
                      <span className="text-[12px] text-[var(--text-muted)]">
                        Payee: {load.carrierName}
                      </span>
                    </div>
                    {lastCheck ? (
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
                            : `${lastCheck.presentedDot} is not the payee (${lastCheck.expectedDot}). Possible double-brokered load: the dock keeps its key, so nobody can claim the payment.`}
                        </span>
                      </div>
                    ) : (
                      <p className="text-[13px] text-[var(--text-secondary)]">
                        {load.status === "LOCKED"
                          ? "Waiting for the truck. The dock confirms arrival and checks the USDOT number on its phone."
                          : "Not checked yet. Release stays locked until the dock checks the carrier."}
                      </p>
                    )}
                  </div>

                  <p className="text-[13px] text-[var(--text-secondary)]">
                    The dock releases payment from its own phone with a key this browser never
                    holds, or rejects the cargo to send the escrow back.
                    {walletFunded && " A rejected load is refunded on chain to the address that paid."}
                  </p>

                  {inviteUrl && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => copyValue("dock-invite", inviteUrl)}
                    >
                      {copiedId === "dock-invite" ? (
                        <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "dock-invite" ? "Copied" : "Copy dock link"}
                    </Button>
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
                  {expiredCancel ? (
                    <>
                      The hold expired. Nobody released the key in time, so Neto cancelled the payment
                      {walletFunded && load.funding ? " and refunds the deposit on chain to the address that paid" : ""}.
                    </>
                  ) : load.cancelElapsedMs != null ? (
                    <>
                      Cargo rejected at dock. Shipper escrow ({formatAmount(load.shipperTotalCkb, load.asset)})
                      unlocked in{" "}
                      <strong className="text-[var(--text-primary)]">{load.cancelElapsedMs}ms</strong>.
                    </>
                  ) : (
                    "Draft cancelled before escrow was locked."
                  )}
                  {walletFunded && load.funding && !expiredCancel && " The deposit goes back on chain to the address that paid, see the money trail."}
                  {walletFunded && load.funding && expiredCancel && " See the money trail for the refund."}
                </div>
              )}
            </CardContent>
          </Card>

          <MoneyTrail
            load={load}
            isOwner={isOwner}
            busy={busyAction !== null}
            onRetryPayout={() => runAction("payout-retry", () => netoApi.retryPayout(load.id))}
            onRetryRefund={() => runAction("refund-retry", () => netoApi.retryRefund(load.id))}
          />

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
                      {formatAmount(load.carrierNetCkb, load.asset)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between px-5 py-3">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">
                      Broker hop fee ({(load.brokerFeeBps / 100).toFixed(1)}%)
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {load.brokerName} · 0 {load.asset} custody
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-medium text-[var(--text-primary)]">
                      {formatAmount(load.brokerFeeCkb, load.asset)}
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
                      {formatAmount(load.detentionTotalCkb, load.asset)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between bg-[var(--bg-elevated)] px-5 py-3.5 font-semibold">
                  <span className="text-[var(--text-primary)]">Shipper total escrow</span>
                  <span className="text-[var(--text-primary)]">
                    {formatAmount(load.shipperTotalCkb, load.asset)}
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
                  meta: formatAmount(load.shipperTotalCkb, load.asset),
                  active: inFlight || load.status === "SETTLED",
                },
                {
                  role: "Broker relay",
                  name: load.brokerName,
                  meta: `0 ${load.asset} custody`,
                  active: inFlight || load.status === "SETTLED",
                },
                {
                  role: "Carrier",
                  name: load.carrierName,
                  meta: formatAmount(load.carrierNetCkb, load.asset),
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

          <Card>
            <CardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Settlement proof
              </h2>
            </CardHeader>
            <CardContent className="space-y-2.5 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">Hash H</span>
                {hashH ? (
                  <button
                    type="button"
                    onClick={() => copyValue("h", hashH)}
                    className="inline-flex items-center gap-1 font-mono text-[var(--text-primary)] hover:text-[var(--accent-text)] cursor-pointer"
                  >
                    <code>{shortHash(hashH, 8, 6)}</code>
                    {copiedId === "h" ? (
                      <Check className="h-3 w-3 text-[var(--status-success)]" />
                    ) : (
                      <Copy className="h-3 w-3 text-[var(--text-muted)]" />
                    )}
                  </button>
                ) : (
                  <span className="text-[var(--text-muted)]">n/a</span>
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
                    {load.status === "DRAFT" ? "—" : "On the dock's device"}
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
                  <span className="text-[var(--text-muted)]">n/a</span>
                )}
              </div>
            </CardContent>
          </Card>

          {recoveryUrl && (
            <Card>
              <CardHeader>
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Open on another device</h2>
              </CardHeader>
              <CardContent className="space-y-3 text-[13px] text-[var(--text-secondary)]">
                <p>
                  This link gives owner access to this load, so you can fund, lock or cancel it from another
                  device. Keep it private. Anyone who has it can act as the owner.
                </p>
                <Button size="sm" variant="secondary" onClick={() => copyValue("recovery", recoveryUrl)}>
                  {copiedId === "recovery" ? (
                    <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                  ) : (
                    <KeyRound className="h-3.5 w-3.5" />
                  )}
                  {copiedId === "recovery" ? "Copied" : "Copy recovery link"}
                </Button>
              </CardContent>
            </Card>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-[13px] font-medium text-[var(--text-secondary)]">
                Active channels
              </h2>
              <Link to="/treasury" className="text-[12px] text-[var(--accent-text)] hover:underline">
                Manage channels
              </Link>
            </div>
            <ChannelStrip
              channels={snapshot.channels.filter((c) => c.asset === load.asset)}
              loadStatus={load.status}
              compact
            />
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
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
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
              className="w-full max-w-xl rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)]"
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
