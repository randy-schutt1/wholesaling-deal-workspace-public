/**
 * The foreclosure clock (D-128) — how long a pre-foreclosure seller has before the auction.
 *
 * Pure: the lead sources, the property's signals and `today` are passed in. Nothing is stored,
 * because a countdown is a fact about the calendar and the case, not about the record: stored,
 * it would be wrong by tomorrow; derived, it is right every time the list loads. It also needs
 * no migration and no new store — the auction date already sits on the lead source the importer
 * preserved, exactly where the distress derivation reads its columns.
 *
 * Three rules carry the design:
 *
 *  1. **The newest list that states a sale date wins.** A Florida sale is postponed by publishing
 *     a new notice, and a refreshed list re-imported as a new observation carries the new date.
 *     An older observation's date is never averaged with it or preferred to it.
 *
 *  2. **Unknown is not no, in both directions.** A newer list with no date does not erase an
 *     older list's date — it did not say the sale was cancelled, it said nothing. And a lead
 *     with foreclosure evidence but no date is "no sale date on file", never "pre-judgment":
 *     only a source that says so can say the judgment has not been entered.
 *
 *  3. **A finished foreclosure is not counting down** (D-124). Title transferred wins over any
 *     date, using the same `titleTransferredIn` the distress derivation uses.
 *
 * Only columns that NAME an auction are read. A generic `Sale Date` on a listing export means the
 * last time the house sold, and reading it as an auction would put a 2019 closing on the clock.
 */

import type { DistressSignal } from './types';
import { deriveFromLeadSource, foreclosureEndedIn, titleTransferredIn } from './distress';
import { parseDateLoose } from './normalize';

export type ForeclosureUrgency =
  | 'CRITICAL'           // auction in 0–7 days
  | 'URGENT'             // 8–14 days
  | 'SOON'               // 15–30 days
  | 'SCHEDULED'          // more than 30 days out
  | 'NO_SALE_DATE'       // foreclosure evidenced, no sale date on file
  | 'AUCTION_PASSED'     // the date went by and nothing on file says what happened
  | 'TITLE_TRANSFERRED'  // sold at auction or back to the lender
  | 'RESOLVED'           // the operator marked the foreclosure no longer true after the list said it
  | 'NONE';              // no foreclosure on file

export const FORECLOSURE_URGENCY_LABELS: Record<ForeclosureUrgency, string> = {
  CRITICAL: 'Auction ≤ 7 days',
  URGENT: 'Auction in 8–14 days',
  SOON: 'Auction in 15–30 days',
  SCHEDULED: 'Auction 30+ days out',
  NO_SALE_DATE: 'No sale date on file',
  AUCTION_PASSED: 'Auction passed — verify',
  TITLE_TRANSFERRED: 'Title transferred',
  RESOLVED: 'Resolved',
  NONE: '',
};

/** Days that bound each band. Declared once, so the list, the filter and the queue agree. */
export const URGENCY_BANDS = { CRITICAL: 7, URGENT: 14, SOON: 30 } as const;

/**
 * Call order among leads with nothing else to separate them: the nearest auction first, then the
 * leads with a long runway, then the ones that need verifying before anyone dials.
 */
export const URGENCY_CALL_RANK: Record<ForeclosureUrgency, number> = {
  CRITICAL: 0, URGENT: 1, SOON: 2, SCHEDULED: 3, NO_SALE_DATE: 4, NONE: 5,
  AUCTION_PASSED: 6, RESOLVED: 7, TITLE_TRANSFERRED: 8,
};

export interface ForeclosureTimeline {
  urgency: ForeclosureUrgency;
  /** YYYY-MM-DD, or '' when no source stated one. Kept for PASSED too — it is what to verify. */
  auctionDate: string;
  /** Calendar days from today to the auction. Negative once passed; null when there is no date. */
  daysToAuction: number | null;
  /** The list that supplied the date, so the operator can see how current it is. */
  dateSource: string;
  /** When that list observed it. */
  dateObservedAt: string;
  /** How many times the sale has been moved, when the source counted. */
  rescheduleCount: number | null;
  caseNumber: string;
}

const NONE: ForeclosureTimeline = {
  urgency: 'NONE', auctionDate: '', daysToAuction: null, dateSource: '', dateObservedAt: '',
  rescheduleCount: null, caseNumber: '',
};

/** Columns that name an auction and nothing else. Case-insensitive; spacing and _ ignored. */
export const AUCTION_DATE_COLUMNS = [
  'auctiondate', 'foreclosureauctiondate', 'foreclosuresaledate', 'scheduledsaledate',
  'trusteesaledate', 'sheriffsaledate', 'auctionsaledate',
];
export const CASE_COLUMNS = ['casenumber', 'foreclosurecasenumber', 'case'];
export const RESCHEDULE_COLUMNS = ['auctionreschedulecount'];

const squash = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');

function column(raw: Record<string, string>, names: string[]): string {
  for (const [key, value] of Object.entries(raw)) {
    if (names.includes(squash(key)) && value.trim()) return value.trim();
  }
  return '';
}

/** Whole calendar days from `from` to `to`, both YYYY-MM-DD. Noon UTC sidesteps DST days. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

export function urgencyForDays(days: number): ForeclosureUrgency {
  if (days < 0) return 'AUCTION_PASSED';
  if (days <= URGENCY_BANDS.CRITICAL) return 'CRITICAL';
  if (days <= URGENCY_BANDS.URGENT) return 'URGENT';
  if (days <= URGENCY_BANDS.SOON) return 'SOON';
  return 'SCHEDULED';
}

export interface TimelineSource {
  id: string;
  leadSource: string;
  sourceDate: string;
  importedAt: string;
  rawSourceData: Record<string, string> | null;
}

export function readForeclosureTimeline(input: {
  sources: TimelineSource[];
  signals: Pick<DistressSignal, 'kind' | 'status' | 'resolvedAt' | 'observedAt'>[];
  today: string;
}): ForeclosureTimeline {
  const observed = (s: TimelineSource) => (s.sourceDate || s.importedAt || '').slice(0, 10);
  // Newest observation first; a same-day tie goes to the later import.
  const sources = [...input.sources].sort((a, b) =>
    observed(b).localeCompare(observed(a)) || (b.importedAt || '').localeCompare(a.importedAt || ''));

  // A source speaks about this foreclosure when it evidences one, says it finished, or dates a
  // sale. Everything else — a code-violation list, a Zillow scan — has nothing to say here.
  const speaking = sources.flatMap((source) => {
    const raw = source.rawSourceData ?? {};
    const transferred = titleTransferredIn(raw);
    const ended = foreclosureEndedIn(raw);
    const date = parseDateLoose(column(raw, AUCTION_DATE_COLUMNS));
    const evidenced = deriveFromLeadSource(source).some((d) => d.kind === 'PRE_FORECLOSURE');
    return transferred || ended || date || evidenced ? [{ source, raw, transferred, ended, date }] : [];
  });

  const foreclosureSignals = input.signals.filter((s) => s.kind === 'PRE_FORECLOSURE');
  const activeSignal = foreclosureSignals.some((s) => s.status === 'ACTIVE');
  if (speaking.length === 0 && !activeSignal) return NONE;

  const newest = speaking[0];
  const dated = speaking.find((x) => x.date);
  const caseNumber = newest ? column(newest.raw, CASE_COLUMNS) : '';
  const base: ForeclosureTimeline = {
    ...NONE,
    caseNumber,
    auctionDate: dated?.date ?? '',
    daysToAuction: dated ? daysBetween(input.today, dated.date) : null,
    dateSource: dated?.source.leadSource ?? '',
    dateObservedAt: dated ? observed(dated.source) : '',
    rescheduleCount: dated
      ? (() => {
        const n = Number.parseInt(column(dated.raw, RESCHEDULE_COLUMNS), 10);
        return Number.isFinite(n) ? n : null;
      })()
      : null,
  };

  // The newest source that spoke decides whether the case is over.
  if (newest?.transferred) return { ...base, urgency: 'TITLE_TRANSFERRED', daysToAuction: null };
  // Dismissed, or the owner sold during the case: over, but nobody bought it at auction.
  if (newest?.ended) return { ...base, urgency: 'RESOLVED', daysToAuction: null };

  // The operator's correction. Resolving the pre-foreclosure signal after the newest list was
  // observed — "the loan was reinstated", heard on a call — stops the clock without a new list.
  // A list observed AFTER the resolution is newer evidence and starts it again.
  if (!activeSignal && foreclosureSignals.length > 0) {
    const resolvedAt = foreclosureSignals.map((s) => (s.resolvedAt || '').slice(0, 10)).sort().pop() ?? '';
    if (resolvedAt && (!newest || resolvedAt >= observed(newest.source))) {
      return { ...base, urgency: 'RESOLVED', daysToAuction: null };
    }
  }

  if (base.daysToAuction !== null) return { ...base, urgency: urgencyForDays(base.daysToAuction) };
  return { ...base, urgency: 'NO_SALE_DATE' };
}

/** "in 5 days", "tomorrow", "today", "3 days ago" — the countdown as a person would say it. */
export function countdownText(t: Pick<ForeclosureTimeline, 'daysToAuction' | 'urgency'>): string {
  // Absent is none: a row assembled without the clock must say nothing, never "NaN days ago".
  if (!t.urgency || t.urgency === 'NONE') return '';
  if (t.urgency === 'TITLE_TRANSFERRED') return 'Title transferred';
  if (t.urgency === 'RESOLVED') return 'Resolved';
  const d = t.daysToAuction;
  if (d === null || d === undefined || !Number.isFinite(d)) return 'No sale date';
  if (d === 0) return 'Auction today';
  if (d === 1) return 'Auction tomorrow';
  if (d > 0) return `Auction in ${d} days`;
  return d === -1 ? 'Auction was yesterday' : `Auction was ${-d} days ago`;
}

