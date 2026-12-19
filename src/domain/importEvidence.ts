/**
 * Which unmapped import columns are worth keeping (D-131).
 *
 * The owner's rule: a list should bring in key information only. The mapped columns are the key
 * information and land on the property and its lead-source record. Of the rest, only EVIDENCE is
 * kept — the columns a reader in this app actually reads to say something: the Distress Stack
 * (`domain/distress.deriveFromLeadSource`), the foreclosure clock (`domain/foreclosureTimeline`)
 * the Pre-Foreclosure card (`domain/preForeclosureFacts`, D-132) and the lead verdict
 * (`domain/leadVerdict`, D-134). Every other column is not
 * imported.
 *
 * Adding a reader means adding its column here. `tests/unit/import-evidence.test.ts` parses the
 * readers' source for every column they name and fails if one is missing, so a new reader cannot
 * quietly read a column the importer no longer keeps.
 */
import { AUCTION_DATE_COLUMNS, CASE_COLUMNS, RESCHEDULE_COLUMNS } from './foreclosureTimeline';
import { PRE_FORECLOSURE_EVIDENCE_COLUMNS } from './preForeclosureFacts';

/** Column names read verbatim by `deriveFromLeadSource` and `titleTransferredIn`. */
export const DISTRESS_EVIDENCE_COLUMNS: readonly string[] = [
  // code-violation list (PBC #1)
  'Primary Code Violation', 'Code Case Status', 'Code Case Number', 'Code Lien / Fine', 'Vacancy Indicator',
  'Tax Delinquency Indicator', 'Eviction Indicator', 'Absentee Owner', 'Out-of-State Owner',
  // stacked-distress list (PBC #3)
  'Code Violation', 'Code Violation Details', 'Code Case Numbers', 'Municipal Liens', 'Probate / Estate',
  'Eviction / Landlord Distress', 'Owner Occupied / Absentee', 'In-State / Out-of-State',
  'Free-and-Clear Indicator', 'Visual Distress Indicator', 'Pre-Foreclosure / Lis Pendens',
  // SIG_* vocabulary (Polk #4)
  'SIG_VACANT', 'SIG_TAX_DELINQUENT', 'SIG_OPEN_CODE_VIOLATION', 'SIG_MUNICIPAL_LIEN', 'SIG_EVICTION',
  'SIG_FAILED_LISTING', 'SIG_PRICE_REDUCTION', 'SIG_PROBATE_INHERITED', 'SIG_ABSENTEE', 'SIG_OUT_OF_STATE',
  'SIG_LANDLORD', 'SIG_MULTIPLE_LIENS', 'SIG_OWNERSHIP_10_PLUS', 'SIG_OWNERSHIP_15_PLUS',
  'VACANCY_CONFIDENCE', 'TAX_AMOUNT_DUE_CURRENT_YEAR', 'CODE_DETAILS', 'EVICTION_ACTIVITY', 'PROBATE_XREF',
  'LISTING_OUTCOME', 'PRICE_REDUCTION_PERCENT', 'MULTIPLE_LIEN_PARTY_COUNT', 'EQUITY_BAND',
  'FORECLOSURE_STAGE', 'AUCTION_DATE', 'AUCTION_STATUS', 'BLOCKERS',
  // the list's own verdict, read by `domain/leadVerdict` (D-134)
  'ACTIONABILITY_STATUS',
  // snake_case vocabulary (Broward #2)
  'foreclosure_status', 'foreclosure_status_reason', 'status_basis', 'foreclosure_sale_date',
  'distress_tags', 'distress_detail', 'equity_status', 'estimated_equity_percent',
];

const squash = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');
const EXACT = new Set([...DISTRESS_EVIDENCE_COLUMNS, ...PRE_FORECLOSURE_EVIDENCE_COLUMNS]);
const SQUASHED = new Set([...AUCTION_DATE_COLUMNS, ...CASE_COLUMNS, ...RESCHEDULE_COLUMNS]);

/** True when a reader in this app reads this column. Exact name, or the clock's spacing-blind names. */
export function isEvidenceColumn(column: string): boolean {
  return EXACT.has(column) || EXACT.has(column.trim()) || SQUASHED.has(squash(column));
}
