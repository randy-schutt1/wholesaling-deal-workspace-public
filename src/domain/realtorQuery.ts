/**
 * The realtor-list query engine: filter → sort → page, as pure functions.
 *
 * Nothing here touches storage, React, or the DOM — the same reasoning as
 * `domain/propertyQuery.ts`. This is the exact behaviour a server implementation would have
 * to reproduce, written once so the local adapter and any future remote adapter agree by
 * construction, and so the rules are unit-testable without a browser.
 *
 * Two conventions run through the module:
 *   - `null` is "not known", never zero. A blank value sorts last in BOTH directions,
 *     because missing information is not the smallest value.
 *   - Every filter is skipped when its control is at rest, so an untouched filter can never
 *     remove a row.
 */

import type {
  AdvancedRealtorFilters, NumericRange, Presence, RealtorFilters, RealtorListRow,
  RealtorQuery, RealtorQueryResult, RealtorSavedView, RealtorSort, RealtorSortKey,
} from './realtor';
import {
  DEFAULT_REALTOR_SORT, INVESTOR_FRIENDLY_SCORES, countActiveRealtorFilters,
  emptyAdvancedRealtorFilters, emptyRealtorFilters, rangeActive,
} from './realtor';

// ---------------------------------------------------------------------------
// Predicates
// ---------------------------------------------------------------------------

function inRange(value: number | null, range: NumericRange): boolean {
  if (!rangeActive(range)) return true;
  // An unknown value cannot be shown to satisfy a bound, so a bounded filter excludes it.
  if (value === null) return false;
  if (range.min !== null && value < range.min) return false;
  if (range.max !== null && value > range.max) return false;
  return true;
}

function matchesPresence(actual: boolean, want: Presence): boolean {
  if (want === 'ANY') return true;
  return want === 'YES' ? actual : !actual;
}

function matchesText(actual: string, want: string): boolean {
  if (!want.trim()) return true;
  return actual.toLowerCase().includes(want.trim().toLowerCase());
}

/**
 * Free-text search across name, brokerage, email, phone, markets, ZIPs, specialties,
 * license number, lead source, tags and notes. Multi-word queries are AND-ed, so
 * "mitchell palm beach" narrows rather than widens.
 *
 * Phone numbers are matched in either form because `searchIndex` carries both — the number
 * as stored, "(561) 555-0142", and its bare digits, "5615550142". So a plain substring test
 * handles "555-0142" and "5615550142" alike.
 *
 * Deliberately NOT done: stripping the punctuation out of the whole index and matching digits
 * against that. It reads like a convenience and behaves like a bug — the ZIPs, licence number
 * and phone numbers collapse into one long digit string, and a query then matches across
 * field boundaries, so searching a ZIP returns agents who have never worked it.
 */
export function matchesRealtorSearch(row: RealtorListRow, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return q.split(/\s+/).every((term) => row.searchIndex.includes(term));
}

function matchesAdvanced(row: RealtorListRow, a: AdvancedRealtorFilters, nowMs: number): boolean {
  if (!matchesText(row.brokerageName, a.brokerage)) return false;
  if (a.agentType && !row.agentTypes.includes(a.agentType)) return false;
  if (a.propertyType && !row.propertyTypes.includes(a.propertyType)) return false;
  if (a.dealType && !row.dealTypes.includes(a.dealType)) return false;
  if (a.zip.trim() && !row.zipCodes.some((z) => z.startsWith(a.zip.trim()))) return false;
  if (a.leadSource && row.leadSource !== a.leadSource) return false;
  if (!inRange(row.dealsTogether ?? row.relatedPropertyCount, a.dealsTogether)) return false;
  if (!inRange(row.averageResponseMinutes, a.responseMinutes)) return false;
  if (a.investorFriendlyScore && row.investorFriendlyScore !== a.investorFriendlyScore) return false;
  if (a.lastContactWithinDays !== null) {
    if (!row.lastContactAt) return false;
    const days = (nowMs - new Date(row.lastContactAt).getTime()) / 86_400_000;
    if (!Number.isFinite(days) || days > a.lastContactWithinDays) return false;
  }
  if (!matchesPresence(row.followUpOverdue, a.followUpDue)) return false;
  if (!matchesPresence(row.activePropertyCount > 0, a.hasActiveProperties)) return false;
  if (!matchesPresence(row.hasEmail, a.hasEmail)) return false;
  if (!matchesPresence(row.hasPhone, a.hasPhone)) return false;
  if (a.tags.length > 0 && !a.tags.some((t) => row.tags.includes(t))) return false;
  return true;
}

export function matchesRealtorFilters(
  row: RealtorListRow, f: RealtorFilters, nowMs = Date.now(),
): boolean {
  // Archived records are out of the working set unless explicitly asked for. Checked first
  // so no other filter has to remember it.
  if (row.archived && !f.advanced.includeArchived) return false;
  if (!matchesRealtorSearch(row, f.search)) return false;
  if (f.market && !row.markets.includes(f.market)) return false;
  if (f.specialty && !row.specialties.includes(f.specialty)) return false;
  if (f.status && row.status !== f.status) return false;
  if (f.investorFriendly && row.investorFriendly !== f.investorFriendly) return false;
  return matchesAdvanced(row, f.advanced, nowMs);
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

/** Rank for the investor-friendly band, so "Investor-Friendly" sorts High → Unknown. */
const SCORE_RANK: Record<string, number> = Object.fromEntries(
  INVESTOR_FRIENDLY_SCORES.map((s, i) => [s, INVESTOR_FRIENDLY_SCORES.length - i]),
);

/** Relationship strength order for the Status sort: strongest first. */
const STATUS_RANK: Record<string, number> = {
  PREFERRED: 5, ACTIVE: 4, NEW: 3, INACTIVE: 2, DO_NOT_CONTACT: 1,
};

type SortValue = string | number | null;

function sortValue(row: RealtorListRow, key: RealtorSortKey): SortValue {
  switch (key) {
    case 'lastUpdated': return row.updatedAt || null;
    case 'dateAdded': return row.createdAt || null;
    case 'name': return row.displayName.toLowerCase();
    case 'lastActivity': return row.lastActivityAt || null;
    case 'dealsTogether': return row.dealsTogether ?? row.relatedPropertyCount;
    case 'responseTime': return row.averageResponseMinutes;
    case 'investorFriendly': return SCORE_RANK[row.investorFriendlyScore] ?? null;
    case 'market': return row.primaryMarket.toLowerCase() || null;
    case 'followUpDate': return row.nextFollowUpAt || null;
    case 'status': return STATUS_RANK[row.status] ?? null;
  }
}

/**
 * Compare two rows on one key.
 *
 * A `null` always sorts last, in BOTH directions. Flipping the direction must not promote
 * "we don't know" to the top of the list — an agent with no recorded response time is not
 * the fastest responder.
 */
function compareRows(a: RealtorListRow, b: RealtorListRow, sort: RealtorSort): number {
  const av = sortValue(a, sort.key);
  const bv = sortValue(b, sort.key);
  if (av === null && bv === null) return a.displayName.localeCompare(b.displayName);
  if (av === null) return 1;
  if (bv === null) return -1;
  let cmp: number;
  if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
  else cmp = String(av).localeCompare(String(bv));
  if (cmp === 0) return a.displayName.localeCompare(b.displayName);
  return sort.direction === 'asc' ? cmp : -cmp;
}

export function sortRealtorRows(rows: RealtorListRow[], sort: RealtorSort): RealtorListRow[] {
  return [...rows].sort((a, b) => compareRows(a, b, sort));
}

// ---------------------------------------------------------------------------
// Query
// ---------------------------------------------------------------------------

export function runRealtorQuery(
  all: RealtorListRow[], query: RealtorQuery, nowMs = Date.now(),
): RealtorQueryResult {
  const matched = all.filter((r) => matchesRealtorFilters(r, query.filters, nowMs));
  const sorted = sortRealtorRows(matched, query.sort);
  const pageSize = Math.max(1, query.pageSize);
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(Math.max(1, query.page), pageCount);
  const start = (page - 1) * pageSize;
  return {
    rows: sorted.slice(start, start + pageSize),
    allIds: sorted.map((r) => r.id),
    total: sorted.length,
    // "No realtors yet" and "no realtors match" need different empty states, and only the
    // unfiltered count can tell them apart.
    totalUnfiltered: all.length,
    page,
    pageSize,
    pageCount,
  };
}

// ---------------------------------------------------------------------------
// Normalisation + saved views
// ---------------------------------------------------------------------------

/** Merge a partial (possibly older) stored filter blob onto the current defaults. */
export function normalizeRealtorFilters(
  partial: Partial<RealtorFilters> | undefined,
): RealtorFilters {
  const base = emptyRealtorFilters();
  if (!partial) return base;
  return {
    ...base,
    ...partial,
    advanced: {
      ...emptyAdvancedRealtorFilters(),
      ...partial.advanced,
      dealsTogether: { min: null, max: null, ...partial.advanced?.dealsTogether },
      responseMinutes: { min: null, max: null, ...partial.advanced?.responseMinutes },
      tags: partial.advanced?.tags ?? [],
    },
  };
}

export function normalizeRealtorSort(partial: Partial<RealtorSort> | undefined): RealtorSort {
  if (!partial?.key) return DEFAULT_REALTOR_SORT;
  return { key: partial.key, direction: partial.direction === 'asc' ? 'asc' : 'desc' };
}

/**
 * Views shipped with the app.
 *
 * Ordinary `RealtorSavedView` values — an operator's own saved view is the same shape — so
 * the questions this screen exists to answer ("who is investor-friendly here?", "who owes me
 * a follow-up?", "who actually brings me deals?") are one click away on first run, and they
 * double as worked examples of what the filter state can express.
 */
export function builtInRealtorViews(): RealtorSavedView[] {
  const make = (
    id: string, name: string, description: string,
    mutate: (f: RealtorFilters) => void,
    sort: RealtorSort = DEFAULT_REALTOR_SORT,
  ): RealtorSavedView => {
    const filters = emptyRealtorFilters();
    mutate(filters);
    return { id, name, description, filters, sort, builtIn: true };
  };

  return [
    make('rview-all', 'All Realtors', 'Everything, newest activity first', () => {}),
    make('rview-preferred', 'Preferred Realtors', 'Relationships marked preferred',
      (f) => { f.status = 'PREFERRED'; }, { key: 'lastActivity', direction: 'desc' }),
    make('rview-investor-friendly', 'Investor-Friendly', 'Confirmed comfortable with investor business',
      (f) => { f.investorFriendly = 'YES'; }, { key: 'dealsTogether', direction: 'desc' }),
    make('rview-palm-beach', 'Palm Beach County', 'Covers Palm Beach County',
      (f) => { f.market = 'Palm Beach County'; }),
    make('rview-listing-agents', 'Listing Agents', 'Works the listing side',
      (f) => { f.specialty = 'LISTING'; }),
    make('rview-buyer-agents', 'Buyer Agents', 'Works the buyer side',
      (f) => { f.specialty = 'BUYER'; }),
    make('rview-active-deals', 'Agents With Active Deals', 'At least one live property connected',
      (f) => { f.advanced.hasActiveProperties = 'YES'; }, { key: 'lastActivity', direction: 'desc' }),
    make('rview-needs-follow-up', 'Needs Follow-Up', 'Follow-up date has passed',
      (f) => { f.advanced.followUpDue = 'YES'; }, { key: 'followUpDate', direction: 'asc' }),
    make('rview-new', 'New Relationships', 'Added but not yet worked',
      (f) => { f.status = 'NEW'; }, { key: 'dateAdded', direction: 'desc' }),
    make('rview-top-sources', 'Top Deal Sources', 'Most deals worked together',
      () => {}, { key: 'dealsTogether', direction: 'desc' }),
  ];
}

/** True when nothing at all is filtered — used to decide whether "Clear Filters" does anything. */
export function realtorFiltersEmpty(f: RealtorFilters): boolean {
  return countActiveRealtorFilters(f) === 0;
}
