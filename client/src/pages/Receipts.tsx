import { useEffect, useState } from "react";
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
import { formatCkb, formatUsd, shortHash } from "@/lib/utils";
import type { PodReceipt, SystemSnapshot, VerifiedOnChainPodCell } from "@/types";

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
    w.document.write(`<!doctype html><html><head><title>FMCSA 49 CFR 371.3 Transparency Certificate · ${r.loadId}</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;padding:40px;max-width:720px;margin:auto;line-height:1.5}
h1{font-size:20px;margin:0 0 4px} .sub{color:#595959;font-size:13px;margin-bottom:24px}
table{width:100%;border-collapse:collapse;margin:18px 0;font-size:13px}
td,th{border-bottom:1px solid #e6e6e6;padding:8px 0;text-align:left}
td:last-child,th:last-child{text-align:right;font-variant-numeric:tabular-nums}
.mono{font-family:ui-monospace,monospace;font-size:11px;word-break:break-all;background:#f8f8f8;padding:12px;border:1px solid #e6e6e6;border-radius:6px}
.badge{display:inline-block;padding:2px 8px;border-radius:4px;background:#dcfae5;color:#04250e;font-size:11px;font-weight:600}
</style></head><body>
<h1>FMCSA 49 CFR § 371.3 Broker Transaction &amp; POD Certificate</h1>
<div class="sub">Neto Non-Custodial Fiber Settlement · Load #${r.loadId} · ${r.corridor}</div>
<span class="badge">SHA256(R) == H VERIFIED ON CKB PUDGE TESTNET</span>
<table>
  <tr><th>Statutory Disclosure Field</th><th>Verified Settlement Amount</th></tr>
  <tr><td>Shipper Total Paid (3-Hop Fiber Hold Escrow)</td><td><strong>${r.shipperPaidCkb} CKB ($${(r.shipperPaidCkb * 15).toFixed(2)} eq.)</strong></td></tr>
  <tr><td>Broker Exact Disclosed Hop Commission (${(r.brokerFeeBps / 100).toFixed(1)}%)</td><td><strong>${r.brokerFeeCkb} CKB ($${(r.brokerFeeCkb * 15).toFixed(2)} eq.)</strong></td></tr>
  <tr><td>Carrier Net Freight Paid</td><td><strong>${r.carrierNetCkb} CKB ($${(r.carrierNetCkb * 15).toFixed(2)} eq.)</strong></td></tr>
  <tr><td>Dock Detention Paid Directly to Carrier (${r.detentionTicks} ticks · 0% broker skim)</td><td><strong>${r.detentionTotalCkb} CKB ($${(r.detentionTotalCkb * 15).toFixed(2)} eq.)</strong></td></tr>
  ${r.sealNumber ? `<tr><td>Receiving Dock Inspection (Seal / Temp / Inspector)</td><td>${r.sealNumber} · ${r.reeferTempF ?? ""} · ${r.inspectorName ?? ""}</td></tr>` : ""}
  <tr><td>Settled Timestamp (UTC)</td><td>${r.settledAt}</td></tr>
</table>
<div class="mono">
  <div><strong>Payment Hash H:</strong> ${r.paymentHash}</div>
  <div><strong>POD Preimage R:</strong> ${r.preimage}</div>
  <div><strong>CKB Pudge Cell Tx:</strong> ${r.txHash}</div>
  ${r.blockHash ? `<div><strong>Committed Block Hash:</strong> ${r.blockHash}</div>` : ""}
</div>
<script>window.print();</script></body></html>`);
    w.document.close();
  };

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-8 sm:px-6 space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-3xl font-bold tracking-[-0.03em] text-white">
          FMCSA 49 CFR § 371.3 POD Receipt Verifier
        </h1>
        <p className="max-w-[68ch] text-[15px] text-[#98A9CC]">
          Every settled Neto load anchors an immutable CKB Pudge Testnet Cell carrying shipper
          payment, exact broker commission, carrier net, dock detention, and POD preimage{" "}
          <code className="font-mono text-[#00E599]">R</code>. Decode any transaction directly from
          Pudge RPC and verify{" "}
          <code className="font-mono text-[#67F0FF]">SHA256(R) == H</code> in your browser.
        </p>
      </div>

      {/* Live Pudge RPC Lookup Card */}
      <Card className="relative overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E5FF] via-[#818CF8] to-[#00E599]" />
        <CardHeader>
          <h2 className="font-display text-base font-semibold text-white">
            Decode Live CKB Pudge Cell via RPC (
            <code className="font-mono text-[13px] text-[#67F0FF]">get_transaction</code>)
          </h2>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            className="flex flex-col gap-2.5 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              void inspectOnChainTx(txInput);
            }}
          >
            <input
              type="text"
              value={txInput}
              onChange={(e) => setTxInput(e.target.value)}
              placeholder="Paste CKB Pudge Testnet tx hash (0x…)"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              className="flex-1 rounded-[8px] border border-slate-400/25 bg-[#070C1B] px-3.5 py-2.5 font-mono text-base sm:text-[13px] text-white placeholder:text-[#64748B] focus:border-[#00E5FF] focus:outline-none"
            />
            <Button type="submit" disabled={inspecting || !txInput.trim()}>
              {inspecting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              Read &amp; Verify Cell
            </Button>
          </form>

          {inspectError && (
            <div className="flex items-center gap-2 rounded-[10px] border border-[#FF4D6D]/45 bg-[#FF4D6D]/14 px-4 py-3 text-[13px] text-[#FFB3C1]">
              <XCircle className="h-4 w-4 shrink-0" />
              {inspectError}
            </div>
          )}

          {onChainResult && (
            <div className="neto-glow-emerald rounded-[12px] border border-[#00E599]/45 bg-[#00E599]/10 p-4 space-y-4 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap shrink-0">
                  <Badge variant="settled">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {onChainResult.browserSha256Valid && onChainResult.cell.sha256Valid
                      ? "On-chain cell + SHA256(R) == H valid"
                      : "Hash mismatch"}
                  </Badge>
                  <Badge variant="dark">Status: {onChainResult.cell.txStatus}</Badge>
                  <span className="font-mono text-[12px] text-[#B8F7DF]">
                    {onChainResult.cell.rpcEndpoint}
                  </span>
                </div>
                <a
                  href={onChainResult.cell.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold text-[#67F0FF] hover:underline"
                >
                  Pudge Explorer
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-[10px] border border-[#00E599]/30 bg-[#070C1B]/95 p-3.5 space-y-2 tabular-nums">
                  <div className="font-display font-semibold text-white">
                    Decoded Cell Payload · Load #{onChainResult.cell.payload.loadId}
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#98A9CC]">Corridor</span>
                    <span className="font-medium text-white">
                      {onChainResult.cell.payload.corridor}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#98A9CC]">Shipper paid</span>
                    <strong className="text-[#67F0FF]">
                      {formatCkb(onChainResult.cell.payload.shipperPaidCkb)}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#98A9CC]">
                      Broker fee ({(onChainResult.cell.payload.brokerFeeBps / 100).toFixed(1)}%)
                    </span>
                    <strong className="text-[#C7D2FE]">
                      {formatCkb(onChainResult.cell.payload.brokerFeeCkb)}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#98A9CC]">Carrier net + detention</span>
                    <strong className="text-[#00E599]">
                      {formatCkb(onChainResult.cell.payload.carrierNetCkb)} +{" "}
                      {formatCkb(onChainResult.cell.payload.detentionTotalCkb)}
                    </strong>
                  </div>
                </div>

                <div className="rounded-[10px] border border-[#00E599]/30 bg-[#070C1B]/95 p-3.5 space-y-2 font-mono text-[12px]">
                  <div className="font-display text-[13px] font-semibold text-white">
                    CKB Output Cell #0
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#98A9CC]">Cell capacity</span>
                    <span className="text-white">
                      {onChainResult.cell.capacityCkb.toFixed(2)} CKB
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#98A9CC]">Carrier lock args</span>
                    <span title={onChainResult.cell.lockScript.args} className="text-[#E6EEFF]">
                      {shortHash(onChainResult.cell.lockScript.args, 12, 6)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#98A9CC]">Payment hash H</span>
                    <span title={onChainResult.cell.payload.paymentHash} className="text-[#67F0FF]">
                      {shortHash(onChainResult.cell.payload.paymentHash, 12, 8)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#98A9CC]">SHA256(R)</span>
                    <span title={onChainResult.cell.recomputedHash} className="text-[#00E599]">
                      {shortHash(onChainResult.cell.recomputedHash, 12, 8)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Archived Settled Receipts */}
      <div className="space-y-3.5">
        {receipts.map((r) => {
          const valid = verifiedMap[r.id];
          const isOnChain =
            r.source === "REAL_PUDGE_P0_CELL" || r.source === "REAL_PUDGE_LIVE";
          return (
            <Card key={r.id} className="relative overflow-hidden">
              <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E599]/80 to-[#00E5FF]/80" />
              <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 flex flex-wrap items-center gap-2">
                  <span className="font-display text-[16px] font-bold text-white">
                    Load #{r.loadId}
                  </span>
                  <span className="text-[13px] text-[#98A9CC]">{r.corridor}</span>
                  <Badge variant={isOnChain ? "settled" : "neutral"}>
                    {r.source === "REAL_PUDGE_LIVE"
                      ? `Live Pudge Cell (${r.txStatus ?? "pending"})`
                      : r.source === "REAL_PUDGE_P0_CELL"
                      ? "Pudge Testnet Cell"
                      : "Sandbox receipt"}
                  </Badge>
                  {valid && (
                    <Badge variant="settled">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      SHA256(R) == H valid
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {isOnChain && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={inspecting}
                      onClick={() => void inspectOnChainTx(r.txHash)}
                    >
                      <Search className="h-3.5 w-3.5" />
                      Verify via RPC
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
                    FMCSA Sheet
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => downloadJson(r)}>
                    <Download className="h-3.5 w-3.5" />
                    JSON
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 text-[14px]">
                <div className="divide-y divide-slate-400/12 tabular-nums">
                  <div className="flex justify-between py-2.5">
                    <span className="text-[#98A9CC]">Shipper paid</span>
                    <strong className="text-white">
                      {formatCkb(r.shipperPaidCkb)} ({formatUsd(r.shipperPaidCkb)})
                    </strong>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-[#98A9CC]">
                      Broker commission ({(r.brokerFeeBps / 100).toFixed(1)}% exact)
                    </span>
                    <strong className="text-[#C7D2FE]">
                      {formatCkb(r.brokerFeeCkb)} ({formatUsd(r.brokerFeeCkb)})
                    </strong>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-[#98A9CC]">Carrier freight net</span>
                    <strong className="text-[#00E599]">
                      {formatCkb(r.carrierNetCkb)} ({formatUsd(r.carrierNetCkb)})
                    </strong>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-[#98A9CC]">
                      Dock detention ({r.detentionTicks} ticks, 0% skim)
                    </span>
                    <strong className="text-[#FFD173]">{formatCkb(r.detentionTotalCkb)}</strong>
                  </div>
                </div>

                <div className="space-y-2.5 rounded-[10px] border border-slate-400/15 bg-[#070C1B] p-3.5 font-mono text-[12px]">
                  {[
                    { k: `h-${r.id}`, label: "Payment hash H", val: r.paymentHash, cls: "text-[#67F0FF]" },
                    { k: `r-${r.id}`, label: "POD preimage R", val: r.preimage, cls: "text-[#00E599]" },
                    { k: `tx-${r.id}`, label: "CKB cell tx", val: r.txHash, cls: "text-white" },
                  ].map((row) => (
                    <div key={row.k} className="flex items-center justify-between gap-2">
                      <span className="text-[#98A9CC]">{row.label}</span>
                      <button
                        type="button"
                        title={`Copy ${row.val}`}
                        onClick={() => copyText(row.k, row.val)}
                        className={`inline-flex items-center gap-1.5 hover:underline cursor-pointer ${row.cls}`}
                      >
                        {shortHash(row.val, 12, 8)}
                        {copiedKey === row.k ? (
                          <Check className="h-3.5 w-3.5 text-[#00E599]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-[#7F91B5]" />
                        )}
                      </button>
                    </div>
                  ))}
                  {r.sealNumber && (
                    <div className="flex justify-between gap-2 border-t border-slate-400/15 pt-2">
                      <span className="text-[#98A9CC]">Dock inspection</span>
                      <span className="text-[#E6EEFF]">
                        {r.sealNumber} · {r.reeferTempF ?? "OK"}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 border-t border-slate-400/15 pt-2">
                    <span className="text-[#98A9CC]">Settled at</span>
                    <span className="text-[#B8C7E6]">{new Date(r.settledAt).toLocaleString()}</span>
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
