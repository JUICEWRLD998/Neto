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

        const channelAccent = !ch.isPublic
          ? "amber"
          : ch.feePpm >= 5000
          ? "indigo"
          : "cyan";

        return (
          <div
            key={ch.id}
            className={cn(
              "neto-glass relative overflow-hidden rounded-[12px] px-4 py-3.5 transition-all",
              isDetentionActive && "border-[#FFB020]/55 neto-glow-amber",
              !isDetentionActive && isHeld && "border-[#00E5FF]/45 neto-glow-cyan"
            )}
          >
            {/* Top chromatic accent hairline */}
            <div
              className={cn(
                "absolute inset-x-0 top-0 h-[2px]",
                channelAccent === "cyan" && "bg-gradient-to-r from-[#00E5FF] to-[#38BDF8]",
                channelAccent === "indigo" && "bg-gradient-to-r from-[#6366F1] to-[#A855F7]",
                channelAccent === "amber" && "bg-gradient-to-r from-[#FFB020] to-[#F97316]"
              )}
            />

            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[14px] font-semibold text-white">
                  {ch.isPublic ? (
                    <Lock
                      className={cn(
                        "h-3.5 w-3.5 shrink-0",
                        channelAccent === "indigo" ? "text-[#818CF8]" : "text-[#00E5FF]"
                      )}
                    />
                  ) : (
                    <Zap
                      className={cn(
                        "h-3.5 w-3.5 shrink-0",
                        isDetentionActive ? "text-[#FFB020]" : "text-[#F59E0B]"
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
                  className="mt-0.5 inline-flex items-center gap-1 font-mono text-[12px] text-[#98A9CC] hover:text-[#00E5FF]"
                >
                  tx {shortHash(ch.fundingTxHash, 10, 6)}
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <Badge
                variant={
                  isDetentionActive
                    ? "detention"
                    : isHeld
                    ? "held"
                    : !ch.isPublic
                    ? "detention"
                    : ch.feePpm >= 5000
                    ? "dark"
                    : "neutral"
                }
              >
                {isDetentionActive
                  ? "Streaming 0% skim"
                  : isHeld
                  ? `Held ${formatCkb(ch.offeredTlcCkb)}`
                  : !ch.isPublic
                  ? "0% direct"
                  : ch.feePpm >= 5000
                  ? `${(ch.feePpm / 10_000).toFixed(1)}% hop fee`
                  : "Public hop"}
              </Badge>
            </div>

            {/* Luminous GPU-composited stacked capacity gauge */}
            <div className="relative mt-3.5 h-2.5 w-full overflow-hidden rounded-full bg-[#070C1B] ring-1 ring-inset ring-slate-400/15">
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-gradient-to-r from-[#0EA5E9] to-[#00E5FF]"
                animate={{ transform: `scaleX(${localRatio})` }}
                transition={{ duration: reduceMotion ? 0 : 0.28, ease: EASE_OUT }}
              />
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-gradient-to-r from-[#6366F1] to-[#A855F7]"
                animate={{
                  transform: `translateX(${localRatio * 100}%) scaleX(${tlcRatio})`,
                }}
                transition={{ duration: reduceMotion ? 0 : 0.28, ease: EASE_OUT }}
              />
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-gradient-to-r from-[#10B981] to-[#00E599]"
                animate={{
                  transform: `translateX(${(localRatio + tlcRatio) * 100}%) scaleX(${remoteRatio})`,
                }}
                transition={{ duration: reduceMotion ? 0 : 0.28, ease: EASE_OUT }}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 text-[13px] text-[#98A9CC] tabular-nums">
              <span>
                Avail <strong className="font-semibold text-[#67F0FF]">{formatCkb(ch.localCkb)}</strong>
              </span>
              {isHeld ? (
                <span className="font-semibold text-[#C4B5FD]">
                  TLC {formatCkb(ch.offeredTlcCkb)}
                </span>
              ) : (
                <span className="text-[#7F91B5]">TLC 0 CKB</span>
              )}
              <span>
                Settled{" "}
                <strong
                  className={cn(
                    "font-semibold",
                    ch.remoteCkb > 0 ? "text-[#00E599]" : "text-[#98A9CC]"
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
