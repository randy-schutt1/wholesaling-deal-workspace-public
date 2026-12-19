/**
 * Property-list data adapter — the only place the master property database reads storage.
 *
 * It answers one question: "give me every property as a flat, filterable row". Everything
 * downstream (filtering, sorting, paging, rendering) works on `PropertyListRow` and knows
 * nothing about IndexedDB, repositories, or the workspace's entity graph.
 *
 * That is what makes the page backend-replaceable. A Supabase implementation only has to
 * satisfy `PropertyListSource` — one `loadRows()` call — and every filter, sort, saved
 * view and column continues to work untouched. Until then the local adapter loads the
 * whole (small, single-operator) dataset once per invalidation and answers pages from
 * memory; `runPropertyQuery` already has the server-shaped signature for the day the
 * dataset outgrows that.
 *
 * Derived-not-stored values (deal score, assignment fee, price drop, investor keywords)
 * are computed here from the same services the dashboard uses, so the two screens can
 * never disagree about what a property is worth looking at.
 */

import { publicRecordHasHoa } from '../domain/publicRecord';
import type {
  CallSession, Comp, Contact, DistressSignal, DistressSignalKind, EvidenceStatus, FollowUpTask,
  ListingRecord, Property, PropertyContactRole, PropertyLeadSource, PropertyPhoto,
  RecommendedOffer, RepairEstimate, TimelineEvent,
} from '../domain/types';
import { readMotivation } from '../domain/distress';
import { readForeclosureTimeline } from '../domain/foreclosureTimeline';
import { listArvEstimate, readPreForeclosureFacts } from '../domain/preForeclosureFacts';
import { readLeadVerdict } from '../domain/leadVerdict';
import { dayKey } from '../domain/progress';
import { getConfig } from './configService';
import type {
  AssignmentStatus, InvestorKeyword, LeadTemperature, PropertyListRow, SellerMotivation,
} from '../domain/propertyList';
import { INVESTOR_KEYWORDS, leadSourceFilterValue, resolveChannel, sourceKey, sourceLabel } from '../domain/propertyList';
import { valueFromComps } from '../domain/compValuation';
import { computeDealScore } from './dealScoreService';
import { effectiveLeadSources, readLeadIdentity } from '../domain/leadIdentity';
import { repos } from '../storage/repositories/repos';
import { nowIso } from '../utils/util';

/** The contract a backend must satisfy to serve this page. */
export interface PropertyListSource {
  loadRows(opts?: { includeArchived?: boolean }): Promise<PropertyListRow[]>;
}

// ---------------------------------------------------------------------------
// Derivations
// ---------------------------------------------------------------------------

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item); else map.set(k, [item]);
  }
  return map;
}

/**
 * Assignment status. Stored on the property when the operator has set one; otherwise
 * inferred from where the record actually is, so an unmigrated record still sorts and
 * filters sensibly instead of showing as blank.
 */
function assignmentStatusFor(p: Property, feeCents: number | null, scoreValue: number): AssignmentStatus {
  const stored = p.assignmentStatus;
  if (stored) return stored;
  if (p.stage === 'CLOSED') return 'CLOSED';
  if (p.stage === 'DEAD') return 'PASSED';
  if (p.stage === 'UNDER_CONTRACT' || p.stage === 'TITLE_DUE_DILIGENCE') return 'UNDER_CONTRACT';
  if (p.stage === 'DISPOSITION' || p.stage === 'CLOSING') return 'ASSIGNED';
  if (feeCents !== null && scoreValue >= 70) return 'STRONG_CANDIDATE';
  if (feeCents !== null) return 'POTENTIAL';
  return 'NOT_EVALUATED';
}

/**
 * Seller motivation, in order of how well the answer is known.
 *
 *   1. what the operator decided themselves,
 *   2. what the seller said on a completed call, banded by the confidence recorded with it —
 *      a low-confidence note is never upgraded into a "high motivation" filter hit,
 *   3. what the lead sources evidence (D-102),
 *   4. UNKNOWN.
 *
 * Rung 3 is new and it is the one that matters for a list nobody has called yet. Motivation
 * used to come only from calls, so a workspace with 1,334 leads and no calls had a motivation
 * band of UNKNOWN on every row — nothing to triage by, on a screen whose whole job is triage,
 * while 716 evidenced signals sat unread.
 *
 * It stays BELOW the call on purpose: a list saying a property is vacant is weaker evidence
 * than the owner saying they need to sell it.
 */
function motivationFor(
  p: Property, sessions: CallSession[], signals: DistressSignal[],
): SellerMotivation {
  if (p.sellerMotivation) return p.sellerMotivation;
  const latest = [...sessions]
    .filter((s) => s.status === 'COMPLETED' && s.mctp?.motivation?.summary.trim())
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  if (latest) {
    const confidence = latest.mctp.motivation.confidence;
    if (confidence === 'HIGH') return 'HIGH';
    if (confidence === 'MEDIUM') return 'MEDIUM';
    if (confidence === 'LOW') return 'LOW';
  }
  return readMotivation(signals).band;
}

/**
 * Lead temperature: a stored operator judgement when present, otherwise derived from
 * outcomes. Reaching someone who wants an offer is hot; an explicit no is cold.
 */
function temperatureFor(p: Property, sessions: CallSession[]): LeadTemperature {
  const stored = p.leadTemperature;
  if (stored) return stored;
  const completed = sessions.filter((s) => s.status === 'COMPLETED');
  if (completed.length === 0) return 'UNKNOWN';
  const outcomes = new Set(completed.flatMap((s) => s.outcomes));
  if (outcomes.has('NOT_INTERESTED') || outcomes.has('DO_NOT_CONTACT')
    || outcomes.has('PROPERTY_UNAVAILABLE') || outcomes.has('PASS')) return 'COLD';
  if (outcomes.has('WRITTEN_OFFER_REQUESTED') || outcomes.has('COUNTER_RECEIVED')
    || outcomes.has('INTERESTED_NEEDS_ANALYSIS') || outcomes.has('VERBAL_OFFER_MADE')) return 'HOT';
  if (outcomes.has('SELLER_REACHED') || outcomes.has('AGENT_REACHED')
    || outcomes.has('CALLBACK_REQUESTED') || outcomes.has('FOLLOW_UP_REQUIRED')) return 'WARM';
  return 'COLD';
}

/**
 * The largest reduction recorded in a listing's append-only price history, as an amount
 * and a percentage of the original price. Increases are not drops and return null.
 */
function priceDropFor(listing: ListingRecord | undefined): { cents: number | null; percent: number | null } {
  if (!listing) return { cents: null, percent: null };
  const original = listing.originalPriceCents;
  const current = listing.currentPriceCents;
  if (original === null || current === null || original <= 0) return { cents: null, percent: null };
  const drop = original - current;
  if (drop <= 0) return { cents: null, percent: null };
  return { cents: drop, percent: Math.round((drop / original) * 1000) / 10 };
}

/** Whole-word-ish match of the investor-signal vocabulary in listing remarks and notes. */
function investorKeywordsIn(text: string): InvestorKeyword[] {
  if (!text.trim()) return [];
  const hay = text.toLowerCase();
  return INVESTOR_KEYWORDS.filter((k) => hay.includes(k));
}

/** Weakest evidence status across the values an offer actually depends on. */
const EVIDENCE_RANK: Record<EvidenceStatus, number> = {
  VERIFIED: 3, REPORTED: 2, ESTIMATED: 1, UNKNOWN: 0,
};

function weakestEvidence(statuses: EvidenceStatus[]): EvidenceStatus {
  return statuses.reduce<EvidenceStatus>(
    (worst, s) => (EVIDENCE_RANK[s] < EVIDENCE_RANK[worst] ? s : worst),
    'VERIFIED',
  );
}

function contactName(c: Contact | undefined): string {
  if (!c) return '';
  const person = [c.firstName, c.lastName].filter(Boolean).join(' ').trim();
  return person || c.company;
}

/** Boolean features are only true when a source actually says so — never guessed. */
function mentions(text: string, ...terms: string[]): boolean {
  const hay = text.toLowerCase();
  return terms.some((t) => hay.includes(t));
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

interface Bundle {
  properties: Property[];
  roles: PropertyContactRole[];
  contacts: Contact[];
  listings: ListingRecord[];
  tasks: FollowUpTask[];
  sessions: CallSession[];
  recommended: RecommendedOffer[];
  comps: Comp[];
  repairs: RepairEstimate[];
  events: TimelineEvent[];
  photos: PropertyPhoto[];
  runs: { propertyId: string; runNumber: number; selectedArvCents: number }[];
  opinions: { propertyId: string; createdAt: string; arvLikelyCents: number | null }[];
  signals: DistressSignal[];
  leadSources: PropertyLeadSource[];
}

async function loadBundle(): Promise<Bundle> {
  const [
    properties, roles, contacts, listings, tasks, sessions, recommended, comps, repairs,
    events, photos, runs, opinions, signals, leadSources,
  ] = await Promise.all([
    repos.properties.getAll(), repos.propertyContactRoles.getAll(), repos.contacts.getAll(),
    repos.listingRecords.getAll(), repos.followUpTasks.getAll(), repos.callSessions.getAll(),
    repos.recommendedOffers.getAll(), repos.comps.getAll(), repos.repairEstimates.getAll(),
    repos.timelineEvents.getAll(), repos.propertyPhotos.getAll(), repos.analysisRuns.getAll(),
    repos.valuationInputs.getAll(),
    // The fourteenth store. Small (hundreds of rows) and the only thing on this screen that
    // can rank a lead nobody has called yet.
    repos.distressSignals.getAll(),
    // Which lists each property has appeared in. The property carries a COUNT already; the
    // records are what let the list answer "which file", and which one is the corroboration.
    repos.propertyLeadSources.getAll(),
  ]);
  return { properties, roles, contacts, listings, tasks, sessions, recommended, comps, repairs, events, photos, runs, opinions, signals, leadSources };
}

function toRow(p: Property, index: Indexes, nowMs: number, today: string): PropertyListRow {
  const propertyRoles = index.rolesByProperty.get(p.id) ?? [];
  const primaryRole = propertyRoles.find((r) => r.isPrimary) ?? propertyRoles[0];
  const linkedContacts = propertyRoles
    .map((r) => index.contactById.get(r.contactId))
    .filter((c): c is Contact => !!c);
  const sellerRole = propertyRoles.find((r) => r.role === 'SELLER' || r.role === 'CO_OWNER');
  const agentRole = propertyRoles.find((r) => r.role === 'LISTING_AGENT');

  const listing = (index.listingsByProperty.get(p.id) ?? [])
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const propertyComps = index.compsByProperty.get(p.id) ?? [];
  const sessions = index.sessionsByProperty.get(p.id) ?? [];
  const completedCalls = sessions.filter((s) => s.status === 'COMPLETED');
  const openTasks = (index.tasksByProperty.get(p.id) ?? [])
    .filter((t) => t.status === 'OPEN')
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const nextTask = openTasks[0];
  // Only ACTIVE signals rank a lead. A signal resolved because the property is no longer
  // vacant is history, not a reason to call today (D-102).
  const signals = (index.signalsByProperty.get(p.id) ?? []).filter((x) => x.status === 'ACTIVE');
  const distressKinds = [...new Set(signals.map((x) => x.kind))] as DistressSignalKind[];
  const leadSources = index.leadSourcesByProperty.get(p.id) ?? [];
  // Every signal, not only ACTIVE ones: a RESOLVED pre-foreclosure is the operator saying the
  // clock has stopped, and the timeline has to see it to honour it.
  const timeline = readForeclosureTimeline({
    sources: leadSources, signals: index.signalsByProperty.get(p.id) ?? [], today,
  });
  // Both spellings of a file are searchable — the friendly list name an operator recognises
  // and the filename on disk — because either is what they will type.
  const sourceFiles = [...new Set(
    leadSources.flatMap((x) => [x.listName, x.originalSourceFile]).filter(Boolean),
  )];
  // D-150: names from the sources that still count — a withdrawn source no longer matches a filter.
  const effectiveSources = effectiveLeadSources(leadSources);
  const leadSourceNames = [...new Set(
    [p.source, p.latestLeadSource ?? '', ...effectiveSources.map((x) => x.leadSource)].map((n) => n.trim()).filter(Boolean),
  )];
  const identity = readLeadIdentity({
    property: p,
    sources: leadSources,
    listings: (index.listingsByProperty.get(p.id) ?? []).map((l) => ({ listingId: l.id, observations: l.fsboObservations ?? [] })),
    roles: propertyRoles,
    today,
  });
  // The batch that created the property counts too: a property imported before lead-source
  // records existed has no source record but still came from a run.
  const importBatchIds = [...new Set(
    [...leadSources.map((x) => x.importBatchId), p.importBatchId].filter(Boolean),
  )];
  const repair = (index.repairsByProperty.get(p.id) ?? [])
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

  // ARV: a frozen analysis run wins over a standalone opinion — the same precedence the
  // workspace and the dashboard use.
  const latestRun = (index.runsByProperty.get(p.id) ?? [])
    .sort((a, b) => b.runNumber - a.runNumber)[0];
  const latestOpinion = (index.opinionsByProperty.get(p.id) ?? [])
    .filter((v) => v.arvLikelyCents !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  // A pre-foreclosure list's estimate is the last rung (D-132), after every real valuation — the
  // same order the workspace uses, so the list column and the deal page show the same ARV.
  const arvCents = latestRun?.selectedArvCents ?? latestOpinion?.arvLikelyCents
    ?? valueFromComps(propertyComps, 'RENOVATED', p.sqft.value).valueCents
    ?? listArvEstimate(readPreForeclosureFacts(leadSources))?.cents ?? null;

  const recommended = p.currentRecommendedOfferId
    ? index.recommendedById.get(p.currentRecommendedOfferId)
    : undefined;
  const estimatedOfferCents = recommended?.recommendedAmountCents ?? null;

  // Assignment fee = what an end buyer would pay as-is, less what we would pay. Both must
  // be known; a "fee" invented from one side of the trade would be a fiction.
  const asIs = valueFromComps(propertyComps, 'AS_IS', p.sqft.value);
  const rawFee = estimatedOfferCents !== null && asIs.valueCents !== null
    ? asIs.valueCents - estimatedOfferCents : null;
  const estimatedAssignmentFeeCents = rawFee !== null && rawFee > 0 ? rawFee : null;

  const askingPriceCents = p.askingPriceCents.value;
  const sqft = p.sqft.value;
  const repairEstimateCents = repair?.totalCents ?? null;

  const lastActivityAt = (index.eventsByProperty.get(p.id) ?? [])
    .reduce((m, e) => (e.occurredAt > m ? e.occurredAt : m), '');
  const lastContactAt = completedCalls.reduce((m, s) => (s.endedAt > m ? s.endedAt : m), '');

  const dealScore = computeDealScore({
    propertyId: p.id,
    stage: p.stage,
    askingCents: askingPriceCents,
    estimatedOfferCents,
    potentialFeeCents: estimatedAssignmentFeeCents,
    arvCents,
    sqft,
    hasRepairEstimate: !!repair,
    hasReachableContact: linkedContacts.some((c) => c.phones.length > 0 || c.emails.length > 0),
    doNotContact: p.doNotContact,
    attempts: completedCalls.filter((s) => s.direction === 'OUTBOUND').length,
    lastActivityAt,
    priority: p.priority,
  });

  const drop = priceDropFor(listing);
  const remarks = `${listing?.remarks ?? ''} ${p.notes}`;
  const featureText = `${remarks} ${Object.values(p.rawSourceData ?? {}).join(' ')}`;

  const ownerName = contactName(index.contactById.get(sellerRole?.contactId ?? ''))
    || contactName(primaryRole ? index.contactById.get(primaryRole.contactId) : undefined);
  const sellerName = contactName(index.contactById.get(sellerRole?.contactId ?? ''));
  const agentName = contactName(index.contactById.get(agentRole?.contactId ?? ''));

  const fullAddress = `${p.address1}${p.unit ? `, ${p.unit}` : ''}`;

  const searchIndex = [
    p.address1, p.unit, p.city, p.state, p.zip, p.county, p.apn, p.market, p.campaign,
    p.source, ownerName, sellerName, agentName, ...p.tags,
    ...linkedContacts.flatMap((c) => [
      c.firstName, c.lastName, c.company,
      ...c.phones.map((x) => x.number), ...c.emails.map((x) => x.email),
    ]),
  ].filter(Boolean).join(' ').toLowerCase();

  const daysOnMarket = listing?.daysOnMarket ?? null;

  return {
    id: p.id,
    address1: p.address1,
    unit: p.unit,
    fullAddress,
    city: p.city,
    state: p.state,
    zip: p.zip,
    county: p.county,
    apn: p.apn,
    market: p.market,
    campaign: p.campaign,
    // Absent on anything created before D-087, and an absent answer is not a guess at FOR_SALE.
    listingKind: p.listingKind ?? 'UNKNOWN',
    archived: !!p.archived,
    favorite: !!p.favoritedAt,
    favoritedAt: p.favoritedAt ?? '',

    ownerName,
    sellerName,
    agentName,
    hasReachableContact: linkedContacts.some((c) => c.phones.length > 0 || c.emails.length > 0),
    hasPhone: linkedContacts.some((c) => !c.doNotContact && c.phones.length > 0),
    doNotContact: p.doNotContact,
    // Distinct KINDS, matching `readMotivation`'s count and the badge the row renders. Three
    // lists reporting the same absentee owner is one reason to sell with three sources, and
    // the two numbers on the same row must not disagree about which they are counting.
    distressSignalCount: distressKinds.length,
    distressKinds,
    auctionDate: timeline.auctionDate,
    daysToAuction: timeline.daysToAuction,
    foreclosureUrgency: timeline.urgency,
    leadVerdict: readLeadVerdict({ stage: p.stage, deadReason: p.deadReason, sources: leadSources, timeline, keep: p.verdictKeep }),

    propertyType: p.propertyType,
    source: p.source,
    sourceKey: sourceKey(p.source),
    // Provenance projection. A record written before lead sources existed has no `latest*`
    // fields and reads as a single-source property — which is exactly what it is.
    channel: resolveChannel(p),
    latestLeadSource: p.latestLeadSource || p.source,
    latestSourceKey: sourceKey(p.latestLeadSource || p.source),
    leadSourceCount: p.leadSourceCount && p.leadSourceCount > 0 ? p.leadSourceCount : 1,
    sourceFiles,
    leadSourceNames,
    identity,
    importBatchIds,
    pipelineStage: p.stage,
    assignmentStatus: assignmentStatusFor(p, estimatedAssignmentFeeCents, dealScore.value),
    priority: p.priority,
    tags: p.tags,

    askingPriceCents,
    askingEvidence: p.askingPriceCents.evidenceStatus,
    estimatedOfferCents,
    estimatedAssignmentFeeCents,
    arvCents,
    repairEstimateCents,
    repairCostPerSqftCents: repairEstimateCents !== null && sqft !== null && sqft > 0
      ? Math.round(repairEstimateCents / sqft) : null,
    askingToArvPct: askingPriceCents !== null && arvCents !== null && arvCents > 0
      ? Math.round((askingPriceCents / arvCents) * 1000) / 10 : null,
    estimatedEquityCents: askingPriceCents !== null && arvCents !== null
      ? arvCents - askingPriceCents : null,

    sqft,
    beds: p.beds.value,
    baths: p.baths.value,
    yearBuilt: p.yearBuilt.value,
    lotSize: p.lotSize.value,
    occupancy: p.occupancyStatus.value,
    hasPool: mentions(featureText, 'pool'),
    hasGarage: mentions(featureText, 'garage', 'carport'),
    // A stated public-record answer (D-156) beats sniffing the remarks, which read "no HOA!" as one.
    hasHoa: publicRecordHasHoa(p.publicRecord) ?? mentions(featureText, 'hoa', 'homeowners association'),

    daysOnMarket,
    priceDropCents: drop.cents,
    priceDropPercent: drop.percent,
    listingDate: listing?.observedAt ?? '',
    listingStatus: listing?.status ?? '',
    onMarket: !!listing && !/sold|closed|withdrawn|expired|off.?market/i.test(listing.status),
    hasListingAgent: !!agentRole,
    investorKeywords: investorKeywordsIn(remarks),

    dealScore,
    motivation: motivationFor(p, sessions, signals),
    leadTemperature: temperatureFor(p, sessions),
    contacted: completedCalls.length > 0,
    sellerResponded: completedCalls.some((s) => s.outcomes.some(
      (o) => o === 'SELLER_REACHED' || o === 'AGENT_REACHED' || o === 'COUNTER_RECEIVED'
        || o === 'CALLBACK_REQUESTED' || o === 'INTERESTED_NEEDS_ANALYSIS',
    )),
    nextFollowUpAt: nextTask?.dueAt ?? '',
    followUpOverdue: !!nextTask && new Date(nextTask.dueAt).getTime() < nowMs,
    hasNextAction: !!nextTask,
    lastContactAt,
    attempts: completedCalls.filter((s) => s.direction === 'OUTBOUND').length,
    hasComps: propertyComps.some((c) => c.included),
    hasRepairEstimate: !!repair,
    hasArv: arvCents !== null,
    offerCalculated: estimatedOfferCents !== null,
    evidenceConfidence: weakestEvidence([
      p.askingPriceCents.evidenceStatus, p.sqft.evidenceStatus, p.beds.evidenceStatus,
    ]),

    createdAt: p.createdAt,
    updatedAt: p.updatedAt,

    coverThumb: index.coverByProperty.get(p.id),
    searchIndex,
  };
}

interface Indexes {
  rolesByProperty: Map<string, PropertyContactRole[]>;
  contactById: Map<string, Contact>;
  listingsByProperty: Map<string, ListingRecord[]>;
  compsByProperty: Map<string, Comp[]>;
  sessionsByProperty: Map<string, CallSession[]>;
  tasksByProperty: Map<string, FollowUpTask[]>;
  repairsByProperty: Map<string, RepairEstimate[]>;
  eventsByProperty: Map<string, TimelineEvent[]>;
  runsByProperty: Map<string, Bundle['runs']>;
  opinionsByProperty: Map<string, Bundle['opinions']>;
  recommendedById: Map<string, RecommendedOffer>;
  coverByProperty: Map<string, Blob>;
  signalsByProperty: Map<string, DistressSignal[]>;
  leadSourcesByProperty: Map<string, PropertyLeadSource[]>;
}

/**
 * One pass per store to build lookup maps. Without this the assembly is quadratic — with a
 * few thousand properties a per-row `.filter()` over every store is the difference between
 * a list that opens instantly and one that visibly stalls.
 */
function buildIndexes(b: Bundle): Indexes {
  const coverByProperty = new Map<string, Blob>();
  for (const photo of [...b.photos].sort((a, c) => a.sortOrder - c.sortOrder)) {
    if (photo.isCover || !coverByProperty.has(photo.propertyId)) {
      coverByProperty.set(photo.propertyId, photo.thumbnail);
    }
  }
  return {
    rolesByProperty: groupBy(b.roles, (r) => r.propertyId),
    contactById: new Map(b.contacts.map((c) => [c.id, c])),
    listingsByProperty: groupBy(b.listings, (l) => l.propertyId),
    compsByProperty: groupBy(b.comps, (c) => c.propertyId),
    sessionsByProperty: groupBy(b.sessions, (s) => s.propertyId),
    tasksByProperty: groupBy(b.tasks, (t) => t.propertyId),
    repairsByProperty: groupBy(b.repairs, (r) => r.propertyId),
    eventsByProperty: groupBy(b.events, (e) => e.propertyId),
    runsByProperty: groupBy(b.runs, (r) => r.propertyId),
    opinionsByProperty: groupBy(b.opinions, (o) => o.propertyId),
    recommendedById: new Map(b.recommended.map((r) => [r.id, r])),
    coverByProperty,
    signalsByProperty: groupBy(b.signals, (x) => x.propertyId),
    leadSourcesByProperty: groupBy(b.leadSources, (x) => x.propertyId),
  };
}

/** The local IndexedDB implementation of `PropertyListSource`. */
export const localPropertyListSource: PropertyListSource = {
  // Archived rows are opt-in rather than filtered downstream: the cohort walk, the realtor
  // link dialog and the related-property counts all read this and none of them wants them.
  async loadRows(opts?: { includeArchived?: boolean }): Promise<PropertyListRow[]> {
    const [bundle, cfg] = await Promise.all([loadBundle(), getConfig()]);
    const index = buildIndexes(bundle);
    const nowMs = Date.now();
    // The operator's calendar day, so "auction tomorrow" turns over at their midnight.
    const today = dayKey(new Date(nowMs), cfg.timezone);
    return bundle.properties
      .filter((p) => opts?.includeArchived || !p.archived)
      .map((p) => toRow(p, index, nowMs, today));
  },
};

/** Convenience wrapper so components import a function, not an object. */
export function loadPropertyListRows(
  opts?: { includeArchived?: boolean },
): Promise<PropertyListRow[]> {
  return localPropertyListSource.loadRows(opts);
}

/** Distinct values present in the dataset, for filter menus that should show only real options. */
export function distinctValues(rows: PropertyListRow[]): {
  markets: string[]; counties: string[]; cities: string[]; states: string[]; tags: string[];
  sourceFiles: string[];
  /** Lead sources present, one option per distinct filter value, most-used first (D-139). */
  leadSources: { value: string; label: string; count: number }[];
} {
  const uniq = (values: string[]) => [...new Set(values.filter(Boolean))].sort();
  return {
    markets: uniq(rows.map((r) => r.market)),
    counties: uniq(rows.map((r) => r.county)),
    cities: uniq(rows.map((r) => r.city)),
    states: uniq(rows.map((r) => r.state)),
    tags: uniq(rows.flatMap((r) => r.tags)),
    // Every list in the workspace, so "which spreadsheet did this come from" is a pick from
    // what is actually there rather than a filename the operator has to remember.
    sourceFiles: uniq(rows.flatMap((r) => r.sourceFiles)),
    leadSources: leadSourceOptions(rows),
  };
}

/** One option per lead source in the workspace, counted by property, most-used first. */
export function leadSourceOptions(rows: Pick<PropertyListRow, 'leadSourceNames'>[]): { value: string; label: string; count: number }[] {
  const byValue = new Map<string, { value: string; label: string; count: number }>();
  for (const row of rows) {
    const seen = new Set<string>();
    for (const name of row.leadSourceNames) {
      const value = leadSourceFilterValue(name);
      const k = value.toLowerCase();
      if (!value || seen.has(k)) continue;
      seen.add(k);
      const held = byValue.get(k);
      if (held) held.count += 1; else byValue.set(k, { value, label: sourceLabel(name), count: 1 });
    }
  }
  return [...byValue.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** ISO timestamp helper re-exported so callers do not reach past this module for "now". */
export { nowIso };
