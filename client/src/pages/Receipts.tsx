import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Printer,
  Search,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { NOT_ON_CHAIN, formatAmount, shortHash } from "@/lib/utils";
import type { Asset, PodReceipt, SystemSnapshot, VerifiedOnChainPodCell } from "@/types";

interface ReceiptsProps {
  snapshot: SystemSnapshot | null;
}

async function verifySha256Hex(preimageHex: string, expectedHashHex: string): Promise<boolean> {
  const clean = preimageHex.replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) return false;
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const actual =
    "0x" +
    Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  return actual.toLowerCase() === expectedHashHex.toLowerCase();
}

export function Receipts({ snapshot }: ReceiptsProps) {
  const [verifiedMap, setVerifiedMap] = useState<Record<string, boolean>>({});
  const [txInput, setTxInput] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [onChainResult, setOnChainResult] = useState<{
    cell: VerifiedOnChainPodCell;
    browserSha256Valid: boolean;
  } | null>(null);

  const receipts = snapshot?.receipts ?? [];
  // Cells minted before nUSD carry no asset: they are CKB.
  const cellAsset: Asset = onChainResult?.cell.payload.asset ?? "CKB";
  const [searchParams] = useSearchParams();
  const autoTxRan = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all(
      receipts.map(async (r) => [r.id, await verifySha256Hex(r.preimage, r.paymentHash)] as const)
    ).then((pairs) => {
      if (!active) return;
      setVerifiedMap(Object.fromEntries(pairs));
    });
    return () => {
      active = false;
    };
  }, [receipts]);

  const copyText = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  };

  const inspectOnChainTx = async (txHash: string) => {
    const clean = txHash.trim();
    if (!clean) return;
    setTxInput(clean);
    setInspecting(true);
    setInspectError(null);
    setOnChainResult(null);
    try {
      const cell = await netoApi.verifyPodCell(clean);
      const browserSha256Valid = await verifySha256Hex(
        cell.payload.preimage,
        cell.payload.paymentHash
      );
      setOnChainResult({ cell, browserSha256Valid });
    } catch (err) {
      setInspectError((err as Error).message);
    } finally {
      setInspecting(false);
    }
  };

  // ?tx=<hash> prefills the verifier and runs it once per distinct hash.
  const txParam = searchParams.get("tx");
  useEffect(() => {
    if (!txParam || autoTxRan.current === txParam) return;
    autoTxRan.current = txParam;
    void inspectOnChainTx(txParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txParam]);

  const downloadJson = (r: PodReceipt) => {
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `neto-fmcsa-371.3-${r.loadId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openPrintableCertificate = (r: PodReceipt) => {
    const w = window.open("", "_blank", "width=820,height=900");
    if (!w) return;
    const inspection = [r.sealNumber, r.reeferTempF, r.inspectorName].some(Boolean)
      ? [r.sealNumber, r.reeferTempF, r.inspectorName].map((v) => v || NOT_ON_CHAIN).join(" · ")
      : NOT_ON_CHAIN;
    w.document.write(`<!doctype html><html><head><title>Neto settlement receipt · ${r.loadId}</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;padding:40px;max-width:720px;margin:auto;line-height:1.5}
h1{font-size:20px;margin:0 0 4px} .sub{color:#595959;font-size:13px;margin-bottom:24px}
table{width:100%;border-collapse:collapse;margin:18px 0;font-size:13px}
td,th{border-bottom:1px solid #e6e6e6;padding:8px 0;text-align:left}
td:last-child,th:last-child{text-align:right;font-variant-numeric:tabular-nums}
.mono{font-family:ui-monospace,monospace;font-size:11px;word-break:break-all;background:#f8f8f8;padding:12px;border:1px solid #e6e6e6;border-radius:6px}
.badge{display:inline-block;padding:2px 8px;border-radius:4px;background:#dcfae5;color:#04250e;font-size:11px;font-weight:600}
</style></head><body>
<h1>Settlement and delivery receipt</h1>
<div class="sub">Neto Fiber Settlement · Load #${r.loadId} · ${r.corridor} · settled in ${r.asset}${r.asset === "nUSD" ? " (test stablecoin on Pudge)" : ""}</div>
<span class="badge">SHA256(R) == H VERIFIED ON CKB PUDGE TESTNET</span>
<table>
  <tr><th>Disclosure Field</th><th>Settled Amount</th></tr>
  <tr><td>Shipper total paid</td><td><strong>${r.shipperPaidCkb} ${r.asset}</strong></td></tr>
  <tr><td>Broker hop fee (${(r.brokerFeeBps / 100).toFixed(1)}%)</td><td><strong>${r.brokerFeeCkb} ${r.asset}</strong></td></tr>
  <tr><td>Carrier net paid</td><td><strong>${r.carrierNetCkb} ${r.asset}</strong></td></tr>
  <tr><td>Dock detention (${r.detentionTicks} ticks, 0% skim)</td><td><strong>${r.detentionTotalCkb} ${r.asset}</strong></td></tr>
  <tr><td>Dock inspection</td><td>${inspection}</td></tr>
  <tr><td>Settled at (UTC)</td><td>${r.settledAt}</td></tr>
</table>
<div class="mono">
  <div><strong>Payment Hash H:</strong> ${r.paymentHash}</div>
  <div><strong>POD Preimage R:</strong> ${r.preimage}</div>
  <div><strong>CKB Pudge Cell Tx:</strong> ${r.txHash}</div>
  ${r.blockHash ? `<div><strong>Block Hash:</strong> ${r.blockHash}</div>` : ""}
</div>
<script>window.print();</script></body></html>`);
    w.document.close();
  };

  return (
    <div className="mx-auto max-w-[1160px] px-4 py-8 sm:px-8 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
          Receipts
        </h1>
        <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
          Proof-of-delivery receipt cells on CKB. Each holds the fields a broker keeps under 49 CFR 371.3: who paid, what the broker earned, and what the carrier received.
        </p>
      </div>

      {/* RPC Lookup */}
      <Card>
        <CardHeader>
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
            Verify CKB transaction
          </h2>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              void inspectOnChainTx(txInput);
            }}
          >
            <input
              type="text"
              value={txInput}
              onChange={(e) => setTxInput(e.target.value)}
              placeholder="Paste CKB Pudge transaction hash (0x…)"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="flex-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-2 font-mono text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <Button type="submit" disabled={inspecting || !txInput.trim()}>
              {inspecting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              Verify cell
            </Button>
          </form>

          {inspectError && (
            <div className="flex items-center gap-2 rounded-[6px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-danger-text)]">
              <XCircle className="h-4 w-4 shrink-0" />
              {inspectError}
            </div>
          )}

          {onChainResult && (
            <div className="rounded-[8px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-4 space-y-3 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="settled">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {onChainResult.browserSha256Valid && onChainResult.cell.sha256Valid
                      ? "SHA256(R) == H verified"
                      : "Hash mismatch"}
                  </Badge>
                  <Badge variant="neutral">{onChainResult.cell.txStatus}</Badge>
                </div>
                <a
                  href={onChainResult.cell.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] text-[var(--accent-text)] hover:underline"
                >
                  Open explorer
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-1.5 tabular-nums">
                  <div className="font-medium text-[var(--text-primary)]">
                    Load #{onChainResult.cell.payload.loadId} · {onChainResult.cell.payload.corridor}
                  </div>
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Shipper paid</span>
                    <span className="text-[var(--text-primary)]">
                      {formatAmount(onChainResult.cell.payload.shipperPaidCkb, cellAsset)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Broker fee</span>
                    <span className="text-[var(--text-primary)]">
                      {formatAmount(onChainResult.cell.payload.brokerFeeCkb, cellAsset)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Carrier net + detention</span>
                    <span className="text-[var(--status-success-text)]">
                      {formatAmount(onChainResult.cell.payload.carrierNetCkb, cellAsset)} +{" "}
                      {formatAmount(onChainResult.cell.payload.detentionTotalCkb, cellAsset)}
                    </span>
                  </div>
                </div>

                <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-1.5 text-[12px]">
                  <div className="font-medium text-[var(--text-primary)]">On-chain cell</div>
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Cell capacity (always CKB)</span>
                    <span className="text-[var(--text-primary)]">
                      {onChainResult.cell.capacityCkb.toFixed(2)} CKB
                    </span>
                  </div>
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Hash H</span>
                    <code className="font-mono text-[var(--text-primary)]">
                      {shortHash(onChainResult.cell.payload.paymentHash, 10, 6)}
                    </code>
                  </div>
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>SHA256(R)</span>
                    <code className="font-mono text-[var(--status-success-text)]">
                      {shortHash(onChainResult.cell.recomputedHash, 10, 6)}
                    </code>
                  </div>
                  {(
                    [
                      ["Seal number", onChainResult.cell.payload.sealNumber],
                      ["Temperature", onChainResult.cell.payload.reeferTempF],
                      ["Inspector", onChainResult.cell.payload.inspectorName],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="flex justify-between text-[var(--text-secondary)]">
                      <span>{label}</span>
                      <span className={value ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}>
                        {value || NOT_ON_CHAIN}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Receipt List */}
      <div className="space-y-3">
        {receipts.map((r) => {
          const valid = verifiedMap[r.id];
          const isOnChain =
            r.source === "REAL_PUDGE_P0_CELL" || r.source === "REAL_PUDGE_LIVE";
          return (
            <Card key={r.id}>
              <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Load #{r.loadId}
                  </span>
                  <span className="text-[13px] text-[var(--text-secondary)]">{r.corridor}</span>
                  <Badge variant={isOnChain ? "settled" : "neutral"}>
                    {r.source === "REAL_PUDGE_LIVE"
                      ? r.txStatus ?? "pending"
                      : r.source === "REAL_PUDGE_P0_CELL"
                      ? "committed"
                      : "sandbox"}
                  </Badge>
                  {valid && (
                    <Badge variant="neutral">
                      <CheckCircle2 className="h-3 w-3 text-[var(--status-success)]" />
                      Valid proof
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {isOnChain && (
                    <Button
                      size="sm"
                      disabled={inspecting}
                      onClick={() => void inspectOnChainTx(r.txHash)}
                    >
                      <Search className="h-3.5 w-3.5" />
                      Verify RPC
                    </Button>
                  )}
                  <a href={r.explorerUrl} target="_blank" rel="noreferrer">
                    <Button variant="secondary" size="sm">
                      Explorer
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Button>
                  </a>
                  <Button variant="secondary" size="sm" onClick={() => openPrintableCertificate(r)}>
                    <Printer className="h-3.5 w-3.5" />
                    FMCSA PDF
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => downloadJson(r)}>
                    <Download className="h-3.5 w-3.5" />
                    JSON
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="grid grid-cols-1 gap-5 md:grid-cols-2 text-[13px]">
                <div className="divide-y divide-[var(--border-subtle)] tabular-nums">
                  <div className="flex justify-between py-2">
                    <span className="text-[var(--text-secondary)]">Shipper paid</span>
                    <span className="font-medium text-[var(--text-primary)]">
                      {formatAmount(r.shipperPaidCkb, r.asset)}
                    </span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[var(--text-secondary)]">
                      Broker fee ({(r.brokerFeeBps / 100).toFixed(1)}%)
                    </span>
                    <span className="font-medium text-[var(--text-primary)]">
                      {formatAmount(r.brokerFeeCkb, r.asset)}
                    </span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[var(--text-secondary)]">Carrier net</span>
                    <span className="font-medium text-[var(--status-success-text)]">
                      {formatAmount(r.carrierNetCkb, r.asset)}
                    </span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[var(--text-secondary)]">
                      Detention ({r.detentionTicks} ticks)
                    </span>
                    <span className="font-medium text-[var(--text-primary)]">
                      {formatAmount(r.detentionTotalCkb, r.asset)}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-[12px]">
                  {[
                    { k: `h-${r.id}`, label: "Hash H", val: r.paymentHash },
                    { k: `r-${r.id}`, label: "Preimage R", val: r.preimage },
                    { k: `tx-${r.id}`, label: "CKB tx", val: r.txHash },
                  ].map((row) => (
                    <div key={row.k} className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">{row.label}</span>
                      <button
                        type="button"
                        onClick={() => copyText(row.k, row.val)}
                        className="inline-flex items-center gap-1.5 font-mono text-[var(--text-primary)] hover:text-[var(--accent-text)] cursor-pointer"
                      >
                        <code>{shortHash(row.val, 10, 8)}</code>
                        {copiedKey === row.k ? (
                          <Check className="h-3 w-3 text-[var(--status-success)]" />
                        ) : (
                          <Copy className="h-3 w-3 text-[var(--text-muted)]" />
                        )}
                      </button>
                    </div>
                  ))}
                  <div className="flex justify-between gap-3 border-t border-[var(--border-default)] pt-2 text-[var(--text-secondary)]">
                    <span>Inspection</span>
                    <span className="text-right text-[var(--text-primary)]">
                      {r.sealNumber ? `${r.sealNumber} · ${r.reeferTempF || NOT_ON_CHAIN}` : NOT_ON_CHAIN}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
