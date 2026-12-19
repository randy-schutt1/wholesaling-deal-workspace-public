// Safe outbound-link handling for operator-entered and imported URLs.
//
// Listing and comp URLs arrive from spreadsheets and manual entry, so they are untrusted
// text. Only absolute http/https URLs are ever turned into a clickable link — anything
// else (a `javascript:` payload, an MLS number, a free-text reference like "county
// records") stays plain text so a stored string can never become a script or a
// protocol handler when the operator clicks it.

/** Known listing portals, longest-suffix first, for a human-readable link label. */
const PORTALS: [RegExp, string][] = [
  [/(^|\.)zillow\.com$/i, 'Zillow'],
  [/(^|\.)redfin\.com$/i, 'Redfin'],
  [/(^|\.)propwire\.com$/i, 'Propwire'],
  [/(^|\.)realtor\.com$/i, 'Realtor.com'],
  [/(^|\.)homes\.com$/i, 'Homes.com'],
  [/(^|\.)trulia\.com$/i, 'Trulia'],
  [/(^|\.)movoto\.com$/i, 'Movoto'],
  [/(^|\.)compass\.com$/i, 'Compass'],
  [/(^|\.)auction\.com$/i, 'Auction.com'],
  [/(^|\.)hubzu\.com$/i, 'Hubzu'],
  [/(^|\.)xome\.com$/i, 'Xome'],
  [/(^|\.)har\.com$/i, 'HAR'],
];

/**
 * Return the raw string as an absolute http(s) URL, or null when it is not one.
 * A bare `example.com/x` is accepted and normalized to https — operators paste
 * addresses without a scheme constantly — but nothing else is guessed at.
 */
export function toSafeExternalUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
    ? trimmed
    : /^[\w-]+(\.[\w-]+)+(\/|$|\?)/.test(trimmed) ? `https://${trimmed}` : trimmed;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;
  return url.toString();
}

/** Short label for a link — the portal name when recognized, else the bare hostname. */
export function linkLabel(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return 'Open link';
  }
  for (const [pattern, name] of PORTALS) if (pattern.test(host)) return name;
  return host;
}
