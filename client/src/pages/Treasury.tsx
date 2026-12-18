import { useEffect, useState } from "react";
import { ArrowLeftRight, ExternalLink, RefreshCw } from "lucide-react";
import { ChannelStrip } from "@/components/ChannelStrip";
import { DisputeDesk } from "@/components/DisputeDesk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { netoApi } from "@/lib/api";
import { formatAmount, shortHash } from "@/lib/utils";
import type { Asset, SystemSnapshot, TreasuryResponse } from "@/types";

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
      setMessage("Channel liquidity rebalanced off-chain.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRebalancing(false);
    }
  };

  const channels = snapshot?.channels ?? treasury?.channels ?? [];
  // Channel money is shown per asset: CKB and nUSD are different units and are never summed.
  const channelAssets = (["CKB", "nUSD"] as Asset[]).filter((a) => channels.some((c) => c.asset === a));
  const capacityOf = (a: Asset) =>
    channels.filter((c) => c.asset === a).reduce((s, c) => s + c.capacityCkb, 0);
  const totalOnChain = (treasury?.chain.wallets ?? []).reduce((s, w) => s + w.onChainCkb, 0);

  return (
    <div className="mx-auto max-w-[1160px] px-4 py-8 sm:px-8 space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            Treasury
          </h1>
          <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
            Live CKB Pudge balances and Fiber payment channels.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => void fetchTreasury(true)}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          {snapshot?.demoTools === true && (
            <Button size="md" disabled={rebalancing} onClick={() => void handleRebalance()}>
              <ArrowLeftRight className="h-4 w-4" />
              {rebalancing ? "Rebalancing…" : "Rebalance channels"}
            </Button>
          )}
        </div>
      </div>

      {message && (
        <div className="rounded-[8px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-4 py-3 text-[13px] text-[var(--status-success-text)]">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-[13px] text-[var(--status-danger-text)]">
          {error}
        </div>
      )}

      {/* Calm 3-stat strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 tabular-nums">
        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[12px] text-[var(--text-secondary)]">CKB block height</div>
          <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)]">
            {treasury?.chain.tipBlockNumber
              ? `#${treasury.chain.tipBlockNumber.toLocaleString()}`
              : "Syncing…"}
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">Pudge Testnet</div>
        </div>

        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[12px] text-[var(--text-secondary)]">Channel capacity</div>
          <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)]">
            {channelAssets.length === 0 && "—"}
            {channelAssets.map((a) => (
              <div key={a}>{formatAmount(capacityOf(a), a)}</div>
            ))}
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            {channels.length} active channels
          </div>
        </div>

        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[12px] text-[var(--text-secondary)]">L1 reserve wallets (CKB)</div>
          <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)]">
            {totalOnChain > 0 ? formatAmount(totalOnChain, "CKB") : "—"}
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">3 participant accounts</div>
        </div>
      </div>

      {/* Active Channels */}
      <div className="space-y-3">
        <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Payment channels</h2>
        {channelAssets.map((a) => (
          <div key={a} className="space-y-2">
            {channelAssets.length > 1 && (
              <h3 className="text-[12px] font-medium text-[var(--text-secondary)]">
                {a === "nUSD" ? "nUSD channels (test stablecoin)" : "CKB channels"}
              </h3>
            )}
            <ChannelStrip channels={channels.filter((c) => c.asset === a)} />
          </div>
        ))}
      </div>

      {/* Participant Nodes & Wallets */}
      <Card className="overflow-hidden">
        <CardHeader className="flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
            Participant nodes
          </h2>
          <Badge variant={snapshot?.engineMode === "LIVE_FIBER_TESTNET" ? "settled" : "detention"}>
            {snapshot?.engineMode === "LIVE_FIBER_TESTNET" ? "3 live nodes" : "Replay"}
          </Badge>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px] tabular-nums">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Participant</th>
                <th className="px-5 py-3 font-medium">Node pubkey</th>
                <th className="px-5 py-3 font-medium">CKB L1 address</th>
                <th className="px-5 py-3 text-right font-medium">L1 CKB balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {(snapshot?.nodes ?? []).map((node) => {
                const wallet = treasury?.chain.wallets.find((w) => w.role === node.role);
                return (
                  <tr
                    key={node.role}
                    className="hover:bg-[var(--bg-elevated)] transition-colors"
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-[var(--text-primary)]">{node.name}</div>
                      <div className="text-[12px] text-[var(--text-muted)] capitalize">
                        {node.role}
                      </div>
                    </td>
                    <td
                      className="px-5 py-3.5 font-mono text-[12px] text-[var(--text-secondary)]"
                      title={node.pubkey}
                    >
                      <code>{shortHash(node.pubkey, 12, 8)}</code>
                    </td>
                    <td className="px-5 py-3.5 text-[12px]">
                      {wallet ? (
                        <a
                          href={wallet.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={wallet.address}
                          className="inline-flex items-center gap-1.5 text-[var(--accent-text)] hover:underline"
                        >
                          <code>{shortHash(wallet.address, 12, 8)}</code>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-[var(--text-muted)]">n/a</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right font-medium text-[var(--text-primary)]">
                      {wallet ? formatAmount(wallet.onChainCkb, "CKB") : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <DisputeDesk snapshot={snapshot} onSnapshot={onSnapshot} />
    </div>
  );
}
