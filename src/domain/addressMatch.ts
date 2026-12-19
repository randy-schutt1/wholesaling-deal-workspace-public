// "Is this probably the same house?" — the loose address comparison behind D-156.
//
// The duplicate key (`normalize.normalizedAddressKey`) is deliberately strict: street + ZIP +
// unit, spelled the same way after abbreviation. It is what the importer merges on without
// asking, so it must never merge two different houses. It is also stored on ~every property,
// so changing what it produces would silently un-match records written under the old rule.
//
// That strictness has a cost the owner hit (2026-10-04): a lead imported from LeadZolo as
// "123 NW 5th Ave" with no ZIP, then opened on Zillow as "123 Northwest 5th Avenue, 33460",
// matched nothing — and the capture created a second record, one with the Zillow link and one
// without. This module is the second, looser question. It never merges anything on its own:
// a likely match is SHOWN to the operator, who says "attach to this" or "create new".
//
// What it forgives, and what it does not:
//
//   * Spelling: "Avenue"/"Ave"/"Av", "Northwest"/"NW", "Fifth"/"5th", punctuation, case.
//   * A part one side simply left out: no ZIP, no city, no street type, no direction.
//   * NOT a part both sides state differently. "NW 5th Ave" and "SW 5th Ave" are two streets
//     in every Florida grid, as are "5th Ave" and "5th St"; two different house numbers or
//     two different units are two homes. Disagreement is a contradiction; absence is not.

import { normalizeStreet, normalizeUnit, normalizeZip } from './normalize';

const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);

/** Street types after `normalizeStreet`, plus the spellings it does not fold. */
const STREET_TYPES: Record<string, string> = {
  st: 'st', ave: 'ave', av: 'ave', blvd: 'blvd', dr: 'dr', ln: 'ln', rd: 'rd', ct: 'ct',
  cir: 'cir', pl: 'pl', ter: 'ter', terr: 'ter', trl: 'trl', pkwy: 'pkwy', pky: 'pkwy',
  hwy: 'hwy', sq: 'sq', way: 'way', wy: 'way', cv: 'cv', cove: 'cv', xing: 'xing',
  crossing: 'xing', loop: 'loop', run: 'run', path: 'path', pt: 'pt', point: 'pt',
  aly: 'aly', alley: 'aly', row: 'row', walk: 'walk', pass: 'pass', plz: 'plz', plaza: 'plz',
};

const ORDINALS: Record<string, string> = {
  first: '1', second: '2', third: '3', fourth: '4', fifth: '5', sixth: '6', seventh: '7',
  eighth: '8', ninth: '9', tenth: '10', eleventh: '11', twelfth: '12',
};

/** Unit words that may ride along inside a street line: "123 Main St Apt 4". */
const UNIT_WORDS = new Set(['apt', 'unit', 'ste', 'lot', 'bldg', 'fl', 'rm', 'spc', 'space']);

export interface StreetParts {
  /** House number as written, lower-case ("123", "123a"). '' when the line has none. */
  number: string;
  /** Directions found anywhere in the line, sorted ("nw"). '' when none. */
  direction: string;
  /** The street type ("ave"). '' when the line states none. */
  type: string;
  /** Everything else: the street's own name ("5", "lake worth"). */
  name: string;
  /** A unit carried inside the street line, normalized. '' when none. */
  unit: string;
}

/** Split a street line into the parts two sources may spell differently. */
export function streetParts(address1: string): StreetParts {
  // `normalizeStreet` drops '#', so it is read as the unit word it stands for first.
  const words = normalizeStreet(address1.replace(/#/g, ' apt ')).split(' ').filter(Boolean);
  let number = '';
  let unit = '';
  const directions: string[] = [];
  let type = '';
  const name: string[] = [];

  let i = 0;
  if (words[0] && /^\d+[a-z]?$/.test(words[0])) { number = words[0]; i = 1; }
  for (; i < words.length; i++) {
    const w = words[i];
    if (UNIT_WORDS.has(w)) {
      unit = normalizeUnit(words.slice(i + 1).join(''));
      break;
    }
    if (DIRECTIONS.has(w)) { directions.push(w); continue; }
    // Only the LAST type-word is the type: "Park Ave" vs "Avenue Rd" — a type-word earlier in
    // the line is part of the name.
    const t = STREET_TYPES[w];
    if (t && !words.slice(i + 1).some((r) => STREET_TYPES[r] && !UNIT_WORDS.has(r))) { type = t; continue; }
    name.push(ORDINALS[w] ?? w.replace(/^(\d+)(st|nd|rd|th)$/, '$1'));
  }
  return { number, direction: directions.sort().join(' '), type, name: name.join(' '), unit };
}

export interface AddressLike {
  address1: string;
  unit: string;
  city: string;
  zip: string;
}

/** Two values agree, or at least one side is silent. */
function compatible(a: string, b: string): boolean {
  return !a || !b || a === b;
}

/**
 * Could these two addresses be the same house?
 *
 * Requires the same house number and the same street name; tolerates any part one side left
 * blank; refuses any part both sides state differently (direction, street type, unit, ZIP when
 * the cities also differ). ZIPs that differ inside the same city pass — a mistyped ZIP is the
 * most common way two copies of one lead stop matching — and the operator is shown both.
 */
export function likelySameAddress(a: AddressLike, b: AddressLike): boolean {
  const pa = streetParts(a.address1);
  const pb = streetParts(b.address1);
  if (!pa.number || pa.number !== pb.number) return false;
  if (!pa.name || pa.name !== pb.name) return false;
  if (!compatible(pa.direction, pb.direction)) return false;
  if (!compatible(pa.type, pb.type)) return false;
  const unitA = normalizeUnit(a.unit) || pa.unit;
  const unitB = normalizeUnit(b.unit) || pb.unit;
  if (!compatible(unitA, unitB)) return false;

  const zipA = normalizeZip(a.zip);
  const zipB = normalizeZip(b.zip);
  if (zipA && zipB && zipA !== zipB) {
    const cityA = a.city.trim().toLowerCase();
    const cityB = b.city.trim().toLowerCase();
    return !!cityA && cityA === cityB;
  }
  if (!zipA || !zipB) {
    // With a ZIP missing, the city is all that keeps "123 Main St" from matching every Main
    // Street in the state — so two stated cities must agree.
    return compatible(a.city.trim().toLowerCase(), b.city.trim().toLowerCase());
  }
  return true;
}

/**
 * Does a free-text search match this address? Every word typed must appear somewhere in the
 * normalized street, city or ZIP — so "123 nw 5" finds "123 Northwest 5th Avenue".
 */
export function addressMatchesQuery(a: AddressLike, query: string): boolean {
  const words = normalizeStreet(query).split(' ').filter(Boolean)
    .map((w) => ORDINALS[w] ?? w.replace(/^(\d+)(st|nd|rd|th)$/, '$1'));
  if (words.length === 0) return false;
  const p = streetParts(a.address1);
  const hay = [
    p.number, p.direction, p.name, p.type, p.unit, normalizeUnit(a.unit),
    a.city.toLowerCase(), normalizeZip(a.zip),
  ].join(' ').split(' ').filter(Boolean);
  return words.every((w) => hay.some((h) => h.startsWith(w)));
}
