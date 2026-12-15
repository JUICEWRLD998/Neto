import { useState } from "react";
import { ArrowRight, Check, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { shortHash } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface HomeProps {
  snapshot: SystemSnapshot | null;
}

export function Home({ snapshot }: HomeProps) {
  const [loadUsd, setLoadUsd] = useState(1500);
  const [brokerPct, setBrokerPct] = useState(8);
  const [detentionMin, setDetentionMin] = useState(90);

  const brokerFeeUsd = (loadUsd * brokerPct) / 100;
  const shipperTotalUsd = loadUsd + brokerFeeUsd;
  const factoringCostUsd = loadUsd * 0.03;
  const floatCostUsd = (loadUsd * 0.08 * 3) / 365;
  const detentionTotalUsd = detentionMin * 1.25;
  const savedPerLoad = factoringCostUsd - floatCostUsd + detentionTotalUsd * 0.5;

  const channels = snapshot?.channels ?? [];
  const latestReceipt =
    snapshot?.receipts.find((r) => r.source === "REAL_PUDGE_LIVE") ??
    snapshot?.receipts.find((r) => r.source === "REAL_PUDGE_P0_CELL");

  return (
    <div className="bg-[#090A0D] text-[#F3F4F6]">
      {/* Hero */}
      <section className="mx-auto max-w-[1120px] px-4 pt-16 pb-20 sm:px-6 sm:pt-24 sm:pb-28">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5 lg:pt-2">
            <h1 className="text-[clamp(2.25rem,4vw,3.25rem)] font-semibold leading-[1.08] tracking-[-0.03em] text-[#F3F4F6]">
              Instant freight settlement at the dock.
            </h1>

            <p className="mt-5 max-w-[44ch] text-[16px] leading-[1.6] text-[#9CA3AF]">
              Lock brokered loads on a three-hop Fiber route with zero broker custody, stream dock
              detention per minute, and settle with an on-chain CKB receipt.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to="/dispatch">
                <Button size="lg">
                  Open workspace
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link to="/live">
                <Button variant="secondary" size="lg">
                  View active load
                </Button>
              </Link>
            </div>

            <div className="mt-10 grid grid-cols-3 gap-6 border-t border-[#1E222D] pt-6 tabular-nums">
              <div>
                <div className="text-xl font-semibold text-[#F3F4F6]">110ms</div>
                <div className="mt-0.5 text-[13px] text-[#6B7280]">POD clearing</div>
              </div>
              <div>
                <div className="text-xl font-semibold text-[#F3F4F6]">$0</div>
                <div className="mt-0.5 text-[13px] text-[#6B7280]">Broker custody</div>
              </div>
              <div>
                <div className="text-xl font-semibold text-[#F3F4F6]">0%</div>
                <div className="mt-0.5 text-[13px] text-[#6B7280]">Detention skim</div>
              </div>
            </div>
          </div>

          {/* Clean Interactive Estimator */}
          <div className="lg:col-span-7 rounded-[10px] border border-[#1E222D] bg-[#111319]">
            <div className="flex items-center justify-between border-b border-[#1E222D] px-5 py-3.5">
              <span className="text-[14px] font-medium text-[#F3F4F6]">Settlement estimator</span>
              <span className="text-[13px] text-[#6B7280]">Chicago → Atlanta</span>
            </div>

            <div className="space-y-6 p-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block space-y-2">
                  <div className="flex justify-between text-[13px]">
                    <span className="text-[#9CA3AF]">Carrier rate</span>
                    <span className="font-medium text-[#F3F4F6] tabular-nums">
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
                    className="w-full accent-[#3B82F6] cursor-pointer"
                  />
                </label>

                <label className="block space-y-2">
                  <div className="flex justify-between text-[13px]">
                    <span className="text-[#9CA3AF]">Broker fee</span>
                    <span className="font-medium text-[#F3F4F6] tabular-nums">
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
                    className="w-full accent-[#3B82F6] cursor-pointer"
                  />
                </label>

                <label className="block space-y-2">
                  <div className="flex justify-between text-[13px]">
                    <span className="text-[#9CA3AF]">Detention</span>
                    <span className="font-medium text-[#F3F4F6] tabular-nums">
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
                    className="w-full accent-[#3B82F6] cursor-pointer"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 tabular-nums">
                <div className="rounded-[6px] border border-[#1E222D] bg-[#171A22] p-3.5">
                  <div className="text-[12px] text-[#9CA3AF]">Shipper locks</div>
                  <div className="mt-1 text-lg font-semibold text-[#F3F4F6]">
                    ${shipperTotalUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>
                <div className="rounded-[6px] border border-[#1E222D] bg-[#171A22] p-3.5">
                  <div className="text-[12px] text-[#9CA3AF]">Broker ({brokerPct.toFixed(1)}%)</div>
                  <div className="mt-1 text-lg font-semibold text-[#F3F4F6]">
                    +${brokerFeeUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>
                <div className="rounded-[6px] border border-[#1E222D] bg-[#171A22] p-3.5">
                  <div className="text-[12px] text-[#9CA3AF]">Carrier receives</div>
                  <div className="mt-1 text-lg font-semibold text-[#86EFAC]">
                    +${(loadUsd + detentionTotalUsd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E222D] pt-4 text-[13px] tabular-nums">
                <span className="text-[#9CA3AF]">
                  Traditional factoring: <span className="text-[#F3F4F6]">${factoringCostUsd.toFixed(2)}</span> · 45 days
                </span>
                <span className="font-medium text-[#86EFAC]">
                  Net savings: +${savedPerLoad.toFixed(2)} / load
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How it works — 3 clean columns, no clutter */}
      <section className="border-t border-[#1E222D]">
        <div className="mx-auto max-w-[1120px] px-4 py-16 sm:px-6 sm:py-20">
          <h2 className="text-2xl font-semibold tracking-[-0.02em] text-[#F3F4F6]">
            How three-hop clearing works
          </h2>

          <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-3">
            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[#3B82F6]">01 · Lock escrow</div>
              <h3 className="text-[16px] font-semibold text-[#F3F4F6]">Zero broker custody</h3>
              <p className="text-[14px] leading-relaxed text-[#9CA3AF]">
                The shipper locks freight plus the broker&apos;s exact fee along a three-hop Fiber
                Hold Invoice. The broker cannot claim funds before delivery.
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[#3B82F6]">02 · Stream detention</div>
              <h3 className="text-[16px] font-semibold text-[#F3F4F6]">Paid per minute at dock</h3>
              <p className="text-[14px] leading-relaxed text-[#9CA3AF]">
                Past free unloading time, direct keysend payments flow straight from shipper to
                carrier with zero broker skim.
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[#3B82F6]">03 · Settle &amp; archive</div>
              <h3 className="text-[16px] font-semibold text-[#F3F4F6]">On-chain POD receipt</h3>
              <p className="text-[14px] leading-relaxed text-[#9CA3AF]">
                Signing delivery releases the dock secret, clearing carrier and broker in ~110ms and
                committing an FMCSA 49 CFR § 371.3 receipt cell on CKB.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Live Pudge Testnet Proof Table */}
      <section className="border-t border-[#1E222D]">
        <div className="mx-auto max-w-[1120px] px-4 py-16 sm:px-6 sm:py-20">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-2xl font-semibold tracking-[-0.02em] text-[#F3F4F6]">
                Live on CKB Pudge Testnet
              </h2>
              <p className="mt-1 text-[14px] text-[#9CA3AF]">
                Active payment channels and committed proof-of-delivery cells.
              </p>
            </div>
            <Link
              to="/receipts"
              className="text-[13px] font-medium text-[#93C5FD] hover:underline underline-offset-4"
            >
              Verify any receipt →
            </Link>
          </div>

          <div className="mt-6 overflow-x-auto rounded-[10px] border border-[#1E222D] bg-[#111319]">
            <table className="w-full border-collapse text-left text-[13px] tabular-nums">
              <thead>
                <tr className="border-b border-[#1E222D] bg-[#171A22] text-[#9CA3AF]">
                  <th className="px-4 py-3 font-medium">Channel / Artifact</th>
                  <th className="px-4 py-3 font-medium">Transaction</th>
                  <th className="px-4 py-3 text-right font-medium">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E222D]">
                {channels.map((ch) => (
                  <tr key={ch.id}>
                    <td className="px-4 py-3 font-medium text-[#F3F4F6]">{ch.label}</td>
                    <td className="px-4 py-3">
                      <a
                        href={ch.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[#93C5FD] hover:underline"
                      >
                        <code>{shortHash(ch.fundingTxHash, 10, 6)}</code>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="inline-flex items-center gap-1 text-[#86EFAC]">
                        <Check className="h-3.5 w-3.5" />
                        Ready
                      </span>
                    </td>
                  </tr>
                ))}
                {latestReceipt && (
                  <tr>
                    <td className="px-4 py-3 font-medium text-[#F3F4F6]">
                      POD Receipt Cell (#{latestReceipt.loadId})
                    </td>
                    <td className="px-4 py-3">
                      <a
                        href={latestReceipt.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[#93C5FD] hover:underline"
                      >
                        <code>{shortHash(latestReceipt.txHash, 10, 6)}</code>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="inline-flex items-center gap-1 text-[#86EFAC]">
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
    </div>
  );
}
