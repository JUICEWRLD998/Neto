import { useState } from "react";
import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { CustodyCard } from "@/components/CustodyCard";
import { netoApi } from "@/lib/api";
import type { SystemSnapshot } from "@/types";

interface TrustProofProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (s: SystemSnapshot) => void;
}

interface AttackResult {
  loadId: string;
  brokerRpcError?: string;
  forgedPreimageError?: string;
  invoiceStillReceived?: boolean;
  error: string;
}

const HELD = ["LOCKED", "AT_DOCK", "DETENTION"];

export function TrustProof({ snapshot, onSnapshot }: TrustProofProps) {
  const held = (snapshot?.loads ?? []).filter((l) => HELD.includes(l.status));
  // Results the server already recorded on loads, readable without running anything.
  const recorded = (snapshot?.loads ?? []).filter(
    (l) => l.brokerAttackAttempts > 0 && !!l.lastAttackError
  );
  const toolsOn = snapshot?.demoTools === true;
  const [selected, setSelected] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AttackResult | null>(null);

  const loadId = selected || held[0]?.id || "";

  async function run() {
    if (!loadId) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = (await netoApi.simulateBrokerAttack(loadId)) as {
        error: string;
        brokerRpcError?: string;
        forgedPreimageError?: string;
        invoiceStillReceived?: boolean;
        state: SystemSnapshot;
      };
      onSnapshot(res.state);
      setResult({
        loadId,
        error: res.error,
        brokerRpcError: res.brokerRpcError,
        forgedPreimageError: res.forgedPreimageError,
        invoiceStillReceived: res.invoiceStillReceived,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[860px] space-y-6 px-4 py-8 sm:px-8">
      <div>
        <h1 className="text-2xl text-[var(--text-primary)]">Trust proof</h1>
        <p className="mt-1 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          Evidence that the broker cannot take a held payment. The broker&apos;s own Fiber node tries to
          claim the carrier&apos;s hold invoice with a forged release key, and the network refuses. The load
          stays held until the dock releases it.
        </p>
      </div>

      <Card>
        <CardHeader>
          <h2 className="text-[15px] text-[var(--text-primary)]">Rogue broker test</h2>
        </CardHeader>
        <CardContent className="space-y-4">
          {held.length === 0 ? (
            <p className="text-[14px] text-[var(--text-secondary)]">
              No payment is held right now. Lock a load first, then come back to test it.{" "}
              <Link to="/dispatch" className="text-[var(--accent-text)] underline underline-offset-2">
                Open shipments
              </Link>
            </p>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="flex-1 text-[13px] text-[var(--text-secondary)]">
                Held load
                <select
                  value={loadId}
                  onChange={(e) => setSelected(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)]"
                >
                  {held.map((l) => (
                    <option key={l.id} value={l.id}>
                      #{l.id}: {l.origin} to {l.destination}
                    </option>
                  ))}
                </select>
              </label>
              <Button onClick={run} disabled={busy || !toolsOn}>
                <ShieldCheck className="h-4 w-4" />
                {busy ? "Testing…" : "Attempt the theft"}
              </Button>
            </div>
          )}

          {snapshot && !toolsOn && (
            <p className="text-[13px] text-[var(--text-secondary)]">
              Live attack tests are switched off on this server.
            </p>
          )}

          {error && (
            <p role="alert" className="text-[13px] text-[var(--status-danger-text)]">
              {error}
            </p>
          )}

          {result && (
            <div
              className={
                result.invoiceStillReceived === false
                  ? "space-y-3 rounded-[10px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-4"
                  : "space-y-3 rounded-[10px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-4"
              }
            >
              <div className="flex items-center gap-2">
                <Badge variant={result.invoiceStillReceived === false ? "detention" : "settled"}>
                  {result.invoiceStillReceived === false ? "Refused, load not live" : "Blocked"}
                </Badge>
                <span className="text-[13px] text-[var(--text-primary)]">
                  {result.invoiceStillReceived === false
                    ? "The claim was refused, but this load's invoice is no longer held on the carrier node. It may have expired. Test a freshly locked load."
                    : "Load #" + result.loadId + " is still held."}
                </span>
              </div>
              <dl className="space-y-2 text-[13px]">
                {result.brokerRpcError && (
                  <div>
                    <dt className="text-[var(--text-muted)]">Broker node, claim with no key</dt>
                    <dd className="break-words text-[var(--text-primary)]">{result.brokerRpcError}</dd>
                  </div>
                )}
                {result.forgedPreimageError && (
                  <div>
                    <dt className="text-[var(--text-muted)]">Broker node, claim with a forged key</dt>
                    <dd className="break-words text-[var(--text-primary)]">{result.forgedPreimageError}</dd>
                  </div>
                )}
                {result.invoiceStillReceived !== undefined && (
                  <div>
                    <dt className="text-[var(--text-muted)]">Carrier&apos;s hold invoice still received</dt>
                    <dd className="text-[var(--text-primary)]">
                      {result.invoiceStillReceived ? "Yes, funds still held" : "No, check the load"}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}
        </CardContent>
      </Card>

      <CustodyCard />

      <Card>
        <CardHeader>
          <h2 className="text-[15px] text-[var(--text-primary)]">Recorded results</h2>
        </CardHeader>
        <CardContent>
          {recorded.length === 0 ? (
            <p className="text-[14px] text-[var(--text-secondary)]">
              No broker claim has been recorded on this server yet.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {recorded.map((l) => (
                <li key={l.id} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="settled">Blocked</Badge>
                    <span className="text-[13px] text-[var(--text-primary)]">
                      Load #{l.id}, {l.origin} to {l.destination}
                    </span>
                    <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                      {l.brokerAttackAttempts} {l.brokerAttackAttempts === 1 ? "attempt" : "attempts"}
                    </span>
                  </div>
                  <code className="block break-words font-mono text-[12px] text-[var(--text-secondary)]">
                    {l.lastAttackError}
                  </code>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="text-[15px] text-[var(--text-primary)]">Why it holds</h2>
        </CardHeader>
        <CardContent className="space-y-2 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          <p>
            The payment hash H is locked into every hop. Only the key R that hashes to H can claim it, and R is
            created on the dock&apos;s own device. The server sees H and never R until the dock releases it.
          </p>
          <p>
            The broker relays the payment but cannot claim it: a forged key does not hash to H, so Fiber
            refuses it. The trust model is written out in the project README.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
