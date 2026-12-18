import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download, FileUp, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { ShareLink } from "@/components/ShareLink";
import { carrierInviteUrl, dockInviteUrl, netoApi } from "@/lib/api";
import { CSV_COLUMNS, CSV_TEMPLATE, readLoadRows, type ImportRow } from "@/lib/csv";
import { formatAmount, looksLikeTestnetAddress } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface ImportLoadsProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

interface RowResult {
  line: number;
  loadId: string | null;
  error: string | null;
}

const MIN_WALLET_CARRIER_PAY = 100;
const MAX_ROWS = 200;

/**
 * Creates many loads from one CSV file, the way a dispatcher exports them from a freight system. Each row becomes a
 * draft load with its dock and carrier links. This is a file import, not a live link to any freight software.
 */
export function ImportLoads({ snapshot, onSnapshot }: ImportLoadsProps) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<RowResult[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const walletAvailable = !!snapshot?.deposit;
  const parsed = text.trim() ? readLoadRows(text) : null;

  const problemFor = (row: ImportRow): string | null => {
    if (row.problem) return row.problem;
    if (row.asset === "CKB") {
      if (!walletAvailable) return "CKB loads need a deposit address on this server. Use nUSD";
      if (row.carrierNet < MIN_WALLET_CARRIER_PAY) return `CKB carrier pay must be at least ${MIN_WALLET_CARRIER_PAY}`;
    }
    if (row.carrierAddress && !looksLikeTestnetAddress(row.carrierAddress)) return "carrier_address must start with ckt1";
    return null;
  };

  const rows = parsed?.rows ?? [];
  const tooMany = rows.length > MAX_ROWS;
  const okRows = rows.filter((r) => problemFor(r) === null);

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setResults(null);
    setFileName(file.name);
    setText(await file.text());
  };

  const downloadTemplate = () => {
    const blob = new Blob([CSV_TEMPLATE], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "neto-loads-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const create = async () => {
    setBusy(true);
    const out: RowResult[] = [];
    for (const row of okRows.slice(0, MAX_ROWS)) {
      try {
        const res = await netoApi.createLoad({
          shipperName: row.shipperName,
          brokerName: row.brokerName,
          carrierName: row.carrierName,
          carrierDot: row.carrierDot,
          origin: row.origin,
          destination: row.destination,
          equipment: row.equipment,
          dockName: row.dockName,
          asset: row.asset,
          carrierNetCkb: row.carrierNet,
          brokerFeeBps: Math.round(row.brokerFeePercent * 100),
          fundingMode: row.asset === "CKB" ? "wallet" : "pool",
          ...(row.carrierAddress ? { carrierAddress: row.carrierAddress } : {}),
        });
        onSnapshot(res.state);
        out.push({ line: row.line, loadId: res.load.id, error: null });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not create the load.";
        out.push({ line: row.line, loadId: null, error: message });
        // The hourly limit applies to every following row too, so stop instead of failing each one.
        if (/too many loads/i.test(message)) break;
      }
    }
    setResults(out);
    setBusy(false);
  };

  const created = results?.filter((r) => r.loadId) ?? [];
  const failed = results?.filter((r) => r.error) ?? [];

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-8 sm:px-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">Import loads</h1>
        <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
          Export your loads from your freight software as a CSV file and upload it here. Each row becomes a draft load with
          its dock link and carrier link. This reads a file. It does not connect to your freight software.
        </p>
      </div>

      <Card>
        <CardHeader>
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">1. Choose a file</h2>
        </CardHeader>
        <CardContent className="space-y-3 text-[13px] text-[var(--text-secondary)]">
          <p>
            Columns: <span className="font-mono text-[12px]">{CSV_COLUMNS.join(", ")}</span>. The first nine are required.
            Leave the asset column empty for nUSD. Amounts are in whole units and the
            broker fee is a percent of the carrier pay.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => void readFile(e.target.files?.[0])}
            />
            <Button size="sm" onClick={() => fileInput.current?.click()}>
              <FileUp className="h-3.5 w-3.5" />
              Choose CSV file
            </Button>
            <Button size="sm" variant="secondary" onClick={downloadTemplate}>
              <Download className="h-3.5 w-3.5" />
              Download template
            </Button>
            {fileName && <span className="text-[12px] text-[var(--text-muted)]">{fileName}</span>}
          </div>
        </CardContent>
      </Card>

      {parsed && parsed.missingColumns.length > 0 && (
        <Card>
          <CardContent className="py-4 text-[13px] text-[var(--status-danger-text)]" role="alert">
            This file is missing the column{parsed.missingColumns.length === 1 ? "" : "s"}: {parsed.missingColumns.join(", ")}.
          </CardContent>
        </Card>
      )}

      {parsed && parsed.missingColumns.length === 0 && !results && (
        <Card>
          <CardHeader>
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">2. Check the rows</h2>
          </CardHeader>
          <CardContent className="space-y-3">
            {rows.length === 0 ? (
              <p className="text-[13px] text-[var(--text-secondary)]">The file has a header but no loads.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-[13px] tabular-nums">
                  <thead className="text-[12px] text-[var(--text-muted)]">
                    <tr>
                      <th className="py-1.5 pr-3 font-medium">Line</th>
                      <th className="py-1.5 pr-3 font-medium">Route</th>
                      <th className="py-1.5 pr-3 font-medium">Carrier</th>
                      <th className="py-1.5 pr-3 font-medium">Pay</th>
                      <th className="py-1.5 font-medium">Check</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 50).map((row) => {
                      const problem = problemFor(row);
                      return (
                        <tr key={row.line} className="border-t border-[var(--border-subtle)]">
                          <td className="py-2 pr-3 text-[var(--text-muted)]">{row.line}</td>
                          <td className="py-2 pr-3 text-[var(--text-primary)]">
                            {row.origin} to {row.destination}
                          </td>
                          <td className="py-2 pr-3 text-[var(--text-secondary)]">{row.carrierName}</td>
                          <td className="py-2 pr-3 text-[var(--text-primary)]">
                            {Number.isFinite(row.carrierNet) ? formatAmount(row.carrierNet, row.asset) : "?"}
                          </td>
                          <td className="py-2">
                            {problem ? (
                              <span className="text-[var(--status-danger-text)]">{problem}</span>
                            ) : (
                              <Badge variant="settled">Ready</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length > 50 && <p className="pt-2 text-[12px] text-[var(--text-muted)]">Showing the first 50 of {rows.length} rows.</p>}
              </div>
            )}
            {tooMany && (
              <p className="text-[13px] text-[var(--status-danger-text)]" role="alert">
                This file has {rows.length} rows. Split it into files of {MAX_ROWS} or fewer.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={busy || okRows.length === 0 || tooMany} onClick={() => void create()}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Create {okRows.length} load{okRows.length === 1 ? "" : "s"}
              </Button>
              {rows.length - okRows.length > 0 && (
                <span className="text-[13px] text-[var(--text-secondary)]">
                  {rows.length - okRows.length} row{rows.length - okRows.length === 1 ? "" : "s"} will be skipped.
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {results && (
        <Card>
          <CardHeader>
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Created {created.length} load{created.length === 1 ? "" : "s"}
              {failed.length > 0 ? `, ${failed.length} failed` : ""}
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            {failed.map((f) => (
              <p key={f.line} className="text-[13px] text-[var(--status-danger-text)]" role="alert">
                Line {f.line}: {f.error}
              </p>
            ))}
            <ul className="space-y-4">
              {created.map((r) => {
                const id = r.loadId as string;
                const dock = dockInviteUrl(id);
                const carrier = carrierInviteUrl(id);
                return (
                  <li key={id} className="space-y-2 border-t border-[var(--border-subtle)] pt-3 first:border-t-0 first:pt-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[14px] font-medium text-[var(--text-primary)]">{id}</span>
                      <Link
                        to={`/live?load=${encodeURIComponent(id)}`}
                        className="text-[13px] text-[var(--accent-text)] underline underline-offset-2"
                      >
                        Open
                      </Link>
                    </div>
                    {dock && (
                      <div className="space-y-1 text-[13px] text-[var(--text-secondary)]">
                        <div>Dock link</div>
                        <ShareLink url={dock} subject={`Dock link for load ${id}`} message={`Open this on the receiving dock's phone to release payment for load ${id}.`} />
                      </div>
                    )}
                    {carrier && (
                      <div className="space-y-1 text-[13px] text-[var(--text-secondary)]">
                        <div>Carrier link</div>
                        <ShareLink url={carrier} subject={`Carrier link for load ${id}`} message={`Open this to say where you get paid for load ${id}.`} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="text-[13px] text-[var(--text-secondary)]">
              The links are kept in this browser. Save them from{" "}
              <Link to="/my-loads" className="text-[var(--accent-text)] underline underline-offset-2">
                My loads
              </Link>
              .
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
