/**
 * The property-list query engine: filter → sort → page, as pure functions.
 *
 * Nothing here touches storage, React, or the DOM. That is the point — this is the exact
 * behaviour a server-side implementation would have to reproduce, written once so the
 * local adapter and any future Supabase/REST adapter agree by construction, and so the
 * rules are unit-testable without a browser.
 *
 * Two conventions run through the whole module:
 *   - `null` is "not known", never zero. A blank cell sorts last in BOTH directions,
 *     because missing information is not the smallest value.
 *   - Every filter is skipped when its control is at rest, so an untouched filter can
 *     never remove a row.
 */

import { matchesLeadType } from './leadIdentity';
import type {
  AdvancedPropertyFilters, NumericRange, Presence, PropertyColumnKey, PropertyFilters,
  PropertyListRow, PropertyQuery, PropertyQueryResult, PropertySort, PropertySortKey,
  SavedPropertyView,
} from './propertyList';
import { URGENCY_BANDS } from './foreclosureTimeline';
import type { ForeclosureTimelineFilter } from './propertyList';
import { DEFAULT_COLUMNS, DEFAULT_SORT, countActiveFilters, emptyAdvancedFilters, emptyFilters, matchesLeadSource, rangeActive } from './propertyList';
import { ALL_STAGES } from './stages';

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
 * Free-text search across address, city, ZIP, owner, seller, agent, APN, market, campaign
 * and tags. Multi-word queries are AND-ed so "lake worth 33461" narrows rather than widens.
 */
export function matchesSearch(row: PropertyListRow, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return q.split(/\s+/).every((term) => row.searchIndex.includes(term));
}

/** The foreclosure-clock filter (D-128). Bands are the same days the badge is coloured by. */
function matchesForeclosureTimeline(row: PropertyListRow, want: ForeclosureTimelineFilter): boolean {
  const u = row.foreclosureUrgency;
  const ahead = row.daysToAuction !== null && row.daysToAuction >= 0;
  switch (want) {
    case '': return true;
    case 'WITHIN_7': return ahead && row.daysToAuction! <= URGENCY_BANDS.CRITICAL;
    case 'WITHIN_14': return ahead && row.daysToAuction! <= URGENCY_BANDS.URGENT;
    case 'WITHIN_30': return ahead && row.daysToAuction! <= URGENCY_BANDS.SOON;
    case 'UPCOMING': return ahead && u !== 'TITLE_TRANSFERRED' && u !== 'RESOLVED';
    case 'ACTIONABLE': return u === 'CRITICAL' || u === 'URGENT' || u === 'SOON'
      || u === 'SCHEDULED' || u === 'NO_SALE_DATE';
    case 'NO_SALE_DATE': return u === 'NO_SALE_DATE';
    case 'AUCTION_PASSED': return u === 'AUCTION_PASSED';
    case 'TITLE_TRANSFERRED': return u === 'TITLE_TRANSFERRED';
  }
}

function matchesAdvanced(row: PropertyListRow, a: AdvancedPropertyFilters, nowMs: number): boolean {
  // ---- deal / financial ----
  if (!inRange(row.arvCents, a.arv)) return false;
  if (!inRange(row.estimatedOfferCents, a.estimatedOffer)) return false;
  if (!inRange(row.estimatedAssignmentFeeCents, a.assignmentFee)) return false;
  if (!inRange(row.askingToArvPct, a.askingToArvPct)) return false;
  if (!inRange(row.estimatedEquityCents, a.estimatedEquity)) return false;
  if (!inRange(row.repairEstimateCents, a.repairEstimate)) return false;
  if (!inRange(row.repairCostPerSqftCents, a.repairPerSqft)) return false;
  if (!inRange(row.dealScore.value, a.dealScore)) return false;

  // ---- listing ----
  if (!inRange(row.daysOnMarket, a.daysOnMarket)) return false;
  if (!matchesPresence((row.priceDropCents ?? 0) > 0, a.hasPriceDrop)) return false;
  if (!inRange(row.priceDropPercent, a.priceDropPercent)) return false;
  if (a.listedWithinDays !== null) {
    if (!row.listingDate) return false;
    const days = (nowMs - new Date(row.listingDate).getTime()) / 86_400_000;
    if (!Number.isFinite(days) || days > a.listedWithinDays) return false;
  }
  if (!matchesText(row.listingStatus, a.listingStatus)) return false;
  if (!matchesPresence(row.onMarket, a.onMarket)) return false;
  if (!matchesPresence(row.hasListingAgent, a.hasListingAgent)) return false;
  if (a.investorKeywords.length > 0
    && !a.investorKeywords.some((k) => row.investorKeywords.includes(k))) return false;

  // ---- property ----
  if (a.occupancy && row.occupancy !== a.occupancy) return false;
  if (!inRange(row.lotSize, a.lotSize)) return false;
  if (!matchesPresence(row.hasPool, a.hasPool)) return false;
  if (!matchesPresence(row.hasGarage, a.hasGarage)) return false;
  if (!matchesPresence(row.hasHoa, a.hasHoa)) return false;

  // ---- seller / lead ----
  if (a.motivation && row.motivation !== a.motivation) return false;
  if (a.leadTemperature && row.leadTemperature !== a.leadTemperature) return false;
  // Somebody to call, and a reason to call them. The row has always known both; until now
  // nothing could filter on either, so the call list could not be expressed (D-108).
  if (!matchesPresence(row.hasReachableContact, a.hasReachableContact)) return false;
  if (!matchesPresence(row.distressSignalCount > 0, a.hasDistressSignal)) return false;
  // OR across the selected kinds: "foreclosure or tax delinquent" is the real question.
  if (a.distressKinds.length > 0
    && !a.distressKinds.some((k) => row.distressKinds.includes(k))) return false;
  // The Distress Stack threshold. Counts distinct kinds, the same number the row shows.
  if (a.distressCountMin !== null && row.distressSignalCount < a.distressCountMin) return false;
  if (a.foreclosureTimeline && !matchesForeclosureTimeline(row, a.foreclosureTimeline)) return false;
  if (!matchesPresence(row.doNotContact, a.doNotContact)) return false;
  if (!matchesPresence(row.contacted, a.contacted)) return false;
  if (!matchesPresence(row.sellerResponded, a.sellerResponded)) return false;
  if (!matchesPresence(row.followUpOverdue, a.followUpDue)) return false;
  if (!matchesPresence(row.hasNextAction, a.hasNextAction)) return false;
  if (!matchesPresence(row.occupancy === 'OWNER_OCCUPIED', a.ownerOccupied)) return false;
  // Absentee = an owner who does not live there. TENANT_OCCUPIED and VACANT both qualify;
  // UNKNOWN occupancy is not evidence of absence, so it never satisfies "YES".
  if (!matchesPresence(row.occupancy === 'TENANT_OCCUPIED' || row.occupancy === 'VACANT', a.absenteeOwner)) return false;
  if (!matchesPresence(row.occupancy === 'VACANT', a.vacant)) return false;

  // ---- analysis ----
  if (!matchesPresence(row.hasComps, a.hasComps)) return false;
  if (!matchesPresence(row.hasRepairEstimate, a.hasRepairEstimate)) return false;
  if (!matchesPresence(row.hasArv, a.hasArv)) return false;
  if (!matchesPresence(row.offerCalculated, a.offerCalculated)) return false;
  if (a.evidenceConfidence && row.evidenceConfidence !== a.evidenceConfidence) return false;

  // ---- geographic ----
  if (a.state && row.state.toUpperCase() !== a.state.toUpperCase()) return false;
  if (!matchesText(row.county, a.county)) return false;
  if (!matchesText(row.city, a.city)) return false;
  if (a.zip.trim() && !row.zip.startsWith(a.zip.trim())) return false;
  if (a.market && row.market !== a.market) return false;

  // ---- provenance ----
  if (!matchesPresence(row.leadSourceCount > 1, a.multipleLeadSources)) return false;
  // Matches ANY list the property has appeared in, not only the one that created it.
  if (a.sourceFile.trim()
    && !row.sourceFiles.some((f) => matchesText(f, a.sourceFile))) return false;
  if (a.importBatchId && !row.importBatchIds.includes(a.importBatchId)) return false;

  // ---- housekeeping ----
  if (a.priority && row.priority !== a.priority) return false;
  if (a.tags.length > 0 && !a.tags.some((t) => row.tags.includes(t))) return false;
  // The loader only supplies archived rows when asked, but the predicate has to agree: a saved
  // view carrying includeArchived must not start showing them the moment it is reopened
  // against a fresh load that did not ask (D-089).
  if (!a.includeArchived && row.archived) return false;

  return true;
}

export function matchesFilters(row: PropertyListRow, f: PropertyFilters, nowMs = Date.now()): boolean {
  if (!matchesSearch(row, f.search)) return false;
  // Starred only. One-directional on purpose: "show me the ones I starred" is a question;
  // "show me the ones I did not star" is the whole list minus a handful, which is the list.
  if (f.favoritesOnly && !row.favorite) return false;
  // Each pick-list is OR within itself and AND with everything else (D-143).
  if (f.pipelineStage.length > 0 && !f.pipelineStage.includes(row.pipelineStage)) return false;
  if (f.propertyType.length > 0 && !f.propertyType.includes(row.propertyType)) return false;
  if (f.listingKind.length > 0 && !f.listingKind.includes(row.listingKind)) return false;
  // A property that first appeared on a code-violation list and later on Zillow must be
  // found by EITHER source — filtering by "Zillow" and missing it because Zillow was the
  // second touch is precisely the provenance loss the source history exists to prevent.
  // For a single-source record the two keys are equal, so behaviour is unchanged.
  // Every list counts, not only the first and latest (D-139), and the options are the sources the
  // workspace actually holds, so an imported list is filterable under the name it came in with.
  if (f.source.length > 0) {
    const names = row.leadSourceNames ?? [row.source, row.latestLeadSource];
    if (!f.source.some((want) => matchesLeadSource(names, want))) return false;
  }
  // D-150: PPL / Zillow / FSBO / review, from the shared identity reading.
  if ((f.leadType ?? []).length > 0 && !f.leadType.some((t) => matchesLeadType(row.identity, t))) return false;
  if (f.channel.length > 0 && !f.channel.includes(row.channel)) return false;
  if (f.assignmentStatus.length > 0 && !f.assignmentStatus.includes(row.assignmentStatus)) return false;
  if (!inRange(row.askingPriceCents, f.askingPrice)) return false;
  if (f.bedsMin !== null && (row.beds === null || row.beds < f.bedsMin)) return false;
  if (f.bathsMin !== null && (row.baths === null || row.baths < f.bathsMin)) return false;
  if (!inRange(row.sqft, f.sqft)) return false;
  if (!inRange(row.yearBuilt, f.yearBuilt)) return false;
  return matchesAdvanced(row, f.advanced, nowMs);
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

const STAGE_ORDER = new Map(ALL_STAGES.map((s, i) => [s, i]));

function sortValue(row: PropertyListRow, key: PropertySortKey): string | number | null {
  switch (key) {
    case 'lastUpdated': return row.updatedAt || null;
    case 'dateAdded': return row.createdAt || null;
    case 'address': return row.fullAddress.toLowerCase();
    case 'owner': return row.ownerName.toLowerCase() || null;
    case 'askingPrice': return row.askingPriceCents;
    case 'estimatedOffer': return row.estimatedOfferCents;
    case 'assignmentFee': return row.estimatedAssignmentFeeCents;
    case 'arv': return row.arvCents;
    case 'dealScore': return row.dealScore.value;
    case 'daysOnMarket': return row.daysOnMarket;
    case 'priceDrop': return row.priceDropCents;
    case 'priceDropPercent': return row.priceDropPercent;
    case 'sqft': return row.sqft;
    case 'beds': return row.beds;
    case 'baths': return row.baths;
    case 'yearBuilt': return row.yearBuilt;
    case 'pipelineStage': return STAGE_ORDER.get(row.pipelineStage) ?? 0;
    case 'followUpDate': return row.nextFollowUpAt || null;
    // Only an auction still ahead has a place in the order; a passed one is not "soonest".
    case 'auctionDate': return row.daysToAuction !== null && row.daysToAuction >= 0 ? row.auctionDate : null;
  }
}

export function sortRows(rows: PropertyListRow[], sort: PropertySort): PropertyListRow[] {
  const dir = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = sortValue(a, sort.key);
    const bv = sortValue(b, sort.key);
    // Blanks last in both directions: an empty cell is missing information, not a minimum.
    if (av === null && bv === null) return a.fullAddress.localeCompare(b.fullAddress);
    if (av === null) return 1;
    if (bv === null) return -1;
    if (av === bv) return a.fullAddress.localeCompare(b.fullAddress);
    return (av < bv ? -1 : 1) * dir;
  });
}

// ---------------------------------------------------------------------------
// Paging
// ---------------------------------------------------------------------------

/**
 * Runs a query against an in-memory dataset.
 *
 * The signature is deliberately the one a network adapter would have: give it a query,
 * get back a page plus the counts needed to render pagination. Components never see the
 * full dataset, so swapping this for `await supabase.from('properties')…` is a change of
 * one function, not a change of the page.
 */
export function runPropertyQuery(
  all: PropertyListRow[],
  query: PropertyQuery,
  nowMs = Date.now(),
): PropertyQueryResult {
  const matched = all.filter((r) => matchesFilters(r, query.filters, nowMs));
  const sorted = sortRows(matched, query.sort);
  const pageSize = Math.max(1, query.pageSize);
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(Math.max(1, query.page), pageCount);
  const start = (page - 1) * pageSize;
  return {
    rows: sorted.slice(start, start + pageSize),
    allIds: sorted.map((r) => r.id),
    total: sorted.length,
    totalUnfiltered: all.length,
    page,
    pageSize,
    pageCount,
  };
}

// ---------------------------------------------------------------------------
// Saved views
// ---------------------------------------------------------------------------

/** Merge a partial (possibly older) stored filter blob onto the current defaults. */
/**
 * A pick-list value as stored. Saved views and session state written before D-143 hold one
 * string, with '' for "all"; they read back as a one-item list, or an empty one, so a view the
 * operator saved last week still opens on the same records.
 */
function toValueList<T extends string>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw.filter((v): v is T => typeof v === 'string' && v !== '');
  if (typeof raw === 'string' && raw !== '') return [raw as T];
  return [];
}

export function normalizeFilters(partial: Partial<PropertyFilters> | undefined): PropertyFilters {
  const base = emptyFilters();
  if (!partial) return base;
  return {
    ...base,
    ...partial,
    pipelineStage: toValueList(partial.pipelineStage),
    propertyType: toValueList(partial.propertyType),
    listingKind: toValueList(partial.listingKind),
    source: toValueList(partial.source),
    leadType: toValueList(partial.leadType),
    channel: toValueList(partial.channel),
    assignmentStatus: toValueList(partial.assignmentStatus),
    askingPrice: { ...base.askingPrice, ...partial.askingPrice },
    sqft: { ...base.sqft, ...partial.sqft },
    yearBuilt: { ...base.yearBuilt, ...partial.yearBuilt },
    advanced: { ...emptyAdvancedFilters(), ...partial.advanced },
  };
}

export function normalizeSort(partial: Partial<PropertySort> | undefined): PropertySort {
  if (!partial?.key) return DEFAULT_SORT;
  return { key: partial.key, direction: partial.direction === 'asc' ? 'asc' : 'desc' };
}

export function normalizeColumns(partial: PropertyColumnKey[] | undefined): PropertyColumnKey[] {
  return partial && partial.length > 0 ? partial : [...DEFAULT_COLUMNS];
}

/**
 * Views shipped with the app. They are ordinary `SavedPropertyView` values — the operator's
 * own saved views are the same shape — so the triage questions this page exists to answer
 * ("what's ready to call?", "where is analysis missing?") are one click away on first run
 * and are also worked examples of what a saved view can express.
 */
export function builtInViews(): SavedPropertyView[] {
  const make = (
    id: string, name: string, description: string,
    mutate: (f: PropertyFilters) => void,
    sort: PropertySort = DEFAULT_SORT,
    columns: PropertyColumnKey[] = [...DEFAULT_COLUMNS],
  ): SavedPropertyView => {
    const filters = emptyFilters();
    mutate(filters);
    return { id, name, description, filters, sort, columns, pageSize: 25, builtIn: true };
  };

  return [
    make('view-default', 'My Default View', 'Everything, newest activity first', () => {}),
    // The operator's own shortlist, and the reason the star exists: a lead they decided was
    // worth working, kept together whatever stage or list it came from.
    make('view-favorites', '★ Favorites', 'Starred as top prospects',
      (f) => { f.favoritesOnly = true; },
      { key: 'dealScore', direction: 'desc' }),
    make('view-hot-leads', 'Hot Leads', 'Lead temperature marked hot',
      (f) => { f.advanced.leadTemperature = 'HOT'; },
      { key: 'dealScore', direction: 'desc' }),
    // The list an operator actually works from in the morning, built only from facts that
    // exist before anyone picks up the phone: a contact with a number, a recorded reason to
    // sell, and nobody has tried yet. "Ready to Call" below keys on a STAGE, which is why it
    // returned nothing on a workspace whose 1,298 leads all sit in Research (D-108).
    make('view-call-list', 'Call List', 'Reachable, has a reason to sell, not yet contacted',
      (f) => {
        f.advanced.hasReachableContact = 'YES';
        f.advanced.hasDistressSignal = 'YES';
        f.advanced.contacted = 'NO';
        // A call list that offers a do-not-contact property as the next call is worse than no
        // call list. Nothing filtered on this before today.
        f.advanced.doNotContact = 'NO';
      },
      { key: 'dealScore', direction: 'desc' },
      ['property', 'owner', 'motivation', 'stage', 'source', 'askingPrice', 'estimatedOffer', 'dealScore', 'lastUpdated']),
    // The pre-foreclosure call list (D-128): a sale ahead or no date yet, nearest auction
    // first, then the long-runway leads. Passed and finished cases are left out — they need
    // verifying or dropping, and a countdown list that led with them would lead with noise.
    make('view-foreclosure-countdown', 'Foreclosure Countdown',
      'Pre-foreclosure leads, nearest auction first',
      (f) => {
        f.advanced.foreclosureTimeline = 'ACTIONABLE';
        f.advanced.doNotContact = 'NO';
      },
      { key: 'auctionDate', direction: 'asc' },
      ['property', 'owner', 'auction', 'motivation', 'stage', 'source', 'estimatedOffer', 'lastContact', 'lastUpdated']),
    make('view-ready-to-call', 'Ready to Call', 'Staged for outreach, contactable',
      (f) => { f.pipelineStage = ['READY_TO_CALL']; },
      { key: 'dealScore', direction: 'desc' }),
    make('view-best-deals', 'Best Deals', 'Highest deal score first',
      (f) => { f.advanced.dealScore.min = 60; },
      { key: 'dealScore', direction: 'desc' },
      ['property', 'stage', 'dealScore', 'askingPrice', 'estimatedOffer', 'assignmentFee', 'arv', 'daysOnMarket', 'lastUpdated']),
    make('view-follow-up-due', 'Follow-Up Due', 'Follow-up date has passed',
      (f) => { f.advanced.followUpDue = 'YES'; },
      { key: 'followUpDate', direction: 'asc' },
      ['property', 'stage', 'followUpDate', 'lastContact', 'askingPrice', 'assignmentFee', 'lastUpdated']),
    make('view-on-market', 'On-Market Opportunities', 'Currently listed properties',
      (f) => { f.advanced.onMarket = 'YES'; },
      { key: 'daysOnMarket', direction: 'desc' }),
    make('view-price-drops', 'Price Drops', 'Listings that have reduced price',
      (f) => { f.advanced.hasPriceDrop = 'YES'; },
      { key: 'priceDropPercent', direction: 'desc' },
      ['property', 'stage', 'askingPrice', 'priceDrop', 'priceDropPercent', 'daysOnMarket', 'arv', 'lastUpdated']),
    make('view-investor-keywords', 'Investor Keywords', 'Listing remarks signal a motivated seller',
      (f) => { f.advanced.investorKeywords = ['investor', 'as-is', 'fixer', 'motivated', 'cash only', 'handyman', 'tlc', 'needs work', 'contractor special', 'investment', 'as is', 'wholesale', 'opportunity']; },
      { key: 'dealScore', direction: 'desc' }),
    make('view-under-contract', 'Under Contract', 'Assignment status is under contract',
      (f) => { f.advanced.hasArv = 'ANY'; f.assignmentStatus = ['UNDER_CONTRACT']; }),
    make('view-missing-analysis', 'Missing Analysis', 'No ARV, comps, or repair estimate yet',
      (f) => { f.advanced.hasArv = 'NO'; },
      { key: 'askingPrice', direction: 'asc' },
      ['property', 'stage', 'askingPrice', 'arv', 'repairEstimate', 'sqft', 'bedsBaths', 'dateAdded']),
    make('view-palm-beach', 'Palm Beach County', 'County contains "Palm Beach"',
      (f) => { f.advanced.county = 'Palm Beach'; }),
    make('view-33461', '33461', 'ZIP code 33461',
      (f) => { f.advanced.zip = '33461'; }),
  ];
}

/** True when nothing at all is filtered — used to decide whether "Clear all" does anything. */
export function filtersAreEmpty(f: PropertyFilters): boolean {
  return countActiveFilters(f) === 0;
}
