/**
 * The green ghost with eyes, from the redesign mockups (viewBox 34x34).
 * `glow` adds the soft green drop shadow the header and landing logos have;
 * the phone-frame avatar has none and a thicker stroke.
 */
export function GhostMark({
  size,
  strokeWidth = 2,
  glow = true,
}: {
  size: number;
  strokeWidth?: number;
  glow?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 34 34"
      aria-hidden="true"
      fill="none"
      stroke="#6ee7b7"
      strokeWidth={strokeWidth}
      style={glow ? { filter: "drop-shadow(0 0 6px rgba(110,231,183,0.35))" } : undefined}
    >
      <path d="M7 30V14a10 10 0 0 1 20 0v16l-3.3-2.5L20.3 30 17 27.5 13.7 30l-3.4-2.5Z" />
      <circle cx="13" cy="15" r="1.6" fill="#6ee7b7" />
      <circle cx="21" cy="15" r="1.6" fill="#6ee7b7" />
    </svg>
  );
}
