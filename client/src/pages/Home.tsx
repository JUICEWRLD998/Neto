import { useState } from "react";
import { ArrowRight, Check, ExternalLink, Lock, ShieldAlert, Sparkles, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { motion, useReducedMotion } from "motion/react";
import { FiberRouteVisualizer } from "@/components/FiberRouteVisualizer";
import { Button } from "@/components/ui/button";
import { cn, shortHash } from "@/lib/utils";
import type { LoadStatus, SystemSnapshot } from "@/types";

interface HomeProps {
  snapshot: SystemSnapshot | null;
}

type ProtocolStepKey = "lock" | "block" | "stream";

const PROTOCOL_STEPS: Array<{
  key: ProtocolStepKey;
  title: string;
  body: string;
  accent: "cyan" | "crimson" | "emerald";
}> = [
  {
    key: "lock",
    title: "Lock a three-hop hold invoice",
    body: "The receiving dock seals secret R and publishes H = SHA256(R). The shipper locks freight plus the broker's exact disclosed commission along Shipper → Broker → Carrier with zero broker custody.",
    accent: "cyan",
  },
  {
    key: "block",
    title: "Block double-brokering mathematically",
    body: "If a rogue broker tries to claim shipper funds before delivery, Fiber rejects the claim outright. Without the dock's preimage R, intermediate hops cannot touch a single shannon.",
    accent: "crimson",
  },
  {
    key: "stream",
    title: "Stream dock detention, clear in 110ms",
    body: "Past free unloading time, per-minute Fiber keysend ticks with custom_records dock proofs flow directly to the carrier at 0% broker skim. Scanning cargo reveals R and clears all three parties atomically.",
    accent: "emerald",
  },
];

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

export function Home({ snapshot }: HomeProps) {
  const [loadUsd, setLoadUsd] = useState(1500);
  const [brokerPct, setBrokerPct] = useState(8);
  const [detentionMin, setDetentionMin] = useState(90);
  const [activeStep, setActiveStep] = useState<ProtocolStepKey>("lock");
  const reduceMotion = useReducedMotion();

  const brokerFeeUsd = (loadUsd * brokerPct) / 100;
  const shipperTotalUsd = loadUsd + brokerFeeUsd;
  const factoringCostUsd = loadUsd * 0.03;
  const floatCostUsd = (loadUsd * 0.08 * 3) / 365;
  const netoPlatformUsd = loadUsd * 0.0025;
  const detentionTotalUsd = detentionMin * 1.25;
  const expectedUnpaidDetentionUsd = detentionTotalUsd * 0.5;
  const totalSavedPerLoad =
    factoringCostUsd - (floatCostUsd + netoPlatformUsd) + expectedUnpaidDetentionUsd;

  const usdPerCkb = snapshot?.usdPerCkb ?? 15;
  const calcCarrierCkb = Number((loadUsd / usdPerCkb).toFixed(1));
  const calcBrokerCkb = Number((brokerFeeUsd / usdPerCkb).toFixed(1));
  const calcShipperCkb = Number((shipperTotalUsd / usdPerCkb).toFixed(1));
  const calcDetentionCkb = Number((detentionTotalUsd / usdPerCkb).toFixed(1));

  const previewStatus: LoadStatus =
    activeStep === "stream" ? "SETTLED" : detentionMin > 0 ? "DETENTION" : "LOCKED";

  const p0Receipt = snapshot?.receipts.find((r) => r.source === "REAL_PUDGE_P0_CELL");
  const liveReceipt = snapshot?.receipts.find((r) => r.source === "REAL_PUDGE_LIVE");
  const channels = snapshot?.channels ?? [];

  return (
    <div className="text-[#F4F7FF]">
      {/* HERO — Optical Freight Telemetry Stage */}
      <section className="neto-grid-bg relative overflow-hidden border-b border-slate-400/12">
        <div className="mx-auto max-w-[1280px] px-4 pt-12 pb-16 sm:px-6 sm:pt-16 sm:pb-24">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5 lg:pt-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#00E5FF]/30 bg-[#00E5FF]/10 px-3 py-1 text-[13px] font-medium text-[#67F0FF]">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Fiber Network v0.10.1 · CKB Pudge Testnet</span>
              </div>

              <h1 className="mt-5 font-display text-[clamp(2.4rem,4vw,3.6rem)] font-bold leading-[1.04] tracking-[-0.035em] text-white">
                Freight paid at the dock.
              </h1>

              <p className="mt-5 max-w-[46ch] text-[17px] leading-[1.6] text-[#B8C7E6]">
                Neto locks brokered spot loads across a three-hop Fiber channel route, eliminates
                double-brokering theft cryptographically, and streams dock detention per minute into
                an immutable FMCSA 49 CFR § 371.3 receipt cell on Nervos CKB.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <Link to="/dispatch">
                  <Button size="lg">
                    Open Freight Workspace
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link to="/live">
                  <Button variant="secondary" size="lg">
                    Live Settlement Room
                  </Button>
                </Link>
              </div>

              {/* Compact chromatic proof strip */}
              <div className="mt-9 grid grid-cols-3 gap-3 border-t border-slate-400/15 pt-6 tabular-nums">
                <div>
                  <div className="font-display text-2xl font-bold text-[#00E599]">110ms</div>
                  <div className="mt-0.5 text-[13px] text-[#98A9CC]">Atomic POD clear</div>
                </div>
                <div>
                  <div className="font-display text-2xl font-bold text-[#00E5FF]">0.00</div>
                  <div className="mt-0.5 text-[13px] text-[#98A9CC]">Broker fund custody</div>
                </div>
                <div>
                  <div className="font-display text-2xl font-bold text-[#FFB020]">0%</div>
                  <div className="mt-0.5 text-[13px] text-[#98A9CC]">Detention skim</div>
                </div>
              </div>
            </div>

            {/* LIVE INTERACTIVE THREE-HOP SETTLEMENT SIMULATOR */}
            <div
              data-ui
              className="lg:col-span-7 neto-glass neto-glow-cyan relative overflow-hidden rounded-[14px]"
            >
              <div className="h-[2px] w-full bg-gradient-to-r from-[#00E5FF] via-[#818CF8] to-[#00E599]" />

              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-400/15 px-5 py-3.5">
                <div className="font-display text-[15px] font-semibold text-white">
                  Live Three-Hop Settlement Calculator
                </div>
                <div className="rounded-full border border-slate-400/20 bg-[#070C1B] px-2.5 py-0.5 font-mono text-[12px] text-[#98A9CC] tabular-nums">
                  Chicago → Atlanta · 53&apos; Reefer
                </div>
              </div>

              <div className="space-y-5 p-5">
                {/* Interactive Sliders */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <label className="block space-y-2 rounded-[10px] border border-slate-400/15 bg-[#070C1B]/90 p-3">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#98A9CC]">Carrier rate</span>
                      <span className="font-mono font-semibold text-[#67F0FF] tabular-nums">
                        ${loadUsd.toLocaleString()}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={500}
                      max={5000}
                      step={100}
                      value={loadUsd}
                      onChange={(e) => setLoadUsd(Number(e.target.value))}
                      className="w-full accent-[#00E5FF] cursor-pointer"
                    />
                  </label>

                  <label className="block space-y-2 rounded-[10px] border border-slate-400/15 bg-[#070C1B]/90 p-3">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#98A9CC]">Broker hop fee</span>
                      <span className="font-mono font-semibold text-[#C7D2FE] tabular-nums">
                        {brokerPct.toFixed(1)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={15}
                      step={0.5}
                      value={brokerPct}
                      onChange={(e) => setBrokerPct(Number(e.target.value))}
                      className="w-full accent-[#818CF8] cursor-pointer"
                    />
                  </label>

                  <label className="block space-y-2 rounded-[10px] border border-slate-400/15 bg-[#070C1B]/90 p-3">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#98A9CC]">Dock detention</span>
                      <span className="font-mono font-semibold text-[#FFD173] tabular-nums">
                        {detentionMin} min
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={180}
                      step={15}
                      value={detentionMin}
                      onChange={(e) => setDetentionMin(Number(e.target.value))}
                      className="w-full accent-[#FFB020] cursor-pointer"
                    />
                  </label>
                </div>

                {/* Luminous Three-Hop Split Cards */}
                <div className="rounded-[10px] border border-slate-400/15 bg-[#070C1B]/90 p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-[13px] tabular-nums">
                    <div className="rounded-[10px] border border-[#00E5FF]/30 bg-[#00E5FF]/8 px-3.5 py-3">
                      <div className="text-[#67F0FF]">Shipper locks</div>
                      <div className="mt-1 font-display text-xl font-bold text-white">
                        ${shipperTotalUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="mt-0.5 font-mono text-[12px] text-[#98A9CC]">
                        {calcShipperCkb} CKB TLC
                      </div>
                    </div>

                    <div className="rounded-[10px] border border-[#818CF8]/35 bg-[#6366F1]/12 px-3.5 py-3">
                      <div className="text-[#C7D2FE]">Broker ({brokerPct.toFixed(1)}% · 0% cust.)</div>
                      <div className="mt-1 font-display text-xl font-bold text-[#C7D2FE]">
                        +${brokerFeeUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="mt-0.5 font-mono text-[12px] text-[#98A9CC]">
                        +{calcBrokerCkb} CKB hop fee
                      </div>
                    </div>

                    <div className="rounded-[10px] border border-[#00E599]/35 bg-[#00E599]/10 px-3.5 py-3">
                      <div className="text-[#6BFFC8]">Carrier clears at dock</div>
                      <div className="mt-1 font-display text-xl font-bold text-[#00E599]">
                        +${(loadUsd + detentionTotalUsd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="mt-0.5 font-mono text-[12px] text-[#98A9CC]">
                        +{(calcCarrierCkb + calcDetentionCkb).toFixed(1)} CKB net
                      </div>
                    </div>
                  </div>

                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#98A9CC] tabular-nums">
                    <span>
                      Includes{" "}
                      <strong className="font-semibold text-[#FFD173]">
                        ${detentionTotalUsd.toFixed(2)}
                      </strong>{" "}
                      direct detention ({detentionMin}m @ $1.25/m · 0% skim)
                    </span>
                    <span className="font-semibold text-[#00E599]">
                      Saved vs. factoring: +${totalSavedPerLoad.toFixed(2)} / load
                    </span>
                  </div>
                </div>

                {/* Comparison Footer */}
                <div className="grid grid-cols-1 gap-4 border-t border-slate-400/15 pt-4 sm:grid-cols-2 text-[13px] tabular-nums">
                  <div className="rounded-[10px] border border-slate-400/12 bg-[#070C1B]/70 p-3.5 space-y-1">
                    <div className="text-[#98A9CC]">Legacy (3% factoring + Excel BOL)</div>
                    <div className="font-display text-lg font-bold text-[#FF94A8]">
                      ${factoringCostUsd.toFixed(2)} fee · 45 days
                    </div>
                    <div className="text-[#98A9CC]">
                      ${expectedUnpaidDetentionUsd.toFixed(2)} detention likely unpaid (&lt;50% paid)
                    </div>
                  </div>
                  <div className="rounded-[10px] border border-[#00E599]/30 bg-[#00E599]/8 p-3.5 space-y-1">
                    <div className="text-[#6BFFC8]">Neto on Fiber + CKB</div>
                    <div className="font-display text-lg font-bold text-[#00E599]">
                      ${floatCostUsd.toFixed(2)} float · 110ms
                    </div>
                    <div className="text-[#E6EEFF]">
                      ${detentionTotalUsd.toFixed(2)} detention streamed live · 0% theft risk
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Live Optical Conduit Preview tied to calculator */}
          <div className="mt-8">
            <FiberRouteVisualizer
              status={previewStatus}
              shipperTotalCkb={calcShipperCkb}
              brokerFeeCkb={calcBrokerCkb}
              brokerFeeBps={Math.round(brokerPct * 100)}
              carrierNetCkb={calcCarrierCkb}
              detentionTotalCkb={calcDetentionCkb}
              detentionTicksCount={Math.round(detentionMin / 15)}
              brokerAttackAttempts={activeStep === "block" ? 1 : 0}
              settleElapsedMs={activeStep === "stream" ? 110 : null}
              compact
            />
          </div>
        </div>
      </section>

      {/* SECTION 2 — Three-Hop Cryptographic Protocol Explorer */}
      <section className="border-b border-slate-400/12 bg-[#070C1C]/70">
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-6 sm:py-22">
          <div className="max-w-2xl">
            <h2 className="font-display text-3xl font-bold tracking-[-0.03em] text-white sm:text-4xl">
              Three hops, zero intermediary custody.
            </h2>
            <p className="mt-3 text-[16px] text-[#98A9CC]">
              Every mechanism runs natively on Fiber Network v0.10.1 channels and settles into an
              independently verifiable Nervos CKB data cell.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5 space-y-3">
              {PROTOCOL_STEPS.map((step) => {
                const selected = activeStep === step.key;
                const ringColor =
                  step.accent === "cyan"
                    ? "border-[#00E5FF]/50 bg-[#00E5FF]/10"
                    : step.accent === "crimson"
                    ? "border-[#FF4D6D]/50 bg-[#FF4D6D]/10"
                    : "border-[#00E599]/50 bg-[#00E599]/10";
                const dotColor =
                  step.accent === "cyan"
                    ? "bg-[#00E5FF] shadow-[0_0_10px_#00E5FF]"
                    : step.accent === "crimson"
                    ? "bg-[#FF4D6D] shadow-[0_0_10px_#FF4D6D]"
                    : "bg-[#00E599] shadow-[0_0_10px_#00E599]";

                return (
                  <button
                    key={step.key}
                    type="button"
                    onClick={() => setActiveStep(step.key)}
                    className={cn(
                      "w-full rounded-[12px] border p-4 text-left transition-all cursor-pointer",
                      selected
                        ? ringColor
                        : "border-slate-400/15 bg-[#0B1124]/80 hover:border-slate-400/30"
                    )}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-display text-[16px] font-semibold text-white">
                        {step.title}
                      </span>
                      <span
                        className={cn(
                          "h-2.5 w-2.5 shrink-0 rounded-full transition-all",
                          selected ? dotColor : "bg-slate-600"
                        )}
                      />
                    </div>
                    <p className="mt-2 text-[14px] leading-relaxed text-[#B8C7E6]">{step.body}</p>
                  </button>
                );
              })}
            </div>

            <div data-ui className="lg:col-span-7 neto-glass rounded-[14px] p-5 sm:p-6">
              <motion.div
                key={activeStep}
                initial={
                  reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "translateY(6px)" }
                }
                animate={{ opacity: 1, transform: "translateY(0px)" }}
                transition={{ duration: 0.22, ease: EASE_OUT }}
                className="space-y-4"
              >
                {activeStep === "lock" && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-display text-[16px] font-semibold text-white">
                        <Lock className="h-4 w-4 text-[#00E5FF]" />
                        Hold Invoice Locked · Load #NT-4091
                      </div>
                      <span className="rounded-full border border-[#00E5FF]/40 bg-[#00E5FF]/12 px-3 py-0.5 text-[12px] font-semibold text-[#67F0FF]">
                        HELD IN TRANSIT
                      </span>
                    </div>
                    <div className="space-y-3.5 text-[13px] tabular-nums">
                      <div className="space-y-2 rounded-[10px] border border-slate-400/15 bg-[#070C1B] p-3.5">
                        <div className="flex justify-between">
                          <span className="font-medium text-white">Shipper → Broker (Hop 1)</span>
                          <span className="font-mono font-semibold text-[#67F0FF]">
                            108.00 CKB in-flight TLC
                          </span>
                        </div>
                        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-900">
                          <div className="h-full w-[73%] bg-gradient-to-r from-[#0EA5E9] to-[#00E5FF]" />
                          <div className="h-full w-[27%] bg-gradient-to-r from-[#6366F1] to-[#A855F7]" />
                        </div>
                      </div>
                      <div className="space-y-2 rounded-[10px] border border-slate-400/15 bg-[#070C1B] p-3.5">
                        <div className="flex justify-between">
                          <span className="font-medium text-white">
                            Broker → Carrier (80,000 ppm = 8.0% exact)
                          </span>
                          <span className="font-mono font-semibold text-[#C7D2FE]">
                            100.00 CKB in-flight TLC
                          </span>
                        </div>
                        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-900">
                          <div className="h-full w-[75%] bg-gradient-to-r from-[#0EA5E9] to-[#00E5FF]" />
                          <div className="h-full w-[25%] bg-gradient-to-r from-[#6366F1] to-[#A855F7]" />
                        </div>
                      </div>
                    </div>
                    <div className="rounded-[10px] border border-[#00E599]/25 bg-[#00E599]/8 px-4 py-3 text-[13px] text-[#B8C7E6]">
                      Upfront <code className="font-mono text-[#67F0FF]">dry_run</code> verified
                      exact <strong className="text-white">8.00 CKB</strong> broker routing fee
                      before funds locked. Broker custody balance:{" "}
                      <strong className="text-[#00E599]">0.00 CKB</strong>.
                    </div>
                  </>
                )}

                {activeStep === "block" && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-display text-[16px] font-semibold text-white">
                        <ShieldAlert className="h-4 w-4 text-[#FF4D6D]" />
                        Rogue Broker Theft Attempt · Blocked by Fiber
                      </div>
                      <span className="rounded-full border border-[#FF4D6D]/45 bg-[#FF4D6D]/15 px-3 py-0.5 text-[12px] font-semibold text-[#FF94A8]">
                        RPC REJECTED
                      </span>
                    </div>
                    <pre className="overflow-x-auto rounded-[10px] border border-[#FF4D6D]/35 bg-[#1B0812] p-4 font-mono text-[13px] leading-relaxed text-[#FFB3C1]">
{`POST http://neto-broker:8237  method="settle_invoice"
← error -32000: "Invoice not found"

POST http://neto-carrier:8247 method="settle_invoice" (forged R)
← error -32000: "Hash mismatch"

carrier.get_invoice(H).status === "Received"  // untouched`}
                    </pre>
                    <p className="text-[14px] leading-relaxed text-[#B8C7E6]">
                      Unlike legacy ACH broker accounts where a rogue broker collects shipper funds
                      and ghosts the hauling carrier, HTLC hash-chaining makes early claim
                      cryptographically impossible without the consignee&apos;s secret{" "}
                      <code className="font-mono text-[#67F0FF]">R</code>.
                    </p>
                  </>
                )}

                {activeStep === "stream" && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-display text-[16px] font-semibold text-white">
                        <Zap className="h-4 w-4 text-[#FFB020]" />
                        Live Dock Detention + Atomic POD Clear
                      </div>
                      <span className="rounded-full border border-[#00E599]/45 bg-[#00E599]/15 px-3 py-0.5 text-[12px] font-semibold text-[#6BFFC8]">
                        SETTLED IN 110ms
                      </span>
                    </div>
                    <div className="divide-y divide-slate-400/15 rounded-[10px] border border-slate-400/15 bg-[#070C1B] px-4 text-[13px] tabular-nums">
                      <div className="flex items-center justify-between py-3">
                        <span className="text-[#B8C7E6]">Direct keysend tick #1 · custom_records</span>
                        <span className="font-mono font-semibold text-[#FFD173]">
                          +0.50 CKB · 0% skim · 216ms
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-3">
                        <span className="text-[#B8C7E6]">Direct keysend tick #2 · custom_records</span>
                        <span className="font-mono font-semibold text-[#FFD173]">
                          +0.50 CKB · 0% skim · 241ms
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-3">
                        <span className="text-[#B8C7E6]">Dock reveals R → settle_invoice(H, R)</span>
                        <span className="font-mono font-semibold text-[#00E599]">
                          Carrier +100 CKB · Broker +8 CKB · 110ms
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#98A9CC]">
                      <span>FMCSA 49 CFR § 371.3 POD Receipt Cell committed on CKB Pudge</span>
                      <Link
                        to="/live"
                        className="font-semibold text-[#00E5FF] hover:underline underline-offset-4"
                      >
                        Run live now →
                      </Link>
                    </div>
                  </>
                )}
              </motion.div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3 — Spot-Market Unit Economics */}
      <section className="border-b border-slate-400/12">
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-6 sm:py-22">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <h2 className="font-display text-3xl font-bold tracking-[-0.03em] text-white">
                Built for spot-market unit economics.
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-[#98A9CC]">
                Grounded in ATRI detention research ($15.1B/yr lost), TriumphPay fraud data
                ($500M–$700M/yr double-brokering), and FMCSA&apos;s December 2026 broker
                transparency mandate.
              </p>
            </div>

            <div className="lg:col-span-8 neto-glass overflow-x-auto rounded-[14px]">
              <table className="w-full border-collapse text-left text-[14px] tabular-nums">
                <thead>
                  <tr className="border-b border-slate-400/15 bg-[#070C1B]/80 text-[13px] font-medium text-[#98A9CC]">
                    <th className="px-4 py-3.5">Metric ($1,500 spot load · 90m dwell)</th>
                    <th className="px-4 py-3.5 text-right">Today (ACH + Factor)</th>
                    <th className="px-4 py-3.5 text-right text-[#67F0FF]">Neto on Fiber + CKB</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-400/12">
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-white">Carrier settlement time</td>
                    <td className="px-4 py-3.5 text-right text-[#98A9CC]">30–60 days</td>
                    <td className="px-4 py-3.5 text-right font-semibold text-[#00E599]">
                      110ms at dock
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-white">Working-capital cost</td>
                    <td className="px-4 py-3.5 text-right text-[#98A9CC]">$45.00 (3% factoring)</td>
                    <td className="px-4 py-3.5 text-right font-semibold text-[#67F0FF]">
                      $0.99 3-day float
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-white">Dock detention collected</td>
                    <td className="px-4 py-3.5 text-right text-[#98A9CC]">&lt;50% paid weeks later</td>
                    <td className="px-4 py-3.5 text-right font-semibold text-[#FFD173]">
                      100% live per minute
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-white">
                      Broker custody of carrier funds
                    </td>
                    <td className="px-4 py-3.5 text-right text-[#FF94A8]">100% ($700M/yr theft)</td>
                    <td className="px-4 py-3.5 text-right font-semibold text-[#00E599]">
                      0.00 CKB (HTLC-locked)
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-white">
                      FMCSA 49 CFR § 371.3 audit trail
                    </td>
                    <td className="px-4 py-3.5 text-right text-[#98A9CC]">
                      Manual PDF / email request
                    </td>
                    <td className="px-4 py-3.5 text-right font-semibold text-[#C7D2FE]">
                      Immutable CKB L1 Cell
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4 — Verified Pudge Testnet Proof Ledger */}
      <section className="border-b border-slate-400/12 bg-[#070C1C]/70">
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-6 sm:py-20">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="font-display text-3xl font-bold tracking-[-0.03em] text-white">
                Verified live on CKB Pudge Testnet.
              </h2>
              <p className="mt-1.5 text-[15px] text-[#98A9CC]">
                Every channel funding transaction and FMCSA 49 CFR § 371.3 POD Receipt Cell below is
                committed on-chain and independently readable via Pudge RPC.
              </p>
            </div>
            <Link
              to="/receipts"
              className="text-[14px] font-semibold text-[#00E5FF] hover:underline underline-offset-4"
            >
              Open RPC Cell Verifier →
            </Link>
          </div>

          <div className="mt-6 neto-glass overflow-x-auto rounded-[14px]">
            <table className="w-full border-collapse text-left text-[14px] tabular-nums">
              <thead>
                <tr className="border-b border-slate-400/15 bg-[#070C1B]/80 text-[13px] font-medium text-[#98A9CC]">
                  <th className="px-4 py-3.5">Artifact</th>
                  <th className="px-4 py-3.5">Protocol detail</th>
                  <th className="px-4 py-3.5">Pudge Testnet Tx</th>
                  <th className="px-4 py-3.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-400/12">
                {channels.map((ch) => (
                  <tr key={ch.id} className="hover:bg-slate-400/5 transition-colors">
                    <td className="px-4 py-3.5 font-semibold text-white">{ch.label}</td>
                    <td className="px-4 py-3.5 text-[#B8C7E6]">
                      {ch.isPublic
                        ? `Public Fiber channel · ${(ch.feePpm / 10_000).toFixed(1)}% hop fee`
                        : "Private direct detention channel · 0% broker skim"}
                    </td>
                    <td className="px-4 py-3.5">
                      <a
                        href={ch.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-mono text-[13px] text-[#67F0FF] hover:underline"
                      >
                        {shortHash(ch.fundingTxHash, 10, 6)}
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#00E599]">
                        <Check className="h-4 w-4" />
                        ChannelReady
                      </span>
                    </td>
                  </tr>
                ))}
                {(liveReceipt ?? p0Receipt) && (
                  <tr className="hover:bg-slate-400/5 transition-colors">
                    <td className="px-4 py-3.5 font-semibold text-white">
                      FMCSA 49 CFR § 371.3 POD Receipt Cell
                    </td>
                    <td className="px-4 py-3.5 text-[#B8C7E6]">
                      Carrier-locked CKB data cell · SHA256(R) == H verified
                    </td>
                    <td className="px-4 py-3.5">
                      <a
                        href={(liveReceipt ?? p0Receipt)!.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-mono text-[13px] text-[#67F0FF] hover:underline"
                      >
                        {shortHash((liveReceipt ?? p0Receipt)!.txHash, 10, 6)}
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#00E599]">
                        <Check className="h-4 w-4" />
                        Committed
                      </span>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* SECTION 5 — Luminous CTA Banner */}
      <section className="relative overflow-hidden">
        <div className="mx-auto max-w-[1280px] px-4 py-14 sm:px-6">
          <div className="neto-glass neto-glow-cyan relative overflow-hidden rounded-[16px] p-8 sm:p-10">
            <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E5FF] via-[#818CF8] to-[#00E599]" />
            <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
              <div className="space-y-2">
                <h2 className="font-display text-2xl font-bold tracking-[-0.025em] text-white sm:text-3xl">
                  Dispatch a live freight load on Pudge.
                </h2>
                <p className="max-w-2xl text-[15px] text-[#B8C7E6]">
                  Create any US or Southeast Asia corridor, lock a live 3-hop Fiber Hold Invoice,
                  audit broker non-custody over RPC, stream real detention ticks, and inspect the
                  committed CKB receipt cell.
                </p>
              </div>
              <div className="shrink-0">
                <Link to="/dispatch">
                  <Button size="lg">
                    Launch Freight Workspace
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
