import { cn, formatCkb } from "@/lib/utils";
import type { LoadStatus } from "@/types";

interface FiberRouteVisualizerProps {
  status: LoadStatus;
  shipperTotalCkb: number;
  brokerFeeCkb: number;
  brokerFeeBps: number;
  carrierNetCkb: number;
  detentionTotalCkb: number;
  detentionTicksCount: number;
  brokerAttackAttempts: number;
  settleElapsedMs?: number | null;
  compact?: boolean;
}

/**
 * Live Optical 3-Hop Fiber Clearing Conduit & Direct Detention Bypass Diagram.
 * Every beam, pulse, and color maps directly to real cryptographic HTLC / keysend state.
 */
export function FiberRouteVisualizer({
  status,
  shipperTotalCkb,
  brokerFeeCkb,
  brokerFeeBps,
  carrierNetCkb,
  detentionTotalCkb,
  detentionTicksCount,
  brokerAttackAttempts,
  settleElapsedMs,
  compact = false,
}: FiberRouteVisualizerProps) {
  const isLocked = status === "LOCKED" || status === "AT_DOCK" || status === "DETENTION";
  const isDetention = status === "DETENTION";
  const isSettled = status === "SETTLED";
  const isCancelled = status === "CANCELLED";
  const hasDetention = detentionTotalCkb > 0 || isDetention;
  const hasBlockedTheft = brokerAttackAttempts > 0;

  const hop1Color = isSettled
    ? "#00E599"
    : isCancelled
    ? "#FF4D6D"
    : isLocked
    ? "#00E5FF"
    : "#334155";
  const hop2Color = isSettled
    ? "#00E599"
    : isCancelled
    ? "#FF4D6D"
    : isLocked
    ? "#818CF8"
    : "#334155";
  const l1Color = isSettled ? "#00E599" : "#334155";
  const bypassColor = isDetention ? "#FFB020" : hasDetention ? "#F59E0B" : "#334155";

  const statusHeadline = isSettled
    ? `Atomic 3-Hop Clearing Complete${settleElapsedMs ? ` · ${settleElapsedMs}ms` : ""}`
    : isDetention
    ? `Direct Keysend Detention Streaming · +${formatCkb(detentionTotalCkb)} (0% Skim)`
    : status === "AT_DOCK"
    ? "Carrier Checked In at Dock · Hold Invoice Locked"
    : status === "LOCKED"
    ? `3-Hop Hold Invoice Locked · ${formatCkb(shipperTotalCkb)} In-Flight TLC`
    : isCancelled
    ? "Cargo Rejected · HTLC Cancelled & Funds Unlocked"
    : "Standby · Ready to Lock 3-Hop Fiber Route";

  return (
    <div
      className={cn(
        "neto-glass neto-grid-bg relative overflow-hidden rounded-[12px]",
        isSettled && "border-[#00E599]/40 neto-glow-emerald",
        isDetention && "border-[#FFB020]/45 neto-glow-amber",
        !isSettled && !isDetention && isLocked && "border-[#00E5FF]/35 neto-glow-cyan",
        isCancelled && "border-[#FF4D6D]/40 neto-glow-crimson",
        compact ? "p-3.5" : "p-4 sm:p-5"
      )}
    >
      {/* Ambient top telemetry bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <div className="flex items-center gap-2 font-display font-semibold text-white">
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              isSettled
                ? "bg-[#00E599] shadow-[0_0_10px_#00E599]"
                : isDetention
                ? "bg-[#FFB020] shadow-[0_0_10px_#FFB020]"
                : isLocked
                ? "bg-[#00E5FF] shadow-[0_0_10px_#00E5FF]"
                : isCancelled
                ? "bg-[#FF4D6D] shadow-[0_0_10px_#FF4D6D]"
                : "bg-slate-500"
            )}
          />
          <span>{statusHeadline}</span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#98A9CC] tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#00E5FF]" />
            HTLC Escrow
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#818CF8]" />
            0% Custody Relay
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#FFB020]" />
            Direct Detention
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#00E599]" />
            CKB L1 Cell
          </span>
        </div>
      </div>

      {/* Crisp Vector Optical Conduit */}
      <div className="w-full overflow-x-auto">
        <svg
          viewBox="0 0 960 216"
          className="h-auto w-full min-w-[680px]"
          role="img"
          aria-label="Live three-hop Fiber freight routing and direct dock detention bypass diagram"
        >
          <defs>
            <linearGradient id="beam-hop1" x1="120" y1="68" x2="380" y2="68" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#00E5FF" />
              <stop offset="100%" stopColor="#818CF8" />
            </linearGradient>
            <linearGradient id="beam-hop2" x1="380" y1="68" x2="640" y2="68" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#818CF8" />
              <stop offset="100%" stopColor="#00E599" />
            </linearGradient>
            <linearGradient id="beam-bypass" x1="120" y1="184" x2="640" y2="184" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFB020" />
              <stop offset="50%" stopColor="#FF8A00" />
              <stop offset="100%" stopColor="#00E599" />
            </linearGradient>
            <filter id="optical-glow" x="-20%" y="-40%" width="140%" height="180%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* BASE TRACKS */}
          {/* Hop 1: Shipper -> Broker */}
          <line x1="126" y1="66" x2="364" y2="66" stroke="rgba(148,163,184,0.22)" strokeWidth="3" />
          {/* Hop 2: Broker -> Carrier */}
          <line x1="416" y1="66" x2="624" y2="66" stroke="rgba(148,163,184,0.22)" strokeWidth="3" />
          {/* L1 Anchor: Carrier -> CKB Cell */}
          <line x1="676" y1="66" x2="834" y2="66" stroke="rgba(148,163,184,0.22)" strokeWidth="3" />
          {/* Direct Detention Bypass Rail: Shipper -> Carrier (starts cleanly below node captions) */}
          <path
            d="M 100 138 L 100 172 Q 100 184 114 184 L 636 184 Q 650 184 650 172 L 650 138"
            fill="none"
            stroke="rgba(148,163,184,0.22)"
            strokeWidth="2.5"
            strokeDasharray="6 6"
          />

          {/* ACTIVE ILLUMINATED BEAMS */}
          {(isLocked || isSettled || isCancelled) && (
            <>
              <line
                x1="126"
                y1="66"
                x2="364"
                y2="66"
                stroke={isLocked ? "url(#beam-hop1)" : hop1Color}
                strokeWidth="3.5"
                filter="url(#optical-glow)"
              />
              <line
                x1="126"
                y1="66"
                x2="364"
                y2="66"
                stroke="#E0F9FF"
                strokeWidth="2"
                strokeDasharray="10 14"
                className={isLocked ? "animate-neto-dash" : ""}
              />
              <line
                x1="416"
                y1="66"
                x2="624"
                y2="66"
                stroke={isLocked ? "url(#beam-hop2)" : hop2Color}
                strokeWidth="3.5"
                filter="url(#optical-glow)"
              />
              <line
                x1="416"
                y1="66"
                x2="624"
                y2="66"
                stroke="#E0E7FF"
                strokeWidth="2"
                strokeDasharray="10 14"
                className={isLocked ? "animate-neto-dash" : ""}
              />
            </>
          )}

          {/* L1 CKB Cell Anchor Beam */}
          {isSettled && (
            <line
              x1="676"
              y1="66"
              x2="834"
              y2="66"
              stroke="#00E599"
              strokeWidth="3.5"
              filter="url(#optical-glow)"
            />
          )}

          {/* Direct Detention Bypass Active Optical Stream */}
          {hasDetention && (
            <>
              <path
                d="M 100 138 L 100 172 Q 100 184 114 184 L 636 184 Q 650 184 650 172 L 650 138"
                fill="none"
                stroke="url(#beam-bypass)"
                strokeWidth="3"
                filter="url(#optical-glow)"
              />
              <path
                d="M 100 138 L 100 172 Q 100 184 114 184 L 636 184 Q 650 184 650 172 L 650 138"
                fill="none"
                stroke="#FFF3C4"
                strokeWidth="2"
                strokeDasharray="8 16"
                className={isDetention ? "animate-neto-dash" : ""}
              />
            </>
          )}

          {/* HOP LABELS ABOVE BEAMS */}
          <g fontFamily="JetBrains Mono, monospace" fontSize="12" textAnchor="middle">
            <rect x="174" y="28" width="142" height="24" rx="12" fill="#081024" stroke={hop1Color} strokeOpacity="0.55" />
            <text x="245" y="44" fill={isLocked || isSettled ? "#67F0FF" : "#98A9CC"} fontWeight="600">
              {formatCkb(shipperTotalCkb)} TLC
            </text>

            <rect x="442" y="28" width="156" height="24" rx="12" fill="#081024" stroke={hop2Color} strokeOpacity="0.55" />
            <text x="520" y="44" fill={isLocked || isSettled ? "#C7D2FE" : "#98A9CC"} fontWeight="600">
              {formatCkb(carrierNetCkb)} · {(brokerFeeBps / 100).toFixed(1)}%
            </text>

            <rect x="694" y="28" width="122" height="24" rx="12" fill="#081024" stroke={l1Color} strokeOpacity="0.55" />
            <text x="755" y="44" fill={isSettled ? "#6BFFC8" : "#98A9CC"} fontWeight="600">
              {isSettled ? "SHA256(R)==H" : "POD Secret R"}
            </text>
          </g>

          {/* LOWER BYPASS LABEL */}
          <g fontFamily="JetBrains Mono, monospace" fontSize="12" textAnchor="middle">
            <rect
              x="208"
              y="170"
              width="334"
              height="28"
              rx="14"
              fill="#081024"
              stroke={bypassColor}
              strokeOpacity={hasDetention ? "0.8" : "0.35"}
            />
            <text x="375" y="188" fill={hasDetention ? "#FFD173" : "#98A9CC"} fontWeight="600">
              {hasDetention
                ? `Direct Keysend · +${formatCkb(detentionTotalCkb)} (${detentionTicksCount} ticks · 0% Skim)`
                : "Private Direct Detention Channel · 0% Broker Skim"}
            </text>
          </g>

          {/* NODE 0: SHIPPER */}
          <g transform="translate(100, 66)">
            {isLocked && (
              <circle r="28" fill="none" stroke="#00E5FF" strokeOpacity="0.45" strokeWidth="2" className="animate-neto-pulse" />
            )}
            <circle r="24" fill="#0A132A" stroke="#00E5FF" strokeWidth="2.5" />
            <text y="4" textAnchor="middle" fill="#67F0FF" fontFamily="Space Grotesk, sans-serif" fontSize="12" fontWeight="700">
              SHP
            </text>
            <text y="44" textAnchor="middle" fill="#F4F7FF" fontFamily="Plus Jakarta Sans, sans-serif" fontSize="13" fontWeight="600">
              Shipper
            </text>
            <text y="60" textAnchor="middle" fill="#98A9CC" fontFamily="JetBrains Mono, monospace" fontSize="11.5">
              Hop 0 · Origin
            </text>
          </g>

          {/* NODE 1: BROKER (0% CUSTODY RELAY) */}
          <g transform="translate(390, 66)">
            {hasBlockedTheft && (
              <circle
                r="30"
                fill="none"
                stroke="#FF4D6D"
                strokeOpacity="0.65"
                strokeWidth="2.5"
                className="animate-neto-pulse"
              />
            )}
            <circle
              r="24"
              fill="#0A132A"
              stroke={hasBlockedTheft ? "#FF4D6D" : isSettled ? "#00E599" : "#818CF8"}
              strokeWidth="2.5"
            />
            <text
              y="4"
              textAnchor="middle"
              fill={hasBlockedTheft ? "#FF94A8" : "#C7D2FE"}
              fontFamily="Space Grotesk, sans-serif"
              fontSize="12"
              fontWeight="700"
            >
              BRK
            </text>
            <text y="44" textAnchor="middle" fill="#F4F7FF" fontFamily="Plus Jakarta Sans, sans-serif" fontSize="13" fontWeight="600">
              Broker Relay
            </text>
            <text
              y="60"
              textAnchor="middle"
              fill={hasBlockedTheft ? "#FF94A8" : isSettled ? "#6BFFC8" : "#98A9CC"}
              fontFamily="JetBrains Mono, monospace"
              fontSize="11.5"
            >
              {hasBlockedTheft
                ? `Theft Blocked (${brokerAttackAttempts}×)`
                : isSettled
                ? `+${formatCkb(brokerFeeCkb)} Fee`
                : "0.00 CKB Custody"}
            </text>
          </g>

          {/* NODE 2: CARRIER */}
          <g transform="translate(650, 66)">
            {(isDetention || isSettled) && (
              <circle
                r="29"
                fill="none"
                stroke={isSettled ? "#00E599" : "#FFB020"}
                strokeOpacity="0.5"
                strokeWidth="2"
                className="animate-neto-pulse"
              />
            )}
            <circle
              r="24"
              fill="#0A132A"
              stroke={isSettled ? "#00E599" : isDetention ? "#FFB020" : "#38BDF8"}
              strokeWidth="2.5"
            />
            <text
              y="4"
              textAnchor="middle"
              fill={isSettled ? "#6BFFC8" : isDetention ? "#FFD173" : "#7DD3FC"}
              fontFamily="Space Grotesk, sans-serif"
              fontSize="12"
              fontWeight="700"
            >
              CAR
            </text>
            <text y="44" textAnchor="middle" fill="#F4F7FF" fontFamily="Plus Jakarta Sans, sans-serif" fontSize="13" fontWeight="600">
              Carrier
            </text>
            <text
              y="60"
              textAnchor="middle"
              fill={isSettled ? "#6BFFC8" : "#98A9CC"}
              fontFamily="JetBrains Mono, monospace"
              fontSize="11.5"
            >
              {isSettled ? `+${formatCkb(carrierNetCkb + detentionTotalCkb)}` : "Hold Invoice"}
            </text>
          </g>

          {/* NODE 3: CKB L1 POD CELL */}
          <g transform="translate(860, 66)">
            {isSettled && (
              <circle r="30" fill="none" stroke="#00E599" strokeOpacity="0.55" strokeWidth="2.5" className="animate-neto-pulse" />
            )}
            <rect
              x="-24"
              y="-24"
              width="48"
              height="48"
              rx="12"
              fill="#0A132A"
              stroke={isSettled ? "#00E599" : "rgba(148,163,184,0.35)"}
              strokeWidth="2.5"
            />
            <text
              y="4"
              textAnchor="middle"
              fill={isSettled ? "#6BFFC8" : "#98A9CC"}
              fontFamily="Space Grotesk, sans-serif"
              fontSize="12"
              fontWeight="700"
            >
              CKB
            </text>
            <text y="44" textAnchor="middle" fill="#F4F7FF" fontFamily="Plus Jakarta Sans, sans-serif" fontSize="13" fontWeight="600">
              L1 POD Cell
            </text>
            <text
              y="60"
              textAnchor="middle"
              fill={isSettled ? "#6BFFC8" : "#98A9CC"}
              fontFamily="JetBrains Mono, monospace"
              fontSize="11.5"
            >
              {isSettled ? "FMCSA 371.3 Live" : "Awaiting Dock R"}
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
}
