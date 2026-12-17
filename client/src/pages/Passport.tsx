import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  Link2,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { addToTotals, formatAmount, shortHash, totalsLines, type AssetTotals } from "@/lib/utils";
import type { PassportData, SystemSnapshot } from "@/types";

function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "n/a";
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = s / 60;
  if (m < 60) return `${m.toFixed(1)} min`;
  return `${(m / 60).toFixed(1)} h`;
}

function authorityBadge(a: "ACTIVE" | "INACTIVE" | "NOT_FOUND" | "UNVERIFIED" | undefined) {
  if (a === "ACTIVE") {
    return (
      <Badge variant="settled">
        <CheckCircle2 className="h-3.5 w-3.5" />
        FMCSA authority active
      </Badge>
    );
  }
  if (a === "INACTIVE") return <Badge variant="rejected">FMCSA authority inactive</Badge>;
  if (a === "NOT_FOUND") return <Badge variant="detention">Not found in FMCSA</Badge>;
  if (a === "UNVERIFIED") return <Badge variant="neutral">FMCSA not checked</Badge>;
  return <Badge variant="neutral">FMCSA status unavailable</Badge>;
}

function Stat({ label, value, sub }: { label: string; value: string | string[]; sub?: string }) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <div className="text-[12px] text-[var(--text-secondary)]">{label}</div>
        <div className="text-[22px] font-semibold tracking-[-0.02em] tabular-nums text-[var(--text-primary)]">
          {(Array.isArray(value) ? value : [value]).map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
        {sub && <div className="text-[11px] leading-snug text-[var(--text-muted)]">{sub}</div>}
      </CardContent>
    </Card>
  );
}

function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-[6px] bg-[var(--bg-elevated)] ${className}`}
      aria-hidden="true"
    />
  );
}

export function Passport({ snapshot }: { snapshot: SystemSnapshot | null }) {
  const { dot = "" } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<PassportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lookup, setLookup] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await netoApi.getPassport(dot));
    } catch (err) {
      setData(null);
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [dot]);

  useEffect(() => {
    void load();
  }, [load]);

  const copyLink = () => {
    void navigator.clipboard?.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const submitLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = lookup.replace(/\D/g, "");
    if (digits) {
      setLookup("");
      navigate(`/passport/${digits}`);
    }
  };

  const notConfigured = data?.fmcsa?.source === "NOT_CONFIGURED";
  const name = data?.legalName ?? data?.fmcsa?.legalName ?? null;

  // Totals per asset: CKB and nUSD are never added together.
  const paidTotals = (key: "freight" | "detention"): AssetTotals => {
    const t: AssetTotals = {};
    for (const a of data?.byAsset ?? []) addToTotals(t, a.asset, a[key]);
    return t;
  };

  return (
    <div className="mx-auto max-w-[1160px] space-y-6 px-4 py-8 sm:px-8">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-2">
          {loading && !data ? (
            <>
              <Skeleton className="h-8 w-72 max-w-full" />
              <Skeleton className="h-5 w-48" />
            </>
          ) : (
            <>
              <h1 className="break-words text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                {name ?? `DOT ${dot}`}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                <span className="tabular-nums">USDOT {dot}</span>
                {data?.fmcsa?.mc && <span className="tabular-nums">MC {data.fmcsa.mc}</span>}
                {data && authorityBadge(data.fmcsa?.authority)}
              </div>
              {data?.fmcsa && (
                <p className="text-[12px] text-[var(--text-muted)]">
                  Source:{" "}
                  {notConfigured
                    ? "FMCSA lookup is not connected on this server (needs an FMCSA web key)"
                    : "FMCSA QCMobile"}
                  {" · checked "}
                  {new Date(data.fmcsa.checkedAt).toLocaleString()}
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <form onSubmit={submitLookup} className="flex gap-2" role="search">
            <label className="sr-only" htmlFor="passport-dot">
              Look up another carrier by USDOT number
            </label>
            <input
              id="passport-dot"
              value={lookup}
              onChange={(e) => setLookup(e.target.value)}
              inputMode="numeric"
              placeholder="Look up USDOT #"
              className="h-9 w-full min-w-0 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:w-44"
            />
            <Button type="submit" variant="secondary" disabled={!lookup.replace(/\D/g, "")}>
              <Search className="h-4 w-4" />
              Open
            </Button>
          </form>
          <Button variant="secondary" onClick={copyLink}>
            {copied ? (
              <Check className="h-4 w-4 text-[var(--status-success)]" />
            ) : (
              <Link2 className="h-4 w-4" />
            )}
            {copied ? "Link copied" : "Copy passport link"}
          </Button>
        </div>
      </div>

      {/* Error */}
      {error && !loading && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-[13px] text-[var(--status-danger-text)] sm:flex-row sm:items-center sm:justify-between"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Could not load this passport: {error}
          </span>
          <Button size="sm" variant="secondary" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {loading && !data ? (
          Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-[92px]" />)
        ) : (
          <>
            <Stat label="Loads delivered" value={String(data?.loadsDelivered ?? 0)} />
            <Stat
              label="Freight paid"
              value={totalsLines(paidTotals("freight"))}
            />
            <Stat
              label="Detention earned"
              value={totalsLines(paidTotals("detention"))}
            />
            <Stat label="Avg settle time" value={formatDuration(data?.avgSettleMs ?? null)} />
            <Stat
              label="Own-node settles"
              value={String(data?.ownNodeSettles ?? 0)}
              sub="Carrier ran its own Fiber node"
            />
          </>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Delivered loads */}
        <Card className="lg:col-span-8">
          <CardHeader>
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Settled loads
            </h2>
          </CardHeader>
          <CardContent className="p-0">
            {loading && !data ? (
              <div className="space-y-3 p-5">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : !data || data.receipts.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
                <ShieldCheck className="h-8 w-8 text-[var(--text-muted)]" />
                <div className="text-[14px] font-medium text-[var(--text-primary)]">
                  No settled loads yet
                </div>
                <p className="max-w-sm text-[13px] text-[var(--text-secondary)]">
                  This passport only counts loads that settled through Neto with an on-chain
                  receipt. A carrier with no deliveries here has no record, which is not the
                  same as a bad record.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {data.receipts.map((r) => (
                  <li
                    key={r.txHash}
                    className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
                        <span>Load #{r.loadId}</span>
                        <span className="font-normal text-[var(--text-secondary)]">
                          {r.corridor}
                        </span>
                      </div>
                      <div className="text-[12px] tabular-nums text-[var(--text-muted)]">
                        {new Date(r.settledAt).toLocaleString()} · net {formatAmount(r.carrierNetCkb, r.asset)}
                        {r.detentionTotalCkb > 0 &&
                          ` · detention +${formatAmount(r.detentionTotalCkb, r.asset)}`}
                        {r.sealNumber && ` · seal ${r.sealNumber}`}
                      </div>
                      <code className="block truncate font-mono text-[11px] text-[var(--text-muted)]">
                        {shortHash(r.txHash, 12, 8)}
                      </code>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <Link to={`/receipts?tx=${encodeURIComponent(r.txHash)}`}>
                        <Button size="sm" variant="secondary">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Verify on chain
                        </Button>
                      </Link>
                      <a href={r.explorerUrl} target="_blank" rel="noreferrer noopener">
                        <Button size="sm" variant="ghost" aria-label={`Open load ${r.loadId} in CKB explorer`}>
                          <ExternalLink className="h-3.5 w-3.5" />
                          Explorer
                        </Button>
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Explainer */}
        <Card className="self-start lg:col-span-4">
          <CardHeader>
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Brokers: how to vet
            </h2>
          </CardHeader>
          <CardContent className="space-y-3 text-[13px] leading-relaxed text-[var(--text-secondary)]">
            <p>
              Every number on this page is added up from settled loads. Each load links to its
              proof-of-delivery receipt on CKB, so you can check any of them yourself instead of
              trusting this page.
            </p>
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>Check the FMCSA authority badge against the USDOT number.</li>
              <li>Open a settled load and press Verify on chain.</li>
              <li>Confirm SHA256(R) equals the payment hash H stored in the cell.</li>
            </ol>
            <p className="text-[12px] text-[var(--text-muted)]">
              Amounts are testnet CKB, or nUSD (a test stablecoin issued on Pudge), shown separately. No mainnet money has moved yet.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
