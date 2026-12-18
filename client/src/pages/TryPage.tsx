import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowRight,
  Check,
  ExternalLink,
  KeyRound,
  Loader2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Truck,
  Warehouse,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { NetoApiError, dockInviteUrl, netoApi } from "@/lib/api";
import { getDockKey } from "@/lib/dock-key";
import { cn, formatAmount, shortHash } from "@/lib/utils";
import type { LoadRecord, SystemSnapshot } from "@/types";

interface TryPageProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (s: SystemSnapshot) => void;
}

/** Sample lanes. Carrier pay is in the usual spot range for the distance, not a quote. */
const LANES = [
  { origin: "Dallas, TX", destination: "Atlanta, GA", equipment: "53' Dry Van", carrierNet: 1650, miles: 780 },
  { origin: "Laredo, TX", destination: "Memphis, TN", equipment: "53' Reefer", carrierNet: 1800, miles: 735 },
  { origin: "Chicago, IL", destination: "Columbus, OH", equipment: "53' Dry Van", carrierNet: 950, miles: 355 },
  { origin: "Ontario, CA", destination: "Phoenix, AZ", equipment: "53' Dry Van", carrierNet: 900, miles: 325 },
] as const;

const FEE_BPS = 800;
const CARRIER_DOT = "99000001";
const STORAGE_KEY = "neto.try.loadId";

const IN_FLIGHT = new Set(["LOCKED", "AT_DOCK", "DETENTION"]);

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong. Try again.";
}

function StepRow({
  n,
  title,
  done,
  current,
  children,
}: {
  n: number;
  title: string;
  done: boolean;
  current: boolean;
  children?: ReactNode;
}) {
  return (
    <li className="flex gap-3 py-3.5 first:pt-0 last:pb-0">
      <span
        className={cn(
          "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold",
          done
            ? "bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
            : current
            ? "bg-[var(--accent)] text-[var(--accent-ink)]"
            : "border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
        )}
      >
        {done ? <Check className="h-3.5 w-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div
          className={cn(
            "text-[14px] font-medium",
            done || current ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
          )}
        >
          {title}
        </div>
        {current && children}
      </div>
    </li>
  );
}

function PhoneFrame({
  label,
  icon,
  children,
  footer,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-secondary)]">
        {icon}
        {label}
      </div>
      <div className="overflow-hidden rounded-[22px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-1.5 shadow-[var(--edge-hi)]">
        <div className="h-[640px] overflow-hidden rounded-[17px] bg-[var(--bg-canvas)]">{children}</div>
      </div>
      {footer}
    </div>
  );
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-[13px] leading-relaxed text-[var(--text-muted)]">
      {children}
    </div>
  );
}

/**
 * One screen where a visitor plays the dispatcher, the receiving dock and the driver of one real load.
 * The two phones are the real dock and claim pages in frames, so every step runs through the same code and the
 * same live Fiber nodes as a load booked from the Shipments page.
 */
export function TryPage({ snapshot, onSnapshot }: TryPageProps) {
  const [loadId, setLoadId] = useState<string | null>(() => localStorage.getItem(STORAGE_KEY));
  const [laneIndex, setLaneIndex] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attack, setAttack] = useState<string | null>(null);
  const [dockOnPhone, setDockOnPhone] = useState(false);
  const [showDockQr, setShowDockQr] = useState(false);
  const [driverOpen, setDriverOpen] = useState(false);
  const [showDriverQr, setShowDriverQr] = useState(false);
  const [dockInvite, setDockInvite] = useState<string | null>(null);

  const load: LoadRecord | undefined = useMemo(
    () => (loadId ? snapshot?.loads.find((l) => l.id === loadId) : undefined),
    [snapshot, loadId]
  );

  // The dock frame opens the invite link once. The link is read before the frame swaps the token.
  useEffect(() => {
    if (load && !dockInvite) setDockInvite(dockInviteUrl(load.id));
  }, [load, dockInvite]);

  const lane = LANES[laneIndex];
  const fee = (lane.carrierNet * FEE_BPS) / 10_000;

  const status = load?.status;
  const registered = !!load?.dockHash;
  const locked = !!load && (IN_FLIGHT.has(load.status) || load.status === "SETTLED");
  const atDock = status === "AT_DOCK" || status === "DETENTION";
  const verified = !!load?.carrierCheck?.match;
  const settled = status === "SETTLED";
  const cancelled = status === "CANCELLED";
  const dockKey = load ? getDockKey(load.id, load.dockHash ?? load.paymentHash) : null;
  const driverUrl =
    load && dockKey ? `${window.location.origin}/claim/${encodeURIComponent(load.id)}#r=${dockKey.preimage}` : null;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const createLoad = () =>
    run("create", async () => {
      const res = await netoApi.createLoad({
        origin: lane.origin,
        destination: lane.destination,
        equipment: lane.equipment,
        shipperName: "Redbird Produce (sample shipper)",
        brokerName: "Cinder Logistics (sample broker)",
        carrierName: "Mesa Line Trucking (sample carrier)",
        carrierDot: CARRIER_DOT,
        dockName: "Receiving dock, door 7",
        asset: "nUSD",
        carrierNetCkb: lane.carrierNet,
        brokerFeeBps: FEE_BPS,
        fundingMode: "pool",
        detentionFreeHours: 2,
        detentionRateCkbPerHour: 75,
      });
      onSnapshot(res.state);
      localStorage.setItem(STORAGE_KEY, res.load.id);
      setLoadId(res.load.id);
      setAttack(null);
      setDockOnPhone(false);
      setShowDockQr(false);
      setDriverOpen(false);
      setShowDriverQr(false);
      setDockInvite(dockInviteUrl(res.load.id));
    });

  const lockPayment = () =>
    run("lock", async () => {
      if (!load) return;
      try {
        const res = await netoApi.dispatchLoad(load.id);
        onSnapshot(res.state);
      } catch (err) {
        // The test channels drift one way as loads settle. Move balance back once, then lock again.
        if (err instanceof NetoApiError && err.code === "INSUFFICIENT_LIQUIDITY") {
          const moved = await netoApi.rebalanceChannels();
          onSnapshot(moved.state);
          const res = await netoApi.dispatchLoad(load.id);
          onSnapshot(res.state);
          return;
        }
        throw err;
      }
    });

  const stealAsBroker = () =>
    run("attack", async () => {
      if (!load) return;
      try {
        const res = await netoApi.simulateBrokerAttack(load.id);
        onSnapshot(res.state);
        setAttack(res.error);
      } catch (err) {
        setAttack(null);
        throw err;
      }
    });

  const startOver = () => {
    localStorage.removeItem(STORAGE_KEY);
    setLoadId(null);
    setAttack(null);
    setDockOnPhone(false);
    setShowDockQr(false);
    setDriverOpen(false);
    setShowDriverQr(false);
    setDockInvite(null);
    setError(null);
  };

  const events = load
    ? [...load.events].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 6)
    : [];

  const offline = !snapshot;

  return (
    <div className="mx-auto max-w-[1360px] space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      <header className="max-w-[760px] space-y-2">
        <div className="flex items-center gap-2 text-[12px] font-medium text-[var(--status-success-text)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-success)]" />
          Live on Fiber Network testnet. Every button moves real test funds through three Fiber nodes.
        </div>
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
          Run one load as all three parties
        </h1>
        <p className="text-[15px] leading-relaxed text-[var(--text-secondary)]">
          You play the dispatcher, the receiving dock and the driver, each on their own screen. The shipper's
          payment is locked before the truck leaves, only the dock's key can release it, and the broker's fee
          is paid in the same step. It takes about two minutes. To use your own phone for the dock or the
          driver, scan the code under that phone.
        </p>
      </header>

      {offline && (
        <div className="rounded-[10px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-[13px] text-[var(--status-warning-text)]">
          The Neto server and its Fiber nodes are not reachable right now. They run on the author's machine for
          this testnet prototype. The recorded run is in the README and the video.
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px_340px]">
        {/* Dispatcher */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-secondary)]">
            <Truck className="h-4 w-4" />
            Dispatcher (laptop)
          </div>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[12px] text-[var(--text-muted)]">
                  {load ? `Load #${load.id}` : "New load"}
                </div>
                <div className="truncate text-[16px] font-semibold text-[var(--text-primary)]">
                  {load ? `${load.origin} → ${load.destination}` : `${lane.origin} → ${lane.destination}`}
                </div>
              </div>
              {load && (
                <Badge
                  variant={
                    settled ? "settled" : cancelled ? "rejected" : status === "DETENTION" ? "detention" : locked ? "held" : "neutral"
                  }
                >
                  {settled
                    ? "Paid"
                    : cancelled
                    ? "Refunded"
                    : status === "DETENTION"
                    ? "Truck waiting, detention paying"
                    : atDock
                    ? "At the dock"
                    : locked
                    ? "Payment locked"
                    : "Draft"}
                </Badge>
              )}
            </CardHeader>
            <CardContent className="space-y-5">
              {!load && (
                <div className="space-y-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {LANES.map((l, i) => (
                      <button
                        key={l.origin + l.destination}
                        type="button"
                        onClick={() => setLaneIndex(i)}
                        className={cn(
                          "rounded-[10px] border px-3 py-2.5 text-left transition-colors",
                          i === laneIndex
                            ? "border-[var(--accent-border)] bg-[var(--accent-soft)]"
                            : "border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                        )}
                      >
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          {l.origin} → {l.destination}
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)]">
                          {l.equipment} · {l.miles} mi · {formatAmount(l.carrierNet, "nUSD")}
                        </div>
                      </button>
                    ))}
                  </div>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    nUSD is a test dollar token issued on CKB testnet for this project. Carrier pay is in the usual
                    spot range for each distance, not a quote.
                  </p>
                </div>
              )}

              <dl className="grid grid-cols-3 gap-2">
                {[
                  {
                    k: "Shipper locks",
                    v: formatAmount(load ? load.shipperTotalCkb : lane.carrierNet + fee, "nUSD"),
                    s: "before the truck moves",
                  },
                  {
                    k: "Broker earns",
                    v: formatAmount(load ? load.brokerFeeCkb : fee, "nUSD"),
                    s: `${(FEE_BPS / 100).toFixed(0)}% fee, holds nothing`,
                  },
                  {
                    k: "Carrier gets",
                    v: formatAmount(load ? load.carrierNetCkb : lane.carrierNet, "nUSD"),
                    s:
                      load && load.detentionTotalCkb > 0
                        ? `+${formatAmount(load.detentionTotalCkb, "nUSD")} detention`
                        : "+ detention if the truck waits",
                  },
                ].map((m) => (
                  <div
                    key={m.k}
                    className="rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2.5"
                  >
                    <dt className="text-[12px] text-[var(--text-muted)]">{m.k}</dt>
                    <dd className="mt-0.5 text-[16px] font-semibold tabular-nums text-[var(--text-primary)]">{m.v}</dd>
                    <dd className="text-[11px] text-[var(--text-muted)]">{m.s}</dd>
                  </div>
                ))}
              </dl>

              <ol className="divide-y divide-[var(--border-subtle)]">
                <StepRow n={1} title="Book the load" done={!!load} current={!load}>
                  <Button size="lg" onClick={createLoad} disabled={busy !== null || offline}>
                    {busy === "create" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                    {busy === "create" ? "Booking…" : "Book this load"}
                  </Button>
                </StepRow>

                <StepRow
                  n={2}
                  title="The dock makes its release key"
                  done={registered}
                  current={!!load && !registered && !cancelled}
                >
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    On the dock phone, tap <strong>Create key on this device</strong>. The key stays on that phone. Neto only
                    receives its hash.
                  </p>
                </StepRow>

                <StepRow
                  n={3}
                  title="Lock the shipper's payment on Fiber"
                  done={locked}
                  current={registered && status === "DRAFT"}
                >
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    One hold invoice runs shipper → broker → carrier, locked to the dock's hash. The broker's fee is
                    its routing fee on that payment.
                  </p>
                  <Button size="lg" onClick={lockPayment} disabled={busy !== null}>
                    {busy === "lock" ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                    {busy === "lock" ? "Locking on Fiber…" : `Lock ${formatAmount(load?.shipperTotalCkb ?? 0, "nUSD")}`}
                  </Button>
                </StepRow>

                <StepRow
                  n={4}
                  title="Try to take the money as the broker"
                  done={!!attack || (!!load && load.brokerAttackAttempts > 0)}
                  current={!!load && IN_FLIGHT.has(load.status) && !attack && load.brokerAttackAttempts === 0}
                >
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    The broker's own Fiber node tries to claim the payment with a forged key. Optional, and you can
                    run it at any point while the payment is locked.
                  </p>
                  <Button variant="dangerOutline" onClick={stealAsBroker} disabled={busy !== null}>
                    {busy === "attack" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
                    {busy === "attack" ? "Broker node is trying…" : "Steal it as the broker"}
                  </Button>
                </StepRow>

                <StepRow
                  n={5}
                  title="Truck arrives: the dock checks the carrier"
                  done={verified || settled}
                  current={locked && !settled && !verified && !cancelled}
                >
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    On the dock phone, tap <strong>Truck has arrived</strong>, then enter USDOT{" "}
                    <span className="font-mono">{CARRIER_DOT}</span>. A few seconds later the detention meter starts
                    paying the carrier by the minute. Any other USDOT number is refused as a possible
                    double-brokered load.
                  </p>
                </StepRow>

                <StepRow n={6} title="Release payment" done={settled} current={atDock && verified}>
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Either the dock signs and releases, or the driver opens the dock's release code on their
                    phone. Use any seal number and inspector name.
                  </p>
                </StepRow>
              </ol>

              {(attack || (load && load.lastAttackError && load.brokerAttackAttempts > 0)) && (
                <div className="flex gap-2.5 rounded-[10px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3.5 py-3 text-[13px] text-[var(--status-success-text)]">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium">Fiber refused the broker. The payment stayed locked.</div>
                    <div className="mt-1 break-words font-mono text-[12px] opacity-90">
                      {attack ?? load?.lastAttackError}
                    </div>
                  </div>
                </div>
              )}

              {settled && load && (
                <div className="space-y-3 rounded-[10px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3.5">
                  <div className="text-[15px] font-semibold text-[var(--status-success-text)]">
                    Paid in {load.settleElapsedMs ?? "–"} ms. Carrier +
                    {formatAmount(load.carrierNetCkb + load.detentionTotalCkb, "nUSD")}, broker +
                    {formatAmount(load.brokerFeeCkb, "nUSD")}.
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {load.ckbExplorerUrl ? (
                      <a href={load.ckbExplorerUrl} target="_blank" rel="noreferrer">
                        <Button variant="secondary" size="sm">
                          Receipt on CKB {shortHash(load.ckbReceiptTxHash)}
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Button>
                      </a>
                    ) : (
                      <span className="text-[12px] text-[var(--status-success-text)]">
                        {load.events.some((e) => e.title === "CKB receipt not written")
                          ? "The CKB node did not answer, so no receipt cell was written for this load."
                          : load.events.some((e) => e.title === "CKB receipt delayed")
                          ? "The CKB node is slow to answer. Neto keeps trying to write the receipt cell…"
                          : "Writing the receipt cell on CKB…"}
                      </span>
                    )}
                    <Link to={`/live?load=${encodeURIComponent(load.id)}`}>
                      <Button variant="secondary" size="sm">
                        Full load record
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </Link>
                  </div>
                </div>
              )}

              {cancelled && (
                <div className="rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--text-secondary)]">
                  The hold was cancelled, so the shipper's payment went back. Nobody was paid.
                </div>
              )}

              {error && (
                <div className="rounded-[10px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-3 text-[13px] text-[var(--status-danger-text)]">
                  {error}
                </div>
              )}

              {load && (
                <div className="flex justify-end">
                  <Button variant="ghost" size="sm" onClick={startOver} disabled={busy !== null}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    Start a new load
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {events.length > 0 && (
            <Card>
              <CardHeader>
                <div className="text-[14px] font-semibold text-[var(--text-primary)]">What the nodes did</div>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  {events.map((e) => (
                    <li key={e.id} className="flex gap-3">
                      <span
                        className={cn(
                          "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                          e.kind === "attack_blocked"
                            ? "bg-[var(--status-danger)]"
                            : e.kind === "settled" || e.kind === "receipt"
                            ? "bg-[var(--status-success)]"
                            : e.kind === "detention"
                            ? "bg-[var(--status-warning)]"
                            : "bg-[var(--accent)]"
                        )}
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">{e.title}</div>
                        <div className="line-clamp-2 text-[12px] text-[var(--text-muted)]">{e.detail}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Dock phone */}
        <PhoneFrame
          label="Receiving dock (phone)"
          icon={<Warehouse className="h-4 w-4" />}
          footer={
            load && !registered && !dockOnPhone && dockInvite ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowDockQr((v) => !v)}
                  className="flex items-center gap-1.5 text-[12px] text-[var(--accent-text)] hover:underline"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  {showDockQr ? "Hide code" : "Use my own phone as the dock"}
                </button>
                {showDockQr && (
                  <div className="space-y-2 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-3">
                    <div className="mx-auto w-fit rounded-[8px] bg-white p-2">
                      <QRCodeSVG value={dockInvite} size={148} level="M" marginSize={1} />
                    </div>
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Scan it, then tap the button below. The dock link works on one device only.
                    </p>
                    <Button size="sm" variant="secondary" className="w-full" onClick={() => setDockOnPhone(true)}>
                      I opened it on my phone
                    </Button>
                  </div>
                )}
              </div>
            ) : null
          }
        >
          {!load ? (
            <Waiting>
              <Warehouse className="h-6 w-6" />
              Book a load first. The dock's page opens here.
            </Waiting>
          ) : dockOnPhone ? (
            <Waiting>
              <Smartphone className="h-6 w-6" />
              The dock is on your phone now. Its release key lives there, not in this browser.
            </Waiting>
          ) : dockInvite ? (
            <iframe key={`dock-${load.id}`} title="Receiving dock" src={dockInvite} className="h-full w-full border-0" />
          ) : (
            <iframe
              key={`dock-${load.id}-plain`}
              title="Receiving dock"
              src={`/dock/${encodeURIComponent(load.id)}`}
              className="h-full w-full border-0"
            />
          )}
        </PhoneFrame>

        {/* Driver phone */}
        <PhoneFrame
          label="Driver (phone)"
          icon={<Smartphone className="h-4 w-4" />}
          footer={
            driverUrl && atDock && verified ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowDriverQr((v) => !v)}
                  className="flex items-center gap-1.5 text-[12px] text-[var(--accent-text)] hover:underline"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  {showDriverQr ? "Hide code" : "Scan the release code with my own phone"}
                </button>
                {showDriverQr && (
                  <div className="mx-auto w-fit rounded-[8px] bg-white p-2">
                    <QRCodeSVG value={driverUrl} size={148} level="M" marginSize={1} />
                  </div>
                )}
              </div>
            ) : null
          }
        >
          {driverOpen && driverUrl ? (
            <iframe key={`driver-${load?.id}`} title="Driver" src={driverUrl} className="h-full w-full border-0" />
          ) : (
            <Waiting>
              <Truck className="h-6 w-6" />
              {!load || !locked
                ? "The driver's phone receives the release code at the dock."
                : settled
                ? "Paid. The driver did not need an app, an account or a wallet."
                : !(atDock && verified)
                ? "Waiting at the dock. Once the dock has checked the carrier, it shows the driver a release code."
                : dockOnPhone
                ? "Scan the release code on your dock phone with a second phone."
                : "The dock is showing its release code."}
              {load && atDock && verified && !dockOnPhone && driverUrl && (
                <Button size="sm" onClick={() => setDriverOpen(true)}>
                  Scan the dock's code
                </Button>
              )}
            </Waiting>
          )}
        </PhoneFrame>
      </div>

      <p className="max-w-[760px] text-[12px] leading-relaxed text-[var(--text-muted)]">
        In this demo the two phones share one browser, so the release key the dock makes is also in this
        browser's storage. On real devices it exists only on the dock's phone. The shipper, broker and carrier
        nodes all run on the author's machine for this testnet prototype. A carrier can also settle on its own
        Fiber node; the README shows how.
      </p>
    </div>
  );
}
