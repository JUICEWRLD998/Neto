import { ExternalLink } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Badge } from "@/components/ui/badge";
import { cn, formatCkb, shortHash } from "@/lib/utils";
import type { ChannelSnapshot, LoadStatus } from "@/types";

interface ChannelStripProps {
  channels: ChannelSnapshot[];
  loadStatus?: LoadStatus;
  compact?: boolean;
}

const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1];

export function ChannelStrip({ channels, loadStatus, compact = false }: ChannelStripProps) {
  const reduceMotion = useReducedMotion();

  return (
    <div className={cn("grid grid-cols-1 gap-3", !compact && "lg:grid-cols-3")}>
      {channels.map((ch) => {
        const total = Math.max(1, ch.localCkb + ch.offeredTlcCkb + ch.remoteCkb);
        const localRatio = Math.min(1, ch.localCkb / total);
        const tlcRatio = Math.min(1, ch.offeredTlcCkb / total);
        const remoteRatio = Math.min(1, ch.remoteCkb / total);
        const isHeld = ch.offeredTlcCkb > 0;
        const isDetentionActive = !ch.isPublic && loadStatus === "DETENTION";

        const badgeLabel = isDetentionActive
          ? "Streaming"
          : isHeld
          ? `Held ${formatCkb(ch.offeredTlcCkb)}`
          : !ch.isPublic
          ? "Direct 0%"
          : ch.feePpm >= 5000
          ? `${(ch.feePpm / 10_000).toFixed(1)}% hop`
          : "Public hop";

        return (
          <div
            key={ch.id}
            className="rounded-[8px] border border-[#1E222D] bg-[#111319] p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-[#F3F4F6]">
                  {ch.label}
                </div>
                <a
                  href={ch.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={ch.fundingTxHash}
                  className="mt-0.5 inline-flex items-center gap-1 font-mono text-[12px] text-[#6B7280] hover:text-[#93C5FD]"
                >
                  <code>{shortHash(ch.fundingTxHash, 8, 6)}</code>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <Badge
                variant={
                  isDetentionActive
                    ? "detention"
                    : isHeld
                    ? "held"
                    : "neutral"
                }
              >
                {badgeLabel}
              </Badge>
            </div>

            <div className="relative mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#1E222D]">
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-[#4B5563]"
                animate={{ transform: `scaleX(${localRatio})` }}
                transition={{ duration: reduceMotion ? 0 : 0.22, ease: EASE_OUT }}
              />
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-[#3B82F6]"
                animate={{
                  transform: `translateX(${localRatio * 100}%) scaleX(${tlcRatio})`,
                }}
                transition={{ duration: reduceMotion ? 0 : 0.22, ease: EASE_OUT }}
              />
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-[#22C55E]"
                animate={{
                  transform: `translateX(${(localRatio + tlcRatio) * 100}%) scaleX(${remoteRatio})`,
                }}
                transition={{ duration: reduceMotion ? 0 : 0.22, ease: EASE_OUT }}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 text-[12px] text-[#9CA3AF] tabular-nums whitespace-nowrap">
              <span>
                Avail <strong className="font-medium text-[#F3F4F6]">{formatCkb(ch.localCkb)}</strong>
              </span>
              {isHeld && (
                <span className="font-medium text-[#93C5FD]">
                  Held {formatCkb(ch.offeredTlcCkb)}
                </span>
              )}
              <span>
                Settled{" "}
                <strong className="font-medium text-[#86EFAC]">{formatCkb(ch.remoteCkb)}</strong>
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
