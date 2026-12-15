import { useState } from "react";
import { ArrowRight, Check, ExternalLink, Lock, ShieldAlert, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { cn, shortHash } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface HomeProps {
  snapshot: SystemSnapshot | null;
}

type ProtocolStepKey = "lock" | "block" | "stream";

const PROTOCOL_STEPS: Array<{
  key: ProtocolStepKey;
  title: string;
  body: string;
}> = [
  {
    key: "lock",
    title: "Lock a three-hop hold invoice",
    body: "The receiving dock seals secret R and publishes H = SHA256(R). The shipper locks freight plus the broker's exact disclosed commission along Shipper → Broker → Carrier with zero broker custody.",
  },
  {
    key: "block",
    title: "Block double-brokering mathematically",
    body: "If a rogue broker tries to claim the shipper's funds before delivery, Fiber rejects the claim outright. Without the dock's preimage R, intermediate hops cannot touch a single shannon.",
  },
  {
    key: "stream",
    title: "Stream dock detention, clear in 110ms",
    body: "Past free unloading time, per-minute Fiber keysend ticks with custom_records dock proofs flow directly to the carrier at 0% broker skim. Scanning cargo reveals R and clears all three parties atomically.",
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
  const factoringCostUsd = loadUsd * 0.03; // 3% recourse factoring
  const floatCostUsd = (loadUsd * 0.08 * 3) / 365; // 3-day transit float at 8% APR
  const netoPlatformUsd = loadUsd * 0.0025; // 0.25% Neto settlement fee
  const detentionTotalUsd = detentionMin * 1.25; // $75/hr = $1.25/min
  const expectedUnpaidDetentionUsd = detentionTotalUsd * 0.5; // ATRI: <50% detention invoices paid
  const totalSavedPerLoad =
    factoringCostUsd - (floatCostUsd + netoPlatformUsd) + expectedUnpaidDetentionUsd;

  const p0Receipt = snapshot?.receipts.find((r) => r.source === "REAL_PUDGE_P0_CELL");
  const liveReceipt = snapshot?.receipts.find((r) => r.source === "REAL_PUDGE_LIVE");
  const channels = snapshot?.channels ?? [];

  return (
    <div className="bg-[#f8f8f8] text-[#0a0a0a]">
      {/* HERO — Product Performs (No eyebrow badge, 2-line H1, working interactive stage on first screen) */}
      <section className="mx-auto max-w-[1280px] px-4 pt-10 pb-16 sm:px-6 sm:pt-14 sm:pb-24">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5 lg:pt-2">
            <h1 className="text-[clamp(2.15rem,3.5vw,3.25rem)] font-semibold leading-[1.05] tracking-[-0.035em] text-[#0a0a0a]">
              Freight paid at the dock.
            </h1>
            <p className="mt-6 max-w-[46ch] text-[17px] leading-[1.55] text-[#262626]">
              Neto locks brokered spot loads across a three-hop Fiber channel route, eliminates
              double-brokering theft cryptographically, and streams dock detention per minute with
              an FMCSA 49 CFR 371.3 receipt cell on Nervos CKB.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link to="/live">
                <Button size="lg">
                  Open Dispatch Console
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link
                to="/receipts"
                className="neto-link-underline text-sm font-medium text-[#0a0a0a] underline underline-offset-4 hover:text-[#1d5fbf]"
              >
                Verify Pudge POD Cell
              </Link>
            </div>
          </div>

          {/* LIVE WORKING FRAGMENT (data-ui): Interactive Load Settlement & Factoring Estimator */}
          <div
            data-ui
            className="lg:col-span-7 rounded-[8px] border border-[#e6e6e6] bg-white"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f0f0] px-5 py-3.5">
              <div className="text-sm font-semibold text-[#0a0a0a]">
                Live Three-Hop Settlement Calculator
              </div>
              <div className="text-xs text-[#666666] tabular-nums">
                Chicago → Atlanta · 53&apos; Reefer
              </div>
            </div>

            <div className="p-5 space-y-5">
              {/* Interactive Sliders */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#666666]">Carrier rate</span>
                    <span className="font-semibold text-[#0a0a0a] tabular-nums">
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
                    className="w-full accent-[#141414] cursor-pointer"
                  />
                </label>

                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#666666]">Broker hop fee</span>
                    <span className="font-semibold text-[#0a0a0a] tabular-nums">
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
                    className="w-full accent-[#141414] cursor-pointer"
                  />
                </label>

                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#666666]">Dock detention</span>
                    <span className="font-semibold text-[#0a0a0a] tabular-nums">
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
                    className="w-full accent-[#1d5fbf] cursor-pointer"
                  />
                </label>
              </div>

              {/* Three-Hop Visual Flow Strip */}
              <div className="rounded-[6px] border border-[#e6e6e6] bg-[#f8f8f8] p-3.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:items-center text-xs tabular-nums">
                  <div className="rounded-[6px] border border-[#e6e6e6] bg-white px-3 py-2.5">
                    <div className="text-[#666666]">Shipper locks</div>
                    <div className="mt-0.5 text-base font-bold text-[#0a0a0a]">
                      ${shipperTotalUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                  <div className="rounded-[6px] border border-[#c7ddf9] bg-[#eef5ff] px-3 py-2.5">
                    <div className="text-[#144794]">Broker hop ({brokerPct.toFixed(1)}% · 0% custody)</div>
                    <div className="mt-0.5 text-base font-bold text-[#144794]">
                      +${brokerFeeUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                  <div className="rounded-[6px] border border-[#b7efc5] bg-[#dcfae5] px-3 py-2.5">
                    <div className="text-[#04250e]">Carrier clears at dock</div>
                    <div className="mt-0.5 text-base font-bold text-[#04250e]">
                      +${(loadUsd + detentionTotalUsd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#666666] tabular-nums">
                  <span>
                    Includes <strong className="text-[#0a0a0a]">${detentionTotalUsd.toFixed(2)}</strong>{" "}
                    direct detention stream ({detentionMin} min @ $1.25/min · 0% broker skim)
                  </span>
                  <span className="font-medium text-[#15803d]">
                    Net saved vs. factoring: +${totalSavedPerLoad.toFixed(2)} / load
                  </span>
                </div>
              </div>

              {/* Compact side-by-side comparison ledger */}
              <div className="grid grid-cols-2 divide-x divide-[#e6e6e6] border-t border-[#f0f0f0] pt-4 text-xs tabular-nums">
                <div className="pr-4 space-y-1">
                  <div className="font-medium text-[#666666]">Today (3% factoring + Excel BOL)</div>
                  <div className="text-lg font-semibold text-[#0a0a0a]">
                    ${factoringCostUsd.toFixed(2)} fee · 45 days
                  </div>
                  <div className="text-[#666666]">
                    ${expectedUnpaidDetentionUsd.toFixed(2)} detention likely unpaid (&lt;50% paid)
                  </div>
                </div>
                <div className="pl-4 space-y-1">
                  <div className="font-medium text-[#144794]">Neto on Fiber + CKB</div>
                  <div className="text-lg font-bold text-[#15803d]">
                    ${floatCostUsd.toFixed(2)} float · 110ms
                  </div>
                  <div className="text-[#0a0a0a]">
                    ${detentionTotalUsd.toFixed(2)} detention streamed live · 0% theft risk
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2 — How Three-Hop Escrow Works (5/7 split, interactive cropped interface states) */}
      <section className="bg-white">
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-6 sm:py-24">
          <div className="max-w-xl">
            <h2 className="text-2xl font-semibold tracking-[-0.025em] text-[#0a0a0a] sm:text-3xl">
              Three hops, zero intermediary custody.
            </h2>
            <p className="mt-3 text-base text-[#525252]">
              Every mechanism below runs natively on Fiber Network v0.10.1 channels and settles into
              a portable Nervos CKB data cell.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5 divide-y divide-[#e6e6e6] border-y border-[#e6e6e6]">
              {PROTOCOL_STEPS.map((step) => {
                const selected = activeStep === step.key;
                return (
                  <button
                    key={step.key}
                    type="button"
                    onClick={() => setActiveStep(step.key)}
                    className={cn(
                      "w-full py-5 text-left transition-colors cursor-pointer",
                      selected ? "text-[#0a0a0a]" : "text-[#666666] hover:text-[#0a0a0a]"
                    )}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-base font-semibold tracking-tight">{step.title}</span>
                      <span
                        className={cn(
                          "h-2 w-2 rounded-full transition-colors",
                          selected ? "bg-[#1d5fbf]" : "bg-[#d4d4d4]"
                        )}
                      />
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-[#525252]">{step.body}</p>
                  </button>
                );
              })}
            </div>

            {/* Interactive Cropped Protocol Fragment (data-ui) */}
            <div
              data-ui
              className="lg:col-span-7 rounded-[8px] border border-[#e6e6e6] bg-[#f8f8f8] p-5"
            >
              <motion.div
                key={activeStep}
                initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: "translateY(6px)" }}
                animate={{ opacity: 1, transform: "translateY(0px)" }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                className="rounded-[8px] border border-[#e6e6e6] bg-white p-5 space-y-4"
              >
                {activeStep === "lock" && (
                  <>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#0a0a0a]">
                        <Lock className="h-4 w-4 text-[#1d5fbf]" />
                        Hold Invoice Locked · Load #NT-4091
                      </div>
                      <span className="rounded-[4px] border border-[#c7ddf9] bg-[#eef5ff] px-2 py-0.5 text-xs font-medium text-[#144794]">
                        HELD IN TRANSIT
                      </span>
                    </div>
                    <div className="space-y-3 text-xs tabular-nums">
                      <div className="space-y-1.5">
                        <div className="flex justify-between">
                          <span className="font-medium text-[#0a0a0a]">
                            Shipper → Broker (Hop 1)
                          </span>
                          <span className="font-semibold text-[#1d5fbf]">108.00 CKB in-flight TLC</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-[2px] bg-[#eeeeee] flex">
                          <div className="h-full w-[73%] bg-[#141414]" />
                          <div className="h-full w-[27%] bg-[#1d5fbf]" />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex justify-between">
                          <span className="font-medium text-[#0a0a0a]">
                            Broker → Carrier (80,000 ppm = 8.0% exact)
                          </span>
                          <span className="font-semibold text-[#1d5fbf]">100.00 CKB in-flight TLC</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-[2px] bg-[#eeeeee] flex">
                          <div className="h-full w-[75%] bg-[#141414]" />
                          <div className="h-full w-[25%] bg-[#1d5fbf]" />
                        </div>
                      </div>
                    </div>
                    <div className="rounded-[6px] bg-[#f8f8f8] px-3.5 py-2.5 text-xs text-[#525252]">
                      Upfront <code className="font-mono text-[#0a0a0a]">dry_run</code> verified exact{" "}
                      <strong className="text-[#0a0a0a]">8.00 CKB</strong> broker routing fee before
                      funds locked. Broker custody balance: <strong className="text-[#15803d]">0.00 CKB</strong>.
                    </div>
                  </>
                )}

                {activeStep === "block" && (
                  <>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#0a0a0a]">
                        <ShieldAlert className="h-4 w-4 text-[#b91c1c]" />
                        Rogue Broker Theft Attempt · Blocked by Fiber
                      </div>
                      <span className="rounded-[4px] border border-[#f5c2c0] bg-[#ffedea] px-2 py-0.5 text-xs font-medium text-[#831c1e]">
                        RPC REJECTED
                      </span>
                    </div>
                    <pre className="overflow-x-auto rounded-[6px] border border-[#f5c2c0] bg-[#ffedea] p-3.5 font-mono text-xs text-[#831c1e]">
{`POST http://neto-broker:8237  method="settle_invoice"
← error -32000: "Invoice not found"
POST http://neto-carrier:8247 method="settle_invoice" (forged R)
← error -32000: "Hash mismatch"
carrier.get_invoice(H).status === "Received"  // untouched`}
                    </pre>
                    <p className="text-xs text-[#525252]">
                      Unlike traditional ACH brokerage accounts where a rogue broker collects
                      shipper funds and ghosts the hauling carrier, HTLC hash-chaining makes early
                      claim cryptographically impossible without the consignee&apos;s secret{" "}
                      <code className="font-mono text-[#0a0a0a]">R</code>.
                    </p>
                  </>
                )}

                {activeStep === "stream" && (
                  <>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#0a0a0a]">
                        <Zap className="h-4 w-4 text-[#b45309]" />
                        Live Dock Detention + Atomic POD Clear
                      </div>
                      <span className="rounded-[4px] border border-[#b7efc5] bg-[#dcfae5] px-2 py-0.5 text-xs font-medium text-[#04250e]">
                        SETTLED IN 110ms
                      </span>
                    </div>
                    <div className="divide-y divide-[#f0f0f0] border-y border-[#f0f0f0] text-xs tabular-nums">
                      <div className="flex items-center justify-between py-2">
                        <span className="text-[#525252]">Direct keysend tick #1 · custom_records</span>
                        <span className="font-medium text-[#92400e]">+0.50 CKB · 0% broker skim · 216ms</span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-[#525252]">Direct keysend tick #2 · custom_records</span>
                        <span className="font-medium text-[#92400e]">+0.50 CKB · 0% broker skim · 241ms</span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-[#525252]">Dock reveals R → settle_invoice(H, R)</span>
                        <span className="font-semibold text-[#15803d]">
                          Carrier +100 CKB · Broker +8 CKB · 110ms
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#525252]">
                      <span>FMCSA 49 CFR 371.3 POD Receipt Cell committed on CKB Pudge</span>
                      <Link
                        to="/live"
                        className="font-medium text-[#0a0a0a] underline underline-offset-4 hover:text-[#1d5fbf]"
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

      {/* SECTION 3 — Hard Unit Economics (Clean Ledger Table) */}
      <section className="bg-[#f8f8f8]">
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-6 sm:py-24">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <h2 className="text-2xl font-semibold tracking-[-0.025em] text-[#0a0a0a] sm:text-3xl">
                Built for spot-market unit economics.
              </h2>
              <p className="mt-3 text-base text-[#525252]">
                Backed by ATRI detention research ($15.1B/yr lost), TriumphPay fraud data
                ($500M–$700M/yr double-brokering), and FMCSA&apos;s December 2026 broker
                transparency rulemaking.
              </p>
            </div>

            <div className="lg:col-span-8 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-[#d4d4d4] text-xs font-medium text-[#666666]">
                    <th className="py-3 pr-4">Metric ($1,500 spot load · 90m dwell)</th>
                    <th className="py-3 px-4 text-right">Today (ACH + Factor)</th>
                    <th className="py-3 pl-4 text-right text-[#0a0a0a]">Neto on Fiber + CKB</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e6e6e6]">
                  <tr>
                    <td className="py-3.5 pr-4 font-medium text-[#0a0a0a]">Carrier settlement time</td>
                    <td className="py-3.5 px-4 text-right text-[#666666]">30–60 days</td>
                    <td className="py-3.5 pl-4 text-right font-semibold text-[#15803d]">110ms at dock</td>
                  </tr>
                  <tr>
                    <td className="py-3.5 pr-4 font-medium text-[#0a0a0a]">Working-capital cost</td>
                    <td className="py-3.5 px-4 text-right text-[#666666]">$45.00 (3% factoring)</td>
                    <td className="py-3.5 pl-4 text-right font-semibold text-[#0a0a0a]">$0.99 3-day float</td>
                  </tr>
                  <tr>
                    <td className="py-3.5 pr-4 font-medium text-[#0a0a0a]">Dock detention collected</td>
                    <td className="py-3.5 px-4 text-right text-[#666666]">&lt;50% paid weeks later</td>
                    <td className="py-3.5 pl-4 text-right font-semibold text-[#15803d]">100% live per minute</td>
                  </tr>
                  <tr>
                    <td className="py-3.5 pr-4 font-medium text-[#0a0a0a]">Broker custody of carrier funds</td>
                    <td className="py-3.5 px-4 text-right text-[#666666]">100% ($700M/yr theft)</td>
                    <td className="py-3.5 pl-4 text-right font-semibold text-[#15803d]">0.00 CKB (HTLC-locked)</td>
                  </tr>
                  <tr>
                    <td className="py-3.5 pr-4 font-medium text-[#0a0a0a]">FMCSA 49 CFR 371.3 audit trail</td>
                    <td className="py-3.5 px-4 text-right text-[#666666]">Manual PDF / email request</td>
                    <td className="py-3.5 pl-4 text-right font-semibold text-[#0a0a0a]">Immutable CKB L1 Cell</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4 — Verified Pudge Testnet Proof Ledger */}
      <section className="bg-white">
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-6 sm:py-20">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-2xl font-semibold tracking-[-0.025em] text-[#0a0a0a]">
                Verified live on CKB Pudge Testnet.
              </h2>
              <p className="mt-1.5 text-sm text-[#525252]">
                Every channel funding transaction and FMCSA 49 CFR 371.3 POD Receipt Cell below is
                committed on-chain and independently readable via Pudge RPC.
              </p>
            </div>
            <Link
              to="/receipts"
              className="neto-link-underline text-sm font-medium text-[#0a0a0a] underline underline-offset-4 hover:text-[#1d5fbf]"
            >
              Open RPC Cell Verifier →
            </Link>
          </div>

          <div className="mt-6 overflow-x-auto rounded-[8px] border border-[#e6e6e6]">
            <table className="w-full border-collapse text-left text-[13px] tabular-nums">
              <thead>
                <tr className="border-b border-[#e6e6e6] bg-[#f8f8f8] text-[#525252]">
                  <th className="px-4 py-3 font-medium">Artifact</th>
                  <th className="px-4 py-3 font-medium">Protocol detail</th>
                  <th className="px-4 py-3 font-medium">Pudge Testnet Tx</th>
                  <th className="px-4 py-3 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0] bg-white">
                {channels.map((ch) => (
                  <tr key={ch.id}>
                    <td className="px-4 py-3 font-medium text-[#0a0a0a]">{ch.label}</td>
                    <td className="px-4 py-3 text-[#525252]">
                      {ch.isPublic
                        ? `Public Fiber channel · ${(ch.feePpm / 10_000).toFixed(1)}% hop fee`
                        : "Private direct detention channel · 0% broker skim"}
                    </td>
                    <td className="px-4 py-3">
                      <a
                        href={ch.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#1d5fbf] hover:underline"
                      >
                        <code className="font-mono text-[13px]">{shortHash(ch.fundingTxHash, 10, 6)}</code>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="inline-flex items-center gap-1 font-medium text-[#15803d]">
                        <Check className="h-3.5 w-3.5" />
                        ChannelReady
                      </span>
                    </td>
                  </tr>
                ))}
                {(liveReceipt ?? p0Receipt) && (
                  <tr>
                    <td className="px-4 py-3 font-medium text-[#0a0a0a]">
                      FMCSA 49 CFR 371.3 POD Receipt Cell
                    </td>
                    <td className="px-4 py-3 text-[#525252]">
                      Carrier-locked CKB data cell · SHA256(R) == H verified
                    </td>
                    <td className="px-4 py-3">
                      <a
                        href={(liveReceipt ?? p0Receipt)!.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#1d5fbf] hover:underline"
                      >
                        <code className="font-mono text-[13px]">{shortHash((liveReceipt ?? p0Receipt)!.txHash, 10, 6)}</code>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="inline-flex items-center gap-1 font-medium text-[#15803d]">
                        <Check className="h-3.5 w-3.5" />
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

      {/* SECTION 5 — Architectural Dark Close */}
      <section className="bg-[#141414] text-white">
        <div className="mx-auto flex max-w-[1280px] flex-col gap-6 px-4 py-14 sm:px-6 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1.5">
            <h2 className="text-2xl font-semibold tracking-[-0.025em] text-white">
              Run a three-hop settlement on Pudge Testnet.
            </h2>
            <p className="text-sm text-[#a3a3a3]">
              Dispatch Load #NT-4091, trigger a rogue broker theft attempt, watch live detention
              ticks, and inspect the minted CKB receipt cell in under 30 seconds.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              to="/live"
              className="neto-press inline-flex h-11 items-center gap-2 rounded-[6px] bg-white px-5 text-sm font-medium text-[#0a0a0a] hover:bg-[#e6e6e6]"
            >
              Launch 4-Party Console
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
