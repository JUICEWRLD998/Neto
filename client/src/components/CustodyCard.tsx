import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { getCustody } from "@/lib/api";
import { shortAddress } from "@/lib/utils";
import type { CustodyReport } from "@/types";

/** "1234.5" -> "1,234.5 CKB". The server sends exact 8 decimal strings; the page trims trailing zeros. */
function ckb(value: string): string {
  const [whole, frac = ""] = value.split(".");
  const trimmed = frac.replace(/0+$/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}${trimmed ? "." + trimmed : ""} CKB`;
}

export function CustodyCard() {
  const [report, setReport] = useState<CustodyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    setError(null);
    try {
      setReport(await getCustody(refresh));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The custody check did not answer.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <h2 className="text-[15px] text-[var(--text-primary)]">Custody check</h2>
        <Button variant="secondary" size="sm" onClick={() => void load(true)} disabled={loading}>
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
          Wallet funding is custodial: while a load is in flight, Neto's nodes hold the deposit. This compares what Neto
          owes depositors with what its own nodes hold right now. It is a snapshot of our own nodes, not an independent
          audit.
        </p>

        {error ? (
          <div role="alert" className="text-[13px] text-[var(--danger)]">
            {error}
          </div>
        ) : !report ? (
          <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]" role="status">
            <Loader2 className="h-4 w-4 animate-spin" />
            Reading balances
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={report.covered ? "settled" : "rejected"}>
                {report.covered ? "Deposits are covered" : "Deposits are not covered"}
              </Badge>
              {report.mode === "sandbox" && <Badge variant="neutral">Simulated figures</Badge>}
            </div>

            <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
              <Row label="Neto owes depositors" value={ckb(report.obligationsCkb)} />
              <Row label="Neto's nodes hold" value={ckb(report.holdingsCkb)} />
              <Row label="Shipper node wallet" value={ckb(report.breakdown.shipperWalletCkb)} />
              <Row label="Shipper side of channels" value={ckb(report.breakdown.shipperChannelLocalCkb)} />
              <Row label="Loads with a deposit in flight" value={String(report.openLoads)} />
              <Row label="Most held at once" value={ckb(report.totalCapCkb)} />
              <Row label="Largest single deposit" value={ckb(report.perLoadMaxCkb)} />
              <Row
                label="Coverage"
                value={report.coverageRatio === null ? "Nothing owed" : `${(report.coverageRatio * 100).toFixed(1)}%`}
              />
            </dl>

            {report.note && <p className="text-[13px] text-[var(--text-secondary)]">{report.note}</p>}

            {report.depositAddress && (
              <p className="text-[12px] text-[var(--text-secondary)]">
                Deposit address <span className="font-mono">{shortAddress(report.depositAddress)}</span>. Anyone can
                look up its balance on the explorer. As of {new Date(report.asOf).toLocaleTimeString()}.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-[var(--border)] pb-2">
      <dt className="text-[var(--text-secondary)]">{label}</dt>
      <dd className="tabular-nums text-[var(--text-primary)]">{value}</dd>
    </div>
  );
}
