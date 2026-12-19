// The gate for comparable sales captured from a portal's results page — D-115.
//
// Same discipline as `listingCapture`, applied to a list instead of one record: every value is
// read defensively, a value that cannot be true is dropped, and the whole payload is refused
// only when there is nothing usable in it. A single unreadable row does NOT lose the other
// eleven — the operator selected them deliberately and a batch that fails whole is a batch
// they have to select again.
//
// Two requirements per comp, both of them because of what a comp is FOR:
//
//   * an address — a sale you cannot locate is not evidence of anything;
//   * a sale price — a comparable with no price supports no valuation at all.
//
// Everything else is optional and merely weakens the comp. Square footage is the one worth
// naming: without it there is no price per square foot, and price per square foot is the whole
// mechanism by which comps become an ARV (`domain/compValuation`).

import type { CompBasis, ISODate } from './types';
import { parseListingUrl } from './listingAutofill';
import { normalizeZip } from './normalize';
import { MAX_PRICE_CENTS, asRecord, dollarsToCents, int, isoDate, num, str } from './captureReaders';
import { CaptureValidationError } from './listingCapture';
import { toSafeExternalUrl } from '../utils/url';

export const COMP_CAPTURE_PAYLOAD_VERSION = 1;

/** No page shows more than this many results, and a batch bigger than this is a mistake. */
const MAX_COMPS_PER_CAPTURE = 60;

export interface NormalizedComp {
  /** Listing page for this sale. '' when the row carried no link. */
  url: string;
  sourceId: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  /** One-line address, which is how a `Comp` stores it. */
  address: string;
  salePriceCents: number;
  saleDate: ISODate | '';
  sqft: number | null;
  beds: number | null;
  baths: number | null;
  latitude: number | null;
  longitude: number | null;
  /** What the page called it: "RECENTLY_SOLD", "FOR_SALE". Kept for the inclusion note. */
  status: string;
  /**
   * What this sale evidences. Defaults to UNKNOWN, deliberately: a results page cannot tell
   * anyone whether a house was renovated before it sold, and UNKNOWN supports NEITHER the
   * after-repair value nor the as-is one. So a bulk capture can never move an ARV on its own —
   * the operator classifies what they looked at, which is the judgement the number rests on.
   */
  basis: CompBasis;
}

export interface NormalizedCompCapture {
  payloadVersion: number;
  capturedAt: ISODate;
  extensionVersion: string;
  subjectPropertyId: string;
  comps: NormalizedComp[];
  /** How many rows were dropped by this gate, so the result can say so rather than hide it. */
  refused: number;
}

function compBasis(raw: unknown): CompBasis {
  const value = str(raw, 20).toUpperCase();
  if (value === 'RENOVATED' || value === 'AS_IS' || value === 'UNKNOWN') return value;
  return 'UNKNOWN';
}

/** One row of a results page, or null when it is not a usable comparable. */
export function normalizeComp(raw: unknown): NormalizedComp | null {
  const row = asRecord(raw);
  const address = asRecord(row.address);
  const url = toSafeExternalUrl(str(row.url, 2000)) ?? '';
  const fromUrl = url ? parseListingUrl(url) : null;

  const street = str(address.street, 160) || (fromUrl?.address1 ?? '');
  if (!street) return null;

  const salePriceCents = dollarsToCents(row.salePrice)
    ?? dollarsToCents(row.price)
    ?? num(row.salePriceCents, 1, MAX_PRICE_CENTS);
  if (salePriceCents === null) return null;

  const stateRaw = str(address.state, 20) || (fromUrl?.state ?? '');
  const city = str(address.city, 80) || (fromUrl?.city ?? '');
  const state = /^[A-Za-z]{2}$/.test(stateRaw) ? stateRaw.toUpperCase() : '';
  const zip = normalizeZip(str(address.zip, 20) || (fromUrl?.zip ?? ''));
  const locality = [city, [state, zip].filter(Boolean).join(' ')].filter((s) => s.trim()).join(', ');

  return {
    url,
    sourceId: str(row.sourceId, 40).replace(/\D/g, '') || (fromUrl?.portalId ?? ''),
    street,
    city,
    state,
    zip,
    address: [street, locality].filter((s) => s.trim()).join(', '),
    salePriceCents,
    saleDate: isoDate(row.saleDate),
    sqft: int(row.sqft, 1, 1_000_000),
    beds: num(row.beds, 0, 100),
    baths: num(row.baths, 0, 100),
    latitude: num(row.latitude, -90, 90),
    longitude: num(row.longitude, -180, 180),
    status: str(row.status, 60),
    basis: compBasis(row.basis),
  };
}

/**
 * Read a captured batch, or refuse it.
 *
 * Throws when there is no subject to attach the comps to, or when not one row survived — both
 * are cases where saying nothing happened is more useful than saving nothing quietly.
 */
export function normalizeCompCapture(raw: unknown): NormalizedCompCapture {
  const root = asRecord(raw);
  const subjectPropertyId = str(root.subjectPropertyId, 64);
  if (!subjectPropertyId) {
    throw new CaptureValidationError('Choose which property these comps belong to.');
  }
  const rows = Array.isArray(root.comps) ? root.comps.slice(0, MAX_COMPS_PER_CAPTURE) : [];
  if (rows.length === 0) {
    throw new CaptureValidationError('No comparable sales were selected.');
  }
  const comps: NormalizedComp[] = [];
  for (const row of rows) {
    const comp = normalizeComp(row);
    if (comp) comps.push(comp);
  }
  if (comps.length === 0) {
    throw new CaptureValidationError(
      'None of those rows carried both an address and a sale price, so none of them is a usable comp.',
    );
  }
  const capturedAt = str(root.capturedAt, 40);
  const parsed = capturedAt ? new Date(capturedAt) : null;
  return {
    payloadVersion: int(root.payloadVersion, 1, 1000) ?? COMP_CAPTURE_PAYLOAD_VERSION,
    capturedAt: parsed && !Number.isNaN(parsed.getTime()) && Math.abs(Date.now() - parsed.getTime()) < 86_400_000
      ? parsed.toISOString()
      : new Date().toISOString(),
    extensionVersion: str(root.extensionVersion, 40),
    subjectPropertyId,
    comps,
    refused: rows.length - comps.length,
  };
}
