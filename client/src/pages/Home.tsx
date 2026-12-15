import { ArrowRight, CheckCircle2, ExternalLink, ShieldAlert, Timer, Truck } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { shortHash } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface HomeProps {
  snapshot: SystemSnapshot | null;
}

export function Home({ snapshot }: HomeProps) {
  const p0Receipt = snapshot?.receipts.find((r) => r.source === "REAL_PUDGE_P0_CELL");

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
      <div className="max-w-3xl">
        <Badge variant="neutral" className="mb-4">
          Fiber Network v0.10.1 · Nervos CKB Pudge Testnet Verified
        </Badge>
        <h1 className="text-4xl font-semibold tracking-tight text-zinc-950 sm:text-5xl leading-[1.08]">
          3-hop Fiber freight escrow that kills double-brokering and streams dock detention live.
        </h1>
        <p className="mt-4 text-base leading-relaxed text-zinc-600 sm:text-lg">
          Neto locks brokered spot loads along a non-custodial{" "}
          <span className="font-medium text-zinc-900">Shipper → Broker → Carrier</span> Hold Invoice
          bound to the receiving dock&apos;s POD secret{" "}
          <code className="rounded bg-zinc-200/70 px-1.5 py-0.5 font-mono text-sm text-zinc-900">R</code>.
          Brokers earn their exact disclosed commission via Fiber routing fees with zero custody,
          drivers collect live per-minute dock detention with 0% skim, and every settled load anchors
          an FMCSA 49 CFR 371.3 receipt cell on CKB.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link to="/live">
            <Button size="lg">
              Open 4-Party Dispatch Console
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <Link to="/receipts">
            <Button variant="secondary" size="lg">
              Verify CKB POD Receipts
            </Button>
          </Link>
        </div>
      </div>

      {/* Economics & Mechanism Grid */}
      <div className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              <ShieldAlert className="h-4 w-4 text-zinc-900" />
              Zero Broker Custody
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums">
              0% theft surface
            </div>
            <p className="mt-1.5 text-sm text-zinc-600">
              Multi-hop HTLC hash-chaining blocks rogue brokers from settling Shipper funds without
              Consignee&apos;s POD preimage <code className="font-mono text-xs">R</code>.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              <Timer className="h-4 w-4 text-amber-600" />
              Live Dock Detention
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums">
              100% collected live
            </div>
            <p className="mt-1.5 text-sm text-zinc-600">
              Once free unloading time expires, per-minute Fiber <code className="font-mono text-xs">keysend</code>{" "}
              + <code className="font-mono text-xs">custom_records</code> ticks stream straight to
              the carrier with 0% broker skim.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              <Truck className="h-4 w-4 text-emerald-600" />
              Instant POD Clearing
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums">
              &lt;200ms vs 45 days
            </div>
            <p className="mt-1.5 text-sm text-zinc-600">
              Replaces 3% factoring ($45 on a $1,500 load) with $0.99 3-day capital float and
              atomic carrier + broker clearing at dock scan.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Live P0 Proof Strip */}
      <Card className="mt-8">
        <CardContent className="flex flex-col gap-4 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-950">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Verified on CKB Pudge Testnet (P0 Proof)
            </div>
            <p className="text-xs text-zinc-600">
              3 live <code className="font-mono">fnn v0.10.1</code> channels funded · 3-hop 8.0%
              Hold Invoice settled in <strong className="text-zinc-900">156ms</strong> · 3 concurrent
              detention ticks · FMCSA 49 CFR 371.3 POD Cell committed on-chain.
            </p>
          </div>
          {p0Receipt && (
            <a
              href={p0Receipt.explorerUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-800 hover:bg-zinc-100"
            >
              POD Cell {shortHash(p0Receipt.txHash, 10, 6)}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
