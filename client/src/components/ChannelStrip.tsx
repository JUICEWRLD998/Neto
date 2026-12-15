import { ExternalLink, Lock, Zap } from "lucide-react";
import { motion } from "motion/react";
import { Badge } from "@/components/ui/badge";
import { formatCkb, shortHash } from "@/lib/utils";
import type { ChannelSnapshot } from "@/types";

interface ChannelStripProps {
  channels: ChannelSnapshot[];
}

export function ChannelStrip({ channels }: ChannelStripProps) {
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      {channels.map((ch) => {
        const total = Math.max(1, ch.localCkb + ch.offeredTlcCkb + ch.remoteCkb);
        const localPct = (ch.localCkb / total) * 100;
        const tlcPct = (ch.offeredTlcCkb / total) * 100;
        const remotePct = (ch.remoteCkb / total) * 100;
        const isHeld = ch.offeredTlcCkb > 0;

        return (
          <div
            key={ch.id}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-3 shadow-2xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
                  {ch.isPublic ? (
                    <Lock className="h-3.5 w-3.5 text-zinc-500" />
                  ) : (
                    <Zap className="h-3.5 w-3.5 text-amber-600" />
                  )}
                  {ch.label}
                </div>
                <a
                  href={ch.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] text-zinc-500 hover:text-zinc-900"
                >
                  Funding tx {shortHash(ch.fundingTxHash, 10, 6)}
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              </div>
              <Badge variant={isHeld ? "held" : ch.feePpm === 80000 ? "dark" : "neutral"}>
                {isHeld
                  ? `HELD ${formatCkb(ch.offeredTlcCkb)}`
                  : ch.feePpm === 80000
                  ? "8.0% hop fee"
                  : ch.isPublic
                  ? "Public hop"
                  : "0% direct"}
              </Badge>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-100 flex">
              <motion.div
                className="h-full bg-zinc-900"
                animate={{ width: `${localPct}%` }}
                transition={{ duration: 0.35, ease: "easeOut" }}
              />
              <motion.div
                className="h-full bg-sky-500"
                animate={{ width: `${tlcPct}%` }}
                transition={{ duration: 0.35, ease: "easeOut" }}
              />
              <motion.div
                className="h-full bg-emerald-500"
                animate={{ width: `${remotePct}%` }}
                transition={{ duration: 0.35, ease: "easeOut" }}
              />
            </div>

            <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-600 tabular-nums">
              <span>
                Available: <strong className="text-zinc-900">{formatCkb(ch.localCkb)}</strong>
              </span>
              {isHeld && (
                <span className="font-medium text-sky-700">
                  In-Flight TLC: {formatCkb(ch.offeredTlcCkb)}
                </span>
              )}
              <span>
                Settled: <strong className="text-emerald-700">{formatCkb(ch.remoteCkb)}</strong>
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
