import { useEffect, useState } from "react";
import { CheckCircle2, Download, ExternalLink, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatCkb, formatUsd, shortHash } from "@/lib/utils";
import type { PodReceipt, SystemSnapshot } from "@/types";

interface ReceiptsProps {
  snapshot: SystemSnapshot | null;
}

async function verifySha256Hex(preimageHex: string, expectedHashHex: string): Promise<boolean> {
  const clean = preimageHex.replace(/^0x/, "");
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
          Independent Client-Side Verifier
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950">
          FMCSA 49 CFR 371.3 POD Receipt Cells
        </h1>
        <p className="text-sm text-zinc-600">
          Every settled Neto load records shipper payment, exact broker commission, carrier net,
          dock detention, and cryptographic preimage proof{" "}
          <code className="font-mono text-xs">SHA256(R) == H</code> verified directly in your
          browser via Web Crypto.
        </p>
      </div>

      <div className="space-y-4">
        {receipts.map((r) => {
          const valid = verifiedMap[r.id];
          return (
            <Card key={r.id}>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm text-zinc-950">Load #{r.loadId}</span>
                  <span className="text-xs text-zinc-500">{r.corridor}</span>
                  <Badge variant={r.source === "REAL_PUDGE_P0_CELL" ? "settled" : "neutral"}>
                    {r.source === "REAL_PUDGE_P0_CELL"
                      ? "REAL PUDGE TESTNET CELL"
                      : "P1 SANDBOX RECEIPT"}
                  </Badge>
                  {valid && (
                    <Badge variant="settled">
                      <CheckCircle2 className="h-3 w-3" />
                      SHA256(R) == H VALID
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-2">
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
