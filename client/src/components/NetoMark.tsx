interface NetoMarkProps {
  className?: string;
}

/**
 * Bespoke luminous geometric Neto 3-hop optical route mark:
 * Shipper (Cyan) -> Non-custodial Broker Relay (Indigo) -> Carrier POD Terminal (Hyper-Emerald).
 */
export function NetoMark({ className = "h-6 w-6" }: NetoMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="neto-fiber-grad" x1="5" y1="24" x2="27" y2="8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00E5FF" />
          <stop offset="52%" stopColor="#818CF8" />
          <stop offset="100%" stopColor="#00E599" />
        </linearGradient>
      </defs>
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="8"
        fill="#0B1124"
        stroke="url(#neto-fiber-grad)"
        strokeOpacity="0.45"
        strokeWidth="1.2"
      />
      <path
        d="M7 22.5V9.5L16 16L25 9.5V22.5"
        stroke="url(#neto-fiber-grad)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="7" cy="22.5" r="2.7" fill="#00E5FF" />
      <circle cx="16" cy="16" r="2.7" fill="#0B1124" stroke="#818CF8" strokeWidth="2.1" />
      <circle cx="25" cy="9.5" r="2.9" fill="#00E599" />
    </svg>
  );
}
