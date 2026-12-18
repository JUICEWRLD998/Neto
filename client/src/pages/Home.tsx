import { ArrowRight, FileCheck2, Lock, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

export function Home() {
  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* HERO — Clean Editorial Layout with Real Freight Photography */}
      <section className="mx-auto max-w-[1160px] px-4 pt-12 pb-16 sm:px-6 sm:pt-20 sm:pb-24">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <h1 className="text-[clamp(2.25rem,4vw,3.35rem)] font-semibold leading-[1.06] tracking-[-0.032em] text-[var(--text-primary)]">
              Freight payment only the dock can release.
            </h1>

            <p className="mt-5 max-w-[44ch] text-[16px] leading-[1.6] text-[var(--text-secondary)]">
              The shipper locks the payment before the truck moves. The carrier is paid the moment the
              receiving dock accepts the freight, and the broker's fee is paid in the same step.
              If the dock rejects the load, the money goes back. A testnet prototype on Fiber and CKB.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to="/try">
                <Button size="lg">
                  Try it live
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link to="/dispatch">
                <Button variant="secondary" size="lg">
                  Open workspace
                </Button>
              </Link>
            </div>

            <div className="mt-10 grid grid-cols-3 gap-6 border-t border-[var(--border-subtle)] pt-6 tabular-nums">
              <div>
                <div className="text-xl font-semibold text-[var(--text-primary)]">118 ms</div>
                <div className="mt-0.5 text-[13px] text-[var(--text-muted)]">Median, dock signs to paid</div>
              </div>
              <div>
                <div className="text-xl font-semibold text-[var(--text-primary)]">None</div>
                <div className="mt-0.5 text-[13px] text-[var(--text-muted)]">Held by the broker</div>
              </div>
              <div>
                <div className="text-xl font-semibold text-[var(--text-primary)]">0%</div>
                <div className="mt-0.5 text-[13px] text-[var(--text-muted)]">Broker cut of detention</div>
              </div>
            </div>
          </div>

          {/* Right Column: Real Freight Terminal Image + Static 3-Hop Settlement Visual */}
          <div className="lg:col-span-7">
            <figure
              className="relative overflow-hidden rounded-[12px] bg-[var(--bg-surface)]"
              style={{ boxShadow: "0 0 0 1px var(--img-outline)" }}
            >
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-[var(--bg-sidebar)]">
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
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-[12px] sm:px-5">
                <span className="font-medium text-[var(--text-secondary)]">
                  Example: a 1,500 nUSD load with an 8% broker fee
                </span>
                <span className="font-medium text-[var(--status-success-text)]">
                  Settled in 118 ms on Pudge testnet
                </span>
              </div>

              <figcaption className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 tabular-nums">
                  <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">1. Shipper locks</div>
                    <div className="mt-0.5 text-[16px] font-semibold text-[var(--text-primary)]">
                      1,620.00 nUSD
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      one hold invoice, 3 hops
                    </div>
                  </div>

                  <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">2. Broker relay</div>
                    <div className="mt-0.5 text-[16px] font-semibold text-[var(--text-primary)]">
                      +120.00 nUSD
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      8% fee, holds nothing
                    </div>
                  </div>

                  <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">
                      3. Carrier at dock
                    </div>
                    <div className="mt-0.5 text-[16px] font-semibold text-[var(--status-success-text)]">
                      +1,500.00 nUSD
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      + detention, receipt on CKB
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
              How one load is paid
            </h2>
            <p className="mt-2 text-[15px] text-[var(--text-secondary)]">
              The payment moves over Fiber Network channels. The receipt is a cell on Nervos CKB
              that anyone can check.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-3">
            <div className="space-y-3">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--accent)]">
                <Lock className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                The shipper locks the payment
              </h3>
              <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                Freight pay plus the broker&apos;s disclosed fee is locked on one hold invoice that
                runs shipper, broker, carrier. It is tied to a hash the receiving dock made, so the broker
                cannot claim it.
              </p>
            </div>

            <div className="space-y-3">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--accent)]">
                <Zap className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Detention is paid while the truck waits
              </h3>
              <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                After the free unloading time, small keysend payments go straight from shipper to
                carrier each minute. In this testnet demo the clock runs fast: 2 seconds stand for 1 minute.
              </p>
            </div>

            <div className="space-y-3">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--accent)]">
                <FileCheck2 className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
                The dock releases, everyone is paid
              </h3>
              <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                When the dock signs, its key settles the payment. Carrier and broker are paid in the
                same step (median 118 ms over 46 testnet runs), and a receipt cell is written on CKB.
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
                Why carriers and brokers would switch
              </h2>
              <p className="mt-2.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">
                Carriers wait 30 to 45 days for freight pay, or pay 1 to 5% for quick pay. Detention is
                billed after the fact. Truckstop counted more than $455 million in reported freight fraud
                losses in 2024. Sources are in the repository&apos;s MARKET.md.
              </p>
            </div>

            <div className="lg:col-span-8 overflow-x-auto rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <table className="w-full border-collapse text-left text-[13px] tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                    <th className="px-4 py-3 font-medium">A 1,500 dollar spot load</th>
                    <th className="px-4 py-3 text-right font-medium">Today (invoice, ACH, quick pay)</th>
                    <th className="px-4 py-3 text-right font-medium text-[var(--text-primary)]">
                      Neto on Fiber and CKB
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      When the carrier is paid
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      30 to 45 days after invoice
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--status-success-text)]">
                      When the dock signs
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      Cost to be paid fast
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      $37.50 (2.5% quick pay)
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--text-primary)]">
                      No quick-pay fee
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      Detention
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      Invoiced after the load
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--status-success-text)]">
                      Paid each minute of the wait
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      Who holds the carrier&apos;s pay
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      The broker
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--status-success-text)]">
                      Nobody: locked on Fiber
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3.5 font-medium text-[var(--text-primary)]">
                      Record of the payment
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--text-secondary)]">
                      Broker&apos;s own books
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-[var(--text-primary)]">
                      Receipt cell on CKB
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4 — Clean Closing CTA */}
      <section className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex max-w-[1160px] flex-col gap-5 px-4 py-14 sm:px-6 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Run a load yourself
            </h2>
            <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
              Book a load, release it from the dock phone, watch the broker fail to take it, and open
              the receipt on CKB. About two minutes, on live testnet nodes.
            </p>
          </div>
          <Link to="/try" className="shrink-0">
            <Button size="lg">
              Try it live
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      </section>
    </div>
  );
}
