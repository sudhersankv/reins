// The Reins mark: a machined R whose leg is a slider with its grip pulled back (a held throttle).
// Geometry is shared with docs/assets/brand/build.mjs — change both together.

/**
 * ReinsMark — body in currentColor; grip in `accent` (coral by default, pass "currentColor" for one colour).
 */
export function ReinsMark({
  size = 16,
  accent = "var(--r-coral, #ff6542)",
  title,
  className,
}: {
  size?: number;
  accent?: string;
  title?: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 10 10"
      width={size}
      height={size}
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ display: "inline-block", flex: "none" }}
    >
      <path fillRule="evenodd" fill="currentColor" d="M0 0H8L10 2V6H2V10H0Z M2 2V4H8V2Z" />
      <path fill="currentColor" d="M6 8H10V9H6Z" />
      <path fill={accent} d="M3 7H6V10H3Z" />
    </svg>
  );
}

const LETTERS = [
  "M0 0H4L5 1V2L4 3L5 4V5H4V4.4L2.6 3H1V5H0Z M1 1H4V2H1Z",
  "M0.6 0H5V1H1V2H4V3H1V4H5V5H0V0.6Z",
  "M0 0H5V1H3V4H5V5H0V4H2V1H0Z",
  "M0 0H1.4L4 3.2V0H5V5H3.6L1 1.8V5H0Z",
  "M1 0H5V1H1V2H4L5 3V4L4 5H0V4H4V3H1L0 2V1Z",
];

/** ReinsLogo — mark + modular "REINS" wordmark lockup. `height` sets the mark height in px. */
export function ReinsLogo({ height = 20, accent = "var(--r-coral, #ff6542)", className }: { height?: number; accent?: string; className?: string }) {
  const w = 10 + 3.2 + 29 * 1.2;
  return (
    <svg viewBox={`0 0 ${w} 10`} height={height} width={(height * w) / 10} className={className} role="img" aria-label="Reins" style={{ display: "block", flex: "none" }}>
      <path fillRule="evenodd" fill="currentColor" d="M0 0H8L10 2V6H2V10H0Z M2 2V4H8V2Z" />
      <path fill="currentColor" d="M6 8H10V9H6Z" />
      <path fill={accent} d="M3 7H6V10H3Z" />
      <g transform="translate(13.2 2) scale(1.2)" fill="currentColor">
        {LETTERS.map((d, i) => (
          <path key={i} fillRule="evenodd" transform={`translate(${i * 6} 0)`} d={d} />
        ))}
      </g>
    </svg>
  );
}
