// Merging county-record facts onto a property — D-156.
//
// The owner's rule for a capture landing on an existing record is "fill blanks only": what a
// LeadZolo list, a county file or the operator already put there wins. Public-record facts add
// one honest exception, and only one: a strictly NEWER fact is not a conflict with an older one,
// it is the next entry in the same history. A house that sold in 2019 and again in 2025 has a
// 2025 last sale; a 2025 tax bill does not contradict the 2024 one. So a later sale or a later
// tax year advances the stored value, and anything of the same or an earlier date leaves it
// exactly as it is. HOA dues have no date to compare, so they fill a blank and nothing more.

import type { Provenance, PublicRecord, PublicRecordTaxYear, SourcedValue } from './types';
import type { CapturedPublicRecord } from './listingCapture';
import { formatCents } from './money';

const MAX_TAX_YEARS = 20;

function fact<T>(value: T, prov: Provenance, unit?: string): SourcedValue<T> {
  return { value, ...(unit ? { unit } : {}), ...prov };
}

function known<T>(sv: SourcedValue<T> | undefined): sv is SourcedValue<T> & { value: T } {
  return !!sv && sv.value !== null && sv.value !== undefined;
}

/**
 * Merge what a capture stated into what the property already holds.
 *
 * Returns the next record (the SAME object when nothing changed, so a caller can skip the
 * write) and one human label per fact that changed, for the timeline and the popup.
 */
export function mergePublicRecord(
  existing: PublicRecord | undefined, c: CapturedPublicRecord, prov: Provenance,
): { next: PublicRecord | undefined; filled: string[] } {
  const next: PublicRecord = { ...(existing ?? {}) };
  const filled: string[] = [];

  // Last sale: the date decides. A price with no date fills only an empty price.
  const storedDay = known(next.lastSoldDate) ? next.lastSoldDate.value : '';
  if (c.lastSoldDate && (!storedDay || c.lastSoldDate > storedDay)) {
    next.lastSoldDate = fact(c.lastSoldDate, prov);
    if (c.lastSoldPriceCents !== null) next.lastSoldPriceCents = fact(c.lastSoldPriceCents, prov, 'USD cents');
    else delete next.lastSoldPriceCents; // the stored price belonged to the older sale
    filled.push('last sale');
  } else if (c.lastSoldPriceCents !== null && !known(next.lastSoldPriceCents)
      && (!c.lastSoldDate || c.lastSoldDate === storedDay)) {
    next.lastSoldPriceCents = fact(c.lastSoldPriceCents, prov, 'USD cents');
    filled.push('last sale price');
  }

  // Tax assessment and tax bill: the year decides. No stated year only fills a blank.
  if (c.taxAssessedValueCents !== null && advances(known(next.taxAssessedValueCents), next.taxAssessedYear, c.taxAssessedYear)) {
    next.taxAssessedValueCents = fact(c.taxAssessedValueCents, prov, 'USD cents');
    next.taxAssessedYear = c.taxAssessedYear;
    filled.push('tax assessment');
  }
  if (c.annualTaxCents !== null && advances(known(next.annualTaxCents), next.annualTaxYear, c.annualTaxYear)) {
    next.annualTaxCents = fact(c.annualTaxCents, prov, 'USD cents');
    next.annualTaxYear = c.annualTaxYear;
    filled.push('property tax');
  }

  if (c.hoaMonthlyCents !== null && !known(next.hoaMonthlyCents)) {
    next.hoaMonthlyCents = fact(c.hoaMonthlyCents, prov, 'USD cents');
    filled.push('HOA dues');
  }
  if (c.hasHoa !== null && !known(next.hasHoa)) {
    next.hasHoa = fact(c.hasHoa, prov);
    if (!filled.includes('HOA dues')) filled.push(c.hasHoa ? 'HOA (yes)' : 'HOA (none)');
  }

  // Tax history: a year not yet recorded is added; a year already recorded is never edited.
  const held = new Set((next.taxHistory ?? []).map((t) => t.year));
  const added: PublicRecordTaxYear[] = c.taxHistory
    .filter((t) => !held.has(t.year))
    .map((t) => ({ ...t, sourceName: prov.sourceName, observedAt: prov.observedAt }));
  if (added.length > 0) {
    next.taxHistory = [...(next.taxHistory ?? []), ...added]
      .sort((a, b) => b.year - a.year)
      .slice(0, MAX_TAX_YEARS);
    filled.push(`tax history (${added.length} year${added.length === 1 ? '' : 's'})`);
  }

  if (filled.length === 0) return { next: existing, filled };
  return { next, filled };
}

/** May a value for `incomingYear` replace one for `storedYear`? Blank always may. */
function advances(hasStored: boolean, storedYear: number | null | undefined, incomingYear: number | null): boolean {
  if (!hasStored) return true;
  if (incomingYear === null) return false;
  return !storedYear || incomingYear > storedYear;
}

/** Whether a property has an HOA, as far as its public record says. null = not stated. */
export function publicRecordHasHoa(pr: PublicRecord | undefined): boolean | null {
  if (!pr) return null;
  if (known(pr.hoaMonthlyCents) && pr.hoaMonthlyCents.value > 0) return true;
  return known(pr.hasHoa) ? pr.hasHoa.value : null;
}

/** "$212,000 · Mar 2019" — the last sale on one line, or '' when none is recorded. */
export function lastSaleLine(pr: PublicRecord | undefined): string {
  if (!pr) return '';
  const price = known(pr.lastSoldPriceCents) ? formatCents(pr.lastSoldPriceCents.value) : '';
  const day = known(pr.lastSoldDate) ? pr.lastSoldDate.value : '';
  const when = day ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
  return [price, when].filter(Boolean).join(' · ');
}

/** "$3,412 (2025)" for a cents value with an optional year. */
export function centsWithYear(sv: SourcedValue<number> | undefined, year: number | null | undefined): string {
  if (!known(sv)) return '';
  return `${formatCents(sv.value)}${year ? ` (${year})` : ''}`;
}
