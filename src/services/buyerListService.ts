/**
 * The local adapter that answers the buyer query, and the place the matching engine is run.
 *
 * Same seam as `services/propertyListService.ts` and `services/realtorListService.ts`: this
 * module knows about IndexedDB, `domain/buyerQuery.ts` knows about filtering, and
 * `domain/buyerMatch.ts` knows about matching. Swapping this file for a Supabase/REST
 * implementation is the whole migration — every component upstream reads `BuyerListRow` and
 * never touches a repository.
 *
 * The property numbers deliberately come from `loadPropertyListRows()` rather than being
 * recomputed here. The estimated assignment fee, the ARV and the repair rate are derived
 * through rules that live in the property list service; reproducing them would create a
 * second definition of "fee" that could silently disagree with the one the Properties table
 * and the Realtors screen already show.
 *
 * Matching is computed on read rather than stored. A buy box edit or a new comp changes what
 * matches, and a stored score would be stale from the moment either happened. What IS stored
 * is the score at the time a pair was acted on — it lives on the relationship, so "we sent
 * this at 92%" stays true even after the buy box moves.
 */

import type {
  BuyerListRow, BuyerPropertySummary, BuyerPurchaseSummary,
} from '../domain/buyer';
import {
  buyerDisplayName, deriveBuyingCapacity, effectiveProofOfFundsStatus,
  proofOfFundsIsVerified, readBuyBox,
} from '../domain/buyer';
import type { FitLevel, MatchResult } from '../domain/buyerMatch';
import {
  TOP_RECOMMENDATIONS, fitLevel, isAutoMatch, recommendationRank, scorePropertyAgainstBuyBox,
} from '../domain/buyerMatch';
import type {
  Buyer, BuyerActivity, BuyerContact, BuyerPropertyRelationship, FollowUpTask,
} from '../domain/types';
import type { PropertyListRow } from '../domain/propertyList';
import { repos } from '../storage/repositories/repos';
import { buyerContactName } from '../domain/factories';
import { isBuyerContactActivity } from './buyerService';
import { loadPropertyListRows } from './propertyListService';

/** The contract a backend must satisfy to serve the Buyers page. */
export interface BuyerListSource {
  loadRows(): Promise<BuyerListRow[]>;
}

/** Deal statuses that mean the pair is still live and awaiting something from the buyer. */
const OPEN_DEAL_STATUSES = new Set([
  'SENT', 'VIEWED', 'INTERESTED', 'WALKTHROUGH_REQUESTED', 'OFFER_RECEIVED', 'COMMITTED',
  'BUYER_SELECTED',
]);

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item); else map.set(k, [item]);
  }
  return map;
}

function locality(p: PropertyListRow): string {
  return [p.city, p.state].filter(Boolean).join(', ') + (p.zip ? ` ${p.zip}` : '');
}

/**
 * Everything the search box can match, pre-lowercased.
 *
 * Phone numbers go in twice — as stored and as bare digits — so typing "5615550198" finds a
 * buyer recorded as "(561) 555-0198" and vice versa. The criteria answers go in as
 * hyphenated tokens ("vacant-okay") because the advanced occupancy and deal-preference
 * filters read them from here rather than widening every list row with twenty more fields.
 */
function buildSearchIndex(
  buyer: Buyer, contacts: BuyerContact[], addresses: string[],
): string {
  const box = readBuyBox(buyer);
  const phones = contacts.flatMap((c) => [c.phone, c.mobilePhone, c.officePhone]).filter(Boolean);
  const criteriaTokens: string[] = [];
  if (buyer.criteria.vacantOkay === 'YES') criteriaTokens.push('vacant-okay');
  if (buyer.criteria.ownerOccupiedOkay === 'YES') criteriaTokens.push('owner-occupied-okay');
  if (buyer.criteria.tenantOccupiedOkay === 'YES') criteriaTokens.push('tenant-occupied-okay');
  return [
    buyerDisplayName(buyer), buyer.organizationName, buyer.website,
    buyer.acquisitionsEmail, buyer.dispositionEmail, buyer.assistantName, buyer.assistantEmail,
    buyer.titleCompany, buyer.attorney, buyer.leadSource,
    ...contacts.map(buyerContactName),
    ...contacts.map((c) => c.role),
    ...contacts.flatMap((c) => [c.email, c.secondaryEmail]),
    ...phones, ...phones.map((p) => p.replace(/\D/g, '')),
    ...box.markets, ...box.counties, ...box.cities, ...box.zipCodes, ...box.propertyTypes,
    ...buyer.buyerTypes, ...buyer.strategies, ...buyer.tags,
    ...buyer.dealPreferences,
    ...criteriaTokens,
    buyer.notes, box.notes,
    // Addresses of connected properties: "who did I send Pine Rd to" is a real search.
    ...addresses,
  ].filter(Boolean).join(' ').toLowerCase();
}

export function toBuyerListRow(input: {
  buyer: Buyer;
  contacts: BuyerContact[];
  matched: BuyerPropertySummary[];
  purchases: BuyerPurchaseSummary[];
  relationships: BuyerPropertyRelationship[];
  activities: BuyerActivity[];
  tasks: FollowUpTask[];
  nowMs: number;
}): BuyerListRow {
  const { buyer, contacts, matched, purchases, relationships, activities, tasks, nowMs } = input;
  const box = readBuyBox(buyer);
  const primary = contacts.find((c) => c.id === buyer.primaryContactId)
    ?? contacts.find((c) => c.isPrimary) ?? contacts[0];

  const phone = primary ? (primary.mobilePhone || primary.phone || primary.officePhone) : '';
  const phoneKind = primary
    ? (primary.mobilePhone ? 'Mobile' : primary.phone ? 'Direct' : primary.officePhone ? 'Office' : '')
    : '';
  const email = primary ? (primary.email || primary.secondaryEmail) : '';

  // "Last contact" is stricter than "last activity": linking a property or fixing a typo is
  // activity, but it is not evidence anyone spoke to this buyer.
  const lastContact = activities
    .filter((a) => isBuyerContactActivity(a.activityType))
    .reduce((max, a) => (a.occurredAt > max ? a.occurredAt : max), '');

  const lastDealSent = relationships
    .reduce((max, r) => (r.sentAt > max ? r.sentAt : max), '');
  const lastPurchase = purchases
    .reduce((max, p) => ((p.closedAt || '') > max ? (p.closedAt || '') : max), '');

  const openTasks = tasks.filter((t) => t.status === 'OPEN');
  const nextTask = [...openTasks].sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
  const nextFollowUpAt = nextTask?.dueAt ?? buyer.nextFollowUpAt ?? '';

  const purchasesLast12Months = purchases.filter((p) => {
    if (!p.closedAt) return false;
    const days = (nowMs - new Date(p.closedAt).getTime()) / 86_400_000;
    return Number.isFinite(days) && days <= 365;
  }).length;

  const capacity = deriveBuyingCapacity({
    proofOfFunds: buyer.proofOfFunds,
    funding: buyer.funding,
    dealsClosed: buyer.dealsClosed ?? (purchases.length || null),
    purchasesLast12Months,
    manual: buyer.buyingCapacity,
    nowMs,
  });

  return {
    id: buyer.id,
    displayName: buyerDisplayName(buyer),
    organizationName: buyer.organizationName,
    logoUrl: buyer.logoUrl,

    primaryContactName: buyerContactName(primary),
    phone,
    phoneKind,
    email,
    website: buyer.website,
    hasPhone: contacts.some((c) => !!(c.phone || c.mobilePhone || c.officePhone)),
    hasEmail: contacts.some((c) => !!(c.email || c.secondaryEmail)) || !!buyer.acquisitionsEmail,

    buyerTypes: buyer.buyerTypes,
    primaryBuyerType: buyer.buyerTypes[0] ?? null,
    intelTier: buyer.intel?.tier ?? null,
    activeStatus: buyer.intel?.activeStatus ?? null,
    activityScore: buyer.intel?.activityScore ?? null,
    strategies: buyer.strategies,
    status: buyer.status,

    markets: box.markets,
    primaryMarket: box.markets[0] ?? '',
    counties: box.counties,
    cities: box.cities,
    zipCodes: box.zipCodes,
    propertyTypes: box.propertyTypes,

    minPurchasePriceCents: box.minPurchasePriceCents,
    maxPurchasePriceCents: box.maxPurchasePriceCents,
    minArvCents: box.minArvCents,
    maxArvCents: box.maxArvCents,
    rehabToleranceMin: box.rehabToleranceMin,
    rehabToleranceMax: box.rehabToleranceMax,
    minimumAssignmentSpreadCents: box.minimumAssignmentSpreadCents,
    preferredCloseDaysMin: box.preferredCloseDaysMin,
    preferredCloseDaysMax: box.preferredCloseDaysMax,

    cashOnly: buyer.criteria.cashOnly,
    financingAllowed: buyer.criteria.financingAllowed,
    hoa: buyer.criteria.hoa,

    purchaseMethods: buyer.funding.purchaseMethods,
    proofOfFundsStatus: effectiveProofOfFundsStatus(buyer.proofOfFunds, nowMs),
    proofOfFundsVerified: proofOfFundsIsVerified(buyer.proofOfFunds, nowMs),
    proofOfFundsAmountCents: buyer.proofOfFunds.verifiedAmountCents,
    buyingCapacity: capacity.capacity,
    buyingCapacityBasis: capacity.basis,

    dealsClosed: buyer.dealsClosed,
    closedRelationshipCount: purchases.length,
    averageAssignmentFeeCents: buyer.averageAssignmentFeeCents ?? averageFee(purchases),
    matchedPropertyCount: matched.length,
    openDealCount: relationships.filter((r) => OPEN_DEAL_STATUSES.has(r.status)).length,
    dealsSentCount: relationships.filter((r) => !!r.sentAt).length,
    passedCount: relationships.filter((r) => r.status === 'PASSED').length,

    lastActivityAt: buyer.lastActivityAt,
    lastContactAt: lastContact,
    lastDealSentAt: lastDealSent,
    lastPurchaseAt: lastPurchase,
    nextFollowUpAt,
    followUpOverdue: !!nextFollowUpAt && new Date(nextFollowUpAt).getTime() < nowMs,
    followUpReason: nextTask?.reason ?? buyer.followUpReason ?? '',
    followUpPriority: buyer.followUpPriority ?? '',

    leadSource: buyer.leadSource,
    tags: buyer.tags,
    preferredContactMethod: buyer.preferredContactMethod,

    archived: buyer.archived,
    createdAt: buyer.createdAt,
    updatedAt: buyer.updatedAt,

    searchIndex: buildSearchIndex(buyer, contacts, matched.map((m) => `${m.address} ${m.locality}`)),
  };
}

/**
 * Average assignment fee ACTUALLY EARNED on closed deals with this buyer.
 *
 * Only closed rows with a recorded fee count. A closed deal whose fee was never entered is
 * excluded from both halves of the average rather than being counted as zero — a zero would
 * silently drag the number down and misrepresent the buyer's value.
 */
function averageFee(purchases: BuyerPurchaseSummary[]): number | null {
  const fees = purchases
    .map((p) => p.assignmentFeeCents)
    .filter((f): f is number => f !== null && Number.isFinite(f));
  if (fees.length === 0) return null;
  return Math.round(fees.reduce((sum, f) => sum + f, 0) / fees.length);
}

export interface BuyerListData {
  rows: BuyerListRow[];
  /** Matched + already-sent properties per buyer, best match first. */
  matchedByBuyer: Map<string, BuyerPropertySummary[]>;
  /** Closed purchases per buyer, newest first. */
  purchasesByBuyer: Map<string, BuyerPurchaseSummary[]>;
  /** Every property row, so callers can offer manual linking without a second read. */
  properties: PropertyListRow[];
}

/**
 * Load every buyer as a list row, with matched properties and purchase history attached.
 *
 * One pass over each store, then in-memory joins and one match computation per
 * buyer × candidate property. The dataset is local and small — the property list already
 * reads every property on every render — so an index would buy nothing but a migration. If
 * the buyer count ever makes this expensive, the fix is to move `scorePropertyAgainstBuyBox`
 * behind a worker or a server, not to store stale scores.
 */
export async function loadBuyerListData(nowMs = Date.now()): Promise<BuyerListData> {
  const [buyers, contacts, relationships, activities, tasks, properties] = await Promise.all([
    repos.buyers.getAll(),
    repos.buyerContacts.getAll(),
    repos.buyerPropertyRelationships.getAll(),
    repos.buyerActivities.getAll(),
    repos.followUpTasks.getAll(),
    loadPropertyListRows(),
  ]);

  const propertyById = new Map(properties.map((p) => [p.id, p]));
  const contactsByBuyer = groupBy(contacts, (c) => c.buyerId);
  const relationshipsByBuyer = groupBy(relationships, (r) => r.buyerId);
  const activitiesByBuyer = groupBy(activities, (a) => a.buyerId);
  const tasksByBuyer = groupBy(
    tasks.filter((t) => !!t.buyerId), (t) => t.buyerId as string,
  );

  const matchedByBuyer = new Map<string, BuyerPropertySummary[]>();
  const purchasesByBuyer = new Map<string, BuyerPurchaseSummary[]>();

  for (const buyer of buyers) {
    const box = readBuyBox(buyer);
    const relations = relationshipsByBuyer.get(buyer.id) ?? [];
    const byPropertyId = new Map(relations.map((r) => [r.propertyId, r]));

    const summaries: BuyerPropertySummary[] = [];
    const purchases: BuyerPurchaseSummary[] = [];

    for (const property of properties) {
      const relationship = byPropertyId.get(property.id);
      const match: MatchResult = scorePropertyAgainstBuyBox(box, property, buyer.criteria);
      // Two ways onto the list: the engine proposed it, or a human put it there. A stored
      // relationship always shows — an operator's judgement is never overruled by a score,
      // and a deal already sent must not vanish because the buy box was edited afterwards.
      const include = !!relationship || isAutoMatch(match, property);
      if (!include) continue;

      summaries.push({
        relationshipId: relationship?.id ?? '',
        propertyId: property.id,
        address: property.address1 || '(no address)',
        locality: locality(property),
        stage: property.pipelineStage,
        estimatedFeeCents: property.estimatedAssignmentFeeCents,
        askingPriceCents: property.askingPriceCents,
        arvCents: property.arvCents,
        status: relationship?.status ?? 'NOT_SENT',
        // A stored relationship keeps the score it was acted on with — INCLUDING a null,
        // which is what a manual link has. Falling back to today's computed score there
        // would dress an operator's own judgement up as an algorithmic one, and would then
        // stamp that invented score onto the record the next time a deal went out.
        matchScore: relationship ? relationship.matchScore : match.score,
        matchReasons: relationship && relationship.matchReasons.length > 0
          ? relationship.matchReasons
          : match.reasons,
        matchBasis: relationship?.matchBasis ?? 'AUTOMATIC',
        manual: relationship?.matchBasis === 'MANUAL',
        sentAt: relationship?.sentAt ?? '',
        respondedAt: relationship?.respondedAt ?? '',
        passedReason: relationship?.passedReason ?? '',
        updatedAt: relationship?.updatedAt ?? property.updatedAt,
      });
    }

    for (const relationship of relations) {
      if (relationship.status !== 'CLOSED') continue;
      const property = propertyById.get(relationship.propertyId);
      if (!property) continue;
      purchases.push({
        relationshipId: relationship.id,
        propertyId: property.id,
        address: property.address1 || '(no address)',
        locality: locality(property),
        propertyType: property.propertyType,
        market: property.market,
        closedAt: relationship.closedAt,
        purchasePriceCents: relationship.purchasePriceCents,
        assignmentFeeCents: relationship.assignmentFeeCents,
      });
    }

    // Live deals first (a package already out ranks a fresh suggestion), then by score.
    // An operator scanning this card is deciding what to do next, and what is already in
    // flight is the thing that needs attention first.
    summaries.sort((a, b) => {
      const aLive = a.status !== 'NOT_SENT' ? 1 : 0;
      const bLive = b.status !== 'NOT_SENT' ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      return (b.matchScore ?? -1) - (a.matchScore ?? -1)
        || b.updatedAt.localeCompare(a.updatedAt);
    });
    purchases.sort((a, b) => (b.closedAt || '').localeCompare(a.closedAt || ''));

    matchedByBuyer.set(buyer.id, summaries);
    purchasesByBuyer.set(buyer.id, purchases);
  }

  const rows = buyers.map((buyer) => toBuyerListRow({
    buyer,
    contacts: contactsByBuyer.get(buyer.id) ?? [],
    matched: matchedByBuyer.get(buyer.id) ?? [],
    purchases: purchasesByBuyer.get(buyer.id) ?? [],
    relationships: relationshipsByBuyer.get(buyer.id) ?? [],
    activities: activitiesByBuyer.get(buyer.id) ?? [],
    tasks: tasksByBuyer.get(buyer.id) ?? [],
    nowMs,
  }));

  return { rows, matchedByBuyer, purchasesByBuyer, properties };
}

export async function loadBuyerListRows(): Promise<BuyerListRow[]> {
  return (await loadBuyerListData()).rows;
}

export const localBuyerListSource: BuyerListSource = {
  loadRows: loadBuyerListRows,
};

/** One buyer's position on a property, as the Deal Workspace's disposition card shows it. */
export interface PropertyBuyerMatch {
  buyer: Buyer;
  match: MatchResult;
  /** Undefined until a deal has been sent or the pair linked by hand. */
  relationship: BuyerPropertyRelationship | undefined;
  /** Best email on file — the primary contact's, else the acquisitions inbox. '' when none. */
  email: string;
  contactName: string;
  /**
   * FIT clears the auto-match line; WEAKER is a near miss shown only to fill the contact
   * list; null is a stored relationship the engine would not propose today (kept because a
   * deal already sent must not vanish).
   */
  fit: FitLevel | null;
  /** Fit score plus the closed-deals bump — the order buyers are put forward in. */
  rank: number;
}

export interface PropertyDispositionView {
  /** The property as the list sees it, so the deal package uses the same numbers. */
  property: PropertyListRow | undefined;
  matches: PropertyBuyerMatch[];
  /**
   * The first buyers to contact about this property, best rank first: real fits before near
   * misses, never a do-not-contact buyer, never one who already passed or went quiet on it.
   */
  recommended: PropertyBuyerMatch[];
  /** Every non-archived buyer on file — tells "none yet" apart from "none of them fit". */
  totalBuyers: number;
}

/**
 * The other direction: which buyers want THIS property.
 *
 * The disposition view's data source, and the mirror image of `loadBuyerListData`. Ranked by
 * match score, with any existing relationship's status attached — so the Property Deal
 * Workspace can show "Sunrise 92% Interested, Atlas 87% Sent, Palm Coast 81% Passed" from one
 * call.
 *
 * A buyer who has already passed sinks below the live candidates regardless of score: a "no"
 * is not a lead, and leaving an 81% pass above a fresh 80% match would put the operator's eye
 * on the one row that cannot go anywhere.
 */
export async function loadMatchedBuyersForProperty(
  propertyId: string, nowMs = Date.now(),
): Promise<PropertyDispositionView> {
  const [buyers, contacts, relationships, properties] = await Promise.all([
    repos.buyers.getAll(),
    repos.buyerContacts.getAll(),
    repos.buyerPropertyRelationships.getAll(),
    loadPropertyListRows(),
  ]);
  const property = properties.find((p) => p.id === propertyId);
  const totalBuyers = buyers.filter((b) => !b.archived).length;
  if (!property) return { property: undefined, matches: [], recommended: [], totalBuyers };

  const byBuyerId = new Map(
    relationships.filter((r) => r.propertyId === propertyId).map((r) => [r.buyerId, r]),
  );
  const contactsByBuyer = groupBy(contacts, (c) => c.buyerId);

  const matches: PropertyBuyerMatch[] = buyers
    .filter((b) => !b.archived || byBuyerId.has(b.id))
    .map((buyer) => {
      const own = contactsByBuyer.get(buyer.id) ?? [];
      const primary = own.find((c) => c.id === buyer.primaryContactId)
        ?? own.find((c) => c.isPrimary) ?? own[0];
      const match = scorePropertyAgainstBuyBox(readBuyBox(buyer), property, buyer.criteria);
      return {
        buyer,
        match,
        relationship: byBuyerId.get(buyer.id),
        email: (primary ? (primary.email || primary.secondaryEmail) : '') || buyer.acquisitionsEmail,
        contactName: buyerContactName(primary),
        fit: fitLevel(match, property),
        rank: recommendationRank(match.score, buyer.dealsClosed),
      };
    })
    // A stored relationship always shows — a deal already sent must not vanish from the
    // property it was sent about because someone later narrowed the buy box. Otherwise a
    // pair shows when it fits, or nearly fits, and the buyer may be contacted at all.
    .filter(({ buyer, fit, relationship }) => (
      !!relationship || (fit !== null && buyer.status !== 'DO_NOT_CONTACT')
    ));

  const dead = (m: PropertyBuyerMatch) => (
    m.relationship?.status === 'PASSED' || m.relationship?.status === 'NO_RESPONSE' ? 1 : 0
  );
  const fitOrder = (m: PropertyBuyerMatch) => (m.fit === 'FIT' ? 0 : m.fit === 'WEAKER' ? 1 : 2);
  matches.sort((a, b) => (
    dead(a) - dead(b)
    || fitOrder(a) - fitOrder(b)
    || b.rank - a.rank
    || a.buyer.displayName.localeCompare(b.buyer.displayName)
  ));

  // Real fits first; near misses only pad the list out to the top-N (owner decision
  // 2026-09-05). "Contact first" means not yet contacted: a pair with a deal already out,
  // and a buyer who passed or went quiet on THIS property, both stay in the full list only.
  const contactable = matches.filter((m) => (
    m.fit !== null && !dead(m) && m.buyer.status !== 'DO_NOT_CONTACT'
    && (!m.relationship || m.relationship.status === 'NOT_SENT')
  ));
  const recommended = [
    ...contactable.filter((m) => m.fit === 'FIT'),
    ...contactable.filter((m) => m.fit === 'WEAKER'),
  ].slice(0, TOP_RECOMMENDATIONS);

  // One list, not two: the recommended pairs lead it so the highlighted rows are contiguous,
  // and everyone else follows in the same order they were already in.
  const recommendedIds = new Set(recommended.map((m) => m.buyer.id));
  const ordered = [...recommended, ...matches.filter((m) => !recommendedIds.has(m.buyer.id))];

  void nowMs;
  return { property, matches: ordered, recommended, totalBuyers };
}

/** Distinct values across the loaded rows, for filter menus that reflect real data. */
export function distinctBuyerValues(rows: BuyerListRow[]): {
  markets: string[]; zips: string[]; cities: string[]; tags: string[]; leadSources: string[];
} {
  const markets = new Set<string>();
  const zips = new Set<string>();
  const cities = new Set<string>();
  const tags = new Set<string>();
  const leadSources = new Set<string>();
  for (const r of rows) {
    for (const m of r.markets) if (m) markets.add(m);
    for (const z of r.zipCodes) if (z) zips.add(z);
    for (const c of r.cities) if (c) cities.add(c);
    for (const t of r.tags) if (t) tags.add(t);
    if (r.leadSource) leadSources.add(r.leadSource);
  }
  const sorted = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b));
  return {
    markets: sorted(markets), zips: sorted(zips), cities: sorted(cities),
    tags: sorted(tags), leadSources: sorted(leadSources),
  };
}
