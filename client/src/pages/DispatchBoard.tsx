import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ExternalLink, Plus, Upload, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { Totals } from "@/components/Totals";
import {
  CUSTODY_SENTENCE,
  addToTotals,
  assetName,
  cn,
  formatAmount,
  looksLikeTestnetAddress,
  shortHash,
  type AssetTotals,
} from "@/lib/utils";
import type { Asset, LoadRecord, LoadStatus, SystemSnapshot } from "@/types";

interface DispatchBoardProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1];

const BROKER_NAME_KEY = "neto.brokerName";

/** A CKB cell needs at least 61 CKB, so a smaller deposit, payout or refund would fail on chain. */
const MIN_WALLET_CARRIER_PAY = 100;

type FilterTab = "all" | "active" | "settled" | "draft" | "tests";

const IN_FLIGHT_STATUSES = ["LOCKED", "AT_DOCK", "DETENTION"];

/** Early runs in small CKB amounts, from before the nUSD channels opened. Kept, but out of the main list. */
const isCkbTestRun = (l: { asset: string; status: string }) =>
  l.asset === "CKB" && !IN_FLIGHT_STATUSES.includes(l.status);

function loadStatusBadge(status: LoadStatus) {
  switch (status) {
    case "DRAFT":
      return <Badge variant="neutral">Draft</Badge>;
    case "LOCKED":
      return <Badge variant="held">In escrow</Badge>;
    case "AT_DOCK":
      return <Badge variant="held">At dock</Badge>;
    case "DETENTION":
      return <Badge variant="detention">Detention</Badge>;
    case "SETTLED":
      return <Badge variant="settled">Settled</Badge>;
    case "CANCELLED":
      return <Badge variant="rejected">Cancelled</Badge>;
  }
}

export function DispatchBoard({ snapshot, onSnapshot }: DispatchBoardProps) {
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const [filter, setFilter] = useState<FilterTab>("all");
  const [page, setPage] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [shipperName, setShipperName] = useState("");
  const [brokerName, setBrokerName] = useState(() => localStorage.getItem(BROKER_NAME_KEY) ?? "");
  const [carrierLegalName, setCarrierLegalName] = useState("");
  const [carrierDot, setCarrierDot] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [equipment, setEquipment] = useState("");
  const [dockName, setDockName] = useState("");
  // nUSD is the default: freight settles in a dollar-pegged unit. CKB stays for loads funded from a connected wallet.
  const [asset, setAsset] = useState<Asset>("nUSD");
  const [carrierNetCkb, setCarrierNetCkb] = useState<number | "">("");
  const serverHasNusd = snapshot ? snapshot.assets.includes("nUSD") : true;
  useEffect(() => {
    if (!serverHasNusd) setAsset("CKB");
  }, [serverHasNusd]);
  const [brokerFeePct, setBrokerFeePct] = useState<number | "">("");
  const [carrierAddress, setCarrierAddress] = useState("");
  const [detentionFreeHours, setDetentionFreeHours] = useState<number | "">(2);
  const [detentionRateCkbPerHour, setDetentionRateCkbPerHour] = useState<number | "">("");

  const loads = snapshot?.loads ?? [];
  const receipts = snapshot?.receipts ?? [];

  const metrics = useMemo(() => {
    // Every total is kept per asset, so CKB and nUSD never share a number.
    const activeEscrow: AssetTotals = {};
    for (const l of loads) {
      if (["LOCKED", "AT_DOCK", "DETENTION"].includes(l.status)) addToTotals(activeEscrow, l.asset, l.shipperTotalCkb);
    }
    const settledVolume: AssetTotals = {};
    for (const r of receipts) {
      if (r.source !== "SIMULATED_P1_STUB") addToTotals(settledVolume, r.asset, r.shipperPaidCkb);
    }
    const settledCount = receipts.filter((r) => r.source !== "SIMULATED_P1_STUB").length;
    // Count each load once: from its on-chain receipt when it has one, otherwise from the
    // load itself (in flight, or cancelled after detention was already paid).
    const realReceipts = receipts.filter((r) => r.source !== "SIMULATED_P1_STUB");
    const receiptLoadIds = new Set(realReceipts.map((r) => r.loadId));
    const liveDetention: AssetTotals = {};
    for (const r of realReceipts) addToTotals(liveDetention, r.asset, r.detentionTotalCkb);
    for (const l of loads) {
      if (!receiptLoadIds.has(l.id)) addToTotals(liveDetention, l.asset, l.detentionTotalCkb);
    }

    return {
      activeEscrow,
      settledVolume,
      settledCount,
      liveDetention,
    };
  }, [loads, receipts]);

  // Money in motion first, then loads waiting to start, then finished, then cancelled.
  const filteredLoads = useMemo(() => {
    const rank = (s: string) =>
      ["LOCKED", "AT_DOCK", "DETENTION"].includes(s) ? 0 : s === "DRAFT" ? 1 : s === "SETTLED" ? 2 : 3;
    return loads
      .filter((l) => {
        if (filter === "tests") return isCkbTestRun(l);
        if (isCkbTestRun(l)) return false;
        if (filter === "active") return ["LOCKED", "AT_DOCK", "DETENTION"].includes(l.status);
        if (filter === "settled") return l.status === "SETTLED";
        if (filter === "draft") return l.status === "DRAFT" || l.status === "CANCELLED";
        return true;
      })
      .sort((a, b) => rank(a.status) - rank(b.status) || b.createdAt.localeCompare(a.createdAt));
  }, [loads, filter]);

  const PAGE_SIZE = 10;
  const pageCount = Math.max(1, Math.ceil(filteredLoads.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageLoads = filteredLoads.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  const netNum = Number(carrierNetCkb) || 0;
  const feeNum = Number(brokerFeePct) || 0;
  const previewDigits = asset === "nUSD" ? 6 : 2;
  const previewBrokerFee = Number(((netNum * feeNum) / 100).toFixed(previewDigits));
  const previewTotalLock = Number((netNum + previewBrokerFee).toFixed(previewDigits));
  const nusdAvailable = (snapshot?.assets ?? ["CKB"]).includes("nUSD");
  // CKB loads are funded from the shipper's wallet whenever the server has a deposit address.
  const walletMode = asset === "CKB" && !!snapshot?.deposit;
  const fundingMode = walletMode ? "wallet" : "pool";
  const addressValue = carrierAddress.trim();
  const addressInvalid = walletMode && addressValue !== "" && !looksLikeTestnetAddress(addressValue);
  const sendAmount = Math.ceil(previewTotalLock) + 1;
  // Quick pay today: Uber Freight publishes 2.5%, and fees run 1% to 5% (docs/MARKET.md). The carrier pays none of it here.
  const previewQuickPayCost = Number((netNum * 0.025).toFixed(previewDigits));

  const handleCreateLoad = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (addressValue !== "" && !looksLikeTestnetAddress(addressValue)) {
      setFormError("That is not a CKB testnet address. It starts with ckt1. You can also leave it empty.");
      return;
    }
    if (walletMode && netNum < MIN_WALLET_CARRIER_PAY) {
      setFormError(`Carrier pay must be at least ${MIN_WALLET_CARRIER_PAY} CKB for a wallet-funded load.`);
      return;
    }
    setSubmitting(true);
    try {
      localStorage.setItem(BROKER_NAME_KEY, brokerName.trim());
      const res = await netoApi.createLoad({
        shipperName: shipperName.trim(),
        brokerName: brokerName.trim(),
        carrierName: carrierLegalName.trim(),
        carrierDot: carrierDot.trim(),
        origin: origin.trim(),
        destination: destination.trim(),
        equipment: equipment.trim(),
        dockName: dockName.trim(),
        asset,
        carrierNetCkb: netNum,
        brokerFeeBps: Math.round(feeNum * 100),
        fundingMode,
        ...(addressValue ? { carrierAddress: addressValue } : {}),
        detentionFreeHours: Number(detentionFreeHours) || 0,
        detentionRateCkbPerHour: Number(detentionRateCkbPerHour) || 0,
      });
      // createLoad stored the owner and dock tokens for this browser. The dock makes its own
      // release key from the invite link; escrow is locked later from the load console.
      onSnapshot(res.state);
      setDrawerOpen(false);
      navigate(`/live?load=${res.load.id}`);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-2 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none";

  return (
    <div className="mx-auto max-w-[1160px] px-4 py-8 sm:px-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            Shipments
          </h1>
          <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
            Dispatch loads, track escrow status, and inspect on-chain receipts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/import">
            <Button size="md" variant="secondary">
              <Upload className="h-4 w-4" />
              Import CSV
            </Button>
          </Link>
          <Button size="md" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New load
          </Button>
        </div>
      </div>

      {/* Calm 4-column KPI strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 tabular-nums">
        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[12px] text-[var(--text-secondary)]">Settled volume</div>
          <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)]">
            <Totals totals={metrics.settledVolume} />
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            {metrics.settledCount} on-chain receipts
          </div>
        </div>

        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[12px] text-[var(--text-secondary)]">In escrow</div>
          <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)]">
            <Totals totals={metrics.activeEscrow} />
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">Zero broker custody</div>
        </div>

        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[12px] text-[var(--text-secondary)]">Detention paid</div>
          <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)]">
            <Totals totals={metrics.liveDetention} />
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">Direct to carrier</div>
        </div>

        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[12px] text-[var(--text-secondary)]">Payment channels</div>
          <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)]">
            {snapshot?.channels.length ?? 3} active
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">Fiber v0.10.1</div>
        </div>
      </div>

      {/* Filter Bar + Table */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3">
          <div className="flex items-center gap-1">
            {(
              [
                { id: "all", label: `All (${loads.filter((l) => !isCkbTestRun(l)).length})` },
                {
                  id: "active",
                  label: `Active (${loads.filter((l) => ["LOCKED", "AT_DOCK", "DETENTION"].includes(l.status)).length})`,
                },
                {
                  id: "settled",
                  label: `Settled (${loads.filter((l) => l.status === "SETTLED" && !isCkbTestRun(l)).length})`,
                },
                {
                  id: "draft",
                  label: `Draft (${loads.filter((l) => (l.status === "DRAFT" || l.status === "CANCELLED") && !isCkbTestRun(l)).length})`,
                },
                { id: "tests", label: `Early CKB test runs (${loads.filter(isCkbTestRun).length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilter(tab.id);
                  setPage(0);
                }}
                className={cn(
                  "rounded-[6px] px-2.5 py-1 text-[13px] font-medium transition-colors cursor-pointer",
                  filter === tab.id
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <CardContent className="p-0">
          {/* Phone: one stacked row per load. The seven-column table is for wider screens. */}
          <ul className="divide-y divide-[var(--border-subtle)] sm:hidden">
            {pageLoads.length === 0 ? (
              <li className="px-5 py-10 text-center text-[13px] text-[var(--text-secondary)]">
                No shipments in this view.
              </li>
            ) : (
              pageLoads.map((load: LoadRecord) => (
                <li key={load.id}>
                  <Link
                    to={`/live?load=${load.id}`}
                    className="flex flex-col gap-2 px-4 py-3.5 transition-colors hover:bg-[var(--bg-elevated)]"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium text-[var(--text-primary)]">#{load.id}</span>
                      {loadStatusBadge(load.status)}
                    </div>
                    <div className="text-[13px] text-[var(--text-primary)]">
                      {load.origin} → {load.destination}
                    </div>
                    <div className="flex items-center justify-between gap-3 text-[12px] tabular-nums text-[var(--text-muted)]">
                      <span>{load.equipment}</span>
                      <span className="font-medium text-[var(--text-secondary)]">
                        {formatAmount(load.carrierNetCkb, load.asset)}
                      </span>
                    </div>
                  </Link>
                </li>
              ))
            )}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
          <table className="w-full border-collapse text-left text-[13px] tabular-nums">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Load</th>
                <th className="px-5 py-3 font-medium">Route</th>
                <th className="px-5 py-3 text-right font-medium">Carrier net</th>
                <th className="px-5 py-3 text-right font-medium">Broker fee</th>
                <th className="px-5 py-3 text-right font-medium">Detention</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 text-right font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filteredLoads.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-5 py-10 text-center text-[13px] text-[var(--text-secondary)]"
                  >
                    No shipments in this view.
                  </td>
                </tr>
              ) : (
                pageLoads.map((load: LoadRecord) => (
                  <tr
                    key={load.id}
                    className="hover:bg-[var(--bg-elevated)] transition-colors"
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-[var(--text-primary)]">#{load.id}</div>
                      <div className="text-[12px] text-[var(--text-muted)]">{load.reference}</div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-[var(--text-primary)]">
                        {load.origin} → {load.destination}
                      </div>
                      <div className="text-[12px] text-[var(--text-muted)]">{load.equipment}</div>
                    </td>
                    <td className="px-5 py-3.5 text-right font-medium text-[var(--text-primary)]">
                      {formatAmount(load.carrierNetCkb, load.asset)}
                    </td>
                    <td className="px-5 py-3.5 text-right text-[var(--text-primary)]">
                      {formatAmount(load.brokerFeeCkb, load.asset)}
                      <div className="text-[12px] text-[var(--text-muted)]">
                        {(load.brokerFeeBps / 100).toFixed(1)}%
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right text-[var(--text-secondary)]">
                      {load.detentionTotalCkb > 0 ? `+${formatAmount(load.detentionTotalCkb, load.asset)}` : "—"}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        {loadStatusBadge(load.status)}
                        {load.ckbReceiptTxHash && load.ckbExplorerUrl && (
                          <a
                            href={load.ckbExplorerUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[12px] text-[var(--accent-text)] hover:underline"
                          >
                            <code>{shortHash(load.ckbReceiptTxHash, 6, 4)}</code>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Link to={`/live?load=${load.id}`}>
                        <Button variant="secondary" size="sm">
                          Open
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
          {filteredLoads.length > PAGE_SIZE && (
            <div className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-5 py-3 text-[13px] text-[var(--text-secondary)]">
              <span className="tabular-nums">
                {safePage * PAGE_SIZE + 1} to {Math.min(filteredLoads.length, (safePage + 1) * PAGE_SIZE)} of {filteredLoads.length}
              </span>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                  Previous
                </Button>
                <Button variant="secondary" size="sm" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create Load Modal */}
      <AnimatePresence>
        {drawerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15, ease: EASE_OUT }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDrawerOpen(false);
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="new-load-title"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.97)" }}
              animate={{ opacity: 1, transform: "scale(1)" }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.97)" }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
              className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)]"
            >
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
                <h2
                  id="new-load-title"
                  className="text-[15px] font-semibold text-[var(--text-primary)]"
                >
                  New freight load
                </h2>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-[6px] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleCreateLoad} className="p-5 space-y-4 text-[13px]">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">Shipper</span>
                    <input
                      required
                      value={shipperName}
                      onChange={(e) => setShipperName(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">Broker (your company)</span>
                    <input
                      required
                      value={brokerName}
                      onChange={(e) => setBrokerName(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_160px]">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">Carrier legal name</span>
                    <input
                      required
                      value={carrierLegalName}
                      onChange={(e) => setCarrierLegalName(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">Carrier USDOT</span>
                    <input
                      required
                      value={carrierDot}
                      onChange={(e) => setCarrierDot(e.target.value)}
                      className={inputClass}
                      inputMode="numeric"
                      pattern="(DOT-?)?[0-9]{5,8}"
                      title="5 to 8 digit USDOT number"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">Origin</span>
                    <input
                      required
                      value={origin}
                      onChange={(e) => setOrigin(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">Destination</span>
                    <input
                      required
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">Equipment</span>
                    <input
                      required
                      value={equipment}
                      onChange={(e) => setEquipment(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">Receiving dock</span>
                    <input
                      required
                      value={dockName}
                      onChange={(e) => setDockName(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[12px] text-[var(--text-secondary)]">Settle in</span>
                  <select
                    value={asset}
                    onChange={(e) => setAsset(e.target.value as Asset)}
                    className={inputClass}
                  >
                    <option value="CKB">{assetName("CKB")}</option>
                    <option value="nUSD" disabled={!nusdAvailable}>
                      {`${assetName("nUSD")}${nusdAvailable ? "" : " (channels not open on this server)"}`}
                    </option>
                  </select>
                  <span className="block text-[12px] text-[var(--text-muted)]">
                    nUSD is a test stablecoin issued on Pudge for this project; production would use a real
                    USD stablecoin issued as a UDT on CKB.
                  </span>
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      Carrier pay ({asset})
                    </span>
                    <input
                      type="number"
                      min={walletMode ? MIN_WALLET_CARRIER_PAY : 1}
                      max={asset === "nUSD" ? 5000 : 250}
                      step={asset === "nUSD" ? 0.01 : 1}
                      required
                      value={carrierNetCkb}
                      onChange={(e) => setCarrierNetCkb(e.target.value === "" ? "" : Number(e.target.value))}
                      className={cn(inputClass, "tabular-nums")}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[var(--text-secondary)]">Broker fee (%)</span>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      step={0.5}
                      required
                      value={brokerFeePct}
                      onChange={(e) => setBrokerFeePct(e.target.value === "" ? "" : Number(e.target.value))}
                      className={cn(inputClass, "tabular-nums")}
                    />
                  </label>
                </div>

                {walletMode && (
                  <p className="-mt-1 text-[12px] text-[var(--text-muted)]">
                    Carrier pay is at least {MIN_WALLET_CARRIER_PAY} CKB because a CKB cell needs at least 61 CKB to
                    exist on chain.
                  </p>
                )}

                <label className="block space-y-1">
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    {walletMode ? "Carrier payout address (optional)" : "Carrier wallet address (receipt is locked to it)"}
                  </span>
                  <input
                    value={carrierAddress}
                    onChange={(e) => setCarrierAddress(e.target.value)}
                    placeholder="ckt1… (optional)"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-invalid={addressInvalid}
                    aria-describedby="carrier-address-help"
                    className={cn(
                      inputClass,
                      "font-mono",
                      addressInvalid && "border-[var(--status-danger-border)] focus:border-[var(--status-danger)]"
                    )}
                  />
                  <span
                    id="carrier-address-help"
                    className={cn(
                      "block text-[12px]",
                      addressInvalid ? "text-[var(--status-danger-text)]" : "text-[var(--text-muted)]"
                    )}
                  >
                    {addressInvalid
                      ? "That is not a CKB testnet address. It should start with ckt1."
                      : walletMode
                      ? "Leave this empty and the carrier enters its own address from the link you send it. If you fill it in, the carrier still has to confirm it before you can lock. You cannot change it afterwards."
                      : "The on-chain receipt is locked to this address."}
                  </span>
                </label>

                <fieldset className="space-y-1">
                  <legend className="text-[12px] text-[var(--text-secondary)]">Detention terms</legend>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-muted)]">Free hours</span>
                      <input
                        type="number"
                        min={0}
                        step={0.5}
                        value={detentionFreeHours}
                        onChange={(e) => setDetentionFreeHours(e.target.value === "" ? "" : Number(e.target.value))}
                        className={cn(inputClass, "tabular-nums")}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-muted)]">Rate ({asset} per hour)</span>
                      <input
                        type="number"
                        min={0}
                        max={600}
                        step={asset === "nUSD" ? 0.01 : 1}
                        required
                        value={detentionRateCkbPerHour}
                        onChange={(e) => setDetentionRateCkbPerHour(e.target.value === "" ? "" : Number(e.target.value))}
                        className={cn(inputClass, "tabular-nums")}
                      />
                    </label>
                  </div>
                </fieldset>

                <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-1.5 tabular-nums">
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Carrier net</span>
                    <span className="text-[var(--text-primary)]">{formatAmount(netNum, asset)}</span>
                  </div>
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Broker fee ({feeNum.toFixed(1)}%)</span>
                    <span className="text-[var(--text-primary)]">
                      +{formatAmount(previewBrokerFee, asset)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-[var(--border-default)] pt-1.5 font-medium text-[var(--text-primary)]">
                    <span>Total escrow</span>
                    <span>
                      {formatAmount(previewTotalLock, asset)}
                    </span>
                  </div>
                  {previewQuickPayCost > 0 && (
                    <div className="flex justify-between text-[var(--text-secondary)]">
                      <span>Quick pay would cost the carrier, about</span>
                      <span className="text-[var(--text-primary)]">{formatAmount(previewQuickPayCost, asset)}</span>
                    </div>
                  )}
                  {walletMode && previewTotalLock > 0 && (
                    <div className="flex justify-between text-[var(--text-secondary)]">
                      <span>You will send, about</span>
                      <span className="text-[var(--text-primary)]">{formatAmount(sendAmount, "CKB")}</span>
                    </div>
                  )}
                </div>

                <p className="text-[12px] text-[var(--text-muted)]">
                  {walletMode
                    ? "You connect your wallet and send the deposit on the next screen. The load starts as a draft, the dock registers its own release key, then you lock escrow. "
                    : asset === "nUSD"
                    ? "nUSD is a test stablecoin funded from Neto's test pool. The load starts as a draft. The dock registers its own release key, then you lock escrow. "
                    : "This server has no deposit address, so the load is funded from Neto's test pool. The load starts as a draft. The dock registers its own release key, then you lock escrow. "}
                  {walletMode && CUSTODY_SENTENCE}
                </p>
                <p className="text-[12px] text-[var(--text-muted)]">
                  The carrier is paid when the dock releases the load and pays no quick-pay fee. The trade: whoever funds the
                  load pays it before pickup, not 30 days or more after delivery. The quick-pay figure uses 2.5%, the rate Uber
                  Freight publishes. Brokers charge 1% to 5%.
                </p>

                {formError && (
                  <div className="rounded-[6px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-[13px] text-[var(--status-danger-text)]">
                    {formError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
                  <Button type="button" variant="secondary" onClick={() => setDrawerOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submitting}>
                    <Plus className="h-3.5 w-3.5" />
                    {submitting ? "Creating…" : "Create load"}
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
