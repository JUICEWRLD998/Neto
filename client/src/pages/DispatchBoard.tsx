import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ExternalLink, Lock, Plus, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { cn, formatCkb, formatUsd, shortHash } from "@/lib/utils";
import type { LoadRecord, LoadStatus, SystemSnapshot } from "@/types";

interface DispatchBoardProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

const LANE_PRESETS = [
  {
    label: "Chicago → Atlanta (Reefer)",
    origin: "Chicago, IL",
    destination: "Atlanta, GA",
    equipment: "53' Reefer (-10°F)",
    dockName: "Peachtree Cold Storage · Bay B-14",
    carrierNetCkb: 100,
    brokerFeeBps: 800,
  },
  {
    label: "Dallas → Memphis (Dry Van)",
    origin: "Dallas, TX",
    destination: "Memphis, TN",
    equipment: "53' Dry Van",
    dockName: "MidSouth Distribution · Gate 7",
    carrierNetCkb: 65,
    brokerFeeBps: 600,
  },
  {
    label: "Los Angeles → Phoenix (Flatbed)",
    origin: "Los Angeles, CA",
    destination: "Phoenix, AZ",
    equipment: "48' Flatbed",
    dockName: "Sonoran Steel Yard · Dock 3",
    carrierNetCkb: 80,
    brokerFeeBps: 750,
  },
  {
    label: "Jakarta → Surabaya (Cold Chain)",
    origin: "Jakarta, ID",
    destination: "Surabaya, ID",
    equipment: "20' Reefer Ekspedisi",
    dockName: "Tanjung Perak Cold Hub · Bay 4",
    carrierNetCkb: 50,
    brokerFeeBps: 500,
  },
];

type FilterTab = "all" | "active" | "settled" | "draft";

function loadStatusBadge(status: LoadStatus) {
  switch (status) {
    case "DRAFT":
      return <Badge variant="neutral">Draft</Badge>;
    case "LOCKED":
      return <Badge variant="held">Escrow locked</Badge>;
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

export function DispatchBoard({ snapshot, onSnapshot }: DispatchBoardProps) {
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const [filter, setFilter] = useState<FilterTab>("all");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [origin, setOrigin] = useState("Dallas, TX");
  const [destination, setDestination] = useState("Memphis, TN");
  const [equipment, setEquipment] = useState("53' Dry Van");
  const [dockName, setDockName] = useState("MidSouth Distribution · Gate 7");
  const [carrierNetCkb, setCarrierNetCkb] = useState(60);
  const [brokerFeePct, setBrokerFeePct] = useState(7.5);
  const [freeTimeSec, setFreeTimeSec] = useState(5);
  const [dispatchNow, setDispatchNow] = useState(true);

  const loads = snapshot?.loads ?? [];
  const receipts = snapshot?.receipts ?? [];
  const usdScale = snapshot?.usdPerCkb ?? 15;

  const metrics = useMemo(() => {
    const activeEscrowCkb = loads
      .filter((l) => ["LOCKED", "AT_DOCK", "DETENTION"].includes(l.status))
      .reduce((s, l) => s + l.shipperTotalCkb, 0);
    const settledVolumeCkb = receipts
      .filter((r) => r.source !== "SIMULATED_P1_STUB")
      .reduce((s, r) => s + r.shipperPaidCkb, 0);
    const settledCount = receipts.filter((r) => r.source !== "SIMULATED_P1_STUB").length;
    const liveDetentionCkb =
      loads.reduce((s, l) => s + l.detentionTotalCkb, 0) +
      receipts
        .filter((r) => r.source === "REAL_PUDGE_P0_CELL")
        .reduce((s, r) => s + r.detentionTotalCkb, 0);
    const blockedTheftCount = loads.reduce((s, l) => s + l.brokerAttackAttempts, 0);

    return {
      activeEscrowCkb,
      settledVolumeCkb,
      settledCount,
      liveDetentionCkb,
      blockedTheftCount,
    };
  }, [loads, receipts]);

  const filteredLoads = useMemo(() => {
    return loads.filter((l) => {
      if (filter === "active") return ["LOCKED", "AT_DOCK", "DETENTION"].includes(l.status);
      if (filter === "settled") return l.status === "SETTLED";
      if (filter === "draft") return l.status === "DRAFT" || l.status === "CANCELLED";
      return true;
    });
  }, [loads, filter]);

  const previewBrokerFee = Number(((carrierNetCkb * brokerFeePct) / 100).toFixed(2));
  const previewTotalLock = Number((carrierNetCkb + previewBrokerFee).toFixed(2));

  const applyPreset = (p: (typeof LANE_PRESETS)[number]) => {
    setOrigin(p.origin);
    setDestination(p.destination);
    setEquipment(p.equipment);
    setDockName(p.dockName);
    setCarrierNetCkb(p.carrierNetCkb);
    setBrokerFeePct(p.brokerFeeBps / 100);
  };

  const handleCreateLoad = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormError(null);
    try {
      const res = await netoApi.createLoad({
        origin,
        destination,
        equipment,
        dockName,
        carrierNetCkb,
        brokerFeeBps: Math.round(brokerFeePct * 100),
        freeTimeSec,
        detentionRateCkbPerTick: 0.5,
        dispatchImmediately: dispatchNow,
      });
      onSnapshot(res.state);
      setDrawerOpen(false);
      navigate(`/live?load=${res.load.id}`);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-7 sm:px-6 space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-[-0.03em] text-white">
            Freight Shipments
          </h1>
          <p className="mt-1 text-[15px] text-[#98A9CC]">
            Dispatch three-hop Fiber escrows, monitor live dock detention, and audit FMCSA 49 CFR §
            371.3 settlement cells.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Link to="/treasury">
            <Button variant="secondary" size="md">
              Channel Liquidity
            </Button>
          </Link>
          <Button size="md" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Freight Load
          </Button>
        </div>
      </div>

      {/* Luminous Chromatic Telemetry KPI Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 tabular-nums">
        <div className="neto-glass relative overflow-hidden rounded-[12px] p-4">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E599] to-[#10B981]" />
          <div className="text-[13px] font-medium text-[#98A9CC]">Cleared on Pudge Testnet</div>
          <div className="mt-2 font-display text-2xl font-bold text-white">
            {formatCkb(metrics.settledVolumeCkb)}
          </div>
          <div className="mt-1 text-[13px] font-medium text-[#00E599]">
            {formatUsd(metrics.settledVolumeCkb, usdScale)} · {metrics.settledCount} CKB cells
          </div>
        </div>

        <div className="neto-glass relative overflow-hidden rounded-[12px] p-4">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E5FF] to-[#38BDF8]" />
          <div className="text-[13px] font-medium text-[#98A9CC]">Active In-Transit Escrow</div>
          <div className="mt-2 font-display text-2xl font-bold text-[#67F0FF]">
            {formatCkb(metrics.activeEscrowCkb)}
          </div>
          <div className="mt-1 text-[13px] text-[#98A9CC]">0.00 CKB broker custody</div>
        </div>

        <div className="neto-glass relative overflow-hidden rounded-[12px] p-4">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#FFB020] to-[#F97316]" />
          <div className="text-[13px] font-medium text-[#98A9CC]">Detention Streamed Live</div>
          <div className="mt-2 font-display text-2xl font-bold text-[#FFD173]">
            {formatCkb(metrics.liveDetentionCkb)}
          </div>
          <div className="mt-1 text-[13px] text-[#98A9CC]">0% broker skim · direct keysend</div>
        </div>

        <div className="neto-glass relative overflow-hidden rounded-[12px] p-4">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#6366F1] to-[#A855F7]" />
          <div className="text-[13px] font-medium text-[#98A9CC]">Fiber Nodes &amp; Channels</div>
          <div className="mt-2 font-display text-2xl font-bold text-[#C7D2FE]">
            {snapshot?.channels.length ?? 3} Ready
          </div>
          <div className="mt-1 text-[13px] text-[#98A9CC]">
            {metrics.blockedTheftCount} custody audits verified
          </div>
        </div>
      </div>

      {/* Filter Tabs + Shipments Table */}
      <Card className="overflow-hidden">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `All (${loads.length})` },
                {
                  id: "active",
                  label: `Active (${loads.filter((l) => ["LOCKED", "AT_DOCK", "DETENTION"].includes(l.status)).length})`,
                },
                {
                  id: "settled",
                  label: `Settled (${loads.filter((l) => l.status === "SETTLED").length})`,
                },
                {
                  id: "draft",
                  label: `Draft / Cancelled (${loads.filter((l) => l.status === "DRAFT" || l.status === "CANCELLED").length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  "rounded-[8px] px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer",
                  filter === tab.id
                    ? "bg-[#00E5FF]/15 text-[#67F0FF] ring-1 ring-inset ring-[#00E5FF]/35"
                    : "text-[#98A9CC] hover:bg-slate-400/10 hover:text-white"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <span className="text-[13px] text-[#98A9CC]">
            Open any shipment to launch its 4-party optical settlement room
          </span>
        </CardHeader>

        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[14px] tabular-nums">
            <thead>
              <tr className="border-b border-slate-400/15 bg-[#070C1B]/80 text-[13px] font-medium text-[#98A9CC]">
                <th className="px-4 py-3">Shipment / BOL</th>
                <th className="px-4 py-3">Lane &amp; Equipment</th>
                <th className="px-4 py-3 text-right">Carrier Net</th>
                <th className="px-4 py-3 text-right">Broker Hop</th>
                <th className="px-4 py-3 text-right">Detention</th>
                <th className="px-4 py-3">Escrow Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-400/12">
              {filteredLoads.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[14px] text-[#98A9CC]">
                    No shipments match this filter. Click{" "}
                    <strong className="text-white">New Freight Load</strong> to dispatch one live on
                    Fiber.
                  </td>
                </tr>
              ) : (
                filteredLoads.map((load: LoadRecord) => (
                  <tr key={load.id} className="hover:bg-slate-400/5 transition-colors">
                    <td className="px-4 py-3.5">
                      <div className="font-display font-semibold text-white">#{load.id}</div>
                      <div className="font-mono text-[12px] text-[#98A9CC]">{load.reference}</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-white">
                        {load.origin} → {load.destination}
                      </div>
                      <div className="text-[13px] text-[#98A9CC]">
                        {load.equipment} · {load.dockName}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-semibold text-white">
                      {formatCkb(load.carrierNetCkb)}
                      <div className="text-[12px] font-normal text-[#98A9CC]">
                        {formatUsd(load.carrierNetCkb, usdScale)}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right text-[#C7D2FE]">
                      {formatCkb(load.brokerFeeCkb)}
                      <div className="text-[12px] text-[#98A9CC]">
                        {(load.brokerFeeBps / 100).toFixed(1)}% disclosed
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <span
                        className={cn(
                          "font-semibold",
                          load.detentionTotalCkb > 0 ? "text-[#FFD173]" : "text-[#98A9CC]"
                        )}
                      >
                        {load.detentionTotalCkb > 0
                          ? `+${formatCkb(load.detentionTotalCkb)}`
                          : "0 CKB"}
                      </span>
                      <div className="text-[12px] text-[#98A9CC]">
                        {load.detentionTicksCount} ticks
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-col items-start gap-1.5">
                        {loadStatusBadge(load.status)}
                        {load.ckbReceiptTxHash && load.ckbExplorerUrl && (
                          <a
                            href={load.ckbExplorerUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[12px] text-[#67F0FF] hover:underline"
                          >
                            Cell {shortHash(load.ckbReceiptTxHash, 8, 4)}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <Link to={`/live?load=${load.id}`}>
                        <Button variant="secondary" size="sm">
                          Open Room
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Modal: Dispatch New Freight Load */}
      <AnimatePresence>
        {drawerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#02050F]/80 p-4 backdrop-blur-md"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDrawerOpen(false);
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="new-load-title"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.96)" }}
              animate={{ opacity: 1, transform: "scale(1)" }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "scale(0.96)" }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              className="neto-glass neto-glow-cyan w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-[14px]"
            >
              <div className="h-[2px] w-full bg-gradient-to-r from-[#00E5FF] via-[#818CF8] to-[#00E599]" />
              <div className="flex items-center justify-between border-b border-slate-400/15 px-5 py-4">
                <div>
                  <h2 id="new-load-title" className="font-display text-lg font-bold text-white">
                    Create &amp; Dispatch Freight Load
                  </h2>
                  <p className="text-[13px] text-[#98A9CC]">
                    Syncs live Fiber broker hop fee and locks a 3-hop Hold Invoice on Pudge Testnet.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-[8px] p-1.5 text-[#98A9CC] hover:bg-slate-400/15 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleCreateLoad} className="p-5 space-y-4 text-[13px]">
                <div className="space-y-2">
                  <div className="font-medium text-[#98A9CC]">Quick corridor presets</div>
                  <div className="flex flex-wrap gap-1.5">
                    {LANE_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => applyPreset(p)}
                        className="rounded-full border border-slate-400/20 bg-[#070C1B] px-3 py-1 text-[12px] text-[#B8C7E6] hover:border-[#00E5FF]/50 hover:text-[#67F0FF] cursor-pointer transition-colors"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="font-medium text-[#E6EEFF]">Origin</span>
                    <input
                      required
                      value={origin}
                      onChange={(e) => setOrigin(e.target.value)}
                      className="w-full rounded-[8px] border border-slate-400/20 bg-[#070C1B] px-3 py-2 text-base sm:text-[13px] text-white focus:border-[#00E5FF] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-[#E6EEFF]">Destination</span>
                    <input
                      required
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                      className="w-full rounded-[8px] border border-slate-400/20 bg-[#070C1B] px-3 py-2 text-base sm:text-[13px] text-white focus:border-[#00E5FF] focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="font-medium text-[#E6EEFF]">Equipment</span>
                    <input
                      required
                      value={equipment}
                      onChange={(e) => setEquipment(e.target.value)}
                      className="w-full rounded-[8px] border border-slate-400/20 bg-[#070C1B] px-3 py-2 text-base sm:text-[13px] text-white focus:border-[#00E5FF] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-[#E6EEFF]">Receiving Dock Facility</span>
                    <input
                      required
                      value={dockName}
                      onChange={(e) => setDockName(e.target.value)}
                      className="w-full rounded-[8px] border border-slate-400/20 bg-[#070C1B] px-3 py-2 text-base sm:text-[13px] text-white focus:border-[#00E5FF] focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="font-medium text-[#E6EEFF]">Carrier Net (CKB)</span>
                    <input
                      type="number"
                      min={10}
                      max={250}
                      step={5}
                      required
                      value={carrierNetCkb}
                      onChange={(e) => setCarrierNetCkb(Number(e.target.value))}
                      className="w-full rounded-[8px] border border-slate-400/20 bg-[#070C1B] px-3 py-2 text-base sm:text-[13px] text-white tabular-nums focus:border-[#00E5FF] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-[#E6EEFF]">Broker Hop Fee (%)</span>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      step={0.5}
                      required
                      value={brokerFeePct}
                      onChange={(e) => setBrokerFeePct(Number(e.target.value))}
                      className="w-full rounded-[8px] border border-slate-400/20 bg-[#070C1B] px-3 py-2 text-base sm:text-[13px] text-white tabular-nums focus:border-[#00E5FF] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-[#E6EEFF]">Dock Free Window</span>
                    <select
                      value={freeTimeSec}
                      onChange={(e) => setFreeTimeSec(Number(e.target.value))}
                      className="w-full rounded-[8px] border border-slate-400/20 bg-[#070C1B] px-3 py-2 text-base sm:text-[13px] text-white focus:border-[#00E5FF] focus:outline-none"
                    >
                      <option value={5}>5s (Rapid Testnet Meter)</option>
                      <option value={15}>15s (Short Dock Window)</option>
                      <option value={60}>60s (Extended Window)</option>
                    </select>
                  </label>
                </div>

                {/* Live Calculated 3-Hop Split Preview */}
                <div className="rounded-[10px] border border-[#00E5FF]/25 bg-[#070C1B] p-4 space-y-2 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#98A9CC]">Carrier freight net</span>
                    <strong className="text-white">
                      {formatCkb(carrierNetCkb)} ({formatUsd(carrierNetCkb, usdScale)})
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#98A9CC]">
                      Broker hop ({brokerFeePct.toFixed(1)}% ·{" "}
                      {Math.round(brokerFeePct * 10_000).toLocaleString()} ppm)
                    </span>
                    <strong className="text-[#C7D2FE]">
                      +{formatCkb(previewBrokerFee)} ({formatUsd(previewBrokerFee, usdScale)})
                    </strong>
                  </div>
                  <div className="flex justify-between border-t border-slate-400/15 pt-2 font-semibold">
                    <span className="text-white">Shipper 3-Hop Hold Lock</span>
                    <span className="text-[#67F0FF]">
                      {formatCkb(previewTotalLock)} ({formatUsd(previewTotalLock, usdScale)})
                    </span>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-[13px] text-[#E6EEFF] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dispatchNow}
                    onChange={(e) => setDispatchNow(e.target.checked)}
                    className="h-4 w-4 accent-[#00E5FF]"
                  />
                  <span>Dispatch &amp; lock 3-hop Fiber Hold Invoice immediately on creation</span>
                </label>

                {formError && (
                  <div className="rounded-[8px] border border-[#FF4D6D]/45 bg-[#FF4D6D]/15 px-3.5 py-2.5 text-[13px] text-[#FFB3C1]">
                    {formError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2.5 border-t border-slate-400/15 pt-3">
                  <Button type="button" variant="secondary" onClick={() => setDrawerOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submitting}>
                    <Lock className="h-3.5 w-3.5" />
                    {submitting
                      ? "Locking 3-Hop Escrow on Fiber…"
                      : dispatchNow
                      ? "Create & Lock Escrow"
                      : "Save Draft Load"}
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
