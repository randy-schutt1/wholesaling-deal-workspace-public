/**
 * Small property image for list rows.
 *
 * Renders the record's own cover photo when one exists. When it does not — which is the
 * normal case for a freshly imported lead — it draws a deterministic illustrated
 * placeholder rather than a stock photograph: a fake photo of a house that is not the
 * house would be misleading in a workspace whose whole evidence model is "never present
 * invented data as observed". The hue is derived from the address so a row keeps the same
 * tile between renders and is recognisable at a glance.
 */

const HUES = [208, 168, 32, 268, 12, 190];

function hueFor(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 997;
  return HUES[h % HUES.length];
}

export function PropertyThumbnail({ src, seed, alt, size = 'md' }: {
  /** Object URL for a real cover photo; '' falls back to the illustrated tile. */
  src?: string;
  /** Stable seed (usually the address) for the placeholder hue. */
  seed: string;
  alt: string;
  size?: 'sm' | 'md';
}) {
  if (src) {
    return <img className={`property-thumb property-thumb-${size}`} src={src} alt={alt} loading="lazy" />;
  }
  const hue = hueFor(seed);
  return (
    <span
      className={`property-thumb property-thumb-${size} property-thumb-placeholder`}
      style={{ '--thumb-hue': hue } as React.CSSProperties}
      role="img"
      aria-label={`${alt} — no photo on file`}
      title="No photo on file"
    >
      <svg viewBox="0 0 48 36" aria-hidden="true" focusable="false">
        <rect x="0" y="0" width="48" height="36" fill={`hsl(${hue} 45% 92%)`} />
        <rect x="0" y="24" width="48" height="12" fill={`hsl(${hue} 35% 85%)`} />
        <path d="M10 22 24 11l14 11v10H10z" fill={`hsl(${hue} 40% 70%)`} />
        <path d="M7 22.5 24 9.5l17 13" fill="none" stroke={`hsl(${hue} 45% 45%)`} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="21" y="25" width="6" height="7" fill={`hsl(${hue} 45% 45%)`} opacity="0.75" />
      </svg>
    </span>
  );
}
