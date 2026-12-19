/**
 * Public property portals the operator can open an address in.
 *
 * Each portal gets a *search* URL rather than a deep link to a listing page. A listing page
 * needs the portal's own internal id, which this workspace does not have and must not
 * invent — a fabricated `/homedetails/…` URL either 404s or, worse, opens the wrong house
 * mid-call. A search URL is honest about what we know (an address) and lands the operator
 * one click from the right record.
 *
 * When a property has a real listing URL recorded, prefer that — it is the page someone
 * actually saw. These are the fallback for "go look this address up".
 */

export type PortalId = 'ZILLOW' | 'REDFIN' | 'PROPWIRE';

export interface Portal {
  id: PortalId;
  label: string;
  /** Search URL for a full address string. */
  search: (address: string) => string;
}

export const PORTALS: Portal[] = [
  {
    id: 'ZILLOW',
    label: 'Zillow',
    // Zillow's long-standing address-search form.
    search: (a) => `https://www.zillow.com/homes/${encodeURIComponent(a)}_rb/`,
  },
  {
    id: 'REDFIN',
    label: 'Redfin',
    search: (a) => `https://www.redfin.com/search?query=${encodeURIComponent(a)}`,
  },
  {
    id: 'PROPWIRE',
    label: 'Propwire',
    search: (a) => `https://propwire.com/search?query=${encodeURIComponent(a)}`,
  },
];

export const PORTAL_BY_ID: Record<PortalId, Portal> =
  Object.fromEntries(PORTALS.map((p) => [p.id, p])) as Record<PortalId, Portal>;

/** Full single-line address for a portal search. Empty parts are dropped, never guessed. */
export function addressQuery(parts: {
  address1: string; unit?: string; city: string; state: string; zip: string;
}): string {
  const street = `${parts.address1}${parts.unit ? ` ${parts.unit}` : ''}`.trim();
  const locality = [parts.city, [parts.state, parts.zip].filter(Boolean).join(' ')]
    .filter((s) => s.trim())
    .join(', ');
  return [street, locality].filter((s) => s.trim()).join(', ');
}

const PREFERRED_KEY = 'wdw-preferred-portal';

/** The portal the operator last chose. Remembered so the common case is one click. */
export function preferredPortal(): PortalId {
  try {
    const stored = localStorage.getItem(PREFERRED_KEY);
    if (stored && stored in PORTAL_BY_ID) return stored as PortalId;
  } catch { /* storage unavailable */ }
  return 'ZILLOW';
}

export function setPreferredPortal(id: PortalId): void {
  try { localStorage.setItem(PREFERRED_KEY, id); } catch { /* storage unavailable */ }
}
