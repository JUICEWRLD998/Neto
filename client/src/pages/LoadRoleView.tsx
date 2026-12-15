import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, KeyRound, Lock, ShieldAlert, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { cn, formatCkb, formatUsd, shortHash } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface LoadRoleViewProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

type RoleTab = "shipper" | "broker" | "carrier" | "dock";

export function LoadRoleView({ snapshot, onSnapshot }: LoadRoleViewProps) {
  const { id } = useParams();
  const [role, setRole] = useState<RoleTab>("carrier");
  const [busy, setBusy] = useState(false);

  if (!snapshot) {
    return <div className="mx-auto max-w-2xl px-4 py-12 text-sm text-zinc-500">Loading load…</div>;
  }

  const load = snapshot.loads.find((l) => l.id === id) ?? snapshot.loads[0];
  const inFlight = ["LOCKED", "AT_DOCK", "DETENTION"].includes(load.status);

  const run = async (fn: () => Promise<{ state: SystemSnapshot }>) => {
    setBusy(true);
    try {
      const res = await fn();
      onSnapshot(res.state);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 space-y-5">
      <div className="flex items-center justify-between">
        <Link
          to="/live"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-950"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to 4-Party Console
        </Link>
        <Badge variant="neutral">Load #{load.id}</Badge>
      </div>

      {/* Role switcher */}
      <div className="grid grid-cols-4 gap-1.5 rounded-lg border border-zinc-200 bg-white p-1">
        {(["shipper", "broker", "carrier", "dock"] as RoleTab[]).map((tab) => (
          <button
            key={tab}
            onClick={() => setRole(tab)}
            className={cn(
              "rounded-md py-2 text-xs font-medium capitalize transition-colors cursor-pointer",
              role === tab
                ? "bg-zinc-950 text-white"
                : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950"
            )}
          >
            {tab === "dock" ? "Dock" : tab}
          </button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <div className="text-xs uppercase tracking-wider text-zinc-400 font-semibold">
            {role} mobile workspace
          </div>
          <div className="mt-1 flex items-center justify-between">
            <h2 className="text-base font-semibold text-zinc-950">
              {load.origin} → {load.destination}
            </h2>
            <Badge variant={load.status === "SETTLED" ? "settled" : "held"}>{load.status}</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 p-3.5 text-xs space-y-2 tabular-nums">
            <div className="flex justify-between">
              <span className="text-zinc-500">Carrier Freight Net</span>
              <strong className="text-zinc-950">
                {formatCkb(load.carrierNetCkb)} ({formatUsd(load.carrierNetCkb, load.usdPerCkb)})
              </strong>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Disclosed Broker Fee</span>
              <strong className="text-zinc-950">
                {formatCkb(load.brokerFeeCkb)} ({(load.brokerFeeBps / 100).toFixed(1)}%)
              </strong>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Detention Settled Live</span>
              <strong className="text-amber-700">{formatCkb(load.detentionTotalCkb)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">POD Hash H</span>
              <span className="font-mono text-zinc-800">{shortHash(load.paymentHash, 10, 6)}</span>
            </div>
          </div>

          {role === "shipper" && (
            <Button
              className="w-full"
              disabled={load.status !== "DRAFT" || busy}
              onClick={() => run(() => netoApi.dispatchLoad(load.id))}
            >
              <Lock className="h-4 w-4" />
              Dispatch &amp; Lock {formatCkb(load.shipperTotalCkb)}
            </Button>
          )}
          {role === "broker" && (
            <Button
              variant="dangerOutline"
              className="w-full"
              disabled={!inFlight || busy}
              onClick={() => run(() => netoApi.simulateBrokerAttack(load.id))}
            >
              <ShieldAlert className="h-4 w-4" />
              Test Custody Lock (Rogue Claim Attempt)
            </Button>
          )}
          {role === "carrier" && (
            <Button
              variant="amber"
              className="w-full"
              disabled={load.status !== "LOCKED" || busy}
              onClick={() => run(() => netoApi.arriveAtDock(load.id))}
            >
              <Truck className="h-4 w-4" />
              Tap Arrived at Dock ({load.dockName})
            </Button>
          )}
          {role === "dock" && (
            <Button
              variant="emerald"
              className="w-full"
              disabled={!inFlight || busy}
              onClick={() => run(() => netoApi.revealPod(load.id))}
            >
              <KeyRound className="h-4 w-4" />
              Scan Cargo &amp; Release POD Secret R
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
