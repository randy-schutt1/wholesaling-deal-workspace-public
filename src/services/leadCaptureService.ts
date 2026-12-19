// Ingest one LeadZolo lead captured by the browser extension — D-146.
//
// A LeadZolo lead is a one-row lead list: an address, a parcel number, an owner with phones and
// emails, and the vendor's own facts. The importer already knows how to do everything that
// needs — parcel-first deduplication, strictly additive enrichment, the seller contact with up
// to three ranked numbers, the append-only lead-source record, the timeline entry. So this
// service builds that one row and hands it to the importer, rather than being a second
// implementation of "operating data wins" that could drift from the first.
//
// What it adds on top, and only for a property this capture CREATES:
//   * the landing stage — READY_TO_CALL when a number survived the DNC scrub, because a
//     seller who asked to be contacted is the most call-ready lead there is (same reasoning as
//     D-111's listings); left at the default when there is nobody to dial;
//   * the coordinates, which the importer has no column for and comps measure distance from.
//
// And for any property it touches: the Distress Stack derivation, scoped to that one property.

import {
  dialablePhones, leadAddressLine, normalizeLeadCapture, type NormalizedLead,
} from '../domain/leadCapture';
import { CaptureValidationError } from '../domain/listingCapture';
import { touch } from '../domain/factories';
import {
  blankImportDefaults, buildExistingIndex, commitImport, prepareRows, type ImportSourceDefaults,
} from './importService';
import { getConfig } from './configService';
import { deriveDistressSignals } from './distressService';
import { repos } from '../storage/repositories/repos';

/** How a LeadZolo capture is labelled wherever provenance is shown. */
export const LEADZOLO_LIST_NAME = 'LeadZolo capture (browser extension)';
export const LEADZOLO_SOURCE = 'LeadZolo';

export interface LeadIngestResult {
  status: 'created' | 'existing';
  propertyId: string;
  propertyPath: string;
  address: string;
  /** True when the matched property is archived — the operator needs to know before calling. */
  archived: boolean;
  matchedOn: 'APN' | 'ADDRESS' | '';
  /** Numbers offered for dialing, after the DNC scrub. */
  phonesKept: number;
  /** Numbers withheld because LeadZolo flags them do-not-call. */
  phonesWithheld: number;
  /** Dialable numbers beyond the three the seller contact holds, kept on the source record. */
  phonesOverflow: number;
}

/**
 * The lead as an import row, with its own column names and the mapping that reads them.
 *
 * Column names are this module's, not LeadZolo's, except for the Distress Stack evidence columns,
 * whose names ARE the contract with `domain/distress` and must be spelled exactly.
 */
function leadToRow(lead: NormalizedLead): { row: Record<string, string>; mapping: Record<string, string>; overflow: string[] } {
  const row: Record<string, string> = {};
  const mapping: Record<string, string> = {};
  const put = (column: string, field: string | null, value: string | number | null | undefined) => {
    if (value === null || value === undefined || value === '') return;
    row[column] = String(value);
    if (field) mapping[column] = field;
  };

  put('Street', 'address1', lead.street);
  put('City', 'city', lead.city);
  put('State', 'state', lead.state);
  put('ZIP', 'zip', lead.zip);
  put('County', 'county', lead.county);
  put('APN', 'apn', lead.apn);
  put('Property Type', 'propertyType', lead.propertyType);
  put('Beds', 'beds', lead.beds);
  put('Baths', 'baths', lead.baths);
  put('Square Feet', 'sqft', lead.sqft);
  put('Lot Size (sqft)', 'lotSize', lead.lotSizeSqft);
  put('Year Built', 'yearBuilt', lead.yearBuilt);

  put('Owner Name', 'ownerName', lead.ownerName);
  const dialable = dialablePhones(lead);
  const slots: [string, string][] = [['ownerPhone', 'ownerPhoneType'], ['ownerPhone2', 'ownerPhone2Type'], ['ownerPhone3', 'ownerPhone3Type']];
  dialable.slice(0, slots.length).forEach((p, i) => {
    put(`Owner Phone ${i + 1}`, slots[i][0], p.number);
    put(`Owner Phone ${i + 1} Type`, slots[i][1], p.type);
  });
  put('Owner Email', 'ownerEmail', lead.emails[0]);
  if (lead.ownerMailing) {
    put('Mailing Address', 'ownerMailingAddress', lead.ownerMailing.address1);
    put('Mailing City', 'ownerMailingCity', lead.ownerMailing.city);
    put('Mailing State', 'ownerMailingState', lead.ownerMailing.state);
    put('Mailing ZIP', 'ownerMailingZip', lead.ownerMailing.zip);
  }

  put('Lead ID', 'sourceRecordId', lead.sourceRecordId);
  put('Lead Page', 'sourceUrl', lead.url);
  // The operator's calendar day, not UTC's: an evening capture in Florida is already tomorrow in UTC.
  put('Captured', 'sourceDate', new Date(lead.capturedAt).toLocaleDateString('en-CA'));
  put('Notes', 'notes', lead.summary);

  for (const [column, value] of Object.entries(lead.evidence)) put(column, null, value);

  const overflow = dialable.slice(slots.length).map((p) => `${p.number}${p.type ? ` (${p.type})` : ''}`);
  return { row, mapping, overflow };
}

/**
 * Where a batch of leads came from, when it was not one click on one detail page.
 *
 * A LeadZolo CSV export is the same leads through the same reader, but its provenance is a
 * FILE, not a page: naming it "browser extension" and filing it against a per-lead link that
 * does not exist would be a lie on every record. It also matters mechanically — the
 * foreclosure clock (D-128) treats a repeat of the same `listName` as no new observation, so a
 * refreshed export must arrive under a name of its own or it says nothing.
 *
 * Every field is optional and defaults to the single-capture behaviour, so the extension's
 * call is unchanged.
 */
export interface LeadIngestProvenance {
  /** Names the run, e.g. `LeadZolo export — leads-2026-09-20.csv`. */
  listName?: string;
  /** What the source record links to. Must be http(s); a blank falls back to the lead's link. */
  sourceUrlOrReference?: string;
  /** When the SOURCE produced the list, `YYYY-MM-DD`. Defaults to the capture time. */
  sourceDate?: string;
  /**
   * The export's own filename. Lands on the source record as `originalSourceFile` — which
   * `commitImport` takes from the run's filename, not from the defaults. Left out, the record
   * reads "LeadZolo lead — <address>", which is right for one click and wrong for a file.
   */
  originalSourceFile?: string;
}

/**
 * The entry point the extension bridge calls.
 *
 * Takes the raw, untrusted payload and returns what the popup shows: new or already there, where
 * it is, and what happened to the numbers. `provenance` is for a bulk export run; omitting it
 * gives exactly the single-capture behaviour.
 */
export async function ingestLeadCapture(
  raw: unknown,
  provenance: LeadIngestProvenance = {},
): Promise<LeadIngestResult> {
  const lead = normalizeLeadCapture(raw);
  const config = await getConfig();
  const operatorId = config.currentOperatorId;
  const { row, mapping, overflow } = leadToRow(lead);

  const defaults: ImportSourceDefaults = {
    ...blankImportDefaults(),
    channel: 'OFF_MARKET',
    leadSource: LEADZOLO_SOURCE,
    campaign: LEADZOLO_SOURCE,
    listName: provenance.listName || LEADZOLO_LIST_NAME,
    sourceDate: provenance.sourceDate || new Date(lead.capturedAt).toLocaleDateString('en-CA'),
    sourceUrlOrReference: provenance.sourceUrlOrReference || lead.url,
    ownerNameOrder: 'FIRST_LAST',
  };

  // Archived records are matched too. The importer's index skips them — right for a 400-row
  // list, wrong for one lead the operator is looking at: a second copy of a property they
  // deliberately put away is the one outcome that is always wrong. The result says so instead.
  const properties = await repos.properties.getAll();
  const index = buildExistingIndex(properties.map((p) => (p.archived ? { ...p, archived: false } : p)));
  const [prepared] = prepareRows([row], mapping, index, defaults);
  if (prepared.errors.length > 0) {
    throw new CaptureValidationError(prepared.errors.join(' '));
  }
  // LeadZolo's own facts travel on the source record beside the evidence the importer kept:
  // they are what the operator reads before dialing (mortgage balance, reason, timeline).
  Object.assign(prepared.unmapped, lead.facts);
  if (overflow.length > 0) prepared.unmapped['Other dialable numbers'] = overflow.join('; ');

  const result = await commitImport({
    filename: provenance.originalSourceFile || `LeadZolo lead — ${leadAddressLine(lead)}`,
    sheetName: '',
    mapping,
    prepared: [prepared],
    decisions: [],
    defaults,
    operatorId,
    // The operator chose this lead by clicking on it; the list-level lead rules (D-135) are for
    // screening lists nobody has looked at yet.
    includeRuleExcluded: true,
  });

  const createdId = result.importedIds[0] ?? '';
  const propertyId = createdId || result.enrichedIds[0] || '';
  if (!propertyId) throw new Error('WDW could not file that lead. Reload WDW and try again.');

  if (createdId) {
    const created = await repos.properties.get(createdId);
    if (created) {
      const patched = { ...created };
      if (dialablePhones(lead).length > 0) patched.stage = 'READY_TO_CALL';
      if (lead.latitude !== null && lead.longitude !== null) {
        patched.latitude = lead.latitude;
        patched.longitude = lead.longitude;
      }
      await repos.properties.put(touch(patched, operatorId));
    }
  } else {
    const existing = await repos.properties.get(propertyId);
    if (existing && (existing.latitude ?? null) === null && lead.latitude !== null && lead.longitude !== null) {
      await repos.properties.put(touch({ ...existing, latitude: lead.latitude, longitude: lead.longitude }, operatorId));
    }
  }

  // LeadZolo's raised flags and "Tired Landlord" become motivation signals on THIS property only.
  // Re-sending adds nothing twice: a derived signal is keyed by the input that produced it.
  // (An archived property is skipped by the derivation, as it is in a bulk run.)
  await deriveDistressSignals(operatorId, { propertyId });

  const property = await repos.properties.get(propertyId);
  return {
    status: createdId ? 'created' : 'existing',
    propertyId,
    propertyPath: `#/properties/${propertyId}`,
    address: leadAddressLine(lead),
    archived: !!property?.archived,
    matchedOn: createdId ? '' : prepared.duplicateMatchedOn,
    phonesKept: Math.min(dialablePhones(lead).length, 3),
    phonesWithheld: lead.phones.filter((p) => p.dnc).length,
    phonesOverflow: overflow.length,
  };
}
