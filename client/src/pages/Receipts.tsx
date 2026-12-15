import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Search,
  ShieldCheck,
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
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
          <ShieldCheck className="h-4 w-4 text-emerald-600" />
          Independent On-Chain &amp; Client-Side Verifier
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950">
          FMCSA 49 CFR 371.3 POD Receipt Cells
        </h1>
        <p className="text-sm text-zinc-600">
          Every settled Neto load anchors an immutable CKB Pudge Testnet Cell carrying shipper
          payment, exact broker commission, carrier net, dock detention, and POD preimage{" "}
          <code className="font-mono text-xs">R</code>. Decode any CKB tx hash directly from Pudge
          RPC and verify <code className="font-mono text-xs">SHA256(R) == H</code> in your browser.
        </p>
      </div>

      {/* Live Pudge RPC Cell Lookup Box */}
      <Card>
        <CardHeader>
          <div className="text-sm font-semibold text-zinc-950">
            Verify Live CKB Pudge Testnet Cell via RPC (<code className="font-mono text-xs">get_transaction</code>)
          </div>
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
              placeholder="Paste CKB Pudge Testnet tx hash (0x...)"
              className="flex-1 rounded-md border border-zinc-200 bg-white px-3 py-2 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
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
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              <XCircle className="h-4 w-4 shrink-0" />
              {inspectError}
            </div>
          )}

          {onChainResult && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="settled">
                    <CheckCircle2 className="h-3 w-3" />
                    {onChainResult.browserSha256Valid && onChainResult.cell.sha256Valid
                      ? "ON-CHAIN CELL + SHA256(R) == H VALID"
                      : "HASH MISMATCH"}
                  </Badge>
                  <Badge variant="dark">
                    Pudge Status: {onChainResult.cell.txStatus.toUpperCase()}
                  </Badge>
                  <span className="font-mono text-[11px] text-zinc-600">
                    via {onChainResult.cell.rpcEndpoint}
                  </span>
                </div>
                <a
                  href={onChainResult.cell.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-900 underline underline-offset-2"
                >
                  Open on Pudge Explorer
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-md border border-emerald-200/70 bg-white p-3 space-y-1.5 tabular-nums">
                  <div className="font-semibold text-zinc-900">
                    Decoded Cell Payload · Load #{onChainResult.cell.payload.loadId}
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Corridor</span>
                    <span className="font-medium text-zinc-900">
                      {onChainResult.cell.payload.corridor}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Shipper Paid</span>
                    <strong>{formatCkb(onChainResult.cell.payload.shipperPaidCkb)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">
                      Broker Fee ({(onChainResult.cell.payload.brokerFeeBps / 100).toFixed(1)}%)
                    </span>
                    <strong>{formatCkb(onChainResult.cell.payload.brokerFeeCkb)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Carrier Net + Detention</span>
                    <strong className="text-emerald-700">
                      {formatCkb(onChainResult.cell.payload.carrierNetCkb)} +{" "}
                      {formatCkb(onChainResult.cell.payload.detentionTotalCkb)}
                    </strong>
                  </div>
                </div>

                <div className="rounded-md border border-emerald-200/70 bg-white p-3 space-y-1.5 font-mono text-[11px]">
                  <div className="font-sans font-semibold text-zinc-900">
                    CKB Output Cell #0 Metadata
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Cell Capacity:</span>
                    <span className="text-zinc-900">
                      {onChainResult.cell.capacityCkb.toFixed(2)} CKB
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Carrier Lock Args:</span>
                    <span className="text-zinc-900">
                      {shortHash(onChainResult.cell.lockScript.args, 12, 6)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Payment Hash H:</span>
                    <span className="text-zinc-900">
                      {shortHash(onChainResult.cell.payload.paymentHash, 12, 8)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Recomputed SHA256(R):</span>
                    <span className="text-emerald-700">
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
      <div className="space-y-4">
        {receipts.map((r) => {
          const valid = verifiedMap[r.id];
          const isOnChain =
            r.source === "REAL_PUDGE_P0_CELL" || r.source === "REAL_PUDGE_LIVE";
          return (
            <Card key={r.id}>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm text-zinc-950">Load #{r.loadId}</span>
                  <span className="text-xs text-zinc-500">{r.corridor}</span>
                  <Badge variant={isOnChain ? "settled" : "neutral"}>
                    {r.source === "REAL_PUDGE_LIVE"
                      ? `LIVE PUDGE CELL (${(r.txStatus ?? "pending").toUpperCase()})`
                      : r.source === "REAL_PUDGE_P0_CELL"
                      ? "REAL PUDGE TESTNET CELL"
                      : "SANDBOX RECEIPT"}
                  </Badge>
                  {valid && (
                    <Badge variant="settled">
                      <CheckCircle2 className="h-3 w-3" />
                      SHA256(R) == H VALID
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
                      Pudge Explorer
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Button>
                  </a>
                  <Button variant="secondary" size="sm" onClick={() => downloadJson(r)}>
                    <Download className="h-3.5 w-3.5" />
                    JSON
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs">
                <div className="space-y-1.5 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Shipper Paid</span>
                    <strong className="text-zinc-950">
                      {formatCkb(r.shipperPaidCkb)} ({formatUsd(r.shipperPaidCkb)})
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">
                      Broker Commission ({(r.brokerFeeBps / 100).toFixed(1)}% exact)
                    </span>
                    <strong className="text-zinc-950">
                      {formatCkb(r.brokerFeeCkb)} ({formatUsd(r.brokerFeeCkb)})
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Carrier Freight Net</span>
                    <strong className="text-emerald-700">
                      {formatCkb(r.carrierNetCkb)} ({formatUsd(r.carrierNetCkb)})
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">
                      Dock Detention ({r.detentionTicks} ticks, 0% skim)
                    </span>
                    <strong className="text-amber-700">{formatCkb(r.detentionTotalCkb)}</strong>
                  </div>
                </div>

                <div className="space-y-1.5 font-mono text-[11px] bg-zinc-50 rounded-lg border border-zinc-100 p-3">
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Payment Hash H:</span>
                    <span className="text-zinc-900">{shortHash(r.paymentHash, 12, 8)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">POD Preimage R:</span>
                    <span className="text-emerald-700">{shortHash(r.preimage, 12, 8)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">CKB Cell Tx:</span>
                    <span className="text-zinc-900">{shortHash(r.txHash, 12, 8)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Settled At:</span>
                    <span className="text-zinc-700">{new Date(r.settledAt).toLocaleString()}</span>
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
