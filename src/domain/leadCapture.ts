// The contract between the LeadZolo browser extension and this workspace — D-146.
//
// LeadZolo is a motivated-seller lead marketplace: a lead page shows one seller's property,
// the contact they submitted, a skip trace, and a grid of LeadZolo's own facts (mortgage balance,
// estimated value, "Reasonforselling", flags). The extension reads that page as LABEL → VALUE
// pairs exactly as the page prints them, and nothing more. Every judgement about what those
// values mean lives here, where it can be tested, rather than in a page script.
//
// Same gate rules as the Zillow capture (`listingCapture`):
//
//   1. Everything arrives UNTRUSTED. A value that fails its check is dropped, never coerced.
//   2. The street address is the one required fact.
//   3. Nothing with no home on the domain model is discarded — it is kept on the lead-source
//      record as LeadZolo's own words.
//
// And one rule of its own, which is the owner's (D-138, restated for this source):
//
//   A number LeadZolo flags [DNC] is WITHHELD. It is never offered as a dialable phone; the
//   record says how many were withheld and which, so nobody re-adds one by hand thinking it was
//   missed. The seller's own number from the Contact card is not a skip-trace hit — they
//   submitted it asking to be called — and it goes first.

import type { ISODate } from './types';
import { normalizeZip } from './normalize';
import { asRecord, email, num, phone, str } from './captureReaders';
import { toSafeExternalUrl } from '../utils/url';
import { CaptureValidationError } from './listingCapture';

export const LEAD_CAPTURE_PAYLOAD_VERSION = 1;

/** Square feet in an acre. LeadZolo states lot size in acres and, separately, mislabels it. */
const SQFT_PER_ACRE = 43_560;

export interface LeadPhone {
  number: string;
  /** 'lead form' for the seller's own number, else the skip trace's type: mobile, landline… */
  type: string;
  dnc: boolean;
  origin: 'LEAD_FORM' | 'SKIP_TRACE';
}

export interface LeadMailingAddress { address1: string; city: string; state: string; zip: string }

export interface NormalizedLead {
  url: string;
  capturedAt: ISODate;
  extensionVersion: string;
  /** LeadZolo's id for the lead when the page or its link carries one, else ''. */
  sourceRecordId: string;

  street: string;
  city: string;
  state: string;
  zip: string;
  county: string;
  apn: string;
  /** What the page called the property type, verbatim; the importer maps it. */
  propertyType: string;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  lotSizeSqft: number | null;
  latitude: number | null;
  longitude: number | null;

  ownerName: string;
  ownerMailing: LeadMailingAddress | null;
  /** Every number read, in the order it will be offered, DNC ones included and flagged. */
  phones: LeadPhone[];
  /** Deduplicated, the Contact card's email first. */
  emails: string[];

  /** LeadZolo's facts in the Distress Stack's own column vocabulary (see `distress.ts`). */
  evidence: Record<string, string>;
  /** Key LeadZolo facts with no field of their own, labelled as LeadZolo's. */
  facts: Record<string, string>;
  /** One paragraph for the property's notes: why they are selling and what the numbers say. */
  summary: string;
}

/** Labels are compared squashed: the page writes "Fulladdress", "Year Build", "Skip Trace Phones". */
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A reader over the page's label/value pairs that tolerates every spelling it has shown us. */
function fieldReader(raw: unknown) {
  const map = new Map<string, string>();
  for (const [label, value] of Object.entries(asRecord(raw))) {
    const key = squash(label);
    const v = str(value, 2000);
    if (key && v && !map.has(key)) map.set(key, v);
  }
  return (...labels: string[]): string => {
    for (const label of labels) {
      const v = map.get(squash(label));
      if (v) return v;
    }
    return '';
  };
}

/** "true"/"yes" → true, "false"/"no" → false, anything else → null. Unknown is not no. */
function flag(value: string): boolean | null {
  const v = value.trim().toLowerCase();
  if (v === 'true' || v === 'yes' || v === 'y') return true;
  if (v === 'false' || v === 'no' || v === 'n') return false;
  return null;
}

/**
 * "123 Main St, Springfield, FL, 34000" and "123 Main St, Springfield, FL 34000".
 *
 * Only a line that parses completely is accepted; a half-read address would put the city in
 * the street and survive as a duplicate nobody can find.
 */
export function parseOneLineAddress(raw: string): { street: string; city: string; state: string; zip: string } | null {
  const m = raw.trim().replace(/\s+/g, ' ')
    .match(/^(.+?),\s*([^,]+?),\s*([A-Za-z]{2})[,\s]+(\d{5})(?:-\d{4})?\s*(?:,\s*(?:USA|US|United States))?$/i);
  if (!m) return null;
  return { street: m[1].trim(), city: m[2].trim(), state: m[3].toUpperCase(), zip: m[4] };
}

/**
 * LeadZolo's skip-trace phone cell: `landline, 5550100001; mobile, 5550100002 [DNC]; …`.
 *
 * Read entry by entry so a flag stays attached to the number it belongs to. An entry whose
 * number is not ten digits is dropped — a partial number dials a stranger.
 */
export function parseSkipTracePhones(raw: string): LeadPhone[] {
  const out: LeadPhone[] = [];
  for (const entry of raw.split(/[;\n]+/)) {
    const dnc = /\bDNC\b|do.not.call/i.test(entry);
    const cleaned = entry.replace(/\[[^\]]*\]/g, ' ');
    const digits = cleaned.match(/\+?1?[\s.-]*\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/);
    const number = digits ? phone(digits[0]) : '';
    if (!number) continue;
    const typeMatch = cleaned.match(/\b(mobile|cell|wireless|landline|land line|voip|home|work)\b/i);
    const type = typeMatch ? typeMatch[1].toLowerCase().replace('land line', 'landline') : '';
    out.push({ number, type, dnc, origin: 'SKIP_TRACE' });
  }
  return out;
}

function money(cents: number | null): string {
  return cents === null ? '' : `$${Math.round(cents / 100).toLocaleString('en-US')}`;
}

function dollars(value: string): number | null {
  const n = num(value, 1, 500_000_000);
  return n === null ? null : Math.round(n * 100);
}

/** A lead id from the page, else from its link — the last path segment that looks like one. */
function leadIdFrom(field: (...l: string[]) => string, url: string): string {
  const stated = field('Lead ID', 'LeadID', 'Lead Id', 'Lead Number');
  if (stated) return stated.slice(0, 80);
  try {
    const u = new URL(url);
    const q = u.searchParams.get('id') || u.searchParams.get('leadId') || u.searchParams.get('lead');
    if (q) return q.slice(0, 80);
    const segments = u.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1] ?? '';
    if (/\d/.test(last) && last.length >= 4 && last.length <= 80) return last;
    // Hash-routed apps put the id after the #.
    const hashLast = u.hash.split(/[/?#=&]/).filter(Boolean).pop() ?? '';
    if (/\d/.test(hashLast) && hashLast.length >= 4 && hashLast.length <= 80) return hashLast;
  } catch { /* the URL was validated already */ }
  return '';
}

/** "2021-08-12T00:00:00.000Z" → "2021-08-12". A date that does not parse is kept verbatim. */
function dayOf(value: string): string {
  const m = value.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : value;
}

/**
 * Read a LeadZolo payload into a normalized lead, or refuse it.
 *
 * Throws `CaptureValidationError` with a message for the popup when there is no usable page
 * link or no street address. Everything else degrades to blank.
 */
export function normalizeLeadCapture(raw: unknown): NormalizedLead {
  const root = asRecord(raw);
  if (Object.keys(root).length === 0) {
    throw new CaptureValidationError('The capture was empty. Reload the LeadZolo page and try again.');
  }
  const url = toSafeExternalUrl(str(root.url, 2000));
  if (!url) throw new CaptureValidationError('That page has no link to record the lead against.');

  const field = fieldReader(root.fields);
  const contact = asRecord(root.contact);
  const contactLines = Array.isArray(contact.addressLines)
    ? contact.addressLines.map((l) => str(l, 200)).filter(Boolean).slice(0, 6)
    : [];

  // --- address: the grid's full address, else the Contact card's lines -------------------
  let address = parseOneLineAddress(field('Fulladdress', 'Full Address', 'Property Address', 'Address'));
  if (!address && contactLines.length >= 2) {
    address = parseOneLineAddress(`${contactLines[0]}, ${contactLines[1]}`);
  }
  const street = address?.street ?? str(field('Street', 'Street Address'), 160);
  if (!street) {
    throw new CaptureValidationError(
      'Could not read the property address from that page. Open the lead\'s own page and try again.',
    );
  }
  const countyLine = contactLines.find((l) => /\bcounty\b/i.test(l)) ?? field('County');
  const county = countyLine.replace(/\s+county\s*$/i, '').trim().slice(0, 80);

  // --- the house ----------------------------------------------------------------------------
  const lotAcres = num(field('Lot Acres', 'Acres'), 0.001, 100_000);
  const lotSqftStated = num(field('Lot Square Feet', 'Lot Size', 'Lot Sqft'), 1, 500_000_000);
  // LeadZolo prints the acreage under "Lot Square Feet" too (1.12 "square feet" beside 1.12
  // acres). A lot under 500 sqft is not a lot, so the stated figure is only trusted above that.
  const lotSizeSqft = lotSqftStated !== null && lotSqftStated >= 500
    ? Math.round(lotSqftStated)
    : lotAcres !== null ? Math.round(lotAcres * SQFT_PER_ACRE) : null;
  const latitude = num(field('Latitude', 'Lat'), -90, 90);
  const longitude = num(field('Longitude', 'Lng', 'Lon'), -180, 180);
  const bothCoords = latitude !== null && longitude !== null;

  // --- the seller -----------------------------------------------------------------------------
  const ownerName = str(field('Owner Full Name', 'Owner Name', 'Owner') || contact.name, 160);
  const mailingParsed = parseOneLineAddress(field('Owner Label', 'Mailing Address', 'Owner Mailing Address'));
  const ownerMailing = mailingParsed
    ? { address1: mailingParsed.street, city: mailingParsed.city, state: mailingParsed.state, zip: mailingParsed.zip }
    : null;

  const phones: LeadPhone[] = [];
  const submitted = phone(contact.phone);
  if (submitted) phones.push({ number: submitted, type: 'lead form', dnc: false, origin: 'LEAD_FORM' });
  // A number the seller typed into the lead form themselves, asking to be called, is not
  // withdrawn by a registry flag on the skip trace — but the flag is recorded, not hidden.
  let submittedOnRegistry = false;
  for (const p of parseSkipTracePhones(field('Skip Trace Phones', 'Phones', 'Phone Numbers'))) {
    const same = phones.find((x) => x.number === p.number);
    if (!same) { phones.push(p); continue; }
    if (p.dnc && same.origin === 'LEAD_FORM') submittedOnRegistry = true;
    else if (p.dnc) same.dnc = true;
  }

  const emails: string[] = [];
  for (const candidate of [contact.email, ...field('Skip Trace Emails', 'Emails').split(/[;,\s]+/)]) {
    const e = email(candidate);
    if (e && !emails.includes(e)) emails.push(e);
  }

  // --- LeadZolo's facts -----------------------------------------------------------------------
  const reason = str(field('Reasonforselling', 'Reason For Selling', 'Motivation'), 200);
  const timeline = str(field('Howsoontosell', 'How Soon To Sell', 'Timeline'), 120);
  const condition = str(field('Property Condition', 'Condition'), 120);
  const listed = str(field('Listed', 'Is Listed'), 40);
  const estValue = dollars(field('Estimated Value', 'Est Value', 'AVM'));
  const equity = dollars(field('Estimated Equity', 'Equity'));
  const mortgage = dollars(field('Estimated Mortgage Balance', 'Mortgage Balance'));
  const payment = dollars(field('Estimated Mortgage Payment', 'Mortgage Payment'));
  const lastSalePrice = dollars(field('Last Sale Price'));
  const lastSaleDate = dayOf(field('Last Sale Date'));
  const assessed = dollars(field('Tax Assessed Value', 'Assessed Value'));
  const taxAmount = num(field('Tax Amount', 'Annual Tax'), 1, 10_000_000);
  const occupancy = str(field('Owner Type', 'Occupancy'), 80);
  const equityPercent = estValue && equity !== null ? Math.round((equity / estValue) * 100) : null;

  const flags = {
    absentee: flag(field('Absentee Owner', 'Absentee')),
    freeClear: flag(field('Free Clear', 'Free And Clear')),
    highEquity: flag(field('High Equity')),
    inherited: flag(field('Inherited')),
    death: flag(field('Death', 'Deceased')),
    preForeclosure: flag(field('Pre Foreclosure', 'Preforeclosure')),
    lien: flag(field('Lien')),
    sheriffsDeed: flag(field('Sheriffs Deed', "Sheriff's Deed")),
    quitClaim: flag(field('Quit Claim')),
    cashBuyer: flag(field('Cash Buyer')),
    investorBuyer: flag(field('Investor Buyer')),
    privateLender: flag(field('Private Lender')),
  };

  // Written in the vocabulary the Distress Stack already reads, the way the Propwire build did
  // (D-138), so these become filterable motivation with no new reader. Only a TRUE flag writes
  // anything: LeadZolo's `false` means "not flagged", which is not the same as "checked, no".
  const evidence: Record<string, string> = {};
  if (flags.absentee) evidence['Absentee Owner'] = 'Yes — LeadZolo absentee-owner flag';
  if (flags.freeClear) evidence['Free-and-Clear Indicator'] = 'High — LeadZolo free-and-clear flag';
  else if (flags.highEquity) {
    evidence['Free-and-Clear Indicator'] = `Moderate — LeadZolo high-equity flag${equityPercent !== null ? `, est. equity ${equityPercent}%` : ''}`;
  }
  if (flags.preForeclosure) evidence['Pre-Foreclosure / Lis Pendens'] = 'Yes — LeadZolo pre-foreclosure flag (verify on the docket)';
  if (flags.inherited || flags.death) {
    evidence['Probate / Estate'] = `INFERRED — LeadZolo ${[flags.inherited ? 'inherited' : '', flags.death ? 'death' : ''].filter(Boolean).join(' and ')} flag`;
  }
  if (/tired.?landlord/i.test(reason)) {
    evidence['Eviction / Landlord Distress'] = `Tired landlord — the seller's stated reason on LeadZolo ("${reason}")`;
  }

  const facts: Record<string, string> = {};
  const fact = (k: string, v: string) => { if (v) facts[k] = v; };
  fact('LeadZolo reason for selling', reason);
  fact('LeadZolo how soon to sell', timeline);
  fact('LeadZolo property condition', condition);
  fact('LeadZolo listed', listed);
  fact('LeadZolo owner type', occupancy);
  fact('LeadZolo estimated value', money(estValue));
  fact('LeadZolo estimated equity', equity === null ? '' : `${money(equity)}${equityPercent !== null ? ` (${equityPercent}%)` : ''}`);
  fact('LeadZolo estimated mortgage balance', money(mortgage));
  fact('LeadZolo estimated mortgage payment', payment === null ? '' : `${money(payment)}/mo`);
  fact('LeadZolo last sale', [lastSaleDate, money(lastSalePrice)].filter(Boolean).join(' for '));
  fact('LeadZolo tax assessed value', money(assessed));
  fact('LeadZolo annual tax', taxAmount === null ? '' : `$${taxAmount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
  fact('LeadZolo legal description', str(field('Legal Description'), 400));
  fact('LeadZolo partial bathrooms', (num(field('Partial Bathrooms'), 1, 20) ?? '').toString());
  fact('LeadZolo pool', flag(field('Pool')) ? 'Yes' : '');
  fact('LeadZolo garage', str(field('Garage Type'), 80));
  fact('LeadZolo land use', str(field('Land Use', 'Property Use'), 80));
  const raised = Object.entries(flags).filter(([, v]) => v === true).map(([k]) => k);
  fact('LeadZolo flags raised', raised.join(', '));
  if (bothCoords) fact('Coordinates', `${latitude}, ${longitude}`);
  const withheld = phones.filter((p) => p.dnc);
  fact('Do-not-call numbers withheld', withheld.map((p) => `${p.number}${p.type ? ` (${p.type})` : ''}`).join('; '));
  if (submittedOnRegistry) {
    fact('Lead-form number on the DNC registry', `${submitted} — the seller submitted it on the lead form, so it is kept; the skip trace flags it DNC.`);
  }
  if (emails.length > 1) fact('Other emails', emails.slice(1).join('; '));

  const summaryBits = [
    reason ? `Reason for selling: ${reason}` : '',
    timeline ? `wants to sell: ${timeline}` : '',
    condition ? `condition: ${condition}` : '',
    listed ? `listed: ${listed}` : '',
    estValue !== null ? `est. value ${money(estValue)}` : '',
    mortgage !== null ? `mortgage ~${money(mortgage)}` : '',
    equity !== null ? `equity ~${money(equity)}${equityPercent !== null ? ` (${equityPercent}%)` : ''}` : '',
  ].filter(Boolean);
  const summary = summaryBits.length > 0
    ? `LeadZolo lead — ${summaryBits.join('; ')}. LeadZolo's figures are estimates, not verified.`
    : '';

  return {
    url,
    capturedAt: isoCapturedAt(root.capturedAt),
    extensionVersion: str(root.extensionVersion, 40),
    sourceRecordId: leadIdFrom(field, url),

    street,
    city: address?.city ?? str(field('City'), 80),
    state: address?.state ?? (/^[A-Za-z]{2}$/.test(field('State')) ? field('State').toUpperCase() : ''),
    zip: normalizeZip(address?.zip ?? field('ZIP', 'Zip Code', 'Postal Code')),
    county,
    apn: str(field('APN', 'Parcel Number', 'Parcel ID'), 60),
    propertyType: str(field('Property Use', 'Propertytype', 'Property Type'), 80),
    beds: num(field('Bedrooms', 'Beds'), 1, 100),
    baths: num(field('Bathrooms', 'Baths'), 1, 100),
    sqft: num(field('Building Square Feet', 'Living Area', 'Square Feet', 'Sqft'), 100, 1_000_000),
    yearBuilt: num(field('Year Build', 'Year Built'), 1600, new Date().getFullYear() + 2),
    lotSizeSqft,
    latitude: bothCoords ? latitude : null,
    longitude: bothCoords ? longitude : null,

    ownerName,
    ownerMailing,
    phones,
    emails,
    evidence,
    facts,
    summary,
  };
}

/** The capture's own timestamp when it is plausible, else now. */
function isoCapturedAt(value: unknown): ISODate {
  const d = typeof value === 'string' ? new Date(value) : null;
  if (d && !Number.isNaN(d.getTime()) && Math.abs(Date.now() - d.getTime()) < 86_400_000) return d.toISOString();
  return new Date().toISOString();
}

/** The numbers a caller may dial, in order: every phone not flagged do-not-call. */
export function dialablePhones(lead: NormalizedLead): LeadPhone[] {
  return lead.phones.filter((p) => !p.dnc);
}

export function leadAddressLine(lead: NormalizedLead): string {
  return [lead.street, lead.city, [lead.state, lead.zip].filter(Boolean).join(' ')].filter((s) => s.trim()).join(', ');
}
