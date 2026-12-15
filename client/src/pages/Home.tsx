import { ArrowRight, Check, ExternalLink, FileCheck2, Lock, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { shortHash } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface HomeProps {
  snapshot: SystemSnapshot | null;
}

export function Home({ snapshot }: HomeProps) {
  const channels = snapshot?.channels ?? [];
  const latestReceipt =
    snapshot?.receipts.find((r) => r.source === "REAL_PUDGE_LIVE") ??
    snapshot?.receipts.find((r) => r.source === "REAL_PUDGE_P0_CELL");

  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* HERO — Clean Editorial Layout with Real Freight Photography (Zero Sliders) */}
      <section className="mx-auto max-w-[1160px] px-4 pt-12 pb-16 sm:px-6 sm:pt-20 sm:pb-24">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <h1 className="text-[clamp(2.25rem,4vw,3.35rem)] font-semibold leading-[1.06] tracking-[-0.032em] text-[var(--text-primary)]">
              Instant freight settlement at the dock.
            </h1>

            <p className="mt-5 max-w-[44ch] text-[16px] leading-[1.6] text-[var(--text-secondary)]">
              Lock brokered spot loads on a three-hop Fiber route with zero broker custody, stream
              dock detention per minute, and settle with an immutable CKB receipt.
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

            <div className="mt-10 grid grid-cols-3 gap-6 border-t border-[var(--border-subtle)] pt-6 tabular-nums">
              <div>
                <div className="text-xl font-semibold text-[var(--text-primary)]">110ms</div>
                <div className="mt-0.5 text-[13px] text-[var(--text-muted)]">POD clearing</div>
              </div>
              <div>
                <div className="text-xl font-semibold text-[var(--text-primary)]">$0</div>
                <div className="mt-0.5 text-[13px] text-[var(--text-muted)]">Broker custody</div>
              </div>
              <div>
                <div className="text-xl font-semibold text-[var(--text-primary)]">0%</div>
                <div className="mt-0.5 text-[13px] text-[var(--text-muted)]">Detention skim</div>
              </div>
            </div>
          </div>

          {/* Right Column: Real Freight Terminal Image + Static 3-Hop Settlement Visual */}
          <div className="lg:col-span-7">
            <figure
              className="relative overflow-hidden rounded-[12px] bg-[var(--bg-surface)]"
              style={{ boxShadow: "0 0 0 1px var(--img-outline)" }}
            >
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0D1117]">
                {/* Crisp daylight aerial in Light mode, twilight terminal in Dark mode */}
                <img
                  src="/images/hero-terminal.jpg"
                  alt="Intermodal freight container terminal and highway corridor"
                  width={1920}
                  height={1257}
                  decoding="async"
                  className="h-full w-full object-cover dark:hidden"
                />
                <img
                  src="/images/hero-infrastructure-jpg.jpg"
                  alt="Illuminated freight container port and loading cranes at twilight"
                  width={1024}
                  height={664}
                  decoding="async"
                  className="hidden h-full w-full object-cover dark:block"
                />
                {/* Neutral bottom legibility scrim */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#090A0D]/80 via-[#090A0D]/30 to-transparent" />

                {/* Clean static caption badge over lower edge of photo */}
                <div className="absolute inset-x-4 bottom-4 flex flex-wrap items-center justify-between gap-2 text-[12px] text-white/90">
                  <span className="font-medium">Example · Chicago, IL → Atlanta, GA · 53&apos; Reefer</span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#090A0D]/75 px-2.5 py-0.5 font-medium text-[#86EFAC] backdrop-blur-sm">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                    Settled atomically · 110ms
                  </span>
                </div>
              </div>

              {/* Clean Static Three-Hop Money Flow Strip (Zero Sliders / Zero Toggles) */}
              <figcaption className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 tabular-nums">
                  <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">1. Shipper locks</div>
                    <div className="mt-0.5 text-[16px] font-semibold text-[var(--text-primary)]">
                      $1,620.00
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      3-hop Hold Invoice
                    </div>
                  </div>

                  <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">2. Broker relay</div>
                    <div className="mt-0.5 text-[16px] font-semibold text-[var(--text-primary)]">
                      +$120.00
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      8.0% fee · $0 custody
                    </div>
                  </div>

                  <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">
                      3. Carrier at dock
                    </div>
                    <div className="mt-0.5 text-[16px] font-semibold text-[var(--status-success-text)]">
                      +$1,500.00
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      + live detention · CKB cell
                    </div>
                  </div>
                </div>
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      {/* SECTION 2 — How Three-Hop Clearing Works */}
      <section className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto max-w-[1160px] px-4 py-16 sm:px-6 sm:py-20">
          <div className="max-w-xl">
            <h2 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              How three-hop clearing works
            </h2>
            <p className="mt-2 text-[15px] text-[var(--text-secondary)]">
              Every load settles natively over Fiber Network channels and writes an auditable
              receipt on Nervos CKB.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-3">
            <div className="space-y-3">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--accent)]">
                <Lock className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Lock escrow with zero broker custody
              </h3>
              <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                The shipper locks freight plus the broker&apos;s exact commission on a three-hop
                Hold Invoice. Brokers cannot touch carrier funds before delivery.
              </p>
            </div>

            <div className="space-y-3">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--accent)]">
                <Zap className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Stream dock detention per minute
              </h3>
              <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                Once free unloading time expires, direct keysend micropayments flow straight from
                shipper to carrier with zero broker skim.
              </p>
            </div>

            <div className="space-y-3">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--accent)]">
                <FileCheck2 className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Settle at the dock and archive on CKB
              </h3>
              <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                Signing delivery reveals the dock secret, paying carrier and broker atomically in
                ~110ms and minting an FMCSA 49 CFR § 371.3 receipt cell.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3 — Traditional Freight vs. Neto Comparison */}
      <section className="border-t border-[var(--border-subtle)]">
        <div className="mx-auto max-w-[1160px] px-4 py-16 sm:px-6 sm:py-20">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-4">
              <h2 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                Built for spot-market freight economics
              </h2>
              <p className="mt-2.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">
                Small carriers lose 3% to factoring, collect under half of dock detention invoices,
                and face $500M–$700M per year in double-brokering fraud.
              </p>
            </div>

            <div className="lg:col-span-8 overflow-x-auto rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <table className="w-full border-collapse text-left text-[13px] tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                    <th className="px-4 py-3 font-medium">Metric ($1,500 spot load)</th>
                    <th className="px-4 py-3 text-right font-medium">Legacy (ACH + Factor)</th>
                    <th className="px-4 py-3 text-right font-medium text-[var(--text-primary)]">
                      Neto on Fiber + CKB
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      Carrier payout speed
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      30–60 days
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--status-success-text)]">
                      110ms at dock
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      Working-capital cost
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      $45.00 (3% factoring)
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--text-primary)]">
                      $0.99 3-day float
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      Dock detention collected
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      &lt;50% paid weeks later
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--status-success-text)]">
                      100% live per minute
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      Broker custody of carrier funds
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      100% (theft exposure)
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--status-success-text)]">
                      $0 (HTLC-locked)
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      FMCSA 49 CFR § 371.3 record
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      Manual PDF / email
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--text-primary)]">
                      Immutable CKB L1 cell
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4 — Live on CKB Pudge Testnet */}
      <section className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto max-w-[1160px] px-4 py-16 sm:px-6 sm:py-20">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                Live on CKB Pudge Testnet
              </h2>
              <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                Active payment channels and committed proof-of-delivery cells.
              </p>
            </div>
            <Link
              to="/receipts"
              className="text-[13px] font-medium text-[var(--accent-text)] hover:underline underline-offset-4"
            >
              Verify any receipt →
            </Link>
          </div>

          <div className="mt-6 overflow-x-auto rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            <table className="w-full border-collapse text-left text-[13px] tabular-nums">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                  <th className="px-4 py-3 font-medium">Channel / Artifact</th>
                  <th className="px-4 py-3 font-medium">Transaction</th>
                  <th className="px-4 py-3 text-right font-medium">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-surface)]">
                {channels.map((ch) => (
                  <tr key={ch.id}>
                    <td className="px-4 py-3 font-medium text-[var(--text-primary)]">{ch.label}</td>
                    <td className="px-4 py-3">
                      <a
                        href={ch.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[var(--accent-text)] hover:underline"
                      >
                        <code>{shortHash(ch.fundingTxHash, 10, 6)}</code>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="inline-flex items-center gap-1 text-[var(--status-success-text)]">
                        <Check className="h-3.5 w-3.5" />
                        Ready
                      </span>
                    </td>
                  </tr>
                ))}
                {latestReceipt && (
                  <tr>
                    <td className="px-4 py-3 font-medium text-[var(--text-primary)]">
                      POD Receipt Cell (#{latestReceipt.loadId})
                    </td>
                    <td className="px-4 py-3">
                      <a
                        href={latestReceipt.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[var(--accent-text)] hover:underline"
                      >
                        <code>{shortHash(latestReceipt.txHash, 10, 6)}</code>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="inline-flex items-center gap-1 text-[var(--status-success-text)]">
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

      {/* SECTION 5 — Clean Closing CTA */}
      <section className="border-t border-[var(--border-subtle)]">
        <div className="mx-auto flex max-w-[1160px] flex-col gap-5 px-4 py-14 sm:px-6 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Ready to clear a load on Pudge Testnet?
            </h2>
            <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
              Create a corridor, lock three-hop escrow, and inspect the minted CKB receipt cell.
            </p>
          </div>
          <Link to="/dispatch" className="shrink-0">
            <Button size="lg">
              Open workspace
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      </section>
    </div>
  );
}
