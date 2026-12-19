// Filling a property from a listing without fetching anything.
//
// Two inputs the operator already has in hand, both parsed locally and deterministically:
//
//   1. The listing URL. Zillow and Redfin put the address in the path, so street, city,
//      state and ZIP can be read straight off the link, plus Zillow's property id.
//   2. The listing page's own text, copied by the operator (Cmd+A, Cmd+C on the page) and
//      pasted here. Price, beds, baths, sqft, year built, lot size and property type are
//      picked out with fixed patterns.
//
// No request is ever made to the portal: the workspace rule is no external APIs and no
// scraping, and this stays inside it because the operator supplies the text. Every value
// lands as REPORTED with the listing as its source — a listing is a claim, not a fact.
// Nothing here overwrites a value the operator already entered; blanks are filled, the
// rest is left alone and reported as skipped.

import type { Comp, Property, PropertyType, SourcedValue } from './types';
import { sourced } from './factories';

export interface ParsedListingUrl {
  portal: 'ZILLOW' | 'REDFIN';
  address1: string;
  city: string;
  state: string;
  zip: string;
  /** Zillow's zpid, when present. */
  portalId: string;
}

const STREET_SUFFIXES = new Set([
  'st', 'street', 'ave', 'avenue', 'rd', 'road', 'dr', 'drive', 'ln', 'lane', 'ct', 'court',
  'blvd', 'boulevard', 'way', 'ter', 'terrace', 'pl', 'place', 'cir', 'circle', 'trl', 'trail',
  'hwy', 'highway', 'pkwy', 'parkway', 'loop', 'run', 'path', 'cv', 'cove', 'pt', 'point',
  'sq', 'square', 'row', 'walk', 'pass', 'xing', 'crossing', 'bnd', 'bend', 'plz', 'plaza',
  'aly', 'alley', 'mnr', 'manor', 'hts', 'heights', 'cres', 'crescent', 'trce', 'trace',
]);
const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'north', 'south', 'east', 'west']);
const UNIT_WORDS = new Set(['apt', 'unit', 'ste', 'suite', 'lot', 'fl', 'bldg']);

/**
 * Split a hyphenated "123-Main-St-Lake-Worth" slug into street and city. The street ends at
 * the last street-suffix token (plus a trailing direction or unit marker); everything after
 * is the city. With no recognisable suffix, the whole slug is the street and the city stays
 * blank — the operator types it, the parser never guesses.
 */
function splitStreetCity(tokens: string[]): { street: string; city: string } {
  let end = -1;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!.toLowerCase();
    if (STREET_SUFFIXES.has(t)) end = i;
  }
  if (end === -1) return { street: tokens.join(' '), city: '' };
  // "Ocean Blvd N" / "Main St Apt 4": keep a following direction, or a unit word plus its value.
  let cut = end + 1;
  if (cut < tokens.length && DIRECTIONS.has(tokens[cut]!.toLowerCase())) cut++;
  if (cut < tokens.length && UNIT_WORDS.has(tokens[cut]!.toLowerCase())) cut = Math.min(tokens.length, cut + 2);
  return { street: tokens.slice(0, cut).join(' '), city: tokens.slice(cut).join(' ') };
}

export function parseListingUrl(raw: string): ParsedListingUrl | null {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return null; }
  const host = url.hostname.replace(/^www\./, '');
  const path = decodeURIComponent(url.pathname);

  if (host.endsWith('zillow.com')) {
    // /homedetails/123-Main-St-Lake-Worth-FL-33461/12345678_zpid/
    const m = path.match(/\/homedetails\/([^/]+?)\/(\d+)_zpid/);
    if (!m) return null;
    const tokens = m[1]!.split('-').filter(Boolean);
    const zip = tokens[tokens.length - 1] ?? '';
    const state = tokens[tokens.length - 2] ?? '';
    if (!/^\d{5}$/.test(zip) || !/^[A-Za-z]{2}$/.test(state)) return null;
    const { street, city } = splitStreetCity(tokens.slice(0, -2));
    return { portal: 'ZILLOW', address1: street, city, state: state.toUpperCase(), zip, portalId: m[2]! };
  }

  if (host.endsWith('redfin.com')) {
    // /FL/Lake-Worth/123-Main-St-33461/home/12345
    const m = path.match(/^\/([A-Za-z]{2})\/([^/]+)\/([^/]+?)-(\d{5})\/home\/(\d+)/);
    if (!m) return null;
    return {
      portal: 'REDFIN',
      address1: m[3]!.split('-').filter(Boolean).join(' '),
      city: m[2]!.split('-').filter(Boolean).join(' '),
      state: m[1]!.toUpperCase(),
      zip: m[4]!,
      portalId: m[5]!,
    };
  }
  return null;
}

/** An agent named on the listing page. Only what the page states; blanks stay blank. */
export interface ParsedAgent {
  name: string;
  phone: string;
  email: string;
  brokerage: string;
}

export interface ParsedListingText {
  /** Up to two agents: the lister, and a co-lister when the page names one. */
  agents: ParsedAgent[];
  askingPriceCents: number | null;
  /** "Sold for $X" / "Sold: $X" — the closed price, when the page is a sold listing. */
  soldPriceCents: number | null;
  /** ISO yyyy-mm-dd of the sale, when the page says when it sold. */
  soldDate: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  lotSizeSqft: number | null;
  propertyType: PropertyType | null;
}

const num = (s: string) => Number(s.replace(/,/g, ''));

/** Pick the listing's facts out of pasted page text. Anything not found stays null. */
export function parseListingText(text: string): ParsedListingText {
  const t = text.replace(/ /g, ' ');
  const out: ParsedListingText = {
    agents: parseListingAgents(t),
    askingPriceCents: null, soldPriceCents: null, soldDate: null, beds: null, baths: null, sqft: null,
    yearBuilt: null, lotSizeSqft: null, propertyType: null,
  };

  // Sold pages lead with "Sold for $X on Mar 3, 2026" (Zillow) or "SOLD MAR 3, 2026 … $X"
  // (Redfin). The sold price is read separately from the asking price so a comp gets the
  // number that closed, not the number that was asked.
  const sold = t.match(/sold(?:\s+for)?:?\s*\$\s?(\d{2,3}(?:,\d{3})+|\d{5,})/i)
    ?? t.match(/last sold(?: price)?:?\s*\$\s?(\d{2,3}(?:,\d{3})+|\d{5,})/i);
  if (sold) out.soldPriceCents = num(sold[1]!) * 100;
  out.soldDate = parseSoldDate(t);

  // The asking price is the first dollar figure of at least five digits — on a listing page
  // that is the headline price; Zestimates and payment estimates come after it.
  const price = t.match(/\$\s?(\d{2,3}(?:,\d{3})+|\d{5,})(?!\s*\/\s*(?:mo|month))/i);
  if (price) out.askingPriceCents = num(price[1]!) * 100;

  const beds = t.match(/(\d+)\s*(?:bd|bds|beds?|bedrooms?)\b/i);
  if (beds) out.beds = Number(beds[1]);
  const baths = t.match(/(\d+(?:\.\d)?)\s*(?:ba|baths?|bathrooms?)\b/i);
  if (baths) out.baths = Number(baths[1]);

  // Living area: the first "N sqft" that is not described as a lot.
  // "2,010 sq ft" followed on the next line by "Lot size: …" is living area; only "N sqft
  // lot" (the word lot, not the phrase "lot size") describes the land.
  for (const m of t.matchAll(/([\d,]{3,})\s*(?:sq\s*\.?\s*ft|sqft|square feet)\b(?!\s*lot\b(?!\s*size))/gi)) {
    const before = t.slice(Math.max(0, m.index! - 12), m.index!).toLowerCase();
    if (/lot|acre/.test(before)) continue;
    out.sqft = num(m[1]!);
    break;
  }

  const year = t.match(/(?:built in|year built:?|built:?)\s*(\d{4})\b/i);
  if (year) out.yearBuilt = Number(year[1]);

  const lot = t.match(/(?:lot(?: size)?:?\s*([\d,.]+)\s*(acres?|sq\s*\.?\s*ft|sqft)|([\d,.]+)\s*(acres?|sq\s*\.?\s*ft|sqft)\s*lot\b(?!\s*size))/i);
  if (lot) {
    const value = Number((lot[1] ?? lot[3] ?? '').replace(/,/g, ''));
    const unit = (lot[2] ?? lot[4] ?? '').toLowerCase();
    if (Number.isFinite(value) && value > 0) out.lotSizeSqft = unit.startsWith('acre') ? Math.round(value * 43560) : Math.round(value);
  }

  out.propertyType = detectPropertyType(t);
  return out;
}

/**
 * The type a listing STATES, not a word that appears somewhere on the page.
 *
 * This used to substring-match the whole pasted blob, with townhouse checked first — so a
 * single-family listing whose page carried "Nearby townhomes for sale" or a "Townhouse" filter
 * link was filed as a townhouse (owner-reported 2026-09-09). A portal page is mostly navigation
 * and related listings; the one place it says what THIS property is, it says it plainly.
 *
 * So only two things count as the listing saying it: a labelled field, or a line that is the
 * type and nothing else. Anything less certain returns null and leaves the operator's choice
 * alone, which is the workspace's rule everywhere else — a guess stored as a fact is worse than
 * no answer.
 */
const BARE_TYPE_LINE: [RegExp, PropertyType][] = [
  [/^multi[- ]?family(?: home| residence)?$|^(?:du|tri|four|quad)plex$/i, 'MULTI_FAMILY'],
  [/^(?:mobile|manufactured)(?: home)?$/i, 'MOBILE_HOME'],
  [/^town(?:house|home)(?: residence)?$/i, 'TOWNHOUSE'],
  [/^condo(?:minium)?(?: residence)?$/i, 'CONDO'],
  [/^single[- ]?family(?: home| residence)?$/i, 'SINGLE_FAMILY'],
  [/^(?:vacant )?(?:land|lot)$/i, 'LAND'],
];

/** The same vocabulary, unanchored, for reading the value out of a labelled field. */
function typeFromPhrase(phrase: string): PropertyType | null {
  const v = phrase.trim();
  for (const [re, type] of BARE_TYPE_LINE) if (re.test(v)) return type;
  // A labelled field is already a statement about this property, so a looser read is safe here
  // in a way it is not across the whole document.
  if (/multi[- ]?family|duplex|triplex|fourplex|quadplex/i.test(v)) return 'MULTI_FAMILY';
  if (/mobile|manufactured/i.test(v)) return 'MOBILE_HOME';
  if (/town\s?(?:house|home)/i.test(v)) return 'TOWNHOUSE';
  if (/condo/i.test(v)) return 'CONDO';
  if (/single[- ]?family/i.test(v)) return 'SINGLE_FAMILY';
  if (/\b(?:vacant )?(?:land|lot)\b/i.test(v)) return 'LAND';
  return null;
}

export function detectPropertyType(text: string): PropertyType | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // 1. A labelled field is the listing answering the question directly.
  for (const line of lines) {
    const labelled = line.match(/^(?:home|property|listing|dwelling)?\s*type\s*[:\-–]\s*(.+)$/i);
    if (labelled) {
      const found = typeFromPhrase(labelled[1]!);
      if (found) return found;
    }
  }

  // 2. Otherwise a line that is the type and nothing else — how the portals print it in the
  //    fact block. "Nearby townhomes for sale in Lake Worth" is not that line.
  for (const line of lines) {
    for (const [re, type] of BARE_TYPE_LINE) if (re.test(line)) return type;
  }

  // 3. Land is the one type more often implied than stated: a listing with no square footage
  //    that talks about a lot for sale is land.
  const lower = text.toLowerCase();
  if (/\b(?:vacant )?(?:lot|land) for sale\b/.test(lower) && !/\bsqft\b/.test(lower)) return 'LAND';

  return null;
}

const PHONE_RE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const BROKERAGE_RE = /\b(llc|inc|realty|real estate|properties|group|brokers?|brokerage|homes|associates|company|co\.|team|compass|exp|keller williams|coldwell|re\/max|century 21|berkshire|sotheby|douglas elliman|one sotheby|lpt|united realty|premier)\b/i;
const LICENSE_RE = /\b(lic|license|dre|brk|sl|bk)[\s#:.]*\d/i;

/** Looks like a person's name: two to four capitalised words, no digits, no brokerage word. */
function looksLikeName(line: string): boolean {
  const s = line.replace(/[,•·|]+$/, '').trim();
  if (!s || /\d|@/.test(s) || BROKERAGE_RE.test(s) || LICENSE_RE.test(s)) return false;
  const words = s.split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  return words.every((w) => /^[A-Z][A-Za-z'.-]*$/.test(w) || /^(de|del|van|von|da|la|le|di|du)$/i.test(w));
}

/**
 * Agents from the page: each "Listed by" / "Co-listed by" / "Listing agent" anchor starts a
 * block, and the few lines after it are read for a name, a phone, an email and a brokerage.
 * Zillow prints "Listed by: Jane Doe, Brokerage LLC 561-555-0100"; Redfin prints "Listed by
 * Jane Doe • Brokerage LLC" and "Co-listed by …" on the next line. Up to two agents, in the
 * order the page names them. A block with no name is dropped.
 */
export function parseListingAgents(text: string): ParsedAgent[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const anchors = /^(?:(?:co-?)?list(?:ed|ing)\s+(?:by|agent|provided\s+by)|listing\s+provided\s+by|contact\s+agent)[:\s]*/i;
  const agents: ParsedAgent[] = [];
  for (let i = 0; i < lines.length && agents.length < 2; i++) {
    if (!anchors.test(lines[i]!)) continue;
    // The anchor line may carry everything; otherwise read the next few lines.
    const block = [lines[i]!.replace(anchors, ''), ...lines.slice(i + 1, i + 5)]
      .join('\n')
      .split(/\n|\s+•\s+|\s+\|\s+/)
      .map((l) => l.trim())
      .filter(Boolean);
    const agent: ParsedAgent = { name: '', phone: '', email: '', brokerage: '' };
    for (const raw of block) {
      if (anchors.test(raw) && raw !== block[0]) break; // the next agent's block
      const email = raw.match(EMAIL_RE)?.[0] ?? '';
      const phone = raw.match(PHONE_RE)?.[0] ?? '';
      if (email && !agent.email) agent.email = email;
      if (phone && !agent.phone) agent.phone = phone.trim();
      const rest = raw.replace(EMAIL_RE, '').replace(PHONE_RE, '').replace(/[,•·|]+\s*$/, '').trim();
      // "Jane Doe, Brokerage LLC" on one line: split at the first comma.
      const [first, ...tail] = rest.split(/,\s*/);
      if (!agent.name && first && looksLikeName(first)) {
        agent.name = first.trim();
        const after = tail.join(', ').trim();
        if (after && !agent.brokerage && BROKERAGE_RE.test(after)) agent.brokerage = after;
        continue;
      }
      if (!agent.brokerage && rest && BROKERAGE_RE.test(rest) && !looksLikeName(rest)) agent.brokerage = rest;
    }
    if (agent.name) agents.push(agent);
  }
  return agents;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/** "Sold on Mar 3, 2026", "SOLD MAR 3, 2026", "Sold 03/03/2026", "Date sold: 2026-03-03". */
function parseSoldDate(t: string): string | null {
  const pad = (n: number) => String(n).padStart(2, '0');
  const word = t.match(/sold(?:\s+on|\s+for\s+\$[\d,]+\s+on)?:?\s*([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/i);
  if (word) {
    const m = MONTHS[word[1]!.slice(0, 4).toLowerCase()] ?? MONTHS[word[1]!.slice(0, 3).toLowerCase()];
    if (m) return `${word[3]}-${pad(m)}-${pad(Number(word[2]))}`;
  }
  const slash = t.match(/sold(?:\s+on)?:?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i);
  if (slash) return `${slash[3]}-${pad(Number(slash[1]))}-${pad(Number(slash[2]))}`;
  const iso = t.match(/(?:date )?sold:?\s*(\d{4})-(\d{2})-(\d{2})/i);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return null;
}

export interface AutofillResult {
  patch: Partial<Property>;
  /** Labels of the fields written, for the notice under the form. */
  filled: string[];
  /** Labels of the fields left alone because they already held a value. */
  skipped: string[];
}

/** Address parts from the link, into blanks only. */
export function autofillFromUrl(p: Property, parsed: ParsedListingUrl): AutofillResult {
  const patch: Partial<Property> = {};
  const filled: string[] = [];
  const skipped: string[] = [];
  const consider = (key: 'address1' | 'city' | 'state' | 'zip', label: string, value: string) => {
    if (!value) return;
    if (p[key].trim()) { if (p[key].trim().toLowerCase() !== value.toLowerCase()) skipped.push(label); return; }
    (patch as Record<string, string>)[key] = value;
    filled.push(label);
  };
  consider('address1', 'street', parsed.address1);
  consider('city', 'city', parsed.city);
  consider('state', 'state', parsed.state);
  consider('zip', 'ZIP', parsed.zip);
  return { patch, filled, skipped };
}

/** Facts from pasted text, into blank sourced fields only, as REPORTED from the listing. */
export function autofillFromText(
  p: Property, parsed: ParsedListingText, operatorId: string, sourceUrl: string,
): AutofillResult {
  const patch: Partial<Property> = {};
  const filled: string[] = [];
  const skipped: string[] = [];
  const prov = {
    evidenceStatus: 'REPORTED' as const,
    sourceName: 'Listing page (pasted)',
    sourceUrlOrReference: sourceUrl,
    observedAt: new Date().toISOString(),
    enteredBy: operatorId,
    notes: 'Parsed from the listing text the operator pasted; a listing is a claim, not a verified fact.',
  };
  const consider = (
    key: 'askingPriceCents' | 'beds' | 'baths' | 'sqft' | 'yearBuilt' | 'lotSize',
    label: string, value: number | null, unit?: string,
  ) => {
    if (value === null) return;
    const current: SourcedValue<number> = p[key];
    if (current.value !== null) { if (current.value !== value) skipped.push(label); return; }
    (patch as Record<string, SourcedValue<number>>)[key] = sourced(value, prov, unit ?? current.unit);
    filled.push(label);
  };
  consider('askingPriceCents', 'asking price', parsed.askingPriceCents, 'USD cents');
  consider('beds', 'beds', parsed.beds);
  consider('baths', 'baths', parsed.baths);
  consider('sqft', 'sqft', parsed.sqft, 'sqft');
  consider('yearBuilt', 'year built', parsed.yearBuilt);
  consider('lotSize', 'lot size', parsed.lotSizeSqft, 'sqft');
  if (parsed.propertyType && p.propertyType === 'SINGLE_FAMILY' && parsed.propertyType !== 'SINGLE_FAMILY') {
    patch.propertyType = parsed.propertyType;
    filled.push('property type');
  }
  return { patch, filled, skipped };
}

export interface CompAutofillResult {
  patch: Partial<Comp>;
  filled: string[];
  skipped: string[];
}

/** One-line address for a comp from a parsed link: "1234 Lake Ave, Lake Worth, FL 33460". */
export function compAddressFromUrl(parsed: ParsedListingUrl): string {
  const locality = [parsed.city, [parsed.state, parsed.zip].filter(Boolean).join(' ')].filter((s) => s.trim()).join(', ');
  return [parsed.address1, locality].filter((s) => s.trim()).join(', ');
}

/** Address from the link, into a blank comp address only. */
export function autofillCompFromUrl(c: Comp, parsed: ParsedListingUrl): CompAutofillResult {
  const address = compAddressFromUrl(parsed);
  if (!address) return { patch: {}, filled: [], skipped: [] };
  if (c.address.trim()) return { patch: {}, filled: [], skipped: c.address.trim().toLowerCase() === address.toLowerCase() ? [] : ['address'] };
  return { patch: { address }, filled: ['address'], skipped: [] };
}

/**
 * Comp facts from pasted listing text. The sold price is what a comp is for, so it is taken
 * ahead of an asking price; the sale date comes with it. Blanks only, and the comp's own
 * provenance is set to the listing as REPORTED — a comp keeps provenance on the record
 * itself rather than per field.
 */
export function autofillCompFromText(
  c: Comp, parsed: ParsedListingText, operatorId: string, sourceUrl: string,
): CompAutofillResult {
  const patch: Partial<Comp> = {};
  const filled: string[] = [];
  const skipped: string[] = [];
  const consider = (key: 'salePriceCents' | 'sqft' | 'beds' | 'baths', label: string, value: number | null) => {
    if (value === null) return;
    const current = c[key];
    if (current !== null) { if (current !== value) skipped.push(label); return; }
    (patch as Record<string, number>)[key] = value;
    filled.push(label);
  };
  consider('salePriceCents', 'sale price', parsed.soldPriceCents ?? parsed.askingPriceCents);
  if (parsed.soldDate) {
    if (!c.saleDate) { patch.saleDate = parsed.soldDate; filled.push('sale date'); }
    else if (c.saleDate !== parsed.soldDate) skipped.push('sale date');
  }
  consider('sqft', 'sqft', parsed.sqft);
  consider('beds', 'beds', parsed.beds);
  consider('baths', 'baths', parsed.baths);
  if (filled.length > 0) {
    patch.evidenceStatus = 'REPORTED';
    patch.sourceName = c.sourceName || 'Listing page (pasted)';
    if (!c.sourceUrlOrReference && sourceUrl) patch.sourceUrlOrReference = sourceUrl;
    patch.observedAt = new Date().toISOString();
    patch.enteredBy = c.enteredBy || operatorId;
  }
  return { patch, filled, skipped };
}
