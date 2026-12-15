interface NetoMarkProps {
  className?: string;
}

/**
 * Clean geometric Neto 3-hop route mark on calm charcoal.
 */
export function NetoMark({ className = "h-6 w-6" }: NetoMarkProps) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="26"
        height="26"
        rx="7"
        fill="#171A22"
        stroke="#282D3B"
        strokeWidth="1.2"
      />
      <path
        d="M7 19.5V8.5L14 14L21 8.5V19.5"
        stroke="#F3F4F6"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="7" cy="19.5" r="2.2" fill="#9CA3AF" />
      <circle cx="14" cy="14" r="2.2" fill="#171A22" stroke="#F3F4F6" strokeWidth="1.8" />
      <circle cx="21" cy="8.5" r="2.4" fill="#3B82F6" />
    </svg>
  );
}
