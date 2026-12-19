/**
 * Analytics domain — the measurement layer's read model.
 *
 * Nothing here stores anything and nothing here is entered by hand. Every number is folded
 * out of records the operator already produces by working: completed calls, offer events,
 * dated contract and closing milestones, buyer commitments and transactions. That is the
 * whole design constraint — a metric that needs its own data entry is a metric that will be
 * wrong within a fortnight.
 *
 * Three rules shape the module:
 *
 *   1. **`deriveProgress` is the counting authority.** Leads, dials, quality conversations,
 *      offers, contracts and closings are taken from its activities rather than recounted
 *      here, because it already owns the rules that make those counts correct — the offer
 *      letter and the offer event are one offer, a pre-emptive rejection is not an offer
 *      (D-104), and anything a CORRECTION event retracted does not count at all. A second
 *      implementation of those rules would disagree with the progress panel inside a week.
 *      This module adds only what `deriveProgress` does not answer: contacts, buyer
 *      commitments, money received, and every dimension the events are sliced by.
 *
 *   2. **Every event is dated by its own immutable stamp, never by current state.** A dial is
 *      dated by when the call ended, a contract by the date it was signed, a closing by the
 *      date it closed, a payment by the date it funded. Re-staging a lead, re-importing it or
 *      correcting its address cannot move a past dial into a different week.
 *
 *   3. **Attribution uses the ORIGINAL touch.** `Property.source` and `Property.channel`
 *      describe the first source that produced the lead and by contract never churn, which is
 *      exactly what "which channel produced this deal" has to mean. Geography, property type
 *      and listing kind are facts about the house. None of them is recomputed from whatever
 *      the record says today.
 *
 * Period keys are day strings in the operator's configured timezone, the same ones the
 * progress panel uses, so a call made at 11pm belongs to the day the operator made it.
 */

import type {
  BuyerCallSession, BuyerPropertyRelationship, CallSession, DistressSignal, Property,
  PropertyContactRole, RealtorCallSession, RealtorPropertyRelationship, Transaction,
} from './types';
import type { DateRange } from './dashboard';
import type { ProgressActivity } from './progress';
import { dayKey } from './progress';
import { isContactMade } from './callOutcomes';
import {
  PROPERTY_TYPE_LABELS, channelLabel, resolveChannel, sourceKey, sourceLabel,
} from './propertyList';
import type { LeadChannel, PropertySource } from './propertyList';
import { DISTRESS_LABELS } from './distress';

// ---------------------------------------------------------------------------
// The funnel
// ---------------------------------------------------------------------------

/**
 * One step of the acquisition funnel. `LEAD` is deliberately outside it: a lead is inventory,
 * not an action, and putting it at the top of the funnel makes every rate below it a function
 * of how much list was bought rather than of how the work went. It is carried as a column in
 * the breakdown table instead, where it says how much of a segment has been worked at all.
 */
export type AnalyticsStep =
  | 'LEAD' | 'DIAL' | 'CONTACT' | 'QUALITY' | 'OFFER' | 'CONTRACT' | 'BUYER' | 'CLOSED' | 'PAID';

/** The displayed funnel, in order. Each step's denominator is the step above it. */
export const FUNNEL_STEPS: AnalyticsStep[] = [
  'DIAL', 'CONTACT', 'QUALITY', 'OFFER', 'CONTRACT', 'BUYER', 'CLOSED', 'PAID',
];

export const STEP_LABELS: Record<AnalyticsStep, string> = {
  LEAD: 'Leads', DIAL: 'Dials', CONTACT: 'Contacts', QUALITY: 'Quality conversations',
  OFFER: 'Offers', CONTRACT: 'Contracts', BUYER: 'Buyer secured', CLOSED: 'Closed',
  PAID: 'Paid',
};

/** Short forms for tight columns. */
export const STEP_SHORT_LABELS: Record<AnalyticsStep, string> = {
  LEAD: 'Leads', DIAL: 'Dials', CONTACT: 'Contacts', QUALITY: 'Quality', OFFER: 'Offers',
  CONTRACT: 'Contracts', BUYER: 'Buyer', CLOSED: 'Closed', PAID: 'Paid',
};

/**
 * What each step counts, in the operator's words. Shown in the UI beside the funnel: a
 * conversion rate whose definition is not on screen is a number people argue with.
 */
export const STEP_DEFINITIONS: Record<AnalyticsStep, string> = {
  LEAD: 'A property entering the workspace for the first time.',
  DIAL: 'One completed outbound call attempt with a recorded outcome — seller calls and agent calls. Buyer/disposition calls are not acquisition outreach and are not counted.',
  CONTACT: 'A dial where the intended party actually spoke to you. Voicemail, no answer, wrong number, unreachable, a gatekeeper and "call back Thursday" are attempts, not contacts.',
  QUALITY: 'A conversation you confirmed at close-out gathered real motivation, property or deal information.',
  OFFER: 'The first documented outbound offer or counter with an amount on a property, however it was delivered. Being refused a hearing before a number was presented is counted separately and is not an offer.',
  CONTRACT: 'A fully executed purchase agreement, on the date it was signed.',
  BUYER: 'A buyer committed to the deal, on the date they committed.',
  CLOSED: 'The transaction completed, on its actual closing date.',
  PAID: 'Assignment proceeds actually received. Never a planned or expected fee.',
};

export interface FunnelEvent {
  /** `${step}:${sourceId}` — stable, so a re-fold never double-counts. */
  id: string;
  step: AnalyticsStep;
  /** '' for an agent call that names no property. Such events count, unattributed. */
  propertyId: string;
  /** Day key in the operator's timezone — the canonical period bucket. */
  day: string;
  /** Money actually received. Only ever set on PAID. */
  valueCents: number | null;
}

// ---------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------

/**
 * Who was on the other side of the deal.
 *
 * Derived, not stored — nothing in the workspace has an FSBO field, and adding one would ask
 * the operator to restate what the contact records already say. A property with an agent
 * contact or an agent relationship is agent-listed; one with a seller or landlord contact and
 * no agent is owner-direct; one with neither is unknown, which is a real answer and is never
 * rendered as FSBO.
 */
export type Counterparty = 'AGENT' | 'OWNER_DIRECT' | 'UNKNOWN';

export const COUNTERPARTY_LABELS: Record<Counterparty, string> = {
  AGENT: 'Agent-listed', OWNER_DIRECT: 'Owner direct / FSBO', UNKNOWN: 'Unknown',
};

export type SegmentDimension =
  | 'CHANNEL' | 'COUNTERPARTY' | 'SIGNAL' | 'SOURCE' | 'MARKET' | 'STATE' | 'COUNTY' | 'CITY'
  | 'ZIP' | 'PROPERTY_TYPE';

export const SEGMENT_DIMENSIONS: SegmentDimension[] = [
  'CHANNEL', 'COUNTERPARTY', 'SIGNAL', 'SOURCE', 'MARKET', 'STATE', 'COUNTY', 'CITY', 'ZIP',
  'PROPERTY_TYPE',
];

export const SEGMENT_DIMENSION_LABELS: Record<SegmentDimension, string> = {
  CHANNEL: 'On / off-market', COUNTERPARTY: 'Agent vs FSBO', SIGNAL: 'Seller signal',
  SOURCE: 'Lead source', MARKET: 'Market', STATE: 'State', COUNTY: 'County', CITY: 'City',
  ZIP: 'ZIP code', PROPERTY_TYPE: 'Property type',
};

/**
 * Dimensions where one lead legitimately belongs to more than one segment.
 *
 * A property can be both a pre-foreclosure and an absentee owner, and forcing it into one
 * bucket would be a made-up choice. The consequence is that those rows overlap and do not sum
 * to the total, which the table has to say out loud rather than quietly present a column of
 * numbers that does not add up.
 */
export const MULTI_VALUED_DIMENSIONS: SegmentDimension[] = ['SIGNAL'];

export const UNKNOWN_SEGMENT = 'Unknown';

export interface LeadDimensions {
  propertyId: string;
  /** Address line for display in the deals list. Never a segment value. */
  label: string;
  /**
   * The stored keys behind the display labels, kept so a segment can hand the operator the
   * exact set of records it counted. A table row that cannot open what it is describing is a
   * dead end, and the property list already filters on every one of these.
   */
  channelKey: LeadChannel;
  sourceCode: PropertySource | '';
  propertyTypeKey: string;
  market: string;
  channel: string;
  counterparty: string;
  source: string;
  state: string;
  county: string;
  city: string;
  zip: string;
  propertyType: string;
  /** Every ACTIVE distress signal on the lead, as labels. Empty means none recorded. */
  signals: string[];
}

function orUnknown(value: string): string {
  const v = value.trim();
  return v || UNKNOWN_SEGMENT;
}

/** The segment value(s) a lead falls into for one dimension. Never empty. */
export function segmentValues(dim: SegmentDimension, lead: LeadDimensions | undefined): string[] {
  if (!lead) return [UNKNOWN_SEGMENT];
  switch (dim) {
    case 'CHANNEL': return [lead.channel];
    case 'COUNTERPARTY': return [lead.counterparty];
    case 'SOURCE': return [lead.source];
    case 'MARKET': return [lead.market];
    case 'STATE': return [lead.state];
    case 'COUNTY': return [lead.county];
    case 'CITY': return [lead.city];
    case 'ZIP': return [lead.zip];
    case 'PROPERTY_TYPE': return [lead.propertyType];
    case 'SIGNAL': return lead.signals.length ? lead.signals : ['No signal recorded'];
  }
}

/**
 * Where a segment's records live, as a property-list URL — or '' when the list cannot express
 * the filter.
 *
 * Deliberately '' rather than an approximation for the two dimensions with no equivalent
 * filter: seller signal (the list can only ask whether a property has ANY distress signal, not
 * which kind) and counterparty (it can ask whether a listing agent is recorded, which is not
 * the same question). A link that lands on nearly the right set is worse than no link, because
 * the operator would reconcile the two counts and find them different.
 *
 * A segment whose value is Unknown links only where "unknown" is itself a filterable answer:
 * channel has an UNKNOWN option, an empty city does not.
 */
export function segmentHref(dim: SegmentDimension, lead: LeadDimensions | undefined): string {
  if (!lead) return '';
  const geo = (key: string, value: string) => (
    value === UNKNOWN_SEGMENT ? '' : `/properties?${key}=${encodeURIComponent(value)}`
  );
  switch (dim) {
    case 'CHANNEL': return `/properties?channel=${lead.channelKey}`;
    case 'SOURCE': return lead.sourceCode ? `/properties?source=${lead.sourceCode}` : '';
    case 'PROPERTY_TYPE': return `/properties?type=${lead.propertyTypeKey}`;
    case 'MARKET': return geo('market', lead.market);
    case 'STATE': return geo('state', lead.state);
    case 'COUNTY': return geo('county', lead.county);
    case 'CITY': return geo('city', lead.city);
    case 'ZIP': return geo('zip', lead.zip);
    case 'SIGNAL':
    case 'COUNTERPARTY':
      return '';
  }
}

// ---------------------------------------------------------------------------
// Dataset assembly
// ---------------------------------------------------------------------------

export interface AnalyticsInput {
  properties: Property[];
  propertyContactRoles: PropertyContactRole[];
  realtorRelationships: RealtorPropertyRelationship[];
  distressSignals: DistressSignal[];
  calls: CallSession[];
  realtorCalls: RealtorCallSession[];
  buyerCalls: BuyerCallSession[];
  buyerRelationships: BuyerPropertyRelationship[];
  transactions: Transaction[];
  /** `deriveProgress(...).activities` — already void-aware and already deduped. */
  progress: ProgressActivity[];
  timezone: string;
}

/** Something the operator should know about the numbers before acting on them. */
export interface DataQualityNote {
  id: string;
  title: string;
  detail: string;
}

export interface AnalyticsDataset {
  events: FunnelEvent[];
  /** One entry per property that exists. Lookup for attribution. */
  dimensions: Map<string, LeadDimensions>;
  notes: DataQualityNote[];
  timezone: string;
}

const AGENT_ROLES = new Set(['LISTING_AGENT', 'BUYER_AGENT', 'BROKER']);
const OWNER_ROLES = new Set(['SELLER', 'CO_OWNER', 'LANDLORD']);

/**
 * Counterparty from the records that already exist, in order of how much they prove.
 *
 * An explicit FSBO tag (written by the listing capture when the portal said "for sale by
 * owner") is the strongest statement anyone has made and wins. After that, a linked agent
 * beats an owner contact: a property with both is agent-listed, because the agent is who the
 * call goes through.
 */
export function deriveCounterparty(
  property: Property, roles: PropertyContactRole[], hasRealtorLink: boolean,
): Counterparty {
  if (property.tags.some((t) => t.trim().toUpperCase() === 'FSBO')) return 'OWNER_DIRECT';
  if (hasRealtorLink || roles.some((r) => AGENT_ROLES.has(r.role))) return 'AGENT';
  if (roles.some((r) => OWNER_ROLES.has(r.role))) return 'OWNER_DIRECT';
  return 'UNKNOWN';
}

function buildDimensions(input: AnalyticsInput): Map<string, LeadDimensions> {
  const rolesByProperty = new Map<string, PropertyContactRole[]>();
  for (const r of input.propertyContactRoles) {
    const list = rolesByProperty.get(r.propertyId);
    if (list) list.push(r); else rolesByProperty.set(r.propertyId, [r]);
  }
  const realtorLinked = new Set(input.realtorRelationships.map((r) => r.propertyId));
  const signalsByProperty = new Map<string, string[]>();
  for (const s of input.distressSignals) {
    if (s.status !== 'ACTIVE') continue;
    const label = DISTRESS_LABELS[s.kind] ?? s.kind;
    const list = signalsByProperty.get(s.propertyId);
    if (list) { if (!list.includes(label)) list.push(label); } else signalsByProperty.set(s.propertyId, [label]);
  }

  const out = new Map<string, LeadDimensions>();
  for (const p of input.properties) {
    const roles = rolesByProperty.get(p.id) ?? [];
    out.set(p.id, {
      propertyId: p.id,
      label: [p.address1, [p.city, p.state].filter(Boolean).join(', ')].filter(Boolean).join(' · ')
        || 'Unnamed property',
      channelKey: resolveChannel(p),
      sourceCode: sourceKey(p.source),
      propertyTypeKey: p.propertyType,
      market: orUnknown(p.market),
      channel: channelLabel(resolveChannel(p)),
      counterparty: COUNTERPARTY_LABELS[deriveCounterparty(p, roles, realtorLinked.has(p.id))],
      source: orUnknown(sourceLabel(p.source)),
      state: orUnknown(p.state.toUpperCase()),
      county: orUnknown(p.county),
      city: orUnknown(p.city),
      zip: orUnknown(p.zip),
      propertyType: PROPERTY_TYPE_LABELS[p.propertyType] ?? UNKNOWN_SEGMENT,
      signals: (signalsByProperty.get(p.id) ?? []).sort(),
    });
  }
  return out;
}

/**
 * Fold the workspace into one flat list of dated funnel events.
 *
 * The progress activities carry leads, dials, quality conversations, offers, contracts and
 * closings with their corrections already applied. What this adds is the three questions
 * `deriveProgress` was never asked — did the dial reach anyone, did a buyer commit, and did
 * the money actually arrive — plus the exclusion of buyer calls from the acquisition count.
 */
export function buildAnalyticsDataset(input: AnalyticsInput): AnalyticsDataset {
  const tz = input.timezone;
  const dimensions = buildDimensions(input);
  const events: FunnelEvent[] = [];

  // Buyer/disposition calls are dials in the progress panel (they are work, and the panel
  // scores work). They are NOT acquisition outreach: counting them here would put calls that
  // never tried to reach a seller into the denominator of the contact rate.
  const buyerCallIds = new Set(input.buyerCalls.map((c) => c.id));
  const outcomesBySession = new Map<string, { outcomes: CallSession['outcomes'] }>();
  for (const c of input.calls) outcomesBySession.set(c.id, { outcomes: c.outcomes });
  for (const c of input.realtorCalls) outcomesBySession.set(c.id, { outcomes: c.outcomes });

  for (const a of input.progress) {
    if (a.kind === 'leads') {
      events.push({ id: `LEAD:${a.sourceId}`, step: 'LEAD', propertyId: a.propertyId, day: a.day, valueCents: null });
    } else if (a.kind === 'calls') {
      if (buyerCallIds.has(a.sourceId)) continue;
      events.push({ id: `DIAL:${a.sourceId}`, step: 'DIAL', propertyId: a.propertyId, day: a.day, valueCents: null });
      const session = outcomesBySession.get(a.sourceId);
      if (session && isContactMade(session.outcomes)) {
        events.push({ id: `CONTACT:${a.sourceId}`, step: 'CONTACT', propertyId: a.propertyId, day: a.day, valueCents: null });
      }
    } else if (a.kind === 'quality') {
      if (buyerCallIds.has(a.sourceId)) continue;
      events.push({ id: `QUALITY:${a.sourceId}`, step: 'QUALITY', propertyId: a.propertyId, day: a.day, valueCents: null });
    } else if (a.kind === 'offers') {
      events.push({ id: `OFFER:${a.sourceId}`, step: 'OFFER', propertyId: a.propertyId, day: a.day, valueCents: null });
    } else if (a.kind === 'contracts') {
      events.push({ id: `CONTRACT:${a.sourceId}`, step: 'CONTRACT', propertyId: a.propertyId, day: a.day, valueCents: null });
    } else if (a.kind === 'closings') {
      events.push({ id: `CLOSED:${a.sourceId}`, step: 'CLOSED', propertyId: a.propertyId, day: a.day, valueCents: null });
    }
  }

  // Buyer secured: the earliest commitment on a property. A second buyer committing to the
  // same deal after the first fell through is the same milestone reached twice, and counting
  // it twice would make the buyer step exceed the contract step above it.
  const committedAt = new Map<string, string>();
  for (const r of input.buyerRelationships) {
    if (!r.committedAt) continue;
    const existing = committedAt.get(r.propertyId);
    if (!existing || r.committedAt < existing) committedAt.set(r.propertyId, r.committedAt);
  }
  for (const [propertyId, iso] of committedAt) {
    const day = dayKey(iso, tz);
    if (day) events.push({ id: `BUYER:${propertyId}`, step: 'BUYER', propertyId, day, valueCents: null });
  }

  // Paid: money that actually arrived. `assignmentFeeCents` is what the deal was expected to
  // pay and is never counted as revenue — a projection in a revenue column is how a business
  // convinces itself it is profitable.
  let unpaidClosings = 0;
  for (const t of input.transactions) {
    if (t.feeReceivedCents === null || t.feeReceivedCents === undefined) {
      if (t.status === 'CLOSED') unpaidClosings++;
      continue;
    }
    const iso = t.actualCloseAt || t.updatedAt;
    const day = dayKey(iso, tz);
    if (!day) continue;
    events.push({ id: `PAID:${t.id}`, step: 'PAID', propertyId: t.propertyId, day, valueCents: t.feeReceivedCents });
  }

  const notes: DataQualityNote[] = [];
  // The quality step is the one the operator has to CONFIRM — every other step is a side
  // effect of recording the work. Conversations happening with none of them marked is the
  // commonest way this funnel reads as broken when the calling is fine.
  const contacts = events.filter((e) => e.step === 'CONTACT').length;
  const quality = events.filter((e) => e.step === 'QUALITY').length;
  if (contacts > 0 && quality === 0) {
    notes.push({
      id: 'no-quality-marked',
      title: `${contacts} conversation${contacts === 1 ? '' : 's'} recorded, none marked as a quality conversation`,
      detail: 'The quality step only counts calls where you ticked the confirmation at close-out. Tick it whenever a conversation gathered real motivation, property or deal information — owner calls included — or this step stays empty however the calling goes.',
    });
  }
  const incomplete = [...input.calls, ...input.realtorCalls].filter((c) => c.status === 'INCOMPLETE').length;
  if (incomplete > 0) {
    notes.push({
      id: 'incomplete-calls',
      title: `${incomplete} call${incomplete === 1 ? '' : 's'} left unfinished`,
      detail: 'A call is only a dial once it is closed out with an outcome. Unfinished sessions are not counted here — close them out to have them measured.',
    });
  }
  if (unpaidClosings > 0) {
    notes.push({
      id: 'unpaid-closings',
      title: `${unpaidClosings} closed deal${unpaidClosings === 1 ? '' : 's'} with no fee recorded`,
      detail: 'Revenue counts assignment fees actually received. Record the fee on the Contract tab so these closings show up in the money.',
    });
  }

  return { events, dimensions, notes, timezone: tz };
}

// ---------------------------------------------------------------------------
// Period folding
// ---------------------------------------------------------------------------

export interface PeriodWindow { startDay: string; endDay: string }

/**
 * The calendar dates the operator actually picked.
 *
 * `buildDateRange` and `customDateRange` put their endpoints at LOCAL midnight, and
 * `formatRangeLabel` renders those same instants in local time — so the label on the control
 * says "May 17 – May 23" because that is what those instants are where the browser is. Reading
 * the window back out has to use the same clock, or the selection stops meaning what it says.
 *
 * It used to re-project those instants through the workspace's configured timezone, which is
 * a different question and gave a different answer whenever the two zones disagreed: on a
 * machine running UTC with the workspace set to America/New_York, local midnight on the 17th
 * is 8pm on the 16th in New York, so a seven-day selection silently became an eight-day
 * window — every metric on the page measuring a period the operator had not chosen. Found by
 * CI, which runs UTC, against a developer machine that does not.
 *
 * The events inside the window keep their configured-timezone day keys (D-110: a call at 11pm
 * belongs to the day the operator made it). Only the boundary is read the way it was written.
 *
 * That leaves one residual: an operator whose browser is in a different zone from the
 * workspace's configured one can have an event within a few hours of midnight fall on the
 * other side of a boundary. Closing it properly means building the range in the configured
 * timezone — which is the dashboard's picker too, and a wider change than this. Recorded
 * rather than papered over; it is hours at a boundary, not a whole day of every metric.
 */
export function periodWindow(range: DateRange): PeriodWindow {
  return { startDay: localDayKey(range.startIso), endDay: localDayKey(range.endIso) };
}

/** `YYYY-MM-DD` for the local calendar day an instant falls on. */
function localDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function inWindow(day: string, window: PeriodWindow): boolean {
  return !!day && day >= window.startDay && day <= window.endDay;
}

/** How much a number can be trusted, from the size of its denominator. */
export type SampleConfidence = 'INSUFFICIENT' | 'EARLY' | 'MEANINGFUL';

export const CONFIDENCE_LABELS: Record<SampleConfidence, string> = {
  INSUFFICIENT: 'Insufficient data', EARLY: 'Early signal', MEANINGFUL: 'Meaningful signal',
};

/**
 * Thresholds are deliberately blunt and deliberately conservative.
 *
 * They are not a significance test and the labels do not claim to be one. Their job is to
 * stop a 2-of-3 contract rate being read as 67% and acted on — which is the single commonest
 * way a wholesaler talks themselves into the wrong market.
 */
export const EARLY_SIGNAL_MIN = 10;
export const MEANINGFUL_SIGNAL_MIN = 30;

export function sampleConfidence(denominator: number): SampleConfidence {
  if (denominator < EARLY_SIGNAL_MIN) return 'INSUFFICIENT';
  if (denominator < MEANINGFUL_SIGNAL_MIN) return 'EARLY';
  return 'MEANINGFUL';
}

/** A rate, or null when its denominator is zero — never 0%, which would read as a failure. */
export function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

export type StepCounts = Record<AnalyticsStep, number>;

export function emptyCounts(): StepCounts {
  return { LEAD: 0, DIAL: 0, CONTACT: 0, QUALITY: 0, OFFER: 0, CONTRACT: 0, BUYER: 0, CLOSED: 0, PAID: 0 };
}

export interface PeriodTotals {
  counts: StepCounts;
  revenueCents: number;
  /** Distinct properties with at least one dial — how much list was actually worked. */
  propertiesWorked: number;
}

export function totalsFor(
  dataset: AnalyticsDataset, window: PeriodWindow, filter?: (e: FunnelEvent) => boolean,
): PeriodTotals {
  const counts = emptyCounts();
  let revenueCents = 0;
  const worked = new Set<string>();
  for (const e of dataset.events) {
    if (!inWindow(e.day, window)) continue;
    if (filter && !filter(e)) continue;
    counts[e.step]++;
    if (e.step === 'PAID') revenueCents += e.valueCents ?? 0;
    if (e.step === 'DIAL' && e.propertyId) worked.add(e.propertyId);
  }
  return { counts, revenueCents, propertiesWorked: worked.size };
}

export interface FunnelRow {
  step: AnalyticsStep;
  label: string;
  definition: string;
  count: number;
  /** Conversion from the step above. Null for the first step and whenever it is undefined. */
  conversion: number | null;
  /** How many were lost between the step above and this one. */
  lost: number;
  /** Share of the top-of-funnel count, for the bar width. 0–1. */
  share: number;
  confidence: SampleConfidence;
  /** True on the single step with the largest absolute loss. */
  biggestLeak: boolean;
}

/**
 * The funnel, with the biggest leak marked.
 *
 * "Biggest" is the largest ABSOLUTE loss, not the worst percentage. A step that loses 300 of
 * 400 dials is where the business is, even though a 1-of-2 contract step converts worse; and
 * at small volumes percentage drop-offs are noise. A step below one that produced nothing is
 * never the leak — the drought starts upstream.
 */
export function buildFunnel(totals: PeriodTotals): FunnelRow[] {
  const top = totals.counts[FUNNEL_STEPS[0]!];
  const rows: FunnelRow[] = FUNNEL_STEPS.map((step, i) => {
    const count = totals.counts[step];
    const prev = i === 0 ? null : totals.counts[FUNNEL_STEPS[i - 1]!];
    return {
      step,
      label: STEP_LABELS[step],
      definition: STEP_DEFINITIONS[step],
      count,
      conversion: prev === null ? null : rate(count, prev),
      lost: prev === null ? 0 : Math.max(0, prev - count),
      share: top > 0 ? count / top : 0,
      confidence: sampleConfidence(prev ?? count),
      biggestLeak: false,
    };
  });
  let worst = -1;
  let worstLoss = 0;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.lost > worstLoss) { worstLoss = row.lost; worst = i; }
  }
  if (worst >= 0) rows[worst]!.biggestLeak = true;
  return rows;
}

// ---------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------

export interface SegmentRow {
  segment: string;
  /** The property-list URL holding this segment's records. '' when the list cannot filter it. */
  href: string;
  counts: StepCounts;
  revenueCents: number;
  contactRate: number | null;
  qualityRate: number | null;
  offerRate: number | null;
  contractRate: number | null;
  closeRate: number | null;
  revenuePerDialCents: number | null;
  avgFeeCents: number | null;
  confidence: SampleConfidence;
}

function finishRow(
  segment: string, counts: StepCounts, revenueCents: number, href: string,
): SegmentRow {
  return {
    segment,
    href,
    counts,
    revenueCents,
    contactRate: rate(counts.CONTACT, counts.DIAL),
    qualityRate: rate(counts.QUALITY, counts.CONTACT),
    offerRate: rate(counts.OFFER, counts.QUALITY),
    contractRate: rate(counts.CONTRACT, counts.OFFER),
    closeRate: rate(counts.CLOSED, counts.CONTRACT),
    revenuePerDialCents: counts.DIAL > 0 ? Math.round(revenueCents / counts.DIAL) : null,
    avgFeeCents: counts.PAID > 0 ? Math.round(revenueCents / counts.PAID) : null,
    confidence: sampleConfidence(counts.DIAL),
  };
}

/**
 * One row per segment of a dimension, ordered by how much work went into it.
 *
 * Ordering by dials rather than by revenue is on purpose: the rows worth reading first are
 * the ones with enough activity to mean something, and sorting by revenue would put a single
 * lucky deal at the top of every table.
 */
export function buildSegmentRows(
  dataset: AnalyticsDataset, window: PeriodWindow, dim: SegmentDimension,
): SegmentRow[] {
  const counts = new Map<string, StepCounts>();
  const revenue = new Map<string, number>();
  const hrefs = new Map<string, string>();
  for (const e of dataset.events) {
    if (!inWindow(e.day, window)) continue;
    const lead = e.propertyId ? dataset.dimensions.get(e.propertyId) : undefined;
    for (const value of segmentValues(dim, lead)) {
      let c = counts.get(value);
      if (!c) { c = emptyCounts(); counts.set(value, c); }
      c[e.step]++;
      if (e.step === 'PAID') revenue.set(value, (revenue.get(value) ?? 0) + (e.valueCents ?? 0));
      // Every lead in a segment shares the segment's filter value, so the first one that
      // produces a link settles it for the row.
      if (!hrefs.get(value)) hrefs.set(value, segmentHref(dim, lead));
    }
  }
  return [...counts.entries()]
    .map(([segment, c]) => finishRow(segment, c, revenue.get(segment) ?? 0, hrefs.get(segment) ?? ''))
    .sort((a, b) => b.counts.DIAL - a.counts.DIAL
      || b.revenueCents - a.revenueCents
      || a.segment.localeCompare(b.segment));
}

// ---------------------------------------------------------------------------
// Velocity
// ---------------------------------------------------------------------------

export type VelocityLeg =
  | 'LEAD_TO_DIAL' | 'DIAL_TO_CONTACT' | 'CONTACT_TO_OFFER' | 'OFFER_TO_CONTRACT'
  | 'CONTRACT_TO_CLOSE' | 'LEAD_TO_CLOSE';

export const VELOCITY_LABELS: Record<VelocityLeg, string> = {
  LEAD_TO_DIAL: 'Lead → first dial',
  DIAL_TO_CONTACT: 'First dial → contact',
  CONTACT_TO_OFFER: 'Contact → offer',
  OFFER_TO_CONTRACT: 'Offer → contract',
  CONTRACT_TO_CLOSE: 'Contract → close',
  LEAD_TO_CLOSE: 'Lead → close',
};

const VELOCITY_LEGS: Record<VelocityLeg, [AnalyticsStep, AnalyticsStep]> = {
  LEAD_TO_DIAL: ['LEAD', 'DIAL'],
  DIAL_TO_CONTACT: ['DIAL', 'CONTACT'],
  CONTACT_TO_OFFER: ['CONTACT', 'OFFER'],
  OFFER_TO_CONTRACT: ['OFFER', 'CONTRACT'],
  CONTRACT_TO_CLOSE: ['CONTRACT', 'CLOSED'],
  LEAD_TO_CLOSE: ['LEAD', 'CLOSED'],
};

export interface VelocityRow {
  leg: VelocityLeg;
  label: string;
  medianDays: number | null;
  /** How many properties completed this leg. The number that says whether to believe it. */
  sample: number;
}

export function daysBetweenDays(fromDay: string, toDay: string): number | null {
  const a = Date.parse(`${fromDay}T12:00:00Z`);
  const b = Date.parse(`${toDay}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/**
 * Median days for each leg, over properties that completed it.
 *
 * Anchored on the LATER event: a lead that closed this month belongs to this month's
 * cycle-time even though it was created last year. Anchoring on the earlier event would make
 * every recent period look instant, because only the fast deals have finished yet.
 *
 * Median rather than mean, for the reason medians are used everywhere else in this workspace:
 * one deal that took nine months to close drags an average into fiction.
 */
export function buildVelocity(dataset: AnalyticsDataset, window: PeriodWindow): VelocityRow[] {
  const firstDay = new Map<string, Partial<Record<AnalyticsStep, string>>>();
  for (const e of dataset.events) {
    if (!e.propertyId) continue;
    let byStep = firstDay.get(e.propertyId);
    if (!byStep) { byStep = {}; firstDay.set(e.propertyId, byStep); }
    const current = byStep[e.step];
    if (!current || e.day < current) byStep[e.step] = e.day;
  }
  return (Object.keys(VELOCITY_LEGS) as VelocityLeg[]).map((leg) => {
    const [from, to] = VELOCITY_LEGS[leg];
    const samples: number[] = [];
    for (const byStep of firstDay.values()) {
      const a = byStep[from];
      const b = byStep[to];
      if (!a || !b || !inWindow(b, window)) continue;
      const days = daysBetweenDays(a, b);
      if (days !== null && days >= 0) samples.push(days);
    }
    return { leg, label: VELOCITY_LABELS[leg], medianDays: median(samples), sample: samples.length };
  });
}

// ---------------------------------------------------------------------------
// Trend
// ---------------------------------------------------------------------------

export interface TrendBucket {
  key: string;
  label: string;
  counts: StepCounts;
  revenueCents: number;
}

/**
 * Buckets across the period: days for a short window, weeks for a medium one, months beyond.
 *
 * Chosen from the span rather than fixed, because a trend of ninety daily bars is a texture,
 * not a trend, and four weekly bars over a month is too coarse to see a bad week in.
 */
export function trendGranularity(window: PeriodWindow): 'DAY' | 'WEEK' | 'MONTH' {
  const span = daysBetweenDays(window.startDay, window.endDay) ?? 0;
  if (span <= 31) return 'DAY';
  if (span <= 120) return 'WEEK';
  return 'MONTH';
}

function bucketKey(day: string, granularity: 'DAY' | 'WEEK' | 'MONTH'): string {
  if (granularity === 'MONTH') return day.slice(0, 7);
  if (granularity === 'DAY') return day;
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const BUCKET_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const BUCKET_MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });

function bucketLabel(key: string, granularity: 'DAY' | 'WEEK' | 'MONTH'): string {
  if (granularity === 'MONTH') return BUCKET_MONTH.format(new Date(`${key}-01T12:00:00Z`));
  const label = BUCKET_DAY.format(new Date(`${key}T12:00:00Z`));
  return granularity === 'WEEK' ? `wk ${label}` : label;
}

export function buildTrend(dataset: AnalyticsDataset, window: PeriodWindow): {
  granularity: 'DAY' | 'WEEK' | 'MONTH'; buckets: TrendBucket[];
} {
  const granularity = trendGranularity(window);
  const buckets = new Map<string, TrendBucket>();
  // Every bucket in the window exists, including the empty ones: a gap where no work happened
  // is the most useful thing a trend can show, and a chart of only the busy days hides it.
  const span = daysBetweenDays(window.startDay, window.endDay) ?? 0;
  for (let i = 0; i <= span; i++) {
    const d = new Date(`${window.startDay}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    const key = bucketKey(d.toISOString().slice(0, 10), granularity);
    if (!buckets.has(key)) {
      buckets.set(key, { key, label: bucketLabel(key, granularity), counts: emptyCounts(), revenueCents: 0 });
    }
  }
  for (const e of dataset.events) {
    if (!inWindow(e.day, window)) continue;
    const bucket = buckets.get(bucketKey(e.day, granularity));
    if (!bucket) continue;
    bucket.counts[e.step]++;
    if (e.step === 'PAID') bucket.revenueCents += e.valueCents ?? 0;
  }
  return { granularity, buckets: [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key)) };
}

// ---------------------------------------------------------------------------
// Insights
// ---------------------------------------------------------------------------

export interface Insight {
  id: string;
  headline: string;
  detail: string;
  confidence: SampleConfidence;
  tone: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
}

function pct(value: number | null): string {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

/**
 * A short, ranked set of comparisons that could change what the operator does tomorrow.
 *
 * Every one names its sample size and carries a confidence label, and none is generated at
 * all unless both compared segments cleared the "early signal" bar. The rule the whole
 * section exists to enforce: an observation about four dials is not a finding, and printing
 * it with a percentage sign attached is worse than printing nothing.
 */
export function buildInsights(
  dataset: AnalyticsDataset, window: PeriodWindow, funnel: FunnelRow[],
): Insight[] {
  const out: Insight[] = [];

  const leak = funnel.find((r) => r.biggestLeak);
  if (leak && leak.lost > 0) {
    const above = FUNNEL_STEPS[FUNNEL_STEPS.indexOf(leak.step) - 1]!;
    out.push({
      id: 'biggest-leak',
      headline: `Biggest drop-off: ${STEP_LABELS[above]} → ${STEP_LABELS[leak.step]}`,
      detail: `${leak.lost.toLocaleString('en-US')} lost here, ${pct(leak.conversion)} carried through. This is the step where extra effort is worth the most right now.`,
      confidence: leak.confidence,
      tone: 'NEGATIVE',
    });
  }

  for (const dim of ['CHANNEL', 'COUNTERPARTY'] as SegmentDimension[]) {
    const rows = buildSegmentRows(dataset, window, dim)
      .filter((r) => r.segment !== UNKNOWN_SEGMENT && r.counts.DIAL >= EARLY_SIGNAL_MIN);
    if (rows.length < 2) continue;
    const byContact = [...rows].filter((r) => r.contactRate !== null)
      .sort((a, b) => (b.contactRate! - a.contactRate!));
    const best = byContact[0];
    const worst = byContact[byContact.length - 1];
    if (best && worst && best !== worst && best.contactRate! > 0) {
      // A segment that has reached nobody at all is the strongest version of this comparison
      // and has no multiple to quote — saying "infinitely more often" would be absurd, and
      // skipping it (as an early version of this did) drops the most actionable case there is.
      const multiple = worst.contactRate! > 0 ? best.contactRate! / worst.contactRate! : null;
      if (multiple === null || multiple >= 1.2) {
        out.push({
          id: `contact-${dim}`,
          headline: multiple === null
            ? `${best.segment} reaches people; ${worst.segment} has reached nobody`
            : `${best.segment} reaches people ${multiple.toFixed(1)}× more often than ${worst.segment}`,
          detail: `${pct(best.contactRate)} of ${best.counts.DIAL.toLocaleString('en-US')} dials versus ${pct(worst.contactRate)} of ${worst.counts.DIAL.toLocaleString('en-US')}. Same dials, different number of conversations.`,
          confidence: sampleConfidence(Math.min(best.counts.DIAL, worst.counts.DIAL)),
          tone: 'NEUTRAL',
        });
      }
    }
    const earners = rows.filter((r) => r.revenueCents > 0);
    if (earners.length === 1 && rows.length > 1) {
      const winner = earners[0]!;
      out.push({
        id: `revenue-${dim}`,
        headline: `${winner.segment} is the only ${SEGMENT_DIMENSION_LABELS[dim].toLowerCase()} segment that has paid`,
        detail: `${winner.counts.PAID} paid deal${winner.counts.PAID === 1 ? '' : 's'} from ${winner.counts.DIAL.toLocaleString('en-US')} dials. Everything else in this dimension is still cost.`,
        // Graded on the number of PAID deals, not on dials: one closing is one closing,
        // however many calls sat behind it, and it cannot carry a channel decision on its own.
        confidence: sampleConfidence(winner.counts.PAID),
        tone: 'POSITIVE',
      });
    }
  }

  // The one comparison that is worth making at low volume, because it is about where the
  // work went rather than about a conversion rate: a segment absorbing a lot of dials and
  // producing no conversations at all.
  const bySource = buildSegmentRows(dataset, window, 'SOURCE')
    .filter((r) => r.counts.DIAL >= MEANINGFUL_SIGNAL_MIN && r.counts.QUALITY === 0);
  for (const row of bySource.slice(0, 1)) {
    out.push({
      id: `wasted-${row.segment}`,
      headline: `${row.segment} has produced no quality conversations`,
      detail: `${row.counts.DIAL.toLocaleString('en-US')} dials, ${row.counts.CONTACT.toLocaleString('en-US')} contacts, nothing that gathered real deal information. Worth re-reading the list before dialling more of it.`,
      confidence: sampleConfidence(row.counts.DIAL),
      tone: 'NEGATIVE',
    });
  }

  return out.slice(0, 5);
}

// ---------------------------------------------------------------------------
// Closed deals
// ---------------------------------------------------------------------------

export interface ClosedDealRow {
  propertyId: string;
  label: string;
  day: string;
  feeCents: number | null;
  /** Days from the lead entering the workspace to the deal closing. Null when unknown. */
  daysLeadToClose: number | null;
}

/**
 * The deals that closed in the period, with what each one actually paid.
 *
 * Driven by the CLOSED events, not by the PAID ones, so a closing with no fee recorded still
 * appears — as a row with a blank fee, which is a visible prompt to go and record it. Dropping
 * it would make the table agree with the revenue total by hiding the thing that makes the
 * revenue total wrong.
 */
export function buildClosedDeals(dataset: AnalyticsDataset, window: PeriodWindow): ClosedDealRow[] {
  const firstLeadDay = new Map<string, string>();
  const feeByProperty = new Map<string, number>();
  for (const e of dataset.events) {
    if (e.step === 'LEAD' && e.propertyId) {
      const existing = firstLeadDay.get(e.propertyId);
      if (!existing || e.day < existing) firstLeadDay.set(e.propertyId, e.day);
    } else if (e.step === 'PAID' && e.propertyId) {
      feeByProperty.set(e.propertyId, (feeByProperty.get(e.propertyId) ?? 0) + (e.valueCents ?? 0));
    }
  }
  return dataset.events
    .filter((e) => e.step === 'CLOSED' && inWindow(e.day, window))
    .map((e) => {
      const leadDay = e.propertyId ? firstLeadDay.get(e.propertyId) : undefined;
      return {
        propertyId: e.propertyId,
        label: dataset.dimensions.get(e.propertyId)?.label ?? 'Unnamed property',
        day: e.day,
        feeCents: e.propertyId && feeByProperty.has(e.propertyId) ? feeByProperty.get(e.propertyId)! : null,
        daysLeadToClose: leadDay ? daysBetweenDays(leadDay, e.day) : null,
      };
    })
    .sort((a, b) => b.day.localeCompare(a.day) || a.label.localeCompare(b.label));
}

/** Mean and median of the fees actually received in the period. */
export function feeSummary(dataset: AnalyticsDataset, window: PeriodWindow): {
  totalCents: number; meanCents: number | null; medianCents: number | null; count: number;
} {
  const fees = dataset.events
    .filter((e) => e.step === 'PAID' && inWindow(e.day, window))
    .map((e) => e.valueCents ?? 0);
  const totalCents = fees.reduce((n, v) => n + v, 0);
  return {
    totalCents,
    meanCents: fees.length ? Math.round(totalCents / fees.length) : null,
    medianCents: median(fees),
    count: fees.length,
  };
}
