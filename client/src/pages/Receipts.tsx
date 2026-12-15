import { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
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

  return (
    <div className="mx-auto max-w-[1080px] px-4 py-8 sm:px-6 space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[#0a0a0a]">
          FMCSA 49 CFR 371.3 POD Receipt Verifier
        </h1>
        <p className="max-w-[68ch] text-sm text-[#525252]">
          Every settled Neto load anchors an immutable CKB Pudge Testnet Cell carrying shipper
          payment, exact broker commission, carrier net, dock detention, and POD preimage{" "}
          <code className="font-mono text-xs text-[#0a0a0a]">R</code>. Decode any transaction
          directly from Pudge RPC and verify{" "}
          <code className="font-mono text-xs text-[#0a0a0a]">SHA256(R) == H</code> in your browser.
        </p>
      </div>

      {/* Live Pudge RPC Lookup Card */}
      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-[#0a0a0a]">
            Decode Live CKB Pudge Cell via RPC (<code className="font-mono text-xs">get_transaction</code>)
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
              placeholder="Paste CKB Pudge Testnet tx hash (0x…)"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              className="flex-1 rounded-[6px] border border-[#d4d4d4] bg-white px-3 py-2 font-mono text-base sm:text-xs text-[#0a0a0a] placeholder:text-[#8a8a8a] focus:border-[#141414] focus:outline-none"
            />
            <Button type="submit" disabled={inspecting || !txInput.trim()}>
              {inspecting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              Read &amp; Verify Cell
            </Button>
          </form>

          {inspectError && (
            <div className="flex items-center gap-2 rounded-[6px] border border-[#f5c2c0] bg-[#ffedea] px-3.5 py-2.5 text-xs text-[#831c1e]">
              <XCircle className="h-4 w-4 shrink-0" />
              {inspectError}
            </div>
          )}

          {onChainResult && (
            <div className="rounded-[8px] border border-[#b7efc5] bg-[#dcfae5]/55 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="settled">
                    <CheckCircle2 className="h-3 w-3" />
                    {onChainResult.browserSha256Valid && onChainResult.cell.sha256Valid
                      ? "On-chain cell + SHA256(R) == H valid"
                      : "Hash mismatch"}
                  </Badge>
                  <Badge variant="dark">Status: {onChainResult.cell.txStatus}</Badge>
                  <span className="font-mono text-[11px] text-[#525252]">
                    {onChainResult.cell.rpcEndpoint}
                  </span>
                </div>
                <a
                  href={onChainResult.cell.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#04250e] underline underline-offset-2"
                >
                  Pudge Explorer
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-[6px] border border-[#b7efc5] bg-white p-3 space-y-1.5 tabular-nums">
                  <div className="font-semibold text-[#0a0a0a]">
                    Decoded Cell Payload · Load #{onChainResult.cell.payload.loadId}
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#666666]">Corridor</span>
                    <span className="font-medium text-[#0a0a0a]">
                      {onChainResult.cell.payload.corridor}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#666666]">Shipper paid</span>
                    <strong>{formatCkb(onChainResult.cell.payload.shipperPaidCkb)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#666666]">
                      Broker fee ({(onChainResult.cell.payload.brokerFeeBps / 100).toFixed(1)}%)
                    </span>
                    <strong>{formatCkb(onChainResult.cell.payload.brokerFeeCkb)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#666666]">Carrier net + detention</span>
                    <strong className="text-[#15803d]">
                      {formatCkb(onChainResult.cell.payload.carrierNetCkb)} +{" "}
                      {formatCkb(onChainResult.cell.payload.detentionTotalCkb)}
                    </strong>
                  </div>
                </div>

                <div className="rounded-[6px] border border-[#b7efc5] bg-white p-3 space-y-1.5 font-mono text-[11px]">
                  <div className="font-sans font-semibold text-[#0a0a0a]">
                    CKB Output Cell #0
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#666666]">Cell capacity</span>
                    <span className="text-[#0a0a0a]">
                      {onChainResult.cell.capacityCkb.toFixed(2)} CKB
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#666666]">Carrier lock args</span>
                    <span title={onChainResult.cell.lockScript.args} className="text-[#0a0a0a]">
                      {shortHash(onChainResult.cell.lockScript.args, 12, 6)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#666666]">Payment hash H</span>
                    <span title={onChainResult.cell.payload.paymentHash} className="text-[#0a0a0a]">
                      {shortHash(onChainResult.cell.payload.paymentHash, 12, 8)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#666666]">SHA256(R)</span>
                    <span title={onChainResult.cell.recomputedHash} className="text-[#15803d]">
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
      <div className="space-y-3">
        {receipts.map((r) => {
          const valid = verifiedMap[r.id];
          const isOnChain =
            r.source === "REAL_PUDGE_P0_CELL" || r.source === "REAL_PUDGE_LIVE";
          return (
            <Card key={r.id}>
              <CardHeader className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm text-[#0a0a0a]">Load #{r.loadId}</span>
                  <span className="text-xs text-[#666666]">{r.corridor}</span>
                  <Badge variant={isOnChain ? "settled" : "neutral"}>
                    {r.source === "REAL_PUDGE_LIVE"
                      ? `Live Pudge Cell (${r.txStatus ?? "pending"})`
                      : r.source === "REAL_PUDGE_P0_CELL"
                      ? "Pudge Testnet Cell"
                      : "Sandbox receipt"}
                  </Badge>
                  {valid && (
                    <Badge variant="settled">
                      <CheckCircle2 className="h-3 w-3" />
                      SHA256(R) == H valid
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isOnChain && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={inspecting}
                      onClick={() => void inspectOnChainTx(r.txHash)}
                    >
                      <Search className="h-3.5 w-3.5" />
                      Decode from Pudge RPC
                    </Button>
                  )}
                  <a href={r.explorerUrl} target="_blank" rel="noreferrer">
                    <Button variant="secondary" size="sm">
                      Explorer
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Button>
                  </a>
                  <Button variant="secondary" size="sm" onClick={() => downloadJson(r)}>
                    <Download className="h-3.5 w-3.5" />
                    JSON
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 text-[13px]">
                <div className="divide-y divide-[#f0f0f0] tabular-nums">
                  <div className="flex justify-between py-2">
                    <span className="text-[#595959]">Shipper paid</span>
                    <strong className="text-[#0a0a0a]">
                      {formatCkb(r.shipperPaidCkb)} ({formatUsd(r.shipperPaidCkb)})
                    </strong>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[#595959]">
                      Broker commission ({(r.brokerFeeBps / 100).toFixed(1)}% exact)
                    </span>
                    <strong className="text-[#0a0a0a]">
                      {formatCkb(r.brokerFeeCkb)} ({formatUsd(r.brokerFeeCkb)})
                    </strong>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[#595959]">Carrier freight net</span>
                    <strong className="text-[#15803d]">
                      {formatCkb(r.carrierNetCkb)} ({formatUsd(r.carrierNetCkb)})
                    </strong>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[#595959]">
                      Dock detention ({r.detentionTicks} ticks, 0% skim)
                    </span>
                    <strong className="text-[#92400e]">{formatCkb(r.detentionTotalCkb)}</strong>
                  </div>
                </div>

                <div className="space-y-2 font-mono text-xs bg-[#f8f8f8] rounded-[6px] border border-[#e6e6e6] p-3">
                  {[
                    { k: `h-${r.id}`, label: "Payment hash H", val: r.paymentHash, cls: "text-[#0a0a0a]" },
                    { k: `r-${r.id}`, label: "POD preimage R", val: r.preimage, cls: "text-[#15803d]" },
                    { k: `tx-${r.id}`, label: "CKB cell tx", val: r.txHash, cls: "text-[#0a0a0a]" },
                  ].map((row) => (
                    <div key={row.k} className="flex items-center justify-between gap-2">
                      <span className="text-[#666666]">{row.label}</span>
                      <button
                        type="button"
                        title={`Copy ${row.val}`}
                        onClick={() => copyText(row.k, row.val)}
                        className={`inline-flex items-center gap-1 hover:underline cursor-pointer ${row.cls}`}
                      >
                        {shortHash(row.val, 12, 8)}
                        {copiedKey === row.k ? (
                          <Check className="h-3 w-3 text-[#15803d]" />
                        ) : (
                          <Copy className="h-3 w-3 text-[#a3a3a3]" />
                        )}
                      </button>
                    </div>
                  ))}
                  <div className="flex justify-between gap-2 pt-0.5 border-t border-[#e6e6e6]">
                    <span className="text-[#666666]">Settled at</span>
                    <span className="text-[#525252]">{new Date(r.settledAt).toLocaleString()}</span>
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
