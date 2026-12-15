import { ExternalLink, Lock, Zap } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Badge } from "@/components/ui/badge";
import { cn, formatCkb, shortHash } from "@/lib/utils";
import type { ChannelSnapshot, LoadStatus } from "@/types";

interface ChannelStripProps {
  channels: ChannelSnapshot[];
  loadStatus?: LoadStatus;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

export function ChannelStrip({ channels, loadStatus }: ChannelStripProps) {
  const reduceMotion = useReducedMotion();

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      {channels.map((ch) => {
        const total = Math.max(1, ch.localCkb + ch.offeredTlcCkb + ch.remoteCkb);
        const localRatio = Math.min(1, ch.localCkb / total);
        const tlcRatio = Math.min(1, ch.offeredTlcCkb / total);
        const remoteRatio = Math.min(1, ch.remoteCkb / total);
        const isHeld = ch.offeredTlcCkb > 0;
        const isDetentionActive = !ch.isPublic && loadStatus === "DETENTION";

        return (
          <div
            key={ch.id}
            className={cn(
              "rounded-[8px] border bg-white px-4 py-3.5 transition-colors",
              isDetentionActive
                ? "border-[#f6d58e] bg-[#fffdf7]"
                : isHeld
                ? "border-[#c7ddf9]"
                : "border-[#e6e6e6]"
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#0a0a0a]">
                  {ch.isPublic ? (
                    <Lock className="h-3.5 w-3.5 shrink-0 text-[#666666]" />
                  ) : (
                    <Zap
                      className={cn(
                        "h-3.5 w-3.5 shrink-0",
                        isDetentionActive ? "text-[#b45309]" : "text-[#666666]"
                      )}
                    />
                  )}
                  <span className="truncate">{ch.label}</span>
                </div>
                <a
                  href={ch.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={ch.fundingTxHash}
                  className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] text-[#666666] hover:text-[#1d5fbf]"
                >
                  tx {shortHash(ch.fundingTxHash, 10, 6)}
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              </div>
              <Badge
                variant={
                  isDetentionActive
                    ? "detention"
                    : isHeld
                    ? "held"
                    : ch.feePpm === 80000
                    ? "dark"
                    : "neutral"
                }
              >
                {isDetentionActive
                  ? "Streaming 0% skim"
                  : isHeld
                  ? `Held ${formatCkb(ch.offeredTlcCkb)}`
                  : ch.feePpm === 80000
                  ? "8.0% hop fee"
                  : ch.isPublic
                  ? "Public hop"
                  : "0% direct"}
              </Badge>
            </div>

            {/* GPU-composited stacked capacity bar using scaleX */}
            <div className="relative mt-3 h-2 w-full overflow-hidden rounded-[2px] bg-[#eeeeee]">
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-[#141414]"
                animate={{ transform: `scaleX(${localRatio})` }}
                transition={{ duration: reduceMotion ? 0 : 0.25, ease: EASE_OUT }}
              />
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-[#1d5fbf]"
                animate={{
                  transform: `translateX(${localRatio * 100}%) scaleX(${tlcRatio})`,
                }}
                transition={{ duration: reduceMotion ? 0 : 0.25, ease: EASE_OUT }}
              />
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-[#15803d]"
                animate={{
                  transform: `translateX(${(localRatio + tlcRatio) * 100}%) scaleX(${remoteRatio})`,
                }}
                transition={{ duration: reduceMotion ? 0 : 0.25, ease: EASE_OUT }}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 text-[13px] text-[#595959] tabular-nums">
              <span>
                Avail <strong className="font-semibold text-[#0a0a0a]">{formatCkb(ch.localCkb)}</strong>
              </span>
              {isHeld ? (
                <span className="font-semibold text-[#1d5fbf]">
                  TLC {formatCkb(ch.offeredTlcCkb)}
                </span>
              ) : (
                <span className="text-[#595959]">TLC 0 CKB</span>
              )}
              <span>
                Settled{" "}
                <strong
                  className={cn(
                    "font-semibold",
                    ch.remoteCkb > 0 ? "text-[#15803d]" : "text-[#595959]"
                  )}
                >
                  {formatCkb(ch.remoteCkb)}
                </strong>
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
