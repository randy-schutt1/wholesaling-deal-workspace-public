// The contract between the browser extension and this workspace — spec addendum D-111.
//
// The extension reads the listing page the operator is already looking at and posts what it
// found. Everything that arrives here is UNTRUSTED text from a web page: a field may be
// missing, renamed, doubled, or wrong. So this module is the gate, and it is deliberately the
// only thing that decides what a capture means:
//
//   1. Nothing is accepted on trust. Every value is read defensively, range-checked and
//      length-capped, and a value that fails is DROPPED rather than coerced — a square footage
//      of 0 or a year built of 202 is absence wearing a number's clothes.
//   2. The address is the one required fact. A capture with no street is refused, because a
//      property record with no address cannot be deduplicated, called, or looked up.
//   3. When the extension missed something, the listing URL and the page's own text are asked
//      next, through the parsers the paste-a-listing flow already uses (`parseListingUrl`,
//      `parseListingText`). Same rules, same evidence labels — a listing is a claim, not a fact.
//   4. Anything with no home on the domain model is kept verbatim in `extras`, which goes onto
//      the lead-source record. A captured value is never silently discarded.
//
// Nothing here touches storage. `services/listingCaptureService` does that, and it is what
// decides create-versus-enrich; this module only answers "what did the page say".

import type { ISODate, ListingKind, PropertyType } from './types';
import { detectPropertyType, parseListingText, parseListingUrl } from './listingAutofill';
import { normalizeStreet, normalizeZip } from './normalize';
import {
  MAX_PRICE_CENTS, asRecord, bool, dollarsToCents, email, int, isoDate, num, phone, str, text,
} from './captureReaders';
import { toSafeExternalUrl } from '../utils/url';

/**
 * Payload shape version. Bumped when the extension's side of the contract changes in a way
 * this module has to read differently; an older extension keeps working because every field
 * is optional by construction.
 */
export const CAPTURE_PAYLOAD_VERSION = 1;

/** Upper bound on the page text accepted for fallback parsing. A listing page is ~20k. */
const MAX_PAGE_TEXT = 60_000;

export interface CapturedAgent {
  name: string;
  brokerage: string;
  /** Digits only, 10 of them, or '' — the form normalizes every other phone the same way. */
  phone: string;
  email: string;
  /**
   * What the PAGE said about who this is (D-150): 'OWNER' when the listing explicitly labels the
   * contact as the property owner, 'AGENT' when it labels them an agent, '' when it said neither.
   * A hint from an untrusted scrape — `resolveCaptureContactRole` weighs it, never trusts it alone.
   */
  listedBy: 'OWNER' | 'AGENT' | '';
}

/** Who the captured contact is, and why WDW thinks so (D-150). */
export interface CaptureContactRole {
  role: 'SELLER' | 'LISTING_AGENT' | 'UNKNOWN';
  basis: 'OPERATOR' | 'EVIDENCE' | 'UNRESOLVED';
  /** One sentence for the popup and the contact's provenance note. */
  reason: string;
}

/** "Also a PPL lead", as ticked in the popup or on Add Property (D-150). */
export interface CapturedPpl {
  /** Vendor name; '' = provider unknown. */
  provider: string;
  providerRef: string;
  /** YYYY-MM-DD, or '' when the operator did not know it. Never defaulted to today. */
  receivedAt: string;
  /**
   * The seller as the PROVIDER has them (D-151) — the person who filled in the lead form, typed
   * by the operator from the provider's screen so the WDW lead can be matched back to it. '' when
   * not given. Phone is digits only, 10 of them, like every other captured phone.
   */
  sellerName: string;
  sellerPhone: string;
}

export interface CapturedPriceEvent {
  priceCents: number;
  date: ISODate | '';
  /** What the page called it: "Listed for sale", "Price change", "Sold". */
  event: string;
}

/**
 * County-record facts the page stated (D-156). Every field is null/'' when the page did not say;
 * `hasHoa: false` means the page said there is no association.
 */
export interface CapturedPublicRecord {
  lastSoldPriceCents: number | null;
  lastSoldDate: ISODate | '';
  taxAssessedValueCents: number | null;
  taxAssessedYear: number | null;
  annualTaxCents: number | null;
  annualTaxYear: number | null;
  hoaMonthlyCents: number | null;
  hasHoa: boolean | null;
  /** Newest first, at most 15 years. */
  taxHistory: { year: number; taxPaidCents: number | null; assessedValueCents: number | null }[];
}

export class CaptureValidationError extends Error {}

export interface NormalizedCapture {
  payloadVersion: number;
  /** Always 'Zillow' in V1 — the value stored on `Property.source`, which `sourceKey` knows. */
  sourceLabel: string;
  capturedAt: ISODate;
  extensionVersion: string;
  /** Absolute http(s) listing URL, re-validated here rather than trusted. */
  url: string;
  /** Zillow's zpid, digits only. '' when the page did not carry one. */
  sourceId: string;

  street: string;
  unit: string;
  city: string;
  state: string;
  zip: string;
  county: string;

  listingKind: ListingKind;
  /** null when the page stated no type, 'OTHER' when it stated one nobody recognises. */
  propertyType: PropertyType | null;
  status: string;
  daysOnMarket: number | null;
  /** true/false when the page said which; null when it did not say. */
  forSaleByOwner: boolean | null;
  description: string;

  priceCents: number | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  lotSizeSqft: number | null;

  /** Where the page said the property is. Stored on the Property so comps can measure to it. */
  latitude: number | null;
  longitude: number | null;

  agent: CapturedAgent | null;
  /** Who the captured contact is (D-150). Meaningless when `agent` is null. */
  contactRole: CaptureContactRole;
  /** Present only when the operator EXPLICITLY ticked "Also a PPL lead" (D-150). */
  ppl: CapturedPpl | null;
  priceHistory: CapturedPriceEvent[];
  /** Last sale, tax and HOA as the page stated them (D-156). */
  publicRecord: CapturedPublicRecord;

  /** Fields the page text answered because the structured read did not. For the receipt. */
  textFallbackFields: string[];
  /**
   * Captured values with no field of their own — Zestimate, rent estimate, HOA, coordinates,
   * parking, heating, cooling, and any raw value that failed to read as a type. Stored on the
   * lead-source record, where source-specific extras already live.
   */
  extras: Record<string, string>;
}

/**
 * Do these two streets name different houses?
 *
 * The house NUMBER is the part nobody spells two ways: `Rd` versus `Road` is the same house,
 * 3433 versus 3313 is not. So a differing number is a contradiction and anything else is
 * forgiven — which is the right way round, because the cost of a false positive is a few
 * blank fields and the cost of a false negative is calling a seller about the wrong property.
 */
export function streetsContradict(a: string, b: string): boolean {
  const na = normalizeStreet(a);
  const nb = normalizeStreet(b);
  if (!na || !nb || na === nb) return false;
  const numA = na.split(' ')[0];
  const numB = nb.split(' ')[0];
  if (/^\d+$/.test(numA) && /^\d+$/.test(numB)) return numA !== numB;
  return true;
}

/**
 * A listing's stated type, from whatever spelling the page used.
 *
 * Portals state the type as an enum key (`SINGLE_FAMILY`), as prose ("Single Family
 * Residence"), or not at all. Underscores become spaces so the same vocabulary
 * `detectPropertyType` already owns can read both, and a value that IS stated but matches
 * nothing becomes OTHER rather than silently reading as a single-family home — the importer
 * makes exactly this distinction, and a capture has no more right to guess than a spreadsheet.
 */
export function capturedPropertyType(raw: string): PropertyType | null {
  const stated = raw.trim();
  if (!stated) return null;
  return detectPropertyType(stated.replace(/_/g, ' ')) ?? 'OTHER';
}

function capturedListingKind(raw: string, forRent: boolean | null): ListingKind {
  if (forRent === true) return 'FOR_RENT';
  const v = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (/FOR_RENT|RENTAL|RENT/.test(v)) return 'FOR_RENT';
  if (/FOR_SALE|SALE|PENDING|CONTINGENT|AUCTION|FORECLOS|SOLD/.test(v)) return 'FOR_SALE';
  return 'UNKNOWN';
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

/**
 * Read an extension payload into a normalized capture, or refuse it.
 *
 * Throws `CaptureValidationError` with a message written for the operator — it is shown in a
 * popup next to a button, not in a log — when the payload carries no usable listing URL or no
 * street address. Everything else degrades: a capture of an address and a URL alone is a
 * perfectly good lead, and is exactly what a changed page layout leaves behind.
 */
export function normalizeListingCapture(raw: unknown): NormalizedCapture {
  const root = asRecord(raw);
  if (Object.keys(root).length === 0) {
    throw new CaptureValidationError('The capture was empty. Reload the listing page and try again.');
  }

  const url = toSafeExternalUrl(str(root.url, 2000));
  if (!url) {
    throw new CaptureValidationError('That page has no listing link to record.');
  }
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./i, ''); } catch { host = ''; }
  if (!host.endsWith('zillow.com')) {
    throw new CaptureValidationError('This capture only reads Zillow property pages.');
  }

  const pageText = typeof root.pageText === 'string' ? root.pageText.slice(0, MAX_PAGE_TEXT) : '';

  // The link itself is a second opinion on the address, and a reliable one: Zillow puts the
  // whole address and the zpid in the path, so a page whose markup changed still yields them.
  const fromUrl = parseListingUrl(url);

  // ...and where the two disagree about WHICH HOUSE, the link wins and the rest of the scrape
  // is discarded.
  //
  // A portal is a single-page app: navigating between listings swaps the URL and the visible
  // page while the page's embedded data still describes the listing before it. A reader that
  // trusted that data reported a real address, a real price and real beds — belonging to
  // another house (owner-reported 2026-09-12, D-112). The extension refuses stale data at
  // source now, but this is the floor underneath it: a payload whose address contradicts its
  // own link has proven it is not describing this page, so nothing else it says is usable
  // either. The URL and the visible page text are what remain, and they are enough.
  const claimedStreet = str(asRecord(root.address).street, 160);
  const mismatched = !!fromUrl && streetsContradict(claimedStreet, fromUrl.address1);

  const address = mismatched ? {} : asRecord(root.address);
  const listing = mismatched ? {} : asRecord(root.listing);
  const facts = mismatched ? {} : asRecord(root.facts);
  // Page text is parsed once, and only consulted for fields the structured read left empty.
  const fromText = pageText ? parseListingText(pageText) : null;
  const textFallbackFields: string[] = [];

  const street = str(address.street, 160) || (fromUrl?.address1 ?? '');
  if (!street) {
    throw new CaptureValidationError(
      'Could not read the property address from that page. Open the listing\'s own page and try again.',
    );
  }

  const stateRaw = str(address.state, 20) || (fromUrl?.state ?? '');
  const state = /^[A-Za-z]{2}$/.test(stateRaw) ? stateRaw.toUpperCase() : '';

  /** Structured value first, page text second, and a note when the text is what answered. */
  const withFallback = (
    label: string, structured: number | null, fallback: number | null | undefined,
  ): number | null => {
    if (structured !== null) return structured;
    if (fallback === null || fallback === undefined) return null;
    textFallbackFields.push(label);
    return fallback;
  };

  const priceCents = withFallback(
    'price',
    dollarsToCents(listing.price) ?? dollarsToCents(listing.priceDollars) ?? num(listing.priceCents, 1, MAX_PRICE_CENTS),
    fromText?.askingPriceCents,
  );

  const statedType = str(listing.propertyType, 80);
  const propertyType = capturedPropertyType(statedType)
    ?? (fromText?.propertyType ?? null);
  if (!statedType && fromText?.propertyType) textFallbackFields.push('property type');

  const extras: Record<string, string> = {};
  const extra = (key: string, value: string) => { if (value) extras[key] = value; };

  const zestimate = dollarsToCents(facts.zestimate);
  const rentZestimate = dollarsToCents(facts.rentZestimate);
  const hoaMonthly = dollarsToCents(facts.hoaMonthly);
  const latitude = num(facts.latitude, -90, 90);
  const longitude = num(facts.longitude, -180, 180);

  if (zestimate !== null) extra('Zestimate', `$${Math.round(zestimate / 100).toLocaleString('en-US')}`);
  if (rentZestimate !== null) extra('Rent Zestimate', `$${Math.round(rentZestimate / 100).toLocaleString('en-US')}/mo`);
  if (hoaMonthly !== null) extra('HOA', `$${Math.round(hoaMonthly / 100).toLocaleString('en-US')}/mo`);
  if (latitude !== null && longitude !== null) extra('Coordinates', `${latitude}, ${longitude}`);
  extra('Parking', str(facts.parking, 160));
  extra('Heating', str(facts.heating, 160));
  extra('Cooling', str(facts.cooling, 160));
  extra('Zillow property id', str(root.sourceId, 40).replace(/\D/g, '') || (fromUrl?.portalId ?? ''));
  if (statedType && capturedPropertyType(statedType) === 'OTHER') {
    extra('Listing property type (verbatim)', statedType);
  }
  if (mismatched) {
    extra(
      'Address mismatch',
      `The page's data named "${claimedStreet}", which is not the property this link points at. `
      + 'It was discarded; the address came from the link and the facts from the page text.',
    );
  }

  const agent = readAgent(mismatched ? null : root.agent, fromText, textFallbackFields);
  const forSaleByOwner = bool(listing.forSaleByOwner);

  return {
    payloadVersion: int(root.payloadVersion, 1, 1000) ?? CAPTURE_PAYLOAD_VERSION,
    sourceLabel: 'Zillow',
    capturedAt: isoCapturedAt(root.capturedAt),
    extensionVersion: str(root.extensionVersion, 40),
    url,
    sourceId: str(root.sourceId, 40).replace(/\D/g, '') || (fromUrl?.portalId ?? ''),

    street,
    unit: str(address.unit, 40),
    city: str(address.city, 80) || (fromUrl?.city ?? ''),
    state,
    zip: normalizeZip(str(address.zip, 20) || (fromUrl?.zip ?? '')),
    county: str(facts.county, 80),

    listingKind: capturedListingKind(str(listing.status, 80), bool(listing.forRent)),
    propertyType,
    status: str(listing.status, 80),
    daysOnMarket: int(listing.daysOnMarket, 0, 20_000),
    forSaleByOwner,
    description: text(listing.description, 4000),

    priceCents,
    beds: withFallback('beds', num(facts.beds, 0, 100), fromText?.beds),
    baths: withFallback('baths', num(facts.baths, 0, 100), fromText?.baths),
    sqft: withFallback('sqft', int(facts.sqft, 1, 1_000_000), fromText?.sqft),
    yearBuilt: withFallback(
      'year built', int(facts.yearBuilt, 1600, new Date().getFullYear() + 2), fromText?.yearBuilt,
    ),
    lotSizeSqft: withFallback(
      'lot size', int(facts.lotSizeSqft, 1, 500_000_000), fromText?.lotSizeSqft,
    ),

    latitude,
    longitude,

    agent,
    contactRole: resolveCaptureContactRole(agent, forSaleByOwner, root.contactRole),
    ppl: readCapturedPpl(root.ppl),
    priceHistory: mismatched ? [] : readPriceHistory(root.priceHistory),
    publicRecord: readPublicRecord(mismatched ? {} : root.publicRecord, facts),
    textFallbackFields,
    extras,
  };
}

/** The capture's own timestamp, or now. A page cannot be trusted to date itself. */
function isoCapturedAt(value: unknown): ISODate {
  const raw = typeof value === 'string' ? value : '';
  const d = raw ? new Date(raw) : null;
  if (d && !Number.isNaN(d.getTime()) && Math.abs(Date.now() - d.getTime()) < 86_400_000) {
    return d.toISOString();
  }
  return new Date().toISOString();
}

function readAgent(
  value: unknown, fromText: ReturnType<typeof parseListingText> | null, fallbackFields: string[],
): CapturedAgent | null {
  const a = asRecord(value);
  const listedByRaw = str(a.listedBy, 20).toUpperCase();
  const structured: CapturedAgent = {
    name: str(a.name, 120),
    brokerage: str(a.brokerage, 160),
    phone: phone(a.phone),
    email: email(a.email),
    listedBy: listedByRaw === 'OWNER' || listedByRaw === 'AGENT' ? listedByRaw : '',
  };
  if (structured.name || structured.phone || structured.email || structured.brokerage) {
    // A brokerage with no human is still worth recording — it is who you call.
    return structured;
  }
  const parsed = fromText?.agents[0];
  if (!parsed) return null;
  fallbackFields.push('listing agent');
  return {
    name: str(parsed.name, 120),
    brokerage: str(parsed.brokerage, 160),
    phone: phone(parsed.phone),
    email: email(parsed.email),
    listedBy: '',
  };
}

/**
 * Who the page's contact slot holds (D-150).
 *
 * The slot is EVIDENCE, not a role. On an agent listing it names the listing agent; on a
 * for-sale-by-owner listing it may name the owner — or a "FSBO" marketing service, or nobody in
 * particular beside a phone. So:
 *
 *   - the operator's own choice in the popup decides, always;
 *   - an FSBO page that labels the contact as the owner, with no brokerage beside it → SELLER;
 *   - an FSBO page that does not say who it is, or names a brokerage → UNKNOWN (review). FSBO
 *     alone never turns an advertised phone into the owner's phone;
 *   - an agent listing naming an agent or brokerage → LISTING_AGENT (what every capture did
 *     before D-150);
 *   - anything contradictory or empty → UNKNOWN.
 */
export function resolveCaptureContactRole(
  agent: CapturedAgent | null, forSaleByOwner: boolean | null, operatorChoice: unknown,
): CaptureContactRole {
  const choice = typeof operatorChoice === 'string' ? operatorChoice.trim().toUpperCase() : '';
  if (choice === 'SELLER' || choice === 'LISTING_AGENT' || choice === 'UNKNOWN') {
    return {
      role: choice, basis: 'OPERATOR',
      reason: choice === 'SELLER' ? 'You said this contact is the owner.'
        : choice === 'LISTING_AGENT' ? 'You said this contact is the listing agent.'
          : 'You chose to confirm who this contact is later.',
    };
  }
  if (!agent || (!agent.name && !agent.brokerage && !agent.phone && !agent.email)) {
    return { role: 'UNKNOWN', basis: 'UNRESOLVED', reason: 'The page named no contact.' };
  }
  const ownerLabel = agent.listedBy === 'OWNER' || /\b(property )?owner\b/i.test(agent.name);
  if (forSaleByOwner === true) {
    if (agent.brokerage) {
      return { role: 'UNKNOWN', basis: 'UNRESOLVED', reason: 'The page says for sale by owner but names a brokerage — confirm who this is.' };
    }
    if (ownerLabel) return { role: 'SELLER', basis: 'EVIDENCE', reason: 'The listing labels this contact as the property owner.' };
    return { role: 'UNKNOWN', basis: 'UNRESOLVED', reason: 'For sale by owner, but the page does not say whose number this is — confirm before calling.' };
  }
  if (ownerLabel || agent.listedBy === 'OWNER') {
    return { role: 'UNKNOWN', basis: 'UNRESOLVED', reason: 'The page labels this contact as the owner but does not mark the listing for sale by owner — confirm who this is.' };
  }
  if (agent.name || agent.brokerage) {
    return { role: 'LISTING_AGENT', basis: 'EVIDENCE', reason: 'The listing names this contact as its agent.' };
  }
  return forSaleByOwner === false
    ? { role: 'LISTING_AGENT', basis: 'EVIDENCE', reason: 'An agent listing with only a phone on it — the listing\'s own number.' }
    : { role: 'UNKNOWN', basis: 'UNRESOLVED', reason: 'A phone with no name and no listing type — confirm who answers it.' };
}

/**
 * "Also a PPL lead" from the payload. Only an explicit `{ isPpl: true }` counts: a payload that
 * merely carries a provider name, or an extension that remembered last time's choice, does not
 * make a lead PPL. Every value is length-capped; the received date must be a real past day.
 */
export function readCapturedPpl(value: unknown): CapturedPpl | null {
  const v = asRecord(value);
  if (v.isPpl !== true) return null;
  const received = isoDate(v.receivedAt);
  const today = new Date().toISOString().slice(0, 10);
  return {
    provider: str(v.provider, 80),
    providerRef: str(v.providerRef, 300),
    // A date "received" tomorrow is a typo; keep it unknown rather than invent one.
    receivedAt: received && received <= shiftIsoDay(today, 1) ? received : '',
    sellerName: str(v.sellerName, 120),
    sellerPhone: phone(v.sellerPhone),
  };
}

function shiftIsoDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The listing's own price history, in the order the page gave it.
 *
 * Capped at 40 entries and each entry range-checked, because this becomes an append-only
 * store: a mis-parsed row cannot be edited out later, so it must not get in.
 */
function readPriceHistory(value: unknown): CapturedPriceEvent[] {
  if (!Array.isArray(value)) return [];
  const out: CapturedPriceEvent[] = [];
  for (const entry of value.slice(0, 40)) {
    const e = asRecord(entry);
    const priceCents = dollarsToCents(e.price) ?? num(e.priceCents, 1, MAX_PRICE_CENTS);
    if (priceCents === null) continue;
    out.push({ priceCents, date: isoDate(e.date), event: str(e.event, 80) });
  }
  return out;
}

/**
 * The page's county-record facts, range-checked (D-156). A sale dated in the future, a tax year
 * before 1900, or a tax bill larger than the house is worth is dropped, not clamped — these land
 * on the property record, where a wrong number would be read during a call.
 */
export function readPublicRecord(value: unknown, facts: Record<string, unknown>): CapturedPublicRecord {
  const v = asRecord(value);
  const thisYear = new Date().getFullYear();
  const year = (x: unknown) => int(x, 1900, thisYear + 1);
  const tomorrow = shiftIsoDay(new Date().toISOString().slice(0, 10), 1);
  const soldDay = isoDate(v.lastSoldDate);
  const hoaDollars = num(facts.hoaMonthly, 0, 100_000);
  const hasHoaStated = bool(facts.hasHoa);
  const hoaMonthlyCents = hoaDollars !== null && hoaDollars > 0 ? Math.round(hoaDollars * 100) : null;

  const seenYears = new Set<number>();
  const taxHistory: CapturedPublicRecord['taxHistory'] = [];
  for (const entry of Array.isArray(v.taxHistory) ? v.taxHistory.slice(0, 30) : []) {
    const e = asRecord(entry);
    const y = year(e.year);
    if (y === null || seenYears.has(y)) continue;
    const taxPaidCents = dollarsToCents(num(e.taxPaid, 1, 10_000_000));
    const assessedValueCents = dollarsToCents(e.assessedValue);
    if (taxPaidCents === null && assessedValueCents === null) continue;
    seenYears.add(y);
    taxHistory.push({ year: y, taxPaidCents, assessedValueCents });
  }
  taxHistory.sort((a, b) => b.year - a.year);

  return {
    lastSoldPriceCents: dollarsToCents(v.lastSoldPrice),
    lastSoldDate: soldDay && soldDay >= '1900-01-01' && soldDay <= tomorrow ? soldDay : '',
    taxAssessedValueCents: dollarsToCents(v.taxAssessedValue),
    taxAssessedYear: year(v.taxAssessedYear),
    annualTaxCents: dollarsToCents(num(v.annualTax, 1, 10_000_000)),
    annualTaxYear: year(v.annualTaxYear),
    hoaMonthlyCents,
    hasHoa: hoaMonthlyCents !== null ? true : hasHoaStated,
    taxHistory: taxHistory.slice(0, 15),
  };
}

/** One-line address for a popup or a timeline summary. Empty parts are dropped. */
export function captureAddressLine(c: NormalizedCapture): string {
  const street = [c.street, c.unit ? `Unit ${c.unit}` : ''].filter(Boolean).join(', ');
  const area = [c.city, [c.state, c.zip].filter(Boolean).join(' ')].filter((s) => s.trim()).join(', ');
  return [street, area].filter((s) => s.trim()).join(', ');
}
