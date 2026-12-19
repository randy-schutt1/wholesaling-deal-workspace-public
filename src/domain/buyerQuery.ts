/**
 * The buyer-list query engine: filter → sort → page, as pure functions.
 *
 * Nothing here touches storage, React, or the DOM — the same reasoning as
 * `domain/propertyQuery.ts` and `domain/realtorQuery.ts`. This is the exact behaviour a
 * server implementation would have to reproduce, written once so the local adapter and any
 * future remote adapter agree by construction, and so the rules are unit-testable without a
 * browser.
 *
 * Two conventions run through the module:
 *   - `null` is "not known", never zero. A blank value sorts last in BOTH directions,
 *     because missing information is not the smallest value.
 *   - Every filter is skipped when its control is at rest, so an untouched filter can never
 *     remove a row.
 */

import type {
  AdvancedBuyerFilters, BuyerFilters, BuyerListRow, BuyerQuery, BuyerQueryResult,
  BuyerSavedView, BuyerSort, BuyerSortKey, NumericRange, Presence,
} from './buyer';
import {
  BUDGET_BANDS, BUYING_CAPACITIES, DEFAULT_BUYER_SORT, REHAB_RANK, countActiveBuyerFilters,
  emptyAdvancedBuyerFilters, emptyBuyerFilters, rangeActive,
} from './buyer';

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

function withinDays(iso: string, days: number | null, nowMs: number): boolean {
  if (days === null) return true;
  if (!iso) return false;
  const elapsed = (nowMs - new Date(iso).getTime()) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed <= days;
}

/**
 * Free-text search across buyer name, company, contact, phone, email, markets, ZIPs, cities,
 * counties, property types, buyer types, strategies, tags and notes. Multi-word queries are
 * AND-ed, so "sunrise palm beach" narrows rather than widens.
 *
 * Phone numbers are matched in either form because `searchIndex` carries both — the number
 * as stored, "(561) 555-0198", and its bare digits, "5615550198". So a plain substring test
 * handles "555-0198" and "5615550198" alike.
 *
 * Deliberately NOT done: stripping punctuation out of the whole index and matching digits
 * against that. It reads like a convenience and behaves like a bug — the ZIPs, price bands
 * and phone numbers collapse into one long digit string, and a query then matches across
 * field boundaries, so searching a ZIP returns buyers who have never worked it.
 */
export function matchesBuyerSearch(row: BuyerListRow, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return q.split(/\s+/).every((term) => row.searchIndex.includes(term));
}

/**
 * The Budget filter.
 *
 * A band matches a buyer whose price band OVERLAPS it, not one contained by it: a buyer who
 * buys $90k–$300k is a buyer for the "$100k–$250k" band even though neither bound is inside
 * the other. Treating it as containment would hide exactly the buyers an operator is looking
 * for. A buyer with no price band recorded cannot be shown to overlap anything, so a budget
 * filter excludes them rather than guessing.
 */
export function matchesBudgetBand(row: BuyerListRow, bandValue: string): boolean {
  if (!bandValue) return true;
  const band = BUDGET_BANDS.find((b) => b.value === bandValue);
  if (!band) return true;
  const min = row.minPurchasePriceCents;
  const max = row.maxPurchasePriceCents;
  if (min === null && max === null) return false;
  if (band.max !== null && min !== null && min > band.max) return false;
  if (band.min !== null && max !== null && max < band.min) return false;
  return true;
}

/** The panel's Buy Box select — shapes of box, expressed against the pre-derived row. */
export function matchesBuyBoxFilter(row: BuyerListRow, filter: BuyerFilters['buyBox']): boolean {
  switch (filter) {
    case '': return true;
    case 'HAS_ZIPS': return row.zipCodes.length > 0;
    case 'HAS_PRICE_RANGE':
      return row.minPurchasePriceCents !== null || row.maxPurchasePriceCents !== null;
    case 'HAS_ARV_RANGE': return row.minArvCents !== null || row.maxArvCents !== null;
    case 'ACCEPTS_HEAVY_REHAB':
      return !!row.rehabToleranceMax && REHAB_RANK[row.rehabToleranceMax] >= REHAB_RANK.HEAVY;
    case 'TURNKEY_ONLY':
      return !!row.rehabToleranceMax && REHAB_RANK[row.rehabToleranceMax] <= REHAB_RANK.LIGHT;
    case 'FAST_CLOSE':
      return row.preferredCloseDaysMax !== null && row.preferredCloseDaysMax <= 14;
    case 'HAS_MIN_SPREAD': return row.minimumAssignmentSpreadCents !== null;
    case 'INCOMPLETE':
      // The inverse of "usable": no geography, or no price band. Such a buyer matches
      // everything, which is the same as matching nothing useful.
      return (row.markets.length === 0 && row.zipCodes.length === 0
        && row.counties.length === 0 && row.cities.length === 0)
        || (row.minPurchasePriceCents === null && row.maxPurchasePriceCents === null);
  }
}

function matchesAdvanced(row: BuyerListRow, a: AdvancedBuyerFilters, nowMs: number): boolean {
  if (a.zip.trim() && !row.zipCodes.some((z) => z.startsWith(a.zip.trim()))) return false;
  if (!matchesText(row.cities.join(' '), a.city)) return false;
  if (!matchesText(row.counties.join(' '), a.county)) return false;
  if (a.buyerType && !row.buyerTypes.includes(a.buyerType)) return false;
  if (a.strategy && !row.strategies.includes(a.strategy)) return false;
  // The buyer's ceiling is what an operator filters on: "who can go to $400k".
  if (!inRange(row.maxPurchasePriceCents, a.purchasePrice)) return false;
  if (!inRange(row.maxArvCents, a.arv)) return false;
  if (a.rehabTolerance) {
    const wanted = REHAB_RANK[a.rehabTolerance];
    const min = row.rehabToleranceMin ? REHAB_RANK[row.rehabToleranceMin] : 0;
    const max = row.rehabToleranceMax ? REHAB_RANK[row.rehabToleranceMax] : null;
    if (max === null) return false;
    if (wanted < min || wanted > max) return false;
  }
  if (!matchesPresence(row.cashOnly === 'YES', a.cashOnly)) return false;
  if (!matchesPresence(row.financingAllowed === 'YES', a.financingAllowed)) return false;
  if (!matchesPresence(row.proofOfFundsVerified, a.proofOfFundsVerified)) return false;
  if (a.proofOfFundsStatus && row.proofOfFundsStatus !== a.proofOfFundsStatus) return false;
  if (a.buyingCapacity && row.buyingCapacity !== a.buyingCapacity) return false;
  if (a.maxCloseDays !== null) {
    if (row.preferredCloseDaysMax === null) return false;
    if (row.preferredCloseDaysMax > a.maxCloseDays) return false;
  }
  if (a.maxMinimumSpreadCents !== null) {
    if (row.minimumAssignmentSpreadCents === null) return false;
    if (row.minimumAssignmentSpreadCents > a.maxMinimumSpreadCents) return false;
  }
  if (a.hoaTolerance && row.hoa !== a.hoaTolerance) return false;
  if (!inRange(row.dealsClosed ?? row.closedRelationshipCount, a.dealsClosed)) return false;
  if (!withinDays(row.lastActivityAt, a.activeWithinDays, nowMs)) return false;
  if (!withinDays(row.lastDealSentAt, a.lastDealSentWithinDays, nowMs)) return false;
  if (!withinDays(row.lastPurchaseAt, a.lastPurchaseWithinDays, nowMs)) return false;
  if (!matchesPresence(row.matchedPropertyCount > 0, a.hasActiveMatches)) return false;
  if (!matchesPresence(row.openDealCount > 0, a.hasOpenDeals)) return false;
  if (!matchesPresence(row.followUpOverdue, a.followUpDue)) return false;
  if (!matchesPresence(row.hasEmail, a.hasEmail)) return false;
  if (!matchesPresence(row.hasPhone, a.hasPhone)) return false;
  if (a.leadSource && row.leadSource !== a.leadSource) return false;
  if (a.tags.length > 0 && !a.tags.some((t) => row.tags.includes(t))) return false;
  // Occupancy is a criteria question, and only a recorded YES counts as acceptance.
  if (a.occupancy !== 'ANY') {
    // The row carries only the three headline criteria; occupancy tolerance is looked up
    // through the buy box in the list service and surfaced through `searchIndex` for search.
    // Filtering on it uses the criteria answers copied onto the row by the list service.
    const answers: Record<string, string> = {
      VACANT_OKAY: 'vacant-okay', OWNER_OCCUPIED_OKAY: 'owner-occupied-okay',
      TENANT_OCCUPIED_OKAY: 'tenant-occupied-okay',
    };
    if (!row.searchIndex.includes(answers[a.occupancy] ?? '')) return false;
  }
  if (a.dealPreference && !row.searchIndex.includes(a.dealPreference.toLowerCase())) return false;
  return true;
}

export function matchesBuyerFilters(
  row: BuyerListRow, f: BuyerFilters, nowMs = Date.now(),
): boolean {
  // Archived records are out of the working set unless explicitly asked for. Checked first
  // so no other filter has to remember it.
  if (row.archived && !f.advanced.includeArchived) return false;
  if (!matchesBuyerSearch(row, f.search)) return false;
  if (f.market && !row.markets.includes(f.market)) return false;
  if (f.propertyType && !row.propertyTypes.includes(f.propertyType)) return false;
  if (!matchesBudgetBand(row, f.budget)) return false;
  if (!matchesBuyBoxFilter(row, f.buyBox)) return false;
  if (f.status && row.status !== f.status) return false;
  return matchesAdvanced(row, f.advanced, nowMs);
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

/** Rank for the capacity band, so "Buying Capacity" sorts High → Unknown. */
const CAPACITY_RANK: Record<string, number> = Object.fromEntries(
  BUYING_CAPACITIES.map((c, i) => [c, BUYING_CAPACITIES.length - i]),
);

/** Relationship strength order for the Status sort: strongest first. */
const STATUS_RANK: Record<string, number> = {
  PREFERRED: 5, ACTIVE: 4, NEW: 3, INACTIVE: 2, DO_NOT_CONTACT: 1,
};

type SortValue = string | number | null;

function sortValue(row: BuyerListRow, key: BuyerSortKey): SortValue {
  switch (key) {
    case 'lastUpdated': return row.updatedAt || null;
    case 'dateAdded': return row.createdAt || null;
    case 'name': return row.displayName.toLowerCase();
    case 'lastActivity': return row.lastActivityAt || null;
    case 'lastDealSent': return row.lastDealSentAt || null;
    case 'dealsClosed': return row.dealsClosed ?? row.closedRelationshipCount;
    case 'averageFee': return row.averageAssignmentFeeCents;
    case 'buyingCapacity': return CAPACITY_RANK[row.buyingCapacity] ?? null;
    case 'matches': return row.matchedPropertyCount;
    case 'maxBudget': return row.maxPurchasePriceCents;
    case 'market': return row.primaryMarket.toLowerCase() || null;
    case 'followUpDate': return row.nextFollowUpAt || null;
    case 'status': return STATUS_RANK[row.status] ?? null;
  }
}

/**
 * Compare two rows on one key.
 *
 * A `null` always sorts last, in BOTH directions. Flipping the direction must not promote
 * "we don't know" to the top of the list — a buyer with no recorded average fee is not the
 * most profitable one.
 */
function compareRows(a: BuyerListRow, b: BuyerListRow, sort: BuyerSort): number {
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

export function sortBuyerRows(rows: BuyerListRow[], sort: BuyerSort): BuyerListRow[] {
  return [...rows].sort((a, b) => compareRows(a, b, sort));
}

// ---------------------------------------------------------------------------
// Query
// ---------------------------------------------------------------------------

export function runBuyerQuery(
  all: BuyerListRow[], query: BuyerQuery, nowMs = Date.now(),
): BuyerQueryResult {
  const matched = all.filter((r) => matchesBuyerFilters(r, query.filters, nowMs));
  const sorted = sortBuyerRows(matched, query.sort);
  const pageSize = Math.max(1, query.pageSize);
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(Math.max(1, query.page), pageCount);
  const start = (page - 1) * pageSize;
  return {
    rows: sorted.slice(start, start + pageSize),
    allIds: sorted.map((r) => r.id),
    total: sorted.length,
    // "No buyers yet" and "no buyers match" need different empty states, and only the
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
export function normalizeBuyerFilters(
  partial: Partial<BuyerFilters> | undefined,
): BuyerFilters {
  const base = emptyBuyerFilters();
  if (!partial) return base;
  return {
    ...base,
    ...partial,
    advanced: {
      ...emptyAdvancedBuyerFilters(),
      ...partial.advanced,
      purchasePrice: { min: null, max: null, ...partial.advanced?.purchasePrice },
      arv: { min: null, max: null, ...partial.advanced?.arv },
      dealsClosed: { min: null, max: null, ...partial.advanced?.dealsClosed },
      tags: partial.advanced?.tags ?? [],
    },
  };
}

export function normalizeBuyerSort(partial: Partial<BuyerSort> | undefined): BuyerSort {
  if (!partial?.key) return DEFAULT_BUYER_SORT;
  return { key: partial.key, direction: partial.direction === 'asc' ? 'asc' : 'desc' };
}

/**
 * Views shipped with the app.
 *
 * Ordinary `BuyerSavedView` values — an operator's own saved view is the same shape — so the
 * questions this screen exists to answer ("who has verified funds?", "who can close this
 * week?", "who has live matches right now?") are one click away on first run, and they double
 * as worked examples of what the filter state can express.
 */
export function builtInBuyerViews(): BuyerSavedView[] {
  const make = (
    id: string, name: string, description: string,
    mutate: (f: BuyerFilters) => void,
    sort: BuyerSort = DEFAULT_BUYER_SORT,
  ): BuyerSavedView => {
    const filters = emptyBuyerFilters();
    mutate(filters);
    return { id, name, description, filters, sort, builtIn: true };
  };

  return [
    make('bview-all', 'All Buyers', 'Everything, newest activity first', () => {}),
    make('bview-preferred', 'Preferred Buyers', 'Relationships marked preferred',
      (f) => { f.status = 'PREFERRED'; }, { key: 'lastActivity', direction: 'desc' }),
    make('bview-verified-funds', 'Verified Funds', 'Proof of funds seen and verified',
      (f) => { f.advanced.proofOfFundsVerified = 'YES'; },
      { key: 'buyingCapacity', direction: 'desc' }),
    make('bview-active-matches', 'Buyers With Active Matches', 'At least one property matching their box',
      (f) => { f.advanced.hasActiveMatches = 'YES'; }, { key: 'matches', direction: 'desc' }),
    make('bview-palm-beach', 'Palm Beach Buyers', 'Buys in Palm Beach County',
      (f) => { f.market = 'Palm Beach County'; }),
    make('bview-flippers', 'Flippers', 'Buys to renovate and resell',
      (f) => { f.advanced.buyerType = 'FLIPPER'; }),
    make('bview-landlords', 'Landlords', 'Buys to hold and rent',
      (f) => { f.advanced.buyerType = 'LANDLORD'; }),
    make('bview-heavy-rehab', 'Heavy Rehab Buyers', 'Takes heavy or full-gut projects',
      (f) => { f.buyBox = 'ACCEPTS_HEAVY_REHAB'; }),
    make('bview-light-only', 'Light Rehab Only', 'Turnkey or light work only',
      (f) => { f.buyBox = 'TURNKEY_ONLY'; }),
    make('bview-fast-closers', 'Fast Closers', 'Closes in 14 days or less',
      (f) => { f.buyBox = 'FAST_CLOSE'; }),
    make('bview-follow-up', 'Needs Follow-Up', 'Follow-up date has passed',
      (f) => { f.advanced.followUpDue = 'YES'; }, { key: 'followUpDate', direction: 'asc' }),
    make('bview-recent-buyers', 'Bought Recently', 'Closed with us in the last 180 days',
      (f) => { f.advanced.lastPurchaseWithinDays = 180; },
      { key: 'dealsClosed', direction: 'desc' }),
    make('bview-inactive', 'Inactive Buyers', 'No activity in the last 90 days',
      (f) => { f.status = 'INACTIVE'; }, { key: 'lastActivity', direction: 'asc' }),
    make('bview-high-value', 'High-Value Buyers', 'Highest average assignment fee earned',
      () => {}, { key: 'averageFee', direction: 'desc' }),
    make('bview-incomplete', 'Buy Box Incomplete', 'Missing geography or a price band',
      (f) => { f.buyBox = 'INCOMPLETE'; }, { key: 'dateAdded', direction: 'desc' }),
  ];
}

/** True when nothing at all is filtered — used to decide whether "Clear Filters" does anything. */
export function buyerFiltersEmpty(f: BuyerFilters): boolean {
  return countActiveBuyerFilters(f) === 0;
}
