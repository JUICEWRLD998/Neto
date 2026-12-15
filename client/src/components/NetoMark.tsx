interface NetoMarkProps {
  className?: string;
}

/**
 * Bespoke geometric Neto 3-hop route mark:
 * Three collinear/stepped freight nodes linked by a continuous non-custodial vector,
 * with the receiving-dock terminal accented in Neto's single data hue (#1d5fbf).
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
      <path
        d="M5 20V8L14 14L23 8V20"
        stroke="#0a0a0a"
        strokeWidth="2.2"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <circle cx="5" cy="20" r="2.6" fill="#0a0a0a" />
      <circle cx="14" cy="14" r="2.6" fill="#ffffff" stroke="#0a0a0a" strokeWidth="2" />
      <circle cx="23" cy="8" r="2.8" fill="#1d5fbf" />
    </svg>
  );
}
