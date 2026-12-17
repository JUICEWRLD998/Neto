import { ExternalLink } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Badge } from "@/components/ui/badge";
import { cn, formatAmount, shortHash } from "@/lib/utils";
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
          ? `Held ${formatAmount(ch.offeredTlcCkb, ch.asset)}`
          : !ch.isPublic
          ? "Direct 0%"
          : ch.feePpm >= 5000
          ? "Broker hop"
          : "Public hop";

        return (
          <div
            key={ch.id}
            className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                  {ch.label}
                </div>
                <a
                  href={ch.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={ch.fundingTxHash}
                  className="mt-0.5 inline-flex items-center gap-1 font-mono text-[12px] text-[var(--text-muted)] hover:text-[var(--accent-text)]"
                >
                  <code>{shortHash(ch.fundingTxHash, 8, 6)}</code>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <Badge variant={isDetentionActive ? "detention" : isHeld ? "held" : "neutral"}>
                {badgeLabel}
              </Badge>
            </div>

            <div className="relative mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bar-track)]">
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-[var(--bar-avail)]"
                animate={{ transform: `scaleX(${localRatio})` }}
                transition={{ duration: reduceMotion ? 0 : 0.22, ease: EASE_OUT }}
              />
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-[var(--accent)]"
                animate={{
                  transform: `translateX(${localRatio * 100}%) scaleX(${tlcRatio})`,
                }}
                transition={{ duration: reduceMotion ? 0 : 0.22, ease: EASE_OUT }}
              />
              <motion.div
                className="absolute inset-y-0 left-0 w-full origin-left bg-[var(--status-success)]"
                animate={{
                  transform: `translateX(${(localRatio + tlcRatio) * 100}%) scaleX(${remoteRatio})`,
                }}
                transition={{ duration: reduceMotion ? 0 : 0.22, ease: EASE_OUT }}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
              <span>
                Avail{" "}
                <strong className="font-medium text-[var(--text-primary)]">
                  {formatAmount(ch.localCkb, ch.asset)}
                </strong>
              </span>
              {isHeld && (
                <span className="font-medium text-[var(--accent-text)]">
                  Held {formatAmount(ch.offeredTlcCkb, ch.asset)}
                </span>
              )}
              <span>
                Settled{" "}
                <strong className="font-medium text-[var(--status-success-text)]">
                  {formatAmount(ch.remoteCkb, ch.asset)}
                </strong>
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
