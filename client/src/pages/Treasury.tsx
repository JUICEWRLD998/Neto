import { useEffect, useState } from "react";
import { ArrowLeftRight, ExternalLink, RefreshCw } from "lucide-react";
import { ChannelStrip } from "@/components/ChannelStrip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { formatCkb, shortHash } from "@/lib/utils";
import type { SystemSnapshot, TreasuryResponse } from "@/types";

interface TreasuryProps {
  snapshot: SystemSnapshot | null;
  onSnapshot: (snap: SystemSnapshot) => void;
}

export function Treasury({ snapshot, onSnapshot }: TreasuryProps) {
  const [treasury, setTreasury] = useState<TreasuryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [rebalancing, setRebalancing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchTreasury = async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const data = await netoApi.getTreasury(force);
      setTreasury(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchTreasury(false);
  }, []);

  const handleRebalance = async () => {
    setRebalancing(true);
    setMessage(null);
    setError(null);
    try {
      const res = await netoApi.rebalanceChannels();
      onSnapshot(res.state);
      await fetchTreasury(true);
      setMessage(
        "Off-chain Fiber keysend liquidity rebalance completed across Shipper, Broker, and Carrier channels."
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRebalancing(false);
    }
  };

  const channels = snapshot?.channels ?? treasury?.channels ?? [];
  const totalChannelCapacity = channels.reduce((s, c) => s + c.capacityCkb, 0);
  const totalOnChain = (treasury?.chain.wallets ?? []).reduce((s, w) => s + w.onChainCkb, 0);

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-7 sm:px-6 space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-[-0.03em] text-white">
            Fiber Treasury &amp; Channel Liquidity
          </h1>
          <p className="mt-1 text-[15px] text-[#98A9CC]">
            Live CKB Pudge Testnet L1 wallet balances, active{" "}
            <code className="font-mono text-[13px] text-[#67F0FF]">fnn v0.10.1</code> channel
            capacities, and off-chain keysend liquidity recycling.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => void fetchTreasury(true)}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh Chain State
          </Button>
          <Button size="md" disabled={rebalancing} onClick={() => void handleRebalance()}>
            <ArrowLeftRight className="h-4 w-4" />
            {rebalancing ? "Rebalancing Channels…" : "Rebalance Channel Liquidity"}
          </Button>
        </div>
      </div>

      {message && (
        <div className="rounded-[10px] border border-[#00E599]/40 bg-[#00E599]/12 px-4 py-3 text-[13px] text-[#6BFFC8]">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-[10px] border border-[#FF4D6D]/45 bg-[#FF4D6D]/14 px-4 py-3 text-[13px] text-[#FFB3C1]">
          {error}
        </div>
      )}

      {/* Live Chain Telemetry Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 tabular-nums">
        <div className="neto-glass relative overflow-hidden rounded-[12px] p-4">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E599] to-[#10B981]" />
          <div className="text-[13px] font-medium text-[#98A9CC]">CKB Pudge Testnet Tip Height</div>
          <div className="mt-2 font-display text-2xl font-bold text-[#00E599]">
            {treasury?.chain.tipBlockNumber
              ? `#${treasury.chain.tipBlockNumber.toLocaleString()}`
              : "Syncing…"}
          </div>
          <div className="mt-1 font-mono text-[12px] text-[#98A9CC]">
            {treasury?.chain.rpcEndpoint ?? "https://testnet.ckb.dev/rpc"}
          </div>
        </div>

        <div className="neto-glass relative overflow-hidden rounded-[12px] p-4">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E5FF] to-[#38BDF8]" />
          <div className="text-[13px] font-medium text-[#98A9CC]">Active Fiber Channel Capacity</div>
          <div className="mt-2 font-display text-2xl font-bold text-[#67F0FF]">
            {formatCkb(totalChannelCapacity)}
          </div>
          <div className="mt-1 text-[13px] text-[#98A9CC]">
            {channels.length} live v0.10.1 channels · 0 on-chain close fees
          </div>
        </div>

        <div className="neto-glass relative overflow-hidden rounded-[12px] p-4">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#6366F1] to-[#A855F7]" />
          <div className="text-[13px] font-medium text-[#98A9CC]">On-Chain L1 Reserve Wallets</div>
          <div className="mt-2 font-display text-2xl font-bold text-[#C7D2FE]">
            {totalOnChain > 0 ? formatCkb(totalOnChain) : "—"}
          </div>
          <div className="mt-1 text-[13px] text-[#98A9CC]">
            Funds channel opens &amp; FMCSA POD Receipt Cells
          </div>
        </div>
      </div>

      {/* Live Fiber Channels */}
      <div className="space-y-3">
        <h2 className="font-display text-base font-semibold text-white">Active Payment Channels</h2>
        <ChannelStrip channels={channels} />
      </div>

      {/* On-Chain L1 Wallets & Node Identities Table */}
      <Card className="overflow-hidden">
        <CardHeader className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-white">
            Participant Fiber Nodes &amp; L1 Pudge Wallets
          </h2>
          <Badge variant={snapshot?.engineMode === "LIVE_FIBER_TESTNET" ? "settled" : "detention"}>
            {snapshot?.engineMode === "LIVE_FIBER_TESTNET" ? "3 Live fnn Nodes" : "Replay Mode"}
          </Badge>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[14px] tabular-nums">
            <thead>
              <tr className="border-b border-slate-400/15 bg-[#070C1B]/80 text-[13px] font-medium text-[#98A9CC]">
                <th className="px-4 py-3">Participant</th>
                <th className="px-4 py-3">Fiber Node Pubkey (v0.10.1)</th>
                <th className="px-4 py-3">CKB Pudge L1 Address</th>
                <th className="px-4 py-3 text-right">L1 Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-400/12">
              {(snapshot?.nodes ?? []).map((node) => {
                const wallet = treasury?.chain.wallets.find((w) => w.role === node.role);
                return (
                  <tr key={node.role} className="hover:bg-slate-400/5 transition-colors">
                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-white">{node.name}</div>
                      <div className="text-[13px] text-[#98A9CC] capitalize">
                        {node.role} · {node.nodeName}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[13px] text-[#E6EEFF]" title={node.pubkey}>
                      {shortHash(node.pubkey, 14, 10)}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[13px]">
                      {wallet ? (
                        <a
                          href={wallet.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={wallet.address}
                          className="inline-flex items-center gap-1.5 text-[#67F0FF] hover:underline"
                        >
                          {shortHash(wallet.address, 14, 10)}
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : (
                        <span className="text-[#98A9CC]">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right font-semibold text-[#00E599]">
                      {wallet ? formatCkb(wallet.onChainCkb) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
