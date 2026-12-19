// CSV/XLSX import pipeline — spec §6.4, §7.1, FR-002/003, NFR-008.
// Original source files are never modified; of the unmapped columns, only evidence a reader uses
// is preserved in rawSourceData (D-131); nothing is written until the operator confirms.

import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type {
  Contact, ContactRole, DuplicateDecision, ImportBatch, LeadChannel, MailingAddress, Property,
  ListingKind,
  PropertyType,
} from '../domain/types';
import { newContact, newProperty, sourced, splitFullName, audit, touch } from '../domain/factories';
import {
  blankSentinel, normalizeApn, normalizedAddressKey, parseDateLoose, parseNumberLoose,
  normalizePhone,
} from '../domain/normalize';
import { channelKey } from '../domain/propertyList';
import { isEvidenceColumn } from '../domain/importEvidence';
import { readForeclosureTimeline } from '../domain/foreclosureTimeline';
import { readLeadVerdict } from '../domain/leadVerdict';
import { hasSameSource, leadSourcesFor, recordLeadSource } from './leadSourceService';
import { parseCurrencyToCents } from '../domain/money';
import { repos } from '../storage/repositories/repos';
import { appendTimelineEvent } from './timelineService';
import { linkContact } from './propertyService';
import { uuid } from '../utils/util';
import { toSafeExternalUrl } from '../utils/url';

export interface ImportField {
  key: string;
  label: string;
  required: boolean;
  group: 'Property' | 'Owner / Seller' | 'Agent' | 'Lead source' | 'Other';
}

/**
 * The fields a source column can be mapped onto.
 *
 * Grouped by which ENTITY the value belongs to, because the split is the whole point: square
 * footage is a fact about the house and stays true whoever supplied the list, while
 * "Code Violation List — August 2026" is a fact about the acquisition and belongs to the
 * source record. An unmapped column is kept verbatim only when it is evidence a reader uses
 * (`domain/importEvidence`, D-131); the rest of the file is not imported.
 *
 * `required` here means "structurally required for the file to be importable at all". Only
 * the street address qualifies on its own; the identifier requirement (ZIP **or** parcel
 * number) is a rule across two fields and is checked by `validateMapping`.
 */
export const IMPORT_FIELDS: ImportField[] = [
  { key: 'address1', label: 'Street address', required: true, group: 'Property' },
  { key: 'unit', label: 'Unit / Apt', required: false, group: 'Property' },
  { key: 'city', label: 'City', required: false, group: 'Property' },
  { key: 'state', label: 'State', required: false, group: 'Property' },
  { key: 'zip', label: 'ZIP', required: false, group: 'Property' },
  { key: 'county', label: 'County', required: false, group: 'Property' },
  { key: 'apn', label: 'APN / Parcel ID', required: false, group: 'Property' },
  { key: 'propertyType', label: 'Property type', required: false, group: 'Property' },
  { key: 'listingKind', label: 'Sale or rent', required: false, group: 'Property' },
  { key: 'askingPrice', label: 'Asking price', required: false, group: 'Property' },
  { key: 'beds', label: 'Beds', required: false, group: 'Property' },
  { key: 'baths', label: 'Baths', required: false, group: 'Property' },
  { key: 'sqft', label: 'Square footage', required: false, group: 'Property' },
  { key: 'lotSize', label: 'Lot size', required: false, group: 'Property' },
  { key: 'yearBuilt', label: 'Year built', required: false, group: 'Property' },
  { key: 'listingUrl', label: 'Listing URL', required: false, group: 'Property' },
  { key: 'ownerName', label: 'Owner/Seller name', required: false, group: 'Owner / Seller' },
  { key: 'ownerPhone', label: 'Owner/Seller phone', required: false, group: 'Owner / Seller' },
  { key: 'ownerPhoneType', label: 'Owner/Seller phone type (mobile / landline)', required: false, group: 'Owner / Seller' },
  { key: 'ownerPhone2', label: 'Owner/Seller phone 2', required: false, group: 'Owner / Seller' },
  { key: 'ownerPhone2Type', label: 'Owner/Seller phone 2 type', required: false, group: 'Owner / Seller' },
  { key: 'ownerPhone3', label: 'Owner/Seller phone 3', required: false, group: 'Owner / Seller' },
  { key: 'ownerPhone3Type', label: 'Owner/Seller phone 3 type', required: false, group: 'Owner / Seller' },
  { key: 'ownerEmail', label: 'Owner/Seller email', required: false, group: 'Owner / Seller' },
  { key: 'ownershipType', label: 'Ownership type (LLC / Trust / Estate)', required: false, group: 'Owner / Seller' },
  { key: 'ownerMailingAddress', label: 'Owner mailing address', required: false, group: 'Owner / Seller' },
  { key: 'ownerMailingCity', label: 'Owner mailing city', required: false, group: 'Owner / Seller' },
  { key: 'ownerMailingState', label: 'Owner mailing state', required: false, group: 'Owner / Seller' },
  { key: 'ownerMailingZip', label: 'Owner mailing ZIP', required: false, group: 'Owner / Seller' },
  { key: 'agentName', label: 'Agent name', required: false, group: 'Agent' },
  { key: 'agentPhone', label: 'Agent phone', required: false, group: 'Agent' },
  { key: 'agentEmail', label: 'Agent email', required: false, group: 'Agent' },
  { key: 'channel', label: 'Channel (On/Off-Market)', required: false, group: 'Lead source' },
  { key: 'source', label: 'Lead source', required: false, group: 'Lead source' },
  { key: 'campaign', label: 'Campaign', required: false, group: 'Lead source' },
  { key: 'sourceDate', label: 'Source date (when the list observed it)', required: false, group: 'Lead source' },
  { key: 'sourceRecordId', label: "Source's own record ID", required: false, group: 'Lead source' },
  { key: 'sourceTier', label: "Source's own tier / priority", required: false, group: 'Lead source' },
  { key: 'sourceScore', label: "Source's own score", required: false, group: 'Lead source' },
  { key: 'sourceUrl', label: 'Source URL / citation', required: false, group: 'Lead source' },
  { key: 'market', label: 'Market', required: false, group: 'Other' },
  { key: 'notes', label: 'Notes', required: false, group: 'Other' },
];

/**
 * Values the operator sets ONCE for the whole file, on the import screen.
 *
 * Most real lead lists carry no channel column and no campaign column — a county
 * code-violation export knows nothing about how you intend to work it. Asking for these once
 * per file is what makes a list importable without custom development, and what makes
 * provenance answerable afterwards. A row that maps its own value overrides the default.
 */
export interface ImportSourceDefaults {
  channel: LeadChannel;
  leadSource: string;
  campaign: string;
  listName: string;
  /** Date the list itself was produced, used when a row carries no date of its own. */
  sourceDate: string;
  sourceUrlOrReference: string;
  market: string;
  /**
   * Property values that hold for every row because of what the list IS, applied only where
   * the file has no column of its own. A county code-violation export names no state and no
   * county — every row is in that county by construction — and asking the operator to assert
   * it once is honest, where inferring it from the data would be a guess.
   */
  defaultState: string;
  defaultCounty: string;
  /**
   * Property type for every row, applied only where the file has no type column.
   *
   * Same rule as `defaultState`: a value that holds for the whole file because of what the
   * list IS. A vacant-land list names no property type on any row — every parcel on it is
   * land by construction — and the type is not cosmetic here, because LAND is what blocks a
   * parcel from the house analysis and comp flow. Left blank, 500 vacant lots would arrive
   * as OTHER and be offered an ARV.
   */
  defaultPropertyType: PropertyType | '';
  /**
   * How the list writes personal names. County property-appraiser rolls and most
   * public-records exports write `SMITH JOHN A`, not `John A Smith` — importing those as
   * first/last would put every seller on the call list under their own first name.
   */
  ownerNameOrder: 'FIRST_LAST' | 'LAST_FIRST';
}

export function blankImportDefaults(): ImportSourceDefaults {
  return {
    channel: 'UNKNOWN', leadSource: '', campaign: '', listName: '', sourceDate: '',
    sourceUrlOrReference: '', market: '', defaultState: '', defaultCounty: '',
    defaultPropertyType: '',
    ownerNameOrder: 'FIRST_LAST',
  };
}

export interface MappingProblem { level: 'ERROR' | 'WARNING'; message: string }

/**
 * Check a mapping before any row is read.
 *
 * The identifier rule is the important one. Duplicate detection needs at least one stable
 * handle on a property, and the two candidates are not equivalent: a parcel number is exact,
 * while street+ZIP is a normalisation that degrades when the ZIP is absent. Requiring "ZIP or
 * parcel number" rather than "ZIP" is what lets a public-records list with an incomplete ZIP
 * column import at full strength instead of failing a third of its rows.
 */
export function validateMapping(
  mapping: Record<string, string>, defaults: ImportSourceDefaults,
): MappingProblem[] {
  const mapped = new Set(Object.values(mapping).filter(Boolean));
  const problems: MappingProblem[] = [];
  if (!mapped.has('address1')) {
    problems.push({ level: 'ERROR', message: 'Map a Street address column — every property needs one.' });
  }
  if (!mapped.has('zip') && !mapped.has('apn')) {
    problems.push({
      level: 'ERROR',
      message: 'Map a ZIP or an APN / Parcel ID column. Duplicate detection needs at least one stable identifier per property.',
    });
  }
  if (!defaults.leadSource.trim() && !mapped.has('source')) {
    problems.push({
      level: 'ERROR',
      message: 'Set a Lead source for this file (or map a column to it) so these leads can be attributed later.',
    });
  }
  if (defaults.channel === 'UNKNOWN' && !mapped.has('channel')) {
    problems.push({
      level: 'WARNING',
      message: 'Channel is Unknown for this file. You can import and set it later, but On/Off-Market reporting will not include these leads.',
    });
  }
  if (!mapped.has('ownerName') && !mapped.has('agentName')) {
    problems.push({
      level: 'WARNING',
      message: 'No owner or agent name column is mapped — these records will import with no one to contact.',
    });
  }
  if (!defaults.campaign.trim() && !mapped.has('campaign')) {
    problems.push({
      level: 'WARNING',
      message: 'No campaign set. Naming the campaign is what lets you compare which lists produce deals.',
    });
  }
  return problems;
}

export interface ParsedSheet {
  headers: string[];
  rows: Record<string, string>[];
}

export async function parseCsvFile(file: File): Promise<ParsedSheet> {
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      complete: (res) => {
        resolve({ headers: res.meta.fields ?? [], rows: res.data.map(normalizeRow) });
      },
      error: (err) => reject(err),
    });
  });
}

export function listXlsxSheets(buffer: ArrayBuffer): string[] {
  const wb = XLSX.read(buffer, { type: 'array' });
  return wb.SheetNames;
}

export function parseXlsxSheet(buffer: ArrayBuffer, sheetName: string): ParsedSheet {
  const wb = XLSX.read(buffer, { type: 'array' });
  const ws = wb.Sheets[sheetName];
  if (!ws) return { headers: [], rows: [] };
  const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  const rows = json.map((r) => normalizeRow(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '')]))));
  const headers = json.length > 0 ? Object.keys(json[0]) : [];
  return { headers, rows };
}

function normalizeRow(row: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) out[k.trim()] = typeof v === 'string' ? v.trim() : String(v ?? '');
  return out;
}

/**
 * Guess a mapping from source headers to supported field keys.
 *
 * Ordered most-specific-first, and each target claimed at most once, so that a file carrying
 * both `Owner Mailing ZIP` and `ZIP` does not hand the mailing ZIP to the property. The
 * mailing patterns therefore have to be tried BEFORE the bare `zip`/`city`/`state` ones —
 * on a public-records list the owner columns frequently come first in the file, and matching
 * `zip` against `Mailing ZIP` would silently file an out-of-state owner's ZIP as the
 * property's own. The operator can override every guess on the mapping screen.
 */
export function suggestMapping(headers: string[]): Record<string, string> {
  const patterns: [RegExp, string][] = [
    // Owner mailing block — matched first, see note above.
    [/^(owner\s*)?mail(ing)?\s*(address|street)/i, 'ownerMailingAddress'],
    [/(owner\s*)?mail(ing)?\s*city/i, 'ownerMailingCity'],
    [/(owner\s*)?mail(ing)?\s*state/i, 'ownerMailingState'],
    [/(owner\s*)?mail(ing)?\s*(zip|postal)/i, 'ownerMailingZip'],
    [/ownership\s*type|owner\s*type|vesting/i, 'ownershipType'],
    // Property address block.
    [/^(street|property|situs|site)?\s*_?address(\s*1|line\s*1)?$|^address$/i, 'address1'],
    [/^(unit|apt|apartment|suite)/i, 'unit'],
    [/^(property\s*|situs\s*)?city$/i, 'city'],
    [/^(property\s*|situs\s*)?(state|st)$/i, 'state'],
    [/^(property\s*|situs\s*)?(zip|postal)/i, 'zip'],
    [/county/i, 'county'],
    [/apn|parcel|\bpcn\b|folio|tax\s*id/i, 'apn'],
    [/property\s*type|land\s*use|use\s*code/i, 'propertyType'],
    [/listing\s*(type|kind|purpose)|sale\s*or\s*rent|rent\s*or\s*sale|transaction\s*type/i, 'listingKind'],
    [/ask|list\s*price|^price$/i, 'askingPrice'],
    [/^beds?(rooms)?$|bedrooms/i, 'beds'], [/^baths?(rooms)?$|bathrooms/i, 'baths'],
    [/sq\.?\s*ft|square\s*f(ee|oo)?t|sqft/i, 'sqft'],
    [/lot\s*(size|acre|sq)/i, 'lotSize'],
    [/year\s*built|yr\s*built/i, 'yearBuilt'],
    [/agent.*(name)|^agent$/i, 'agentName'], [/agent.*phone/i, 'agentPhone'], [/agent.*e-?mail/i, 'agentEmail'],
    [/(owner|seller).*name|^owner$|^seller$/i, 'ownerName'],
    [/(owner|seller).*phone/i, 'ownerPhone'], [/(owner|seller).*e-?mail/i, 'ownerEmail'],
    // Lead source block.
    [/^channel$|on.?market|off.?market/i, 'channel'],
    [/lead\s*source|^source$/i, 'source'],
    [/campaign|list\s*name/i, 'campaign'],
    [/(source|list|verified|pulled|captured)\s*date|date\s*(verified|pulled|captured)/i, 'sourceDate'],
    [/lead\s*id|record\s*id|^id$/i, 'sourceRecordId'],
    [/tier|priority/i, 'sourceTier'],
    [/score/i, 'sourceScore'],
    [/listing\s*url|^url$|^link$/i, 'listingUrl'],
    [/source\s*(url|link|citation)|public\s*source/i, 'sourceUrl'],
    [/market/i, 'market'],
    [/note|comment|remark/i, 'notes'],
  ];
  const mapping: Record<string, string> = {};
  const used = new Set<string>();
  for (const h of headers) {
    for (const [re, key] of patterns) {
      if (re.test(h) && !used.has(key)) {
        mapping[h] = key;
        used.add(key);
        break;
      }
    }
  }
  return mapping;
}

/** Source property-type wording → the workspace's vocabulary. '' when nothing matches. */
export function mapPropertyType(raw: string): PropertyType | '' {
  const v = raw.trim().toUpperCase();
  if (!v) return '';
  if (/\bLAND\b|VACANT|ACREAGE/.test(v)) return 'LAND';
  if (/CONDO/.test(v)) return 'CONDO';
  if (/TOWNH(OUSE|OME)|^TH$/.test(v)) return 'TOWNHOUSE';
  if (/MOBILE|MANUFACTURED/.test(v)) return 'MOBILE_HOME';
  if (/DUPLEX|TRIPLEX|QUAD|MULTI[\s-]*FAMILY|MULTIFAMILY|\b[2-4]\s*UNIT/.test(v)) return 'MULTI_FAMILY';
  if (/SINGLE[\s-]*FAMILY|\bSFR\b|\bSFH\b|RESIDENCE/.test(v)) return 'SINGLE_FAMILY';
  return '';
}

/**
 * What a listing column is actually saying (D-087).
 *
 * Unrecognised input returns '' and the row is imported as UNKNOWN rather than guessed into
 * FOR_SALE — the same rule the field itself follows. A rental miscoded as a sale puts a
 * landlord in front of a seller script, which is the failure this field exists to prevent, and
 * a bulk import is where it would happen a thousand rows at a time.
 */
export function mapListingKind(raw: string): ListingKind | '' {
  const v = raw.trim().toUpperCase();
  if (!v) return '';
  // Rent is checked first: "For Rent or Sale" is a rental being advertised both ways, and the
  // call that matters is still the landlord one.
  if (/\bRENT|\bLEASE|\bLET\b|TENANT|\bFR\b/.test(v)) return 'FOR_RENT';
  if (/\bSALE\b|SELLING|\bRESALE\b|\bFS\b|\bFSBO\b|\bMLS\b/.test(v)) return 'FOR_SALE';
  if (/UNKNOWN|^N\/?A$|^-$/.test(v)) return 'UNKNOWN';
  return '';
}

export interface PreparedRow {
  rowIndex: number;
  raw: Record<string, string>;
  /** Mapped values with placeholder text ("Unknown", "N/A") collapsed to blank. */
  mapped: Record<string, string>;
  unmapped: Record<string, string>;
  /** Blocking problems. A row with any error is reported and not written. */
  errors: string[];
  /** Non-blocking problems worth seeing before committing. */
  warnings: string[];
  normalizedKey: string;
  apnKey: string;
  duplicateOfExistingId: string;
  duplicateOfRowIndex: number | null;
  /** Which identifier matched, so the operator can weigh the match. '' when not a duplicate. */
  duplicateMatchedOn: 'APN' | 'ADDRESS' | '';
  /**
   * The row fails the owner's lead rules (D-135): the list itself rejects it, the title moved,
   * the auction passed or is inside the runway, or estimated equity is under the bar. A NEW
   * property is not created from it unless the operator asks; an existing property it matches is
   * still enriched, because a refreshed list saying "sold" or "postponed" must reach that record.
   */
  ruleExclusion?: { reason: string; deadReason: string };
}

/** The existing-record indexes duplicate detection is run against. */
export interface ExistingIndex {
  byAddressKey: Map<string, string>;
  byApnKey: Map<string, string>;
  /**
   * Parcel number per existing property, so an ADDRESS match can be checked against the
   * identifier that outranks it. Without this the index can say "something lives at this
   * address" but not "and it is a different parcel from the one you are importing".
   */
  apnById: Map<string, string>;
}

export function buildExistingIndex(properties: readonly Property[]): ExistingIndex {
  const byAddressKey = new Map<string, string>();
  const byApnKey = new Map<string, string>();
  const apnById = new Map<string, string>();
  for (const p of properties) {
    if (p.archived) continue;
    if (p.normalizedAddressKey && !byAddressKey.has(p.normalizedAddressKey)) {
      byAddressKey.set(p.normalizedAddressKey, p.id);
    }
    const apn = normalizeApn(p.apn);
    if (apn) {
      apnById.set(p.id, apn);
      if (!byApnKey.has(apn)) byApnKey.set(apn, p.id);
    }
  }
  return { byAddressKey, byApnKey, apnById };
}

/**
 * Read every row against the mapping, validate it, and decide whether it is a duplicate.
 *
 * Duplicate detection tries the PARCEL NUMBER first and the normalised address second, in
 * that order deliberately: a parcel number identifies a property exactly, whereas street+ZIP
 * is a normalisation that silently weakens when the ZIP is missing — and on a public-records
 * list a missing ZIP is common, not exceptional. Matching on the address first would let two
 * different houses on the same street name in two ZIPs collide once the ZIP is blank.
 */
export function prepareRows(
  rows: Record<string, string>[],
  mapping: Record<string, string>,
  existing: ExistingIndex,
  defaults: ImportSourceDefaults = blankImportDefaults(),
  /** `today` (YYYY-MM-DD) decides the auction runway; absent reads as the local date. */
  options: { today?: string } = {},
): PreparedRow[] {
  const today = options.today ?? new Date().toLocaleDateString('en-CA');
  const seenAddressKeys = new Map<string, number>();
  const seenApnKeys = new Map<string, number>();
  /** Parcel number per row already read, for the same check against rows within this file. */
  const apnByRowIndex = new Map<number, string>();
  const hasApnColumn = Object.values(mapping).includes('apn');
  return rows.map((raw, rowIndex) => {
    const mapped: Record<string, string> = {};
    const unmapped: Record<string, string> = {};
    for (const [col, value] of Object.entries(raw)) {
      const field = mapping[col];
      if (field) {
        // Placeholder text is collapsed here and here only: `raw` keeps the cell verbatim,
        // so "Unknown - source not accessible" survives into the source record intact.
        const clean = blankSentinel(value);
        if (!mapped[field]) mapped[field] = clean;
        // A column can be a key field AND evidence — `case_number` is the source's record ID and
        // what the foreclosure clock and the Pre-Foreclosure card read (D-132). Mapping it must
        // not hide it from its readers, so evidence is also kept verbatim on the source.
        if (value.trim() !== '' && isEvidenceColumn(col)) unmapped[col] = value;
      } else if (value.trim() !== '' && isEvidenceColumn(col)) {
        // Key information only (D-131): an unmapped column is kept when a reader uses it as
        // evidence — a distress indicator, a case status, an auction date — and not otherwise.
        unmapped[col] = value;
      }
    }

    // A house does not have zero bedrooms, zero bathrooms, zero square feet or a build year
    // of zero. Public-records exports write an unrecorded measurement as 0 far more often
    // than a real zero occurs, and storing it would state as fact something the source never
    // established. The value is not discarded: the original cell is moved to the preserved
    // source data under its own column name, so the record still shows what the list said.
    for (const field of ['beds', 'baths', 'sqft', 'yearBuilt', 'lotSize'] as const) {
      const value = mapped[field];
      if (value && parseNumberLoose(value) === 0) {
        const column = Object.keys(mapping).find((c) => mapping[c] === field);
        if (column && raw[column] !== undefined) unmapped[column] = raw[column];
        mapped[field] = '';
      }
    }

    const errors: string[] = [];
    const warnings: string[] = [];
    const address1 = mapped.address1 ?? '';
    const zip = mapped.zip ?? '';
    const apnKey = normalizeApn(mapped.apn ?? '');

    if (!address1.trim()) errors.push('Missing street address.');
    if (!zip.trim() && !apnKey) {
      errors.push('Missing both ZIP and parcel number — no way to identify this property.');
    }
    if (mapped.askingPrice && parseCurrencyToCents(mapped.askingPrice) === null) {
      errors.push(`Unparseable asking price "${mapped.askingPrice}".`);
    }
    if (mapped.sqft && parseNumberLoose(mapped.sqft) === null) {
      errors.push(`Unparseable square footage "${mapped.sqft}".`);
    }

    if (!zip.trim() && apnKey) {
      warnings.push('No ZIP — matched on parcel number instead. Address-based duplicate detection is weaker for this row.');
    }
    if (mapped.listingKind && !mapListingKind(mapped.listingKind)) {
      warnings.push(`Sale-or-rent value "${mapped.listingKind}" not recognised — importing as Unknown.`);
    }
    if (mapped.propertyType && !mapPropertyType(mapped.propertyType)) {
      warnings.push(`Property type "${mapped.propertyType}" not recognised — importing as Other.`);
    }
    const effectiveChannel = channelKey(mapped.channel ?? '') || defaults.channel;
    if (effectiveChannel === 'UNKNOWN') warnings.push('No channel — will import as Unknown.');
    if (!(mapped.source || defaults.leadSource).trim()) warnings.push('No lead source for this row.');
    if (!(mapped.ownerName ?? '').trim() && !(mapped.agentName ?? '').trim()) {
      warnings.push('No owner or agent name — nobody to contact on this record.');
    }

    const normalizedKey = errors.length === 0
      ? normalizedAddressKey(address1, zip, mapped.unit ?? '')
      : '';

    let duplicateOfExistingId = '';
    let duplicateOfRowIndex: number | null = null;
    let duplicateMatchedOn: 'APN' | 'ADDRESS' | '' = '';

    if (errors.length === 0) {
      if (apnKey) {
        duplicateOfExistingId = existing.byApnKey.get(apnKey) ?? '';
        if (duplicateOfExistingId) duplicateMatchedOn = 'APN';
        if (seenApnKeys.has(apnKey)) {
          duplicateOfRowIndex = seenApnKeys.get(apnKey)!;
          duplicateMatchedOn = 'APN';
        } else seenApnKeys.set(apnKey, rowIndex);
      }
      // Only fall back to the address when the parcel number found nothing. A file with a
      // parcel column that disagrees with the address is trusted on the parcel.
      if (!duplicateOfExistingId && duplicateOfRowIndex === null && normalizedKey) {
        // An address key whose ZIP is blank is too weak to merge two records on when the
        // file also carries parcel numbers: the parcel column already said they differ.
        const zipIsBlank = normalizedKey.split('|')[1] === '';
        if (!(zipIsBlank && hasApnColumn)) {
          const candidateId = existing.byAddressKey.get(normalizedKey) ?? '';
          const candidateRow = seenAddressKeys.get(normalizedKey) ?? null;
          // The parcel number of whatever this address matched. Reaching this line at all
          // means the parcel lookup above found nothing, so a parcel number here is a
          // DIFFERENT parcel — not a missing one.
          const candidateApn = candidateId
            ? existing.apnById.get(candidateId) ?? ''
            : candidateRow !== null ? apnByRowIndex.get(candidateRow) ?? '' : '';

          // Two parcel numbers that disagree are two properties, whatever the address line
          // says. This is what vacant land needs: 338 of 500 rows on the owner's land list
          // carry a street with no house number ("NW 23 LN"), and 31 address+ZIP keys cover
          // several genuinely distinct parcels. Merging those would silently destroy one
          // lot per collision — and the county already told us they are not the same.
          const parcelsDisagree = !!apnKey && !!candidateApn && apnKey !== candidateApn;

          if (!parcelsDisagree) {
            duplicateOfExistingId = candidateId;
            if (duplicateOfExistingId) duplicateMatchedOn = 'ADDRESS';
            if (candidateRow !== null) {
              duplicateOfRowIndex = candidateRow;
              duplicateMatchedOn = 'ADDRESS';
            }
            // Matched on the address while carrying a parcel number the other record has no
            // value for. It is probably the same property and it is not certain, so the row
            // says so rather than merging quietly (the operator decides per duplicate).
            if (apnKey && !candidateApn && duplicateMatchedOn === 'ADDRESS') {
              warnings.push(
                'Matched on address only — this row has a parcel number and the existing '
                + 'record does not, so the match could not be confirmed against it.',
              );
            }
          }
        }
      }
      if (apnKey) apnByRowIndex.set(rowIndex, apnKey);
      if (normalizedKey && !seenAddressKeys.has(normalizedKey)) {
        seenAddressKeys.set(normalizedKey, rowIndex);
      }
    }

    const prepared: PreparedRow = {
      rowIndex, raw, mapped, unmapped, errors, warnings, normalizedKey, apnKey,
      duplicateOfExistingId, duplicateOfRowIndex, duplicateMatchedOn,
    };
    const exclusion = ruleExclusionFor(prepared, defaults, today);
    return exclusion ? { ...prepared, ruleExclusion: exclusion } : prepared;
  });
}

/** The lead-source values in force for a row: its own where mapped, the file's otherwise. */
/**
 * The same verdict a lead gets once it is in the workspace (D-134/D-135), read from the row before
 * it is written. Reads the WHOLE row, not only the kept evidence, so a list's own verdict column
 * counts even when it is not imported.
 */
export function ruleExclusionFor(row: PreparedRow, defaults: ImportSourceDefaults, today: string) {
  const src = resolveRowSource(row, defaults);
  const source = { leadSource: src.leadSource, sourceTier: src.sourceTier, sourceDate: src.sourceDate,
    importedAt: `${today}T00:00:00Z`, rawSourceData: row.raw, id: `row-${row.rowIndex}` };
  const timeline = readForeclosureTimeline({ sources: [source], signals: [], today });
  const verdict = readLeadVerdict({ stage: 'RESEARCH', sources: [source], timeline });
  return verdict.state === 'NOT_A_LEAD' ? { reason: verdict.reason, deadReason: verdict.suggestedDeadReason } : undefined;
}

export function resolveRowSource(row: PreparedRow, defaults: ImportSourceDefaults) {
  const m = row.mapped;
  return {
    channel: channelKey(m.channel ?? '') || defaults.channel,
    leadSource: (m.source || defaults.leadSource).trim(),
    campaign: (m.campaign || defaults.campaign).trim(),
    sourceDate: parseDateLoose(m.sourceDate || defaults.sourceDate),
    sourceRecordId: (m.sourceRecordId ?? '').trim(),
    sourceTier: (m.sourceTier ?? '').trim(),
    sourceScore: (m.sourceScore ?? '').trim(),
    sourceUrlOrReference: (m.sourceUrl || defaults.sourceUrlOrReference || '').trim(),
  };
}

/**
 * Split an owner name into first and last, honouring the list's convention.
 *
 * Only the FIRST owner is parsed for the name fields: `ROBINSON ENID V & ROBINSON NEVILLE` (or
 * `ROBINSON ENID V; ROBINSON NEVILLE`) is
 * two people, and the record's job is to name the person the operator dials. The complete
 * string is kept on the contact's notes, so the co-owner is never lost — a second contact for
 * them is a deliberate act, not something an import should invent.
 */
export function splitOwnerName(
  raw: string, order: 'FIRST_LAST' | 'LAST_FIRST',
): { firstName: string; lastName: string } {
  // `;` too: the Polk roll joins co-owners with a semicolon — `ARMENDARIZ CHRISTIAN D;
  // VALLECILLO MARGIE` — and without it 61 of its 183 sellers were greeted by a first name of
  // "CHRISTIAN D; VALLECILLO MARGIE".
  const primary = raw.split(/\s*[&;]\s*|\s+AND\s+/i)[0].trim();
  if (order === 'FIRST_LAST') return splitFullName(primary);
  const parts = primary.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: '', lastName: parts[0] ?? '' };
  return { lastName: parts[0], firstName: parts.slice(1).join(' ') };
}

function mailingAddressFrom(m: Record<string, string>): MailingAddress | undefined {
  const address1 = (m.ownerMailingAddress ?? '').trim();
  const city = (m.ownerMailingCity ?? '').trim();
  const state = (m.ownerMailingState ?? '').trim();
  const zip = (m.ownerMailingZip ?? '').trim();
  if (!address1 && !city && !state && !zip) return undefined;
  return { address1, city, state, zip };
}

function rowToProperty(
  row: PreparedRow, operatorId: string, batchId: string, defaults: ImportSourceDefaults,
): Property {
  const m = row.mapped;
  const src = resolveRowSource(row, defaults);
  const importProv = {
    evidenceStatus: 'REPORTED' as const,
    sourceName: src.leadSource || 'Imported list',
    sourceUrlOrReference: m.listingUrl || src.sourceUrlOrReference || '',
    observedAt: src.sourceDate,
    enteredBy: operatorId,
    notes: 'Imported from spreadsheet; not independently verified.',
  };
  // The row's own value wins; the file-level default only fills a gap it left.
  const propertyType = mapPropertyType(m.propertyType ?? '') || defaults.defaultPropertyType;
  const property = newProperty(operatorId, {
    address1: m.address1 ?? '', unit: m.unit ?? '', city: m.city ?? '',
    state: (m.state || defaults.defaultState) ?? '',
    zip: (m.zip ?? '').trim(),
    county: (m.county || defaults.defaultCounty) ?? '',
    apn: (m.apn ?? '').trim(),
    listingUrl: toSafeExternalUrl(m.listingUrl) ?? '',
    market: (m.market || defaults.market) ?? '',
    campaign: src.campaign,
    source: src.leadSource,
    // The projection is written properly by `syncLeadSourceProjection` once the source
    // record exists; seeding it here keeps a record coherent even if that never runs.
    channel: src.channel,
    latestLeadSource: src.leadSource,
    latestChannel: src.channel,
    originalSourceAt: src.sourceDate,
    latestSourceAt: src.sourceDate,
    leadSourceCount: 1,
    notes: m.notes ?? '',
    // Unmapped columns stay on the SOURCE record, not the property: two lists using the same
    // column name for different things would otherwise overwrite each other here.
    rawSourceData: null,
    importBatchId: batchId,
  });
  if (propertyType) property.propertyType = propertyType;
  else if ((m.propertyType ?? '').trim()) property.propertyType = 'OTHER';
  // An unreadable value stays UNKNOWN. The warning below tells the operator it was not read.
  const listingKind = mapListingKind(m.listingKind ?? '');
  if (listingKind) property.listingKind = listingKind;
  if (m.askingPrice) {
    const cents = parseCurrencyToCents(m.askingPrice);
    if (cents !== null) property.askingPriceCents = sourced(cents, importProv, 'USD cents');
  }
  for (const field of ['beds', 'baths', 'sqft', 'yearBuilt', 'lotSize'] as const) {
    const v = m[field] ? parseNumberLoose(m[field]) : null;
    if (v !== null) {
      const unit = field === 'sqft' || field === 'lotSize' ? 'sqft' : undefined;
      (property as unknown as Record<string, unknown>)[field] = sourced(v, importProv, unit);
    }
  }
  return property;
}

export interface ImportCommitResult {
  batch: ImportBatch;
  importedIds: string[];
  enrichedIds: string[];
  /** New rows not created because they fail the lead rules (D-135). Counted in `batch.skippedCount`. */
  ruleExcludedCount: number;
}

/** Loose identity for an imported contact: same person/entity, however the list spelled it. */
function contactIdentity(c: { firstName: string; lastName: string; company: string }): string {
  return `${c.company || `${c.firstName} ${c.lastName}`}`.trim().toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

/**
 * Attach one imported contact to a property without duplicating someone already linked.
 *
 * Re-importing a list, or a second list naming the same owner, must not leave two copies of
 * that person on the property — the operator would then see two "sellers" and have no way to
 * tell which is current. When the property already carries this person in this role, the
 * existing record is FILLED IN (a mailing address, a phone, an ownership type it lacked)
 * rather than replaced: what is already there was possibly verified by hand.
 */
async function attachContact(input: {
  propertyId: string; candidate: Contact; role: ContactRole; isPrimary: boolean; operatorId: string;
}): Promise<void> {
  const { propertyId, candidate, role } = input;
  const roles = (await repos.propertyContactRoles.getAll())
    .filter((r) => r.propertyId === propertyId && r.role === role);
  const linked = await Promise.all(roles.map((r) => repos.contacts.get(r.contactId)));
  const identity = contactIdentity(candidate);
  const existing = linked.find((c): c is Contact => {
    if (!c) return false;
    if (identity && contactIdentity(c) === identity) return true;
    const email = candidate.emails[0]?.email?.toLowerCase();
    if (candidate.phones.some((p) => p.number && c.phones.some((x) => x.number === p.number))) return true;
    if (email && c.emails.some((x) => x.email.toLowerCase() === email)) return true;
    return false;
  });

  if (!existing) {
    await linkContact({ propertyId, contact: candidate, role, isPrimary: input.isPrimary, operatorId: input.operatorId });
    return;
  }

  const filled: Contact = { ...existing };
  if (!filled.mailingAddress?.address1 && candidate.mailingAddress?.address1) filled.mailingAddress = candidate.mailingAddress;
  if (!filled.ownershipType && candidate.ownershipType) filled.ownershipType = candidate.ownershipType;
  if (!filled.company && candidate.company) filled.company = candidate.company;
  if (!filled.notes && candidate.notes) filled.notes = candidate.notes;
  for (const phone of candidate.phones) {
    if (phone.number && !filled.phones.some((x) => x.number === phone.number)) filled.phones = [...filled.phones, phone];
  }
  for (const email of candidate.emails) {
    if (email.email && !filled.emails.some((x) => x.email.toLowerCase() === email.email.toLowerCase())) {
      filled.emails = [...filled.emails, email];
    }
  }
  if (JSON.stringify(filled) !== JSON.stringify(existing)) {
    await repos.contacts.put(touch(filled, input.operatorId));
  }
}

/**
 * Every owner number a row carries, in the order the list ranked them (D-138).
 *
 * A skip-trace return lists up to three numbers per owner, and a list that has already been
 * scrubbed against the do-not-call registry leaves a gap where a flagged number was — so a blank
 * phone 1 beside a filled phone 2 is normal and is not a reason to drop phone 2. The same number
 * twice is one number. The type column, when mapped, becomes the label; absent, it stays 'main'.
 */
function ownerPhonesFrom(m: Record<string, string>): { label: string; number: string }[] {
  const out: { label: string; number: string }[] = [];
  for (const [numberKey, typeKey] of [
    ['ownerPhone', 'ownerPhoneType'], ['ownerPhone2', 'ownerPhone2Type'], ['ownerPhone3', 'ownerPhone3Type'],
  ] as const) {
    const number = normalizePhone(m[numberKey] ?? '');
    if (!number || out.some((p) => p.number === number)) continue;
    const type = (m[typeKey] ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    out.push({ label: type === 'land line' ? 'landline' : type || 'main', number });
  }
  return out;
}

/** Attach the owner and agent contacts a row carries to a property. */
async function linkRowContacts(
  row: PreparedRow, propertyId: string, operatorId: string, filename: string,
  nameOrder: 'FIRST_LAST' | 'LAST_FIRST' = 'FIRST_LAST',
): Promise<void> {
  const m = row.mapped;
  const contactProv = {
    evidenceStatus: 'REPORTED' as const, sourceName: 'Imported list',
    sourceUrlOrReference: filename, observedAt: '', enteredBy: operatorId, notes: '',
  };
  const hasAgent = Boolean(m.agentName || m.agentPhone || m.agentEmail);
  if (hasAgent) {
    const c: Contact = newContact(operatorId, {
      ...splitFullName(m.agentName ?? ''),
      phones: m.agentPhone ? [{ label: 'main', number: normalizePhone(m.agentPhone) }] : [],
      emails: m.agentEmail ? [{ label: 'main', email: m.agentEmail }] : [],
      provenance: contactProv,
    });
    await attachContact({ propertyId, candidate: c, role: 'LISTING_AGENT', isPrimary: true, operatorId });
  }
  const mailingAddress = mailingAddressFrom(m);
  const ownerPhones = ownerPhonesFrom(m);
  const hasOwner = Boolean(m.ownerName || ownerPhones.length || m.ownerEmail || mailingAddress);
  if (hasOwner) {
    // An LLC, trust or estate is not a person: its name is the entity, and splitting it into
    // a first and last name would produce nonsense like "MARTINS FAMILY / TRUST". Those go in
    // `company`, and the human who can actually sign is found later through Sunbiz or the
    // probate file — which is exactly what `ownershipType` flags.
    const rawName = (m.ownerName ?? '').trim();
    const isEntity = /\b(LLC|L\.L\.C|INC|CORP|CO|COMPANY|TRUST|TR|ESTATE|LP|LLP|PARTNERSHIP|FOUNDATION|CHURCH|BANK)\b/i.test(rawName)
      || /entity|corporate|trust|estate/i.test(m.ownershipType ?? '');
    const parsed: { firstName: string; lastName: string; company: string } = isEntity
      ? { firstName: '', lastName: '', company: rawName }
      : { ...splitOwnerName(rawName, nameOrder), company: '' };
    const hasCoOwner = /\s*&\s*|\s+AND\s+/i.test(rawName);
    const c: Contact = newContact(operatorId, {
      ...parsed,
      phones: ownerPhones,
      emails: m.ownerEmail ? [{ label: 'main', email: m.ownerEmail }] : [],
      provenance: contactProv,
      ...(mailingAddress ? { mailingAddress } : {}),
      ...(m.ownershipType ? { ownershipType: m.ownershipType } : {}),
      // Owner of record exactly as the source wrote it, so a co-owner or a reversed-name
      // misread is always recoverable from the record itself.
      notes: hasCoOwner || parsed.firstName || parsed.company ? `Owner of record: ${rawName}` : '',
    });
    await attachContact({ propertyId, candidate: c, role: 'SELLER', isPrimary: !hasAgent, operatorId });
  }
}

/**
 * Fill blanks on an existing property from an incoming row, and report what changed.
 *
 * Strictly additive: a field the existing record already answers is never overwritten, so a
 * square footage the operator verified by phone survives a later list that disagrees. What
 * the new list said is not lost either — it is preserved verbatim on the new source record.
 *
 * Exported because the browser-extension capture (D-111) answers the same question about the
 * same records: a listing re-captured next week must fill blanks and touch nothing else. Two
 * implementations of "user data wins" would be two places for it to stop being true.
 */
export function enrichProperty(existing: Property, incoming: Property): { merged: Property; filled: string[] } {
  const merged = { ...existing };
  const filled: string[] = [];
  for (const field of ['city', 'state', 'county', 'apn', 'unit', 'notes', 'market'] as const) {
    if (!existing[field] && incoming[field]) { merged[field] = incoming[field]; filled.push(field); }
  }
  // ZIP is the one plain field worth filling from a weaker source: an existing record with a
  // blank ZIP has a degraded duplicate key, and any ZIP is better than none.
  if (!existing.zip && incoming.zip) {
    merged.zip = incoming.zip;
    merged.normalizedAddressKey = normalizedAddressKey(merged.address1, merged.zip, merged.unit);
    filled.push('zip');
  }
  if (existing.propertyType === 'OTHER' && incoming.propertyType !== 'OTHER') {
    merged.propertyType = incoming.propertyType;
    filled.push('propertyType');
  }
  if (!existing.listingUrl && incoming.listingUrl) {
    merged.listingUrl = incoming.listingUrl;
    filled.push('listingUrl');
  }
  // Coordinates, as a pair — a latitude without a longitude locates nothing. Filled only when
  // absent, like everything else here, which is how a property that predates the field gains
  // its position the next time a source states one. Without it a captured comparable has
  // nothing to measure its distance FROM (D-115).
  if ((existing.latitude ?? null) === null && (incoming.latitude ?? null) !== null
      && (incoming.longitude ?? null) !== null) {
    merged.latitude = incoming.latitude;
    merged.longitude = incoming.longitude;
    filled.push('coordinates');
  }
  if (existing.askingPriceCents.value === null && incoming.askingPriceCents.value !== null) {
    merged.askingPriceCents = incoming.askingPriceCents;
    filled.push('askingPrice');
  }
  for (const f of ['beds', 'baths', 'sqft', 'yearBuilt', 'lotSize'] as const) {
    if (existing[f].value === null && incoming[f].value !== null) {
      merged[f] = incoming[f];
      filled.push(f);
    }
  }
  return { merged, filled };
}

/**
 * Write confirmed rows.
 *
 * Every property touched — created OR enriched — gets a `PropertyLeadSource` record, which is
 * what makes a second list an ADDITION to a property's history rather than an overwrite of
 * it. Re-importing the same list does not stack duplicate provenance rows.
 */
export async function commitImport(input: {
  filename: string;
  sheetName: string;
  mapping: Record<string, string>;
  prepared: PreparedRow[];
  decisions: DuplicateDecision[];
  defaults: ImportSourceDefaults;
  operatorId: string;
  onProgress?: (done: number, total: number) => void;
  /** Create properties from rows that fail the lead rules anyway (D-135). Off by default. */
  includeRuleExcluded?: boolean;
}): Promise<ImportCommitResult> {
  const batchId = uuid();
  const defaults = input.defaults;
  const listName = defaults.listName.trim() || input.filename;
  const decisionByRow = new Map(input.decisions.map((d) => [d.rowIndex, d]));
  const importedIds: string[] = [];
  const enrichedIds: string[] = [];
  const createdByRow = new Map<number, string>();
  let skipped = 0, merged = 0, errors = 0, ruleExcluded = 0;

  // The batch must exist before any source record points at it: restore validates that
  // reference, and a source row naming a batch that was never written would fail it.
  const batchShell: ImportBatch = {
    id: batchId,
    originalFilename: input.filename,
    sheetName: input.sheetName,
    mapping: input.mapping,
    totalRows: input.prepared.length,
    importedCount: 0, skippedCount: 0, mergedCount: 0, errorCount: 0,
    validationErrors: [], duplicateDecisions: input.decisions,
    importedPropertyIds: [],
    operatorId: input.operatorId,
    ...audit(input.operatorId),
  };
  await repos.importBatches.put(batchShell);

  /** Append this row's provenance to a property, unless that exact source is already on it. */
  const attachSource = async (row: PreparedRow, propertyId: string) => {
    const src = resolveRowSource(row, defaults);
    const already = await leadSourcesFor(propertyId);
    if (hasSameSource(already, { leadSource: src.leadSource, campaign: src.campaign, listName })) return;
    await recordLeadSource({
      propertyId,
      operatorId: input.operatorId,
      channel: src.channel,
      leadSource: src.leadSource || 'Imported',
      sourceDate: src.sourceDate,
      campaign: src.campaign,
      listName,
      originalSourceFile: input.filename,
      sourceRecordId: src.sourceRecordId,
      sourceScore: src.sourceScore,
      sourceTier: src.sourceTier,
      sourceUrlOrReference: src.sourceUrlOrReference,
      evidenceStatus: 'REPORTED',
      importBatchId: batchId,
      // Everything this list carried that has no home elsewhere, kept verbatim and scoped to
      // THIS source — the campaign's own scoring, case numbers and indicators included.
      rawSourceData: Object.keys(row.unmapped).length > 0 ? row.unmapped : null,
      notes: `Row ${row.rowIndex + 1} of "${input.filename}".`,
    });
  };

  const valid = input.prepared.filter((r) => {
    if (r.errors.length > 0) { errors++; return false; }
    return true;
  });

  let done = 0;
  for (const row of valid) {
    const isDuplicate = row.duplicateOfExistingId !== '' || row.duplicateOfRowIndex !== null;
    const decision = decisionByRow.get(row.rowIndex);
    if (isDuplicate && decision?.decision === 'SKIP') {
      skipped++;
    } else if (isDuplicate && decision?.decision !== 'IMPORT_SEPARATE') {
      // Default for a duplicate is to ENRICH the record that already exists: creating a
      // second row for a house already in the workspace is the one outcome that is always
      // wrong, and dropping the row entirely loses the fact that a second list found it.
      const targetId = row.duplicateOfExistingId
        || (row.duplicateOfRowIndex !== null ? createdByRow.get(row.duplicateOfRowIndex) ?? '' : '');
      const existing = targetId ? await repos.properties.get(targetId) : undefined;
      if (existing) {
        const incoming = rowToProperty(row, input.operatorId, batchId, defaults);
        const { merged: mergedRecord, filled } = enrichProperty(existing, incoming);
        await repos.properties.put(mergedRecord);
        await linkRowContacts(row, existing.id, input.operatorId, input.filename, defaults.ownerNameOrder);
        await attachSource(row, existing.id);
        await appendTimelineEvent({
          propertyId: existing.id, operatorId: input.operatorId, eventType: 'PROPERTY_IMPORTED',
          summary: `Enriched from "${input.filename}" row ${row.rowIndex + 1}`
            + ` (matched on ${row.duplicateMatchedOn === 'APN' ? 'parcel number' : 'address'})`
            + (filled.length > 0 ? `; filled ${filled.join(', ')}` : '; no blank fields to fill'),
          linkedEntityType: 'importBatch', linkedEntityId: batchId,
        });
        if (!enrichedIds.includes(existing.id)) enrichedIds.push(existing.id);
        merged++;
      } else skipped++;
    } else if (row.ruleExclusion && !input.includeRuleExcluded) {
      // A new lead the rules say is not worth a call never becomes a property (D-135).
      skipped++;
      ruleExcluded++;
    } else {
      const property = rowToProperty(row, input.operatorId, batchId, defaults);
      await repos.properties.put(property);
      importedIds.push(property.id);
      createdByRow.set(row.rowIndex, property.id);
      await appendTimelineEvent({
        propertyId: property.id, operatorId: input.operatorId, eventType: 'PROPERTY_IMPORTED',
        summary: `Imported from "${input.filename}" row ${row.rowIndex + 1}`
          + (decision?.decision === 'IMPORT_SEPARATE' ? ` (kept separate: ${decision.reason})` : ''),
        linkedEntityType: 'importBatch', linkedEntityId: batchId,
      });
      await linkRowContacts(row, property.id, input.operatorId, input.filename, defaults.ownerNameOrder);
      await attachSource(row, property.id);
    }
    done++;
    if (done % 25 === 0 || done === valid.length) input.onProgress?.(done, valid.length);
    if (done % 100 === 0) await new Promise((r) => setTimeout(r, 0)); // keep UI responsive
  }

  const batch: ImportBatch = {
    ...batchShell,
    importedCount: importedIds.length,
    skippedCount: skipped,
    mergedCount: merged,
    errorCount: errors,
    validationErrors: input.prepared.flatMap((r) => r.errors.map((message) => ({ rowIndex: r.rowIndex, message }))),
    importedPropertyIds: importedIds,
  };
  await repos.importBatches.put(batch);
  return { batch, importedIds, enrichedIds, ruleExcludedCount: ruleExcluded };
}
