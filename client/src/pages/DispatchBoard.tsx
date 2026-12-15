import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ExternalLink, Lock, Plus, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { cn, formatCkb, formatUsd, shortHash } from "@/lib/utils";
import type { LoadRecord, LoadStatus, SystemSnapshot } from "@/types";

interface DispatchBoardProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1];

const LANE_PRESETS = [
  {
    label: "Chicago → Atlanta",
    origin: "Chicago, IL",
    destination: "Atlanta, GA",
    equipment: "53' Reefer",
    dockName: "Peachtree Cold Storage · Bay B-14",
    carrierNetCkb: 100,
    brokerFeeBps: 800,
  },
  {
    label: "Dallas → Memphis",
    origin: "Dallas, TX",
    destination: "Memphis, TN",
    equipment: "53' Dry Van",
    dockName: "MidSouth Distribution · Gate 7",
    carrierNetCkb: 65,
    brokerFeeBps: 600,
  },
  {
    label: "Los Angeles → Phoenix",
    origin: "Los Angeles, CA",
    destination: "Phoenix, AZ",
    equipment: "48' Flatbed",
    dockName: "Sonoran Steel Yard · Dock 3",
    carrierNetCkb: 80,
    brokerFeeBps: 750,
  },
  {
    label: "Jakarta → Surabaya",
    origin: "Jakarta, ID",
    destination: "Surabaya, ID",
    equipment: "20' Reefer",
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

    return {
      activeEscrowCkb,
      settledVolumeCkb,
      settledCount,
      liveDetentionCkb,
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
    <div className="mx-auto max-w-[1160px] px-4 py-8 sm:px-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[#F3F4F6]">Shipments</h1>
          <p className="mt-1 text-[14px] text-[#9CA3AF]">
            Dispatch loads, track escrow status, and inspect on-chain receipts.
          </p>
        </div>
        <Button size="md" onClick={() => setDrawerOpen(true)}>
          <Plus className="h-4 w-4" />
          New load
        </Button>
      </div>

      {/* Calm 4-column KPI strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 tabular-nums">
        <div className="rounded-[10px] border border-[#1E222D] bg-[#111319] p-4">
          <div className="text-[12px] text-[#9CA3AF]">Settled volume</div>
          <div className="mt-1.5 text-xl font-semibold text-[#F3F4F6]">
            {formatCkb(metrics.settledVolumeCkb)}
          </div>
          <div className="mt-0.5 text-[12px] text-[#6B7280]">
            {formatUsd(metrics.settledVolumeCkb, usdScale)} · {metrics.settledCount} receipts
          </div>
        </div>

        <div className="rounded-[10px] border border-[#1E222D] bg-[#111319] p-4">
          <div className="text-[12px] text-[#9CA3AF]">In escrow</div>
          <div className="mt-1.5 text-xl font-semibold text-[#F3F4F6]">
            {formatCkb(metrics.activeEscrowCkb)}
          </div>
          <div className="mt-0.5 text-[12px] text-[#6B7280]">0 CKB broker custody</div>
        </div>

        <div className="rounded-[10px] border border-[#1E222D] bg-[#111319] p-4">
          <div className="text-[12px] text-[#9CA3AF]">Detention paid</div>
          <div className="mt-1.5 text-xl font-semibold text-[#F3F4F6]">
            {formatCkb(metrics.liveDetentionCkb)}
          </div>
          <div className="mt-0.5 text-[12px] text-[#6B7280]">Direct to carrier</div>
        </div>

        <div className="rounded-[10px] border border-[#1E222D] bg-[#111319] p-4">
          <div className="text-[12px] text-[#9CA3AF]">Payment channels</div>
          <div className="mt-1.5 text-xl font-semibold text-[#F3F4F6]">
            {snapshot?.channels.length ?? 3} active
          </div>
          <div className="mt-0.5 text-[12px] text-[#6B7280]">Fiber v0.10.1</div>
        </div>
      </div>

      {/* Filter Bar + Table */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E222D] px-5 py-3">
          <div className="flex items-center gap-1">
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
                  label: `Draft (${loads.filter((l) => l.status === "DRAFT" || l.status === "CANCELLED").length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  "rounded-[6px] px-2.5 py-1 text-[13px] font-medium transition-colors cursor-pointer",
                  filter === tab.id
                    ? "bg-[#1D212B] text-[#F3F4F6]"
                    : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px] tabular-nums">
            <thead>
              <tr className="border-b border-[#1E222D] bg-[#171A22] text-[#9CA3AF]">
                <th className="px-5 py-3 font-medium">Load</th>
                <th className="px-5 py-3 font-medium">Route</th>
                <th className="px-5 py-3 text-right font-medium">Carrier net</th>
                <th className="px-5 py-3 text-right font-medium">Broker fee</th>
                <th className="px-5 py-3 text-right font-medium">Detention</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 text-right font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E222D]">
              {filteredLoads.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-[13px] text-[#9CA3AF]">
                    No shipments in this view.
                  </td>
                </tr>
              ) : (
                filteredLoads.map((load: LoadRecord) => (
                  <tr key={load.id} className="hover:bg-[#171A22]/60 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-[#F3F4F6]">#{load.id}</div>
                      <div className="text-[12px] text-[#6B7280]">{load.reference}</div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-[#F3F4F6]">
                        {load.origin} → {load.destination}
                      </div>
                      <div className="text-[12px] text-[#6B7280]">{load.equipment}</div>
                    </td>
                    <td className="px-5 py-3.5 text-right font-medium text-[#F3F4F6]">
                      {formatCkb(load.carrierNetCkb)}
                      <div className="text-[12px] font-normal text-[#6B7280]">
                        {formatUsd(load.carrierNetCkb, usdScale)}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right text-[#F3F4F6]">
                      {formatCkb(load.brokerFeeCkb)}
                      <div className="text-[12px] text-[#6B7280]">
                        {(load.brokerFeeBps / 100).toFixed(1)}%
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right text-[#9CA3AF]">
                      {load.detentionTotalCkb > 0 ? `+${formatCkb(load.detentionTotalCkb)}` : "—"}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        {loadStatusBadge(load.status)}
                        {load.ckbReceiptTxHash && load.ckbExplorerUrl && (
                          <a
                            href={load.ckbExplorerUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[12px] text-[#93C5FD] hover:underline"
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
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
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
              className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-[10px] border border-[#282D3B] bg-[#111319] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[#1E222D] px-5 py-4">
                <h2 id="new-load-title" className="text-[15px] font-semibold text-[#F3F4F6]">
                  New freight load
                </h2>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-[6px] p-1 text-[#9CA3AF] hover:bg-[#1D212B] hover:text-[#F3F4F6] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleCreateLoad} className="p-5 space-y-4 text-[13px]">
                <div className="flex flex-wrap gap-1.5">
                  {LANE_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => applyPreset(p)}
                      className="rounded-[6px] border border-[#282D3B] bg-[#171A22] px-2.5 py-1 text-[12px] text-[#9CA3AF] hover:border-[#363D4F] hover:text-[#F3F4F6] cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#9CA3AF]">Origin</span>
                    <input
                      required
                      value={origin}
                      onChange={(e) => setOrigin(e.target.value)}
                      className="w-full rounded-[6px] border border-[#282D3B] bg-[#171A22] px-3 py-2 text-[13px] text-[#F3F4F6] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#9CA3AF]">Destination</span>
                    <input
                      required
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                      className="w-full rounded-[6px] border border-[#282D3B] bg-[#171A22] px-3 py-2 text-[13px] text-[#F3F4F6] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#9CA3AF]">Equipment</span>
                    <input
                      required
                      value={equipment}
                      onChange={(e) => setEquipment(e.target.value)}
                      className="w-full rounded-[6px] border border-[#282D3B] bg-[#171A22] px-3 py-2 text-[13px] text-[#F3F4F6] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#9CA3AF]">Receiving dock</span>
                    <input
                      required
                      value={dockName}
                      onChange={(e) => setDockName(e.target.value)}
                      className="w-full rounded-[6px] border border-[#282D3B] bg-[#171A22] px-3 py-2 text-[13px] text-[#F3F4F6] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#9CA3AF]">Carrier net (CKB)</span>
                    <input
                      type="number"
                      min={10}
                      max={250}
                      step={5}
                      required
                      value={carrierNetCkb}
                      onChange={(e) => setCarrierNetCkb(Number(e.target.value))}
                      className="w-full rounded-[6px] border border-[#282D3B] bg-[#171A22] px-3 py-2 text-[13px] text-[#F3F4F6] tabular-nums focus:border-[#3B82F6] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#9CA3AF]">Broker fee (%)</span>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      step={0.5}
                      required
                      value={brokerFeePct}
                      onChange={(e) => setBrokerFeePct(Number(e.target.value))}
                      className="w-full rounded-[6px] border border-[#282D3B] bg-[#171A22] px-3 py-2 text-[13px] text-[#F3F4F6] tabular-nums focus:border-[#3B82F6] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[12px] text-[#9CA3AF]">Free dock time</span>
                    <select
                      value={freeTimeSec}
                      onChange={(e) => setFreeTimeSec(Number(e.target.value))}
                      className="w-full rounded-[6px] border border-[#282D3B] bg-[#171A22] px-3 py-2 text-[13px] text-[#F3F4F6] focus:border-[#3B82F6] focus:outline-none"
                    >
                      <option value={5}>5s (testnet)</option>
                      <option value={15}>15s</option>
                      <option value={60}>60s</option>
                    </select>
                  </label>
                </div>

                <div className="rounded-[6px] border border-[#1E222D] bg-[#171A22] p-3.5 space-y-1.5 tabular-nums">
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Carrier net</span>
                    <span className="text-[#F3F4F6]">{formatCkb(carrierNetCkb)}</span>
                  </div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Broker fee ({brokerFeePct.toFixed(1)}%)</span>
                    <span className="text-[#F3F4F6]">+{formatCkb(previewBrokerFee)}</span>
                  </div>
                  <div className="flex justify-between border-t border-[#282D3B] pt-1.5 font-medium text-[#F3F4F6]">
                    <span>Total escrow lock</span>
                    <span>
                      {formatCkb(previewTotalLock)} ({formatUsd(previewTotalLock, usdScale)})
                    </span>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-[13px] text-[#9CA3AF] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dispatchNow}
                    onChange={(e) => setDispatchNow(e.target.checked)}
                    className="h-4 w-4 accent-[#3B82F6]"
                  />
                  <span>Lock escrow immediately on creation</span>
                </label>

                {formError && (
                  <div className="rounded-[6px] border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-[13px] text-[#FCA5A5]">
                    {formError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 border-t border-[#1E222D] pt-3">
                  <Button type="button" variant="secondary" onClick={() => setDrawerOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submitting}>
                    <Lock className="h-3.5 w-3.5" />
                    {submitting
                      ? "Locking escrow…"
                      : dispatchNow
                      ? "Create & lock escrow"
                      : "Save draft"}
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
