import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { assetName, cn, formatAmount, shortHash } from "@/lib/utils";
import { downloadBlob, fmtDateTime, fmtMs, isRealReceipt, num, receiptForLoad, toCsv } from "@/lib/docs";
import type { Asset, LoadRecord, PodReceipt, SystemSnapshot } from "@/types";

interface Row {
  load: LoadRecord;
  receipt: PodReceipt;
  route: string;
  carrierNet: number;
  brokerFee: number;
  detention: number;
  shipperTotal: number;
  settleMs: number | null;
  via: string;
  settledAtMs: number;
}

type SortKey = "load" | "route" | "carrierNet" | "brokerFee" | "detention" | "shipperTotal" | "settleMs" | "via";

const viaLabel = (v: LoadRecord["settledVia"]) => (v === "own-node" ? "Own node" : v === "hosted-node" ? "Hosted node" : "Not recorded");

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-4">
      <div className="text-[12px] font-medium text-[var(--text-secondary)]">{label}</div>
      <div className="mt-1.5 text-[22px] font-semibold tracking-[-0.02em] tabular-nums text-[var(--text-primary)]">{value}</div>
      {sub && <div className="mt-0.5 text-[12px] tabular-nums text-[var(--text-muted)]">{sub}</div>}
    </Card>
  );
}

function NumberInput({
  id, label, value, onChange, suffix, min, max, step,
}: { id: string; label: string; value: number; onChange: (n: number) => void; suffix: string; min: number; max: number; step: number }) {
  return (
    <div>
      <label htmlFor={id} className="text-[12px] font-medium text-[var(--text-secondary)]">{label}</label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : ""}
          onChange={(e) => {
            const n = parseFloat(e.target.value);
            onChange(Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0);
          }}
          className="h-9 w-24 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-right text-[13px] tabular-nums text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
        />
        <span className="text-[13px] text-[var(--text-secondary)]">{suffix}</span>
      </div>
    </div>
  );
}

export function Money({ snapshot }: { snapshot: SystemSnapshot | null }) {
  const [sortKey, setSortKey] = useState<SortKey>("load");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [netDays, setNetDays] = useState(30);
  const [factorPct, setFactorPct] = useState(2.5);
  const [pickedAsset, setPickedAsset] = useState<Asset>("CKB");

  const allRows: Row[] = useMemo(() => {
    if (!snapshot) return [];
    const out: Row[] = [];
    for (const load of snapshot.loads) {
      if (load.status !== "SETTLED") continue;
      const receipt = receiptForLoad(snapshot.receipts, load.id);
      if (!isRealReceipt(receipt)) continue;
      out.push({
        load,
        receipt,
        route: `${load.origin} to ${load.destination}`,
        carrierNet: receipt.carrierNetCkb,
        brokerFee: receipt.brokerFeeCkb,
        detention: receipt.detentionTotalCkb,
        shipperTotal: receipt.shipperPaidCkb,
        settleMs: load.settleElapsedMs,
        via: viaLabel(load.settledVia),
        settledAtMs: Date.parse(receipt.settledAt) || 0,
      });
    }
    return out;
  }, [snapshot]);

  // One asset at a time: CKB and nUSD are different units, so every figure below is for one of them.
  const assetsPresent = (["CKB", "nUSD"] as Asset[]).filter((a) => allRows.some((r) => r.load.asset === a));
  const shownAsset: Asset = assetsPresent.includes(pickedAsset) ? pickedAsset : (assetsPresent[0] ?? "CKB");
  const rows = useMemo(() => allRows.filter((r) => r.load.asset === shownAsset), [allRows, shownAsset]);
  const ckb = (n: number) => formatAmount(n, shownAsset);
  const amt = (n: number) => num(n, shownAsset === "nUSD" ? 6 : 2);

  const sorted = useMemo(() => {
    const get = (r: Row): string | number => {
      switch (sortKey) {
        case "load": return r.settledAtMs;
        case "route": return r.route;
        case "carrierNet": return r.carrierNet;
        case "brokerFee": return r.brokerFee;
        case "detention": return r.detention;
        case "shipperTotal": return r.shipperTotal;
        case "settleMs": return r.settleMs ?? -1;
        case "via": return r.via;
      }
    };
    const dir = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = get(a), y = get(b);
      return (typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number)) * dir;
    });
  }, [rows, sortKey, sortDir]);

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-[1160px] px-4 py-8 sm:px-8" role="status" aria-live="polite">
        <div className="h-8 w-40 animate-pulse rounded bg-[var(--bg-elevated)]" />
        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-[10px] bg-[var(--bg-elevated)]" />)}
        </div>
        <span className="sr-only">Loading financials</span>
      </div>
    );
  }

  const sum = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
  const volume = sum((r) => r.shipperTotal);
  const margin = sum((r) => r.brokerFee);
  const detention = sum((r) => r.detention);
  const carrierNetTotal = sum((r) => r.carrierNet);
  const withMs = rows.filter((r) => r.settleMs !== null);
  const avgMs = withMs.length ? withMs.reduce((a, r) => a + (r.settleMs as number), 0) / withMs.length : null;

  const factoringFactor = factorPct / 100;
  const avoidedCkb = carrierNetTotal * factoringFactor;
  const daysSavedTotal = netDays * rows.length;

  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir(k === "route" || k === "via" ? "asc" : "desc"); }
  };

  const exportCsv = () => {
    const header = [
      "load_id", "reference", "route", "status", "asset", "carrier_net", "broker_fee", "detention", "shipper_total",
      "settled_at", "settled_via", "receipt_tx",
    ];
    const lines = snapshot.loads.map((l) => {
      const r = l.status === "SETTLED" ? receiptForLoad(snapshot.receipts, l.id) : undefined;
      const net = r ? r.carrierNetCkb : l.carrierNetCkb;
      const fee = r ? r.brokerFeeCkb : l.brokerFeeCkb;
      const det = r ? r.detentionTotalCkb : l.detentionTotalCkb;
      const tot = r ? r.shipperPaidCkb : l.shipperTotalCkb;
      return [
        l.id, l.reference, `${l.origin} to ${l.destination}`, l.status, r ? r.asset : l.asset, net, fee, det, tot,
        r ? r.settledAt : "", r ? viaLabel(l.settledVia) : "", r ? r.txHash : "",
      ];
    });
    downloadBlob(`neto-settlements-${new Date().toISOString().slice(0, 10)}.csv`, "\ufeff" + toCsv([header, ...lines]), "text/csv;charset=utf-8");
  };

  const cols: Array<{ key: SortKey; label: string; right?: boolean }> = [
    { key: "load", label: "Load" },
    { key: "route", label: "Route" },
    { key: "carrierNet", label: "Carrier net", right: true },
    { key: "brokerFee", label: "Broker fee", right: true },
    { key: "detention", label: "Detention", right: true },
    { key: "shipperTotal", label: "Shipper total", right: true },
    { key: "settleMs", label: "Settle time", right: true },
    { key: "via", label: "Settled via" },
  ];

  return (
    <div className="mx-auto max-w-[1160px] space-y-6 px-4 py-8 sm:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">Money</h1>
          <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
            Settled freight, broker margin and detention from loads with an on-chain receipt, in {assetName(shownAsset)}.
          </p>
        </div>
        <Button variant="secondary" onClick={exportCsv} disabled={snapshot.loads.length === 0}>
          <Download className="h-4 w-4" aria-hidden /> Export CSV
        </Button>
      </div>

      {assetsPresent.length > 1 && (
        <div role="group" aria-label="Asset" className="flex gap-1.5">
          {assetsPresent.map((a) => (
            <Button key={a} size="sm" variant={a === shownAsset ? "primary" : "secondary"} aria-pressed={a === shownAsset} onClick={() => setPickedAsset(a)}>
              {a}
            </Button>
          ))}
        </div>
      )}

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Settled volume" value={ckb(volume)} sub={`${rows.length} load${rows.length === 1 ? "" : "s"}`} />
        <Kpi label="Broker margin earned" value={ckb(margin)} sub={volume > 0 ? `${num((margin / volume) * 100, 1)}% of volume` : undefined} />
        <Kpi label="Detention paid to carriers" value={ckb(detention)} sub="Streamed during the wait" />
        <Kpi label="Average settle time" value={fmtMs(avgMs)} sub={withMs.length ? `across ${withMs.length} load${withMs.length === 1 ? "" : "s"}` : "no timed settlements yet"} />
      </section>

      <Card>
        <CardHeader className="flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Settled loads</h2>
          <span className="text-[12px] text-[var(--text-muted)]">Simulated receipts are excluded</span>
        </CardHeader>
        {rows.length === 0 ? (
          <CardContent className="py-12 text-center">
            <Wallet className="mx-auto h-7 w-7 text-[var(--text-muted)]" aria-hidden />
            <p className="mt-3 text-[14px] font-medium text-[var(--text-primary)]">No settled loads yet</p>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-[var(--text-secondary)]">
              Figures appear here once a load settles with an on-chain receipt.
            </p>
            <Link to="/dispatch" className="mt-4 inline-block text-[13px] font-medium text-[var(--accent-text)] hover:underline">Go to dispatch</Link>
          </CardContent>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-[13px]">
              <caption className="sr-only">Settled loads with fees, detention and settle time. Amounts in {shownAsset}.</caption>
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-left text-[12px] text-[var(--text-secondary)]">
                  {cols.map((c) => (
                    <th
                      key={c.key}
                      scope="col"
                      aria-sort={sortKey === c.key ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                      className={cn("px-4 py-2.5 font-medium", c.right && "text-right")}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(c.key)}
                        className={cn("inline-flex cursor-pointer items-center gap-1 rounded hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]", c.right && "flex-row-reverse")}
                      >
                        {c.label}
                        {sortKey === c.key ? (sortDir === "asc" ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />) : <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden />}
                      </button>
                    </th>
                  ))}
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Receipt</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {sorted.map((r) => (
                  <tr key={r.load.id} className="border-b border-[var(--border-subtle)] last:border-0 hover:bg-[var(--bg-elevated)]">
                    <td className="px-4 py-3">
                      <Link to={`/docs/${r.load.id}`} className="font-mono text-[12px] font-medium text-[var(--text-primary)] hover:underline">{r.load.reference}</Link>
                      <div className="text-[11px] text-[var(--text-muted)]">{fmtDateTime(r.receipt.settledAt)}</div>
                    </td>
                    <td className="max-w-[220px] px-4 py-3 text-[var(--text-secondary)]">{r.route}</td>
                    <td className="px-4 py-3 text-right">{amt(r.carrierNet)}</td>
                    <td className="px-4 py-3 text-right">{amt(r.brokerFee)}</td>
                    <td className="px-4 py-3 text-right">{amt(r.detention)}</td>
                    <td className="px-4 py-3 text-right font-medium text-[var(--text-primary)]">{amt(r.shipperTotal)}</td>
                    <td className="px-4 py-3 text-right">{fmtMs(r.settleMs)}</td>
                    <td className="px-4 py-3"><Badge variant={r.load.settledVia === "own-node" ? "settled" : "neutral"}>{r.via}</Badge></td>
                    <td className="px-4 py-3 text-right">
                      <a href={r.receipt.explorerUrl} target="_blank" rel="noreferrer" aria-label={`Open receipt ${r.receipt.txHash} on the explorer`} className="font-mono text-[12px] text-[var(--accent-text)] hover:underline">
                        {shortHash(r.receipt.txHash, 6, 4)}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="tabular-nums">
                <tr className="border-t border-[var(--border-default)] bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]">
                  <td className="px-4 py-2.5" colSpan={2}>Total ({rows.length})</td>
                  <td className="px-4 py-2.5 text-right">{amt(carrierNetTotal)}</td>
                  <td className="px-4 py-2.5 text-right">{amt(margin)}</td>
                  <td className="px-4 py-2.5 text-right">{amt(detention)}</td>
                  <td className="px-4 py-2.5 text-right">{amt(volume)}</td>
                  <td className="px-4 py-2.5 text-right">{fmtMs(avgMs)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader>
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Carrier cash-flow</h2>
          <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
            Paid at delivery with Neto, compared with waiting on net terms or selling the invoice to a factor.
          </p>
        </CardHeader>
        <CardContent className="space-y-5">
          <fieldset>
            <legend className="text-[13px] font-semibold text-[var(--text-secondary)]">Assumptions (editable)</legend>
            <div className="mt-2 flex flex-wrap gap-x-8 gap-y-3">
              <NumberInput id="net-days" label="Typical payment wait" value={netDays} onChange={setNetDays} suffix="days (net terms)" min={0} max={120} step={1} />
              <NumberInput id="factor-pct" label="Factoring fee" value={factorPct} onChange={setFactorPct} suffix="% of invoice" min={0} max={15} step={0.1} />
            </div>
            <p className="mt-2 text-[12px] text-[var(--text-muted)]">
              Defaults are illustrative: net-30 and a 2.5% factoring fee. Published factoring rates commonly range from about 1.5% to 3.5% per invoice, and vary by carrier, volume and terms. Change the inputs to match your own contract.
            </p>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-[8px] border border-[var(--border-subtle)] p-4">
              <div className="text-[12px] text-[var(--text-secondary)]">Factoring cost avoided</div>
              <div className="mt-1 text-[20px] font-semibold tabular-nums text-[var(--text-primary)]">{ckb(avoidedCkb)}</div>
              <div className="text-[12px] tabular-nums text-[var(--text-muted)]">across {rows.length} load{rows.length === 1 ? "" : "s"}</div>
            </div>
            <div className="rounded-[8px] border border-[var(--border-subtle)] p-4">
              <div className="text-[12px] text-[var(--text-secondary)]">Days to cash saved, per load</div>
              <div className="mt-1 text-[20px] font-semibold tabular-nums text-[var(--text-primary)]">{num(netDays)} days</div>
              <div className="text-[12px] tabular-nums text-[var(--text-muted)]">{num(daysSavedTotal)} load-days in total</div>
            </div>
            <div className="rounded-[8px] border border-[var(--border-subtle)] p-4">
              <div className="text-[12px] text-[var(--text-secondary)]">Average per load</div>
              <div className="mt-1 text-[20px] font-semibold tabular-nums text-[var(--text-primary)]">{ckb(rows.length ? avoidedCkb / rows.length : 0)}</div>
              <div className="text-[12px] tabular-nums text-[var(--text-muted)]">factoring fee not paid</div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-[13px]">
              <caption className="sr-only">How carriers get paid under three options</caption>
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-left text-[12px] text-[var(--text-secondary)]">
                  <th scope="col" className="py-2 pr-3 font-medium">Option</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Cash arrives</th>
                  <th scope="col" className="py-2 text-right font-medium">Fee on carrier net</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                <tr className="border-b border-[var(--border-subtle)]">
                  <th scope="row" className="py-2.5 pr-3 text-left font-medium text-[var(--text-primary)]">Neto: paid at delivery</th>
                  <td className="py-2.5 pr-3 text-right">At delivery</td>
                  <td className="py-2.5 text-right">{ckb(0)}</td>
                </tr>
                <tr className="border-b border-[var(--border-subtle)]">
                  <th scope="row" className="py-2.5 pr-3 text-left font-medium text-[var(--text-primary)]">Wait for net terms</th>
                  <td className="py-2.5 pr-3 text-right">After {num(netDays)} days</td>
                  <td className="py-2.5 text-right">{ckb(0)}</td>
                </tr>
                <tr>
                  <th scope="row" className="py-2.5 pr-3 text-left font-medium text-[var(--text-primary)]">Sell invoice to a factor</th>
                  <td className="py-2.5 pr-3 text-right">Within a few days</td>
                  <td className="py-2.5 text-right">{ckb(avoidedCkb)} ({num(factorPct, 2)}%)</td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
