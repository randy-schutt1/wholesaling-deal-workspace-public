/**
 * Properties master-database domain model — the vocabulary of the property list screen.
 *
 * This module is the seam between "what the operator can ask for" and "where the answer
 * comes from". It defines the query (filters + sort + page), the row shape a result set
 * carries, and the column catalogue — and nothing else. It performs no I/O and imports no
 * repository, so the same query object can be answered today by the local IndexedDB
 * adapter in `services/propertyListService.ts` and tomorrow by a Supabase/REST adapter
 * without a single component changing.
 *
 * Two rules keep it replaceable:
 *   1. Every filter is a plain, serialisable value. A saved view, a URL, and a future
 *      `WHERE` clause can all be built from the same object.
 *   2. Money stays in integer cents and dates stay ISO-8601, matching the rest of the
 *      workspace (`domain/types.ts`).
 */

import type { LeadIdentity, LeadTypeFilter } from './leadIdentity';
import { LEAD_TYPE_FILTER_LABELS } from './leadIdentity';
import type { LeadVerdict } from './leadVerdict';
import type { ForeclosureUrgency } from './foreclosureTimeline';
import type {
  DealScore, // re-exported through the row so table cells need one import
} from './dashboard';
// Pure vocabulary, no storage — `distress.ts` imports only types, so this cannot cycle.
import { DISTRESS_LABELS } from './distress';
import { STAGE_LABELS } from './stages';
import type {
  AssignmentStatus, DistressSignalKind, EvidenceStatus, FollowUpTask, FollowUpType, ISODate, LeadChannel,
  LeadTemperature, OccupancyStatus, ContactRole, ListingKind, Priority, PropertyType,
  SellerMotivation, Stage, TimelineEvent, TimelineEventType, UUID,
} from './types';

export type { AssignmentStatus, LeadChannel, LeadTemperature, SellerMotivation };

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

/**
 * Where this property came from. Stored on `Property.source` as a free string (imports
 * carry whatever the source file said), so this list drives the *filter menu* and is not a
 * closed set — `sourceLabel()` falls back to the raw value for anything unrecognised.
 */
export type PropertySource =
  | 'ZILLOW' | 'REDFIN' | 'REALTOR' | 'PROPWIRE' | 'CRAIGSLIST' | 'DIRECT_MAIL' | 'COLD_CALL'
  | 'DRIVING_FOR_DOLLARS' | 'REFERRAL' | 'AGENT' | 'MLS_ON_MARKET' | 'GOVERNMENT_LIST'
  | 'PROBATE' | 'CODE_VIOLATION' | 'TAX_DELINQUENCY' | 'PRE_FORECLOSURE' | 'IMPORTED'
  | 'MANUAL_ENTRY' | 'OTHER';

export const PROPERTY_SOURCES: PropertySource[] = [
  'ZILLOW', 'REDFIN', 'REALTOR', 'PROPWIRE', 'CRAIGSLIST', 'DIRECT_MAIL', 'COLD_CALL',
  'DRIVING_FOR_DOLLARS', 'REFERRAL', 'AGENT', 'MLS_ON_MARKET', 'GOVERNMENT_LIST',
  'PROBATE', 'CODE_VIOLATION', 'TAX_DELINQUENCY', 'PRE_FORECLOSURE', 'IMPORTED',
  'MANUAL_ENTRY', 'OTHER',
];

export const SOURCE_LABELS: Record<PropertySource, string> = {
  ZILLOW: 'Zillow', REDFIN: 'Redfin', REALTOR: 'Realtor.com', PROPWIRE: 'PropWire',
  CRAIGSLIST: 'Craigslist', DIRECT_MAIL: 'Direct Mail / Mailer', COLD_CALL: 'Cold Call',
  DRIVING_FOR_DOLLARS: 'Driving for Dollars', REFERRAL: 'Referral',
  AGENT: 'Real Estate Agent', MLS_ON_MARKET: 'MLS / On-Market',
  GOVERNMENT_LIST: 'Government List', PROBATE: 'Probate List',
  CODE_VIOLATION: 'Code Violation List', TAX_DELINQUENCY: 'Tax Delinquency List',
  PRE_FORECLOSURE: 'Pre-Foreclosure List', IMPORTED: 'Imported', MANUAL_ENTRY: 'Manual Entry',
  OTHER: 'Other',
};

/**
 * Normalises a stored free-text source to a known key, or '' when it matches none.
 *
 * The vocabulary is open by design: an unrecognised source is NOT coerced to OTHER, because
 * that would erase what the source file actually said. It returns '' and `sourceLabel` falls
 * back to the raw string, so a list from a source nobody has thought of yet still displays
 * and still round-trips.
 */
export function sourceKey(raw: string): PropertySource | '' {
  const norm = raw.trim().toUpperCase().replace(/[\s./-]+/g, '_');
  if (!norm) return '';
  if ((PROPERTY_SOURCES as string[]).includes(norm)) return norm as PropertySource;
  const aliases: Record<string, PropertySource> = {
    REALTOR_COM: 'REALTOR', MLS: 'MLS_ON_MARKET', ON_MARKET: 'MLS_ON_MARKET',
    D4D: 'DRIVING_FOR_DOLLARS', DRIVING: 'DRIVING_FOR_DOLLARS', MANUAL: 'MANUAL_ENTRY',
    IMPORT: 'IMPORTED', CODE_VIOLATIONS: 'CODE_VIOLATION', FORECLOSURE: 'PRE_FORECLOSURE',
    // Longer spellings the operator or a source file may reasonably use.
    CODE_VIOLATION_LIST: 'CODE_VIOLATION', PROBATE_LIST: 'PROBATE',
    TAX_DELINQUENCY_LIST: 'TAX_DELINQUENCY', PRE_FORECLOSURE_LIST: 'PRE_FORECLOSURE',
    FORECLOSURE_LIST: 'PRE_FORECLOSURE', GOVERNMENT: 'GOVERNMENT_LIST',
    MAILER: 'DIRECT_MAIL', DIRECT_MAIL_MAILER: 'DIRECT_MAIL',
    REAL_ESTATE_AGENT: 'AGENT', PROP_WIRE: 'PROPWIRE',
  };
  return aliases[norm] ?? '';
}

export function sourceLabel(raw: string): string {
  const key = sourceKey(raw);
  return key ? SOURCE_LABELS[key] : raw;
}

/**
 * The Lead Source filter's value for a stored source name (D-139): its known key when it has one,
 * so "Zillow" and "ZILLOW" are one option, and otherwise the name itself — so "Propwire Vacant
 * Absentee List" is an option of its own instead of vanishing into no key at all.
 */
export function leadSourceFilterValue(raw: string): string {
  return sourceKey(raw) || raw.trim();
}

/** Does any lead source this property has appeared under match the filter value? */
export function matchesLeadSource(names: readonly string[], value: string): boolean {
  const want = value.trim().toLowerCase();
  return names.some((n) => leadSourceFilterValue(n).toLowerCase() === want);
}

// ---------------------------------------------------------------------------
// Channel — the broad acquisition category
// ---------------------------------------------------------------------------

export const LEAD_CHANNELS: LeadChannel[] = ['ON_MARKET', 'OFF_MARKET', 'UNKNOWN'];

export const CHANNEL_LABELS: Record<LeadChannel, string> = {
  ON_MARKET: 'On-Market', OFF_MARKET: 'Off-Market', UNKNOWN: 'Unknown',
};

/**
 * The channel each known lead source implies, where it implies one on its own.
 *
 * Sources absent from this table are genuinely ambiguous and stay UNKNOWN: a REFERRAL can be
 * either, IMPORTED says nothing about the market, and OTHER says nothing at all. The operator
 * sets the channel explicitly at import time; this table only decides what a record that
 * predates the channel field can be read as without inventing anything.
 */
export const SOURCE_IMPLIED_CHANNEL: Partial<Record<PropertySource, LeadChannel>> = {
  ZILLOW: 'ON_MARKET', REDFIN: 'ON_MARKET', REALTOR: 'ON_MARKET', PROPWIRE: 'ON_MARKET',
  MLS_ON_MARKET: 'ON_MARKET', AGENT: 'ON_MARKET',
  CODE_VIOLATION: 'OFF_MARKET', PROBATE: 'OFF_MARKET', TAX_DELINQUENCY: 'OFF_MARKET',
  PRE_FORECLOSURE: 'OFF_MARKET', GOVERNMENT_LIST: 'OFF_MARKET', DIRECT_MAIL: 'OFF_MARKET',
  DRIVING_FOR_DOLLARS: 'OFF_MARKET', COLD_CALL: 'OFF_MARKET', CRAIGSLIST: 'OFF_MARKET',
};

/**
 * The channel a source STRING implies on its own, or UNKNOWN when it implies nothing.
 *
 * Single source of truth for this question: the v8 migration, the read-time fallback and the
 * importer all call it, so none of them can drift from `sourceKey`'s alias table. It is
 * deliberately conservative — see `SOURCE_IMPLIED_CHANNEL`.
 */
export function channelFromSourceString(source: string): LeadChannel {
  const key = sourceKey(source);
  return (key && SOURCE_IMPLIED_CHANNEL[key]) || 'UNKNOWN';
}

/** Normalises a stored channel string to a known value, or '' when it matches none. */
export function channelKey(raw: string): LeadChannel | '' {
  const norm = raw.trim().toUpperCase().replace(/[\s./-]+/g, '_');
  if (!norm) return '';
  if ((LEAD_CHANNELS as string[]).includes(norm)) return norm as LeadChannel;
  const aliases: Record<string, LeadChannel> = {
    ONMARKET: 'ON_MARKET', ON: 'ON_MARKET', LISTED: 'ON_MARKET', MLS: 'ON_MARKET',
    OFFMARKET: 'OFF_MARKET', OFF: 'OFF_MARKET', UNLISTED: 'OFF_MARKET',
  };
  return aliases[norm] ?? '';
}

export function channelLabel(raw: LeadChannel | string): string {
  const key = channelKey(String(raw));
  return key ? CHANNEL_LABELS[key] : 'Unknown';
}

/**
 * The channel to display for a property, without inventing one.
 *
 * A record written since lead provenance exists carries `channel` directly. A record written
 * before it falls back to what its recorded source implies, and to UNKNOWN when the source
 * implies nothing — never to a default that would quietly file every legacy lead under
 * Off-Market.
 */
export function resolveChannel(p: { channel?: LeadChannel; source: string }): LeadChannel {
  if (p.channel && (LEAD_CHANNELS as string[]).includes(p.channel)) return p.channel;
  return channelFromSourceString(p.source);
}

export const ASSIGNMENT_STATUSES: AssignmentStatus[] = [
  'NOT_EVALUATED', 'POTENTIAL', 'STRONG_CANDIDATE', 'UNDER_CONTRACT',
  'ASSIGNED', 'DOUBLE_CLOSE', 'CLOSED', 'PASSED',
];

export const ASSIGNMENT_STATUS_LABELS: Record<AssignmentStatus, string> = {
  NOT_EVALUATED: 'Not Evaluated', POTENTIAL: 'Potential', STRONG_CANDIDATE: 'Strong Candidate',
  UNDER_CONTRACT: 'Under Contract', ASSIGNED: 'Assigned', DOUBLE_CLOSE: 'Double Close',
  CLOSED: 'Closed', PASSED: 'Passed',
};

export const LEAD_TEMPERATURES: LeadTemperature[] = ['HOT', 'WARM', 'COLD', 'UNKNOWN'];

export const LEAD_TEMPERATURE_LABELS: Record<LeadTemperature, string> = {
  HOT: 'Hot', WARM: 'Warm', COLD: 'Cold', UNKNOWN: 'Unknown',
};

export const SELLER_MOTIVATIONS: SellerMotivation[] = ['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];

/**
 * Priority, most urgent first — the order a person reads a priority list in, not the order
 * the type happens to declare.
 *
 * Here for the same reason `CONTACT_ROLES` is: the four values were written out by hand in
 * every control that offers them, and one of those controls was still rendering the raw enum
 * key at the operator.
 */
export const PRIORITIES: Priority[] = ['URGENT', 'HIGH', 'NORMAL', 'LOW'];

export const PRIORITY_LABELS: Record<Priority, string> = {
  URGENT: 'Urgent', HIGH: 'High', NORMAL: 'Normal', LOW: 'Low',
};

/**
 * What a follow-up is, in the order the picker offers it.
 *
 * The six values were written out by hand in five places — the schedule and complete modals,
 * the conversation tab, the call-outcome dialog and the queue's own badge — and four of them
 * put `WAIT_FOR_DOCS` in front of the operator verbatim. The labels are the wording the
 * workspace's task card had already settled on.
 */
export const FOLLOW_UP_TYPES: FollowUpType[] = [
  'CALL', 'TEXT', 'EMAIL', 'RESEARCH', 'WAIT_FOR_DOCS', 'OTHER',
];

export const FOLLOW_UP_TYPE_LABELS: Record<FollowUpType, string> = {
  CALL: 'Call', TEXT: 'Text', EMAIL: 'Email', RESEARCH: 'Research',
  WAIT_FOR_DOCS: 'Waiting on documents', OTHER: 'Task',
};

export const FOLLOW_UP_STATUS_LABELS: Record<FollowUpTask['status'], string> = {
  OPEN: 'Open', COMPLETED: 'Completed', CANCELLED: 'Cancelled',
};

/**
 * What each timeline entry is, in words.
 *
 * The History panel rendered the enum with its underscores swapped for spaces, so the property
 * that had just been imported announced `PROPERTY IMPORTED` and a confirmed email read
 * `EMAIL SENT CONFIRMED`. Same rule as every other vocabulary here: the operator reads the
 * label, the store keeps the key.
 */
export const TIMELINE_EVENT_LABELS: Record<TimelineEventType, string> = {
  PROPERTY_CREATED: 'Created', PROPERTY_UPDATED: 'Updated', PROPERTY_IMPORTED: 'Imported',
  STAGE_CHANGED: 'Stage changed', CONTACT_LINKED: 'Contact linked',
  CALL_STARTED: 'Call started', CALL_COMPLETED: 'Call completed',
  CALL_INCOMPLETE: 'Call incomplete', NOTE_ADDED: 'Note',
  ANALYSIS_RUN_SAVED: 'Analysis frozen', RECOMMENDATION_SAVED: 'Recommendation',
  OFFER_EVENT: 'Offer', STRATEGY_CLASSIFIED: 'Strategy',
  FOLLOW_UP_SCHEDULED: 'Follow-up scheduled', FOLLOW_UP_COMPLETED: 'Follow-up completed',
  FOLLOW_UP_CANCELLED: 'Follow-up cancelled', EMAIL_DRAFT_PREPARED: 'Email drafted',
  EMAIL_OPENED_IN_CLIENT: 'Email opened', EMAIL_SENT_CONFIRMED: 'Email sent',
  MARKED_DEAD: 'Marked dead', REACTIVATED: 'Reactivated',
  DO_NOT_CONTACT_SET: 'Do not contact', FIELD_VALUE_UPDATED: 'Field updated',
  CORRECTION: 'Correction', BACKUP_RESTORED: 'Backup restored', OTHER: 'Activity',
};

/**
 * Buyer and agent activity about a property is mirrored into that property's timeline by
 * `buyerService` and `realtorService`, as `OTHER` with a `"Buyer: "` / `"Realtor: "` prefix on
 * the summary. On screen that produced a row badged "Activity" whose text repeated what the
 * badge should have said. The linked entity already records which it is, so the badge can say
 * so and the prefix can come off the line — display only; the stored summary is untouched.
 */
export function timelineEntryLabel(event: Pick<TimelineEvent, 'eventType' | 'linkedEntityType'>): string {
  if (event.eventType === 'OTHER') {
    if (event.linkedEntityType === 'buyer') return 'Buyer';
    if (event.linkedEntityType === 'realtor') return 'Agent';
  }
  return TIMELINE_EVENT_LABELS[event.eventType] ?? 'Activity';
}

/** Strips the mirrored `"Buyer: "` / `"Realtor: "` prefix once the badge carries it. */
export function timelineEntrySummary(event: Pick<TimelineEvent, 'summary' | 'eventType' | 'linkedEntityType'>): string {
  if (event.eventType !== 'OTHER') return event.summary;
  if (event.linkedEntityType === 'buyer') return event.summary.replace(/^Buyer:\s*/, '');
  if (event.linkedEntityType === 'realtor') return event.summary.replace(/^Realtor:\s*/, '');
  return event.summary;
}

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  SINGLE_FAMILY: 'Single Family', MULTI_FAMILY: 'Multifamily', CONDO: 'Condo',
  TOWNHOUSE: 'Townhouse', MOBILE_HOME: 'Manufactured', LAND: 'Vacant Land', OTHER: 'Other',
};

/**
 * Every contact role, in call order rather than alphabetically: owner-side first, then the
 * agents, then everyone else (D-087).
 *
 * This exists because the role list was hardcoded in four components. Adding LANDLORD to the
 * type updated none of them, so a landlord could be called but not recorded as one — the kind
 * of half-landed change that only shows up when someone tries to use the feature.
 */
export const CONTACT_ROLES: ContactRole[] = [
  'SELLER', 'CO_OWNER', 'LANDLORD', 'LISTING_AGENT', 'BROKER', 'BUYER_AGENT', 'ATTORNEY',
  'TITLE_CONTACT', 'LENDER', 'VENDOR', 'TENANT', 'INVESTOR_BUYER', 'OTHER',
];

export const CONTACT_ROLE_LABELS: Record<ContactRole, string> = {
  SELLER: 'Owner / seller', CO_OWNER: 'Co-owner', LANDLORD: 'Landlord',
  LISTING_AGENT: 'Listing agent', BROKER: 'Broker', BUYER_AGENT: 'Buyer agent',
  ATTORNEY: 'Attorney', TITLE_CONTACT: 'Title', LENDER: 'Lender / funding',
  VENDOR: 'Vendor / contractor', TENANT: 'Tenant',
  INVESTOR_BUYER: 'Buyer', OTHER: 'Other',
};

export const LISTING_KIND_LABELS: Record<ListingKind, string> = {
  FOR_SALE: 'For sale', FOR_RENT: 'For rent', UNKNOWN: 'Unknown',
};

export const LISTING_KINDS: ListingKind[] = ['FOR_SALE', 'FOR_RENT', 'UNKNOWN'];

export const PROPERTY_TYPES: PropertyType[] = [
  'SINGLE_FAMILY', 'MULTI_FAMILY', 'CONDO', 'TOWNHOUSE', 'MOBILE_HOME', 'LAND', 'OTHER',
];

/**
 * Listing remarks that signal an investor-friendly seller. Matched case-insensitively on
 * whole words against listing remarks and property notes. Kept here rather than in a
 * component so the same list feeds the filter menu and the detection.
 */
export const INVESTOR_KEYWORDS = [
  'investor', 'investment', 'fixer', 'handyman', 'cash only', 'as-is', 'as is', 'tlc',
  'needs work', 'motivated', 'contractor special', 'wholesale', 'opportunity',
] as const;

export type InvestorKeyword = (typeof INVESTOR_KEYWORDS)[number];

// ---------------------------------------------------------------------------
// Row view model
// ---------------------------------------------------------------------------

/**
 * One row of the property list.
 *
 * Deliberately flat and pre-derived: filtering, sorting and rendering all read the same
 * shape, and a server adapter only has to produce these fields rather than reproduce the
 * workspace's whole entity graph. `null` means "not known" everywhere — the UI renders
 * every null as an em dash and never as zero.
 */
export interface PropertyListRow {
  id: UUID;

  // Identity / location
  address1: string;
  unit: string;
  fullAddress: string;
  city: string;
  state: string;
  zip: string;
  county: string;
  apn: string;
  market: string;
  campaign: string;
  /** For sale or for rent, defaulted to UNKNOWN for records predating D-087. */
  listingKind: ListingKind;
  /** Archived rows are excluded unless the operator asks for them (D-089). */
  archived: boolean;
  /** Starred as a top prospect. The operator's own marker, shown wherever the lead is listed. */
  favorite: boolean;
  /** When it was starred; '' when it is not. Sorts "recently starred" without a second field. */
  favoritedAt: string;

  // People
  ownerName: string;
  sellerName: string;
  agentName: string;
  /** A linked contact carries a phone number — what the Calls queue needs to dial (D-139). */
  hasPhone: boolean;
  hasReachableContact: boolean;
  doNotContact: boolean;
  /**
   * Evidenced reasons this owner might sell (D-102), and the band they add up to.
   *
   * Until now the signals existed and the list could not see them, so triage had nothing to
   * sort 1,334 leads by except a motivation band that is read from completed calls — of which
   * there were none. These are the facts that exist before anyone picks up the phone.
   */
  distressSignalCount: number;
  distressKinds: DistressSignalKind[];
  /**
   * The foreclosure clock (D-128), derived on load from the lead sources — never stored,
   * because a countdown stored today is wrong tomorrow. `auctionDate` is '' when no list stated
   * one; `daysToAuction` is null then, and negative once the date has passed.
   */
  auctionDate: string;
  daysToAuction: number | null;
  foreclosureUrgency: ForeclosureUrgency;
  /** Is this lead still good, per its lists, its clock and its stage (D-134). Optional for rows built by hand. */
  leadVerdict?: LeadVerdict;

  // Classification
  propertyType: PropertyType;
  source: string;
  sourceKey: PropertySource | '';
  /** Acquisition channel of the original source; resolved, never blank. */
  channel: LeadChannel;
  /** Most recent lead source. Equals `source` for a single-source property. */
  latestLeadSource: string;
  latestSourceKey: PropertySource | '';
  /** How many separate sources this property has appeared in. 1 for a legacy record. */
  leadSourceCount: number;
  /**
   * Every list this property has appeared in — list name and original filename, from ALL of
   * its lead-source records rather than only the import batch that created it (D-123).
   *
   * The distinction is the point: a property created by the code-violation list and later
   * found again by the stacked-distress list belongs to both files, and "show me what came
   * from the Polk list" has to find it under either.
   */
  sourceFiles: string[];
  /** Every lead-source name this property has appeared under — original, latest and every list between (D-139). */
  leadSourceNames: string[];
  /**
   * PPL / provider / Zillow / FSBO / role-review, read by `domain/leadIdentity` (D-150) — the one
   * summary every screen shows. Optional only so rows built by hand in tests still type-check;
   * the loader always fills it.
   */
  identity?: LeadIdentity;
  /** Every import run that touched this property, newest first. */
  importBatchIds: string[];
  pipelineStage: Stage;
  assignmentStatus: AssignmentStatus;
  priority: Priority;
  tags: string[];

  // Money (integer cents)
  askingPriceCents: number | null;
  askingEvidence: EvidenceStatus;
  estimatedOfferCents: number | null;
  estimatedAssignmentFeeCents: number | null;
  arvCents: number | null;
  repairEstimateCents: number | null;
  repairCostPerSqftCents: number | null;
  /** Asking price as a percentage of ARV, 0–∞. Null unless both are known. */
  askingToArvPct: number | null;
  /** ARV less asking price, in cents. Null unless both are known. */
  estimatedEquityCents: number | null;

  // Physical
  sqft: number | null;
  beds: number | null;
  baths: number | null;
  yearBuilt: number | null;
  lotSize: number | null;
  occupancy: OccupancyStatus | null;
  hasPool: boolean;
  hasGarage: boolean;
  hasHoa: boolean;

  // Listing
  daysOnMarket: number | null;
  priceDropCents: number | null;
  priceDropPercent: number | null;
  listingDate: ISODate | '';
  listingStatus: string;
  onMarket: boolean;
  hasListingAgent: boolean;
  investorKeywords: InvestorKeyword[];

  // Lead / analysis
  dealScore: DealScore;
  motivation: SellerMotivation;
  leadTemperature: LeadTemperature;
  contacted: boolean;
  sellerResponded: boolean;
  nextFollowUpAt: ISODate | '';
  followUpOverdue: boolean;
  hasNextAction: boolean;
  lastContactAt: ISODate | '';
  attempts: number;
  hasComps: boolean;
  hasRepairEstimate: boolean;
  hasArv: boolean;
  offerCalculated: boolean;
  evidenceConfidence: EvidenceStatus;

  // Audit
  createdAt: ISODate;
  updatedAt: ISODate;

  /** Cover-photo thumbnail blob, when the record has one. */
  coverThumb: Blob | undefined;
  /** Free-text haystack for the search box, pre-lowercased. */
  searchIndex: string;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** A numeric min/max pair. Either end may be null, meaning "unbounded". */
export interface NumericRange {
  min: number | null;
  max: number | null;
}

export function emptyRange(): NumericRange {
  return { min: null, max: null };
}

export function rangeActive(r: NumericRange): boolean {
  return r.min !== null || r.max !== null;
}

/**
 * The complete filter state.
 *
 * `primary` holds the filters that live on the always-visible panel; `advanced` holds
 * everything reachable through the More Filters drawer. The split is presentational only —
 * both halves are applied by the same predicate, so promoting a filter from one to the
 * other is a one-line change with no behavioural consequence.
 */
export interface PropertyFilters {
  search: string;
  /**
   * Only the starred ones. A top-level filter rather than one more tri-state in the advanced
   * drawer: "show me my top prospects" is a question asked several times a day, and a filter
   * that has to be found behind More Filters is a filter that gets re-ticked by hand instead.
   */
  favoritesOnly: boolean;
  /**
   * The panel's pick-lists are ticked, not chosen (D-143): each is a set, empty means all, and a
   * row matches when it is ANY of the ticked values. "Research or Contacted" is a working list;
   * a single-value select made the operator run it twice.
   */
  pipelineStage: Stage[];
  propertyType: PropertyType[];
  /** For sale / for rent. Empty means both, which is what most days want (D-087). */
  listingKind: ListingKind[];
  /**
   * Lead sources: known keys (`ZILLOW`) or source names exactly as the workspace holds them
   * (`Propwire Vacant Absentee List`). Both come from `leadSourceFilterValue`, and a saved view
   * holding an old key still works (D-139).
   */
  source: string[];
  /**
   * PPL / Zillow / FSBO / Needs review (D-150) — the same membership the Calls views use, read
   * from every effective source, never only the latest. OR within, AND with the rest. Absent on
   * views saved before D-150, which `normalizeFilters` reads as empty.
   */
  leadType: LeadTypeFilter[];
  channel: LeadChannel[];
  assignmentStatus: AssignmentStatus[];
  askingPrice: NumericRange;
  bedsMin: number | null;
  bathsMin: number | null;
  sqft: NumericRange;
  yearBuilt: NumericRange;
  advanced: AdvancedPropertyFilters;
}

/** Tri-state used by every "has it / doesn't have it" advanced filter. */
export type Presence = 'ANY' | 'YES' | 'NO';

export interface AdvancedPropertyFilters {
  // Deal / financial
  arv: NumericRange;
  estimatedOffer: NumericRange;
  assignmentFee: NumericRange;
  /** Asking ÷ ARV, expressed as a percentage. */
  askingToArvPct: NumericRange;
  estimatedEquity: NumericRange;
  repairEstimate: NumericRange;
  repairPerSqft: NumericRange;
  dealScore: NumericRange;

  // Listing
  daysOnMarket: NumericRange;
  hasPriceDrop: Presence;
  priceDropPercent: NumericRange;
  listedWithinDays: number | null;
  listingStatus: string;
  onMarket: Presence;
  hasListingAgent: Presence;
  investorKeywords: InvestorKeyword[];

  // Property
  occupancy: OccupancyStatus | '';
  lotSize: NumericRange;
  hasPool: Presence;
  hasGarage: Presence;
  hasHoa: Presence;

  // Seller / lead
  motivation: SellerMotivation | '';
  leadTemperature: LeadTemperature | '';
  /**
   * Somebody to call. The row has always known this and nothing could filter on it, so
   * "contactable" was a promise the Ready-to-Call view made and could not keep.
   */
  hasReachableContact: Presence;
  /** At least one evidenced reason to sell (D-102). */
  hasDistressSignal: Presence;
  /**
   * Which reasons (D-123). OR within the list — "foreclosure OR tax delinquent" is the
   * question an operator actually asks when they are picking today's calls, and requiring a
   * property to carry every selected kind would return almost nothing.
   */
  distressKinds: DistressSignalKind[];
  /**
   * How many DISTINCT reasons, at minimum. The Distress Stack in one control: `2` is
   * "something corroborates something else", which is the whole reason the stack is counted.
   * `null` is at rest and filters nothing.
   */
  distressCountMin: number | null;
  /**
   * Where the foreclosure clock stands (D-128). One control rather than a date range: the
   * questions are "who is auctioning in the next week" and "who still has runway", and a pair
   * of date inputs asks the operator to do the calendar arithmetic the row already did.
   */
  foreclosureTimeline: ForeclosureTimelineFilter;
  /**
   * Do-not-contact. Filterable in both directions on purpose: a call list has to be able to
   * exclude them, and an operator auditing who they have suppressed has to be able to find
   * them. Nothing filtered on this before, so the list would happily have offered a DNC
   * property as the next call.
   */
  doNotContact: Presence;
  contacted: Presence;
  sellerResponded: Presence;
  followUpDue: Presence;
  hasNextAction: Presence;
  ownerOccupied: Presence;
  absenteeOwner: Presence;
  vacant: Presence;

  // Analysis
  hasComps: Presence;
  hasRepairEstimate: Presence;
  hasArv: Presence;
  offerCalculated: Presence;
  evidenceConfidence: EvidenceStatus | '';

  // Geographic
  state: string;
  county: string;
  city: string;
  zip: string;
  market: string;

  // Provenance (D-123)
  /**
   * Only properties that appeared on more than one list. The strongest triage cue the
   * workspace holds and nothing could ask for it: two independent lists finding the same
   * address is corroboration that no single list can supply.
   */
  multipleLeadSources: Presence;
  /** The file a lead arrived in — substring, so a partial filename works. */
  sourceFile: string;
  /** A specific import run, by batch id. '' is at rest. */
  importBatchId: string;

  // Housekeeping
  priority: Priority | '';
  tags: string[];
  includeArchived: boolean;
}

export type ForeclosureTimelineFilter =
  | '' | 'WITHIN_7' | 'WITHIN_14' | 'WITHIN_30' | 'UPCOMING' | 'ACTIONABLE'
  | 'NO_SALE_DATE' | 'AUCTION_PASSED' | 'TITLE_TRANSFERRED';

export const FORECLOSURE_TIMELINE_FILTER_LABELS: Record<Exclude<ForeclosureTimelineFilter, ''>, string> = {
  WITHIN_7: 'Auction within 7 days',
  WITHIN_14: 'Auction within 14 days',
  WITHIN_30: 'Auction within 30 days',
  UPCOMING: 'Any upcoming auction',
  // The call list for this lead type: a sale ahead, or a foreclosure with no date yet. Excludes
  // the passed and the finished, which need verifying or dropping, not dialling.
  ACTIONABLE: 'Actionable — auction ahead or no date yet',
  NO_SALE_DATE: 'Foreclosure, no sale date on file',
  AUCTION_PASSED: 'Auction passed — verify first',
  TITLE_TRANSFERRED: 'Title transferred',
};

export function emptyAdvancedFilters(): AdvancedPropertyFilters {
  return {
    arv: emptyRange(), estimatedOffer: emptyRange(), assignmentFee: emptyRange(),
    askingToArvPct: emptyRange(), estimatedEquity: emptyRange(), repairEstimate: emptyRange(),
    repairPerSqft: emptyRange(), dealScore: emptyRange(),
    daysOnMarket: emptyRange(), hasPriceDrop: 'ANY', priceDropPercent: emptyRange(),
    listedWithinDays: null, listingStatus: '', onMarket: 'ANY', hasListingAgent: 'ANY',
    investorKeywords: [],
    occupancy: '', lotSize: emptyRange(), hasPool: 'ANY', hasGarage: 'ANY', hasHoa: 'ANY',
    motivation: '', leadTemperature: '', hasReachableContact: 'ANY', hasDistressSignal: 'ANY',
    distressKinds: [], distressCountMin: null, foreclosureTimeline: '',
    doNotContact: 'ANY', contacted: 'ANY', sellerResponded: 'ANY',
    followUpDue: 'ANY', hasNextAction: 'ANY', ownerOccupied: 'ANY', absenteeOwner: 'ANY',
    vacant: 'ANY',
    hasComps: 'ANY', hasRepairEstimate: 'ANY', hasArv: 'ANY', offerCalculated: 'ANY',
    evidenceConfidence: '',
    state: '', county: '', city: '', zip: '', market: '',
    multipleLeadSources: 'ANY', sourceFile: '', importBatchId: '',
    priority: '', tags: [], includeArchived: false,
  };
}

export function emptyFilters(): PropertyFilters {
  return {
    search: '', favoritesOnly: false,
    pipelineStage: [], propertyType: [], listingKind: [], source: [], leadType: [], channel: [],
    assignmentStatus: [],
    askingPrice: emptyRange(), bedsMin: null, bathsMin: null,
    sqft: emptyRange(), yearBuilt: emptyRange(),
    advanced: emptyAdvancedFilters(),
  };
}

/**
 * How many advanced filters are switched on — the number on the More Filters badge.
 * Counting is structural (a range counts once, a keyword list counts once) so the badge
 * matches how an operator thinks about "filters applied", not how many fields exist.
 */
export function countAdvancedFilters(a: AdvancedPropertyFilters): number {
  const base = emptyAdvancedFilters();
  let n = 0;
  for (const key of Object.keys(base) as (keyof AdvancedPropertyFilters)[]) {
    const value = a[key];
    const initial = base[key];
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) { if (value.length > 0) n++; continue; }
    if (typeof value === 'object') { if (rangeActive(value as NumericRange)) n++; continue; }
    if (value !== initial) n++;
  }
  return n;
}

/**
 * A short, human list of what the result set is narrowed by — "ZIP: 33461", "Stage:
 * READY_TO_CALL", "Potential fee: > $10,000". Shown in the Deal Workspace so the operator
 * knows *which* list Previous/Next is walking. Deliberately partial: the filters an operator
 * would name out loud, not every field that could be set.
 */
export function describeActiveFilters(f: PropertyFilters): string[] {
  const out: string[] = [];
  const range = (label: string, r: NumericRange) => {
    if (!rangeActive(r)) return;
    if (r.min !== null && r.max !== null) out.push(`${label}: ${r.min}–${r.max}`);
    else if (r.min !== null) out.push(`${label}: > ${r.min}`);
    else out.push(`${label}: < ${r.max}`);
  };
  if (f.search.trim()) out.push(`Search: ${f.search.trim()}`);
  if (f.favoritesOnly) out.push('★ Favorites');
  const list = (label: string, values: string[]) => {
    if (values.length > 0) out.push(`${label}${values.join(', ')}`);
  };
  list('Stage: ', f.pipelineStage.map((s) => STAGE_LABELS[s] ?? s));
  list('Type: ', f.propertyType.map((t) => PROPERTY_TYPE_LABELS[t] ?? t));
  list('', f.listingKind.map((k) => LISTING_KIND_LABELS[k] ?? k));
  list('Source: ', f.source.map(sourceLabel));
  list('Lead type: ', (f.leadType ?? []).map((t) => LEAD_TYPE_FILTER_LABELS[t] ?? t));
  list('Channel: ', f.channel.map((c) => CHANNEL_LABELS[c] ?? c));
  list('Assignment: ', f.assignmentStatus.map((s) => ASSIGNMENT_STATUS_LABELS[s] ?? s));
  range('Asking', f.askingPrice);
  if (f.bedsMin !== null) out.push(`Beds: ${f.bedsMin}+`);
  if (f.bathsMin !== null) out.push(`Baths: ${f.bathsMin}+`);
  range('Sqft', f.sqft);
  range('Year built', f.yearBuilt);

  const a = f.advanced;
  if (a.zip) out.push(`ZIP: ${a.zip}`);
  if (a.city) out.push(`City: ${a.city}`);
  if (a.county) out.push(`County: ${a.county}`);
  if (a.state) out.push(`State: ${a.state}`);
  if (a.market) out.push(`Market: ${a.market}`);
  if (a.priority) out.push(`Priority: ${a.priority}`);
  range('Potential fee', a.assignmentFee);
  range('Deal score', a.dealScore);
  range('ARV', a.arv);
  if (a.hasNextAction === 'NO') out.push('Missing next action');
  if (a.followUpDue === 'YES') out.push('Follow-up due');
  if (a.distressCountMin !== null) out.push(`Distress stack: ${a.distressCountMin}+`);
  if (a.foreclosureTimeline) out.push(FORECLOSURE_TIMELINE_FILTER_LABELS[a.foreclosureTimeline]);
  if (a.distressKinds.length > 0) {
    out.push(`Distress: ${a.distressKinds.map((k) => DISTRESS_LABELS[k]).join(', ')}`);
  }
  if (a.multipleLeadSources === 'YES') out.push('On multiple lists');
  if (a.sourceFile.trim()) out.push(`List: ${a.sourceFile.trim()}`);
  if (a.tags.length > 0) out.push(`Tags: ${a.tags.join(', ')}`);

  // Everything not named above still gets counted, so the line never claims a narrower
  // filter set than is actually applied.
  const remaining = countActiveFilters(f) - out.length;
  if (remaining > 0) out.push(`+${remaining} more filter${remaining === 1 ? '' : 's'}`);
  return out;
}

/** Filters switched on across both halves — drives the "Clear all" affordance. */
export function countActiveFilters(f: PropertyFilters): number {
  let n = countAdvancedFilters(f.advanced);
  if (f.search.trim()) n++;
  if (f.favoritesOnly) n++;
  // A pick-list counts once however many values are ticked, the way a range counts once.
  if (f.pipelineStage.length > 0) n++;
  if (f.propertyType.length > 0) n++;
  // Sale or rent was never counted, so choosing it alone left "Clear all" with nothing to clear.
  if (f.listingKind.length > 0) n++;
  if (f.source.length > 0) n++;
  if ((f.leadType ?? []).length > 0) n++;
  if (f.channel.length > 0) n++;
  if (f.assignmentStatus.length > 0) n++;
  if (rangeActive(f.askingPrice)) n++;
  if (f.bedsMin !== null) n++;
  if (f.bathsMin !== null) n++;
  if (rangeActive(f.sqft)) n++;
  if (rangeActive(f.yearBuilt)) n++;
  return n;
}

// ---------------------------------------------------------------------------
// Sort
// ---------------------------------------------------------------------------

export type PropertySortKey =
  | 'lastUpdated' | 'dateAdded' | 'address' | 'askingPrice' | 'estimatedOffer'
  | 'assignmentFee' | 'arv' | 'dealScore' | 'daysOnMarket' | 'priceDrop'
  | 'priceDropPercent' | 'sqft' | 'yearBuilt' | 'pipelineStage' | 'followUpDate'
  | 'beds' | 'baths' | 'owner' | 'auctionDate';

export type SortDirection = 'asc' | 'desc';

export interface PropertySort {
  key: PropertySortKey;
  direction: SortDirection;
}

/** Sort menu contents, in the order the owner asked for them. */
export const SORT_OPTIONS: { key: PropertySortKey; label: string }[] = [
  { key: 'lastUpdated', label: 'Last Updated' },
  { key: 'dateAdded', label: 'Date Added' },
  { key: 'askingPrice', label: 'Asking Price' },
  { key: 'estimatedOffer', label: 'Estimated Offer' },
  { key: 'assignmentFee', label: 'Potential Fee' },
  { key: 'arv', label: 'ARV' },
  { key: 'dealScore', label: 'Deal Score' },
  { key: 'daysOnMarket', label: 'Days on Market' },
  { key: 'priceDrop', label: 'Price Drop' },
  { key: 'priceDropPercent', label: 'Price Drop %' },
  { key: 'sqft', label: 'Sqft' },
  { key: 'yearBuilt', label: 'Year Built' },
  { key: 'pipelineStage', label: 'Pipeline Stage' },
  { key: 'followUpDate', label: 'Follow-Up Date' },
  // Soonest auction first. A passed date sorts with the blanks, last in both directions: an
  // auction that already happened is not the most urgent call on the list.
  { key: 'auctionDate', label: 'Auction Date' },
  // Every sortable column must be expressible here: the header and the dropdown write the
  // same `PropertySort`, and a sort the dropdown cannot name would silently misreport
  // itself as whatever option happened to be first.
  { key: 'address', label: 'Address' },
  { key: 'owner', label: 'Owner' },
  { key: 'beds', label: 'Beds' },
  { key: 'baths', label: 'Baths' },
];

export const DEFAULT_SORT: PropertySort = { key: 'lastUpdated', direction: 'desc' };

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

export type PropertyColumnKey =
  | 'property' | 'owner' | 'stage' | 'assignmentStatus' | 'source' | 'channel' | 'propertyType'
  | 'listingKind'
  | 'askingPrice' | 'estimatedOffer' | 'assignmentFee' | 'arv' | 'repairEstimate'
  | 'repairPerSqft' | 'sqft' | 'bedsBaths' | 'beds' | 'baths' | 'yearBuilt' | 'lotSize'
  | 'daysOnMarket' | 'priceDrop' | 'priceDropPercent' | 'dealScore' | 'motivation'
  | 'leadTemperature' | 'auction' | 'followUpDate' | 'lastContact' | 'agent' | 'market' | 'zip'
  | 'priority' | 'dateAdded' | 'lastUpdated';

export interface ColumnDef {
  key: PropertyColumnKey;
  label: string;
  /** Right-aligned numeric column. */
  numeric?: boolean;
  /** Sort key applied when the header is activated. Omitted = not sortable. */
  sortKey?: PropertySortKey;
  /** Minimum width in px, so the grid degrades to horizontal scroll rather than crushing. */
  minWidth: number;
  /** Locked columns cannot be hidden — the address is how a row is identified. */
  locked?: boolean;
  /** Grouping in the column menu. */
  group: 'Property' | 'Deal' | 'Listing' | 'Lead' | 'Record';
}

/** The full column catalogue. Order here is the order columns appear when made visible. */
export const COLUMN_DEFS: ColumnDef[] = [
  { key: 'property', label: 'Property', sortKey: 'address', minWidth: 250, locked: true, group: 'Property' },
  { key: 'owner', label: 'Owner', sortKey: 'owner', minWidth: 140, group: 'Property' },
  { key: 'stage', label: 'Stage', sortKey: 'pipelineStage', minWidth: 130, group: 'Lead' },
  { key: 'auction', label: 'Auction', sortKey: 'auctionDate', minWidth: 170, group: 'Lead' },
  { key: 'assignmentStatus', label: 'Assignment', minWidth: 130, group: 'Deal' },
  { key: 'source', label: 'Lead Source', minWidth: 130, group: 'Property' },
  { key: 'channel', label: 'Channel', minWidth: 110, group: 'Property' },
  { key: 'propertyType', label: 'Property Type', minWidth: 130, group: 'Property' },
  { key: 'listingKind', label: 'Sale / Rent', minWidth: 100, group: 'Property' },
  { key: 'askingPrice', label: 'Asking Price', numeric: true, sortKey: 'askingPrice', minWidth: 110, group: 'Deal' },
  { key: 'estimatedOffer', label: 'Est. Offer', numeric: true, sortKey: 'estimatedOffer', minWidth: 105, group: 'Deal' },
  { key: 'assignmentFee', label: 'Est. Fee', numeric: true, sortKey: 'assignmentFee', minWidth: 100, group: 'Deal' },
  { key: 'arv', label: 'ARV', numeric: true, sortKey: 'arv', minWidth: 100, group: 'Deal' },
  { key: 'repairEstimate', label: 'Repair Estimate', numeric: true, minWidth: 120, group: 'Deal' },
  { key: 'repairPerSqft', label: 'Repair $/sqft', numeric: true, minWidth: 110, group: 'Deal' },
  { key: 'dealScore', label: 'Deal Score', numeric: true, sortKey: 'dealScore', minWidth: 100, group: 'Deal' },
  { key: 'sqft', label: 'Sqft', numeric: true, sortKey: 'sqft', minWidth: 80, group: 'Property' },
  { key: 'bedsBaths', label: 'Beds / Baths', minWidth: 105, group: 'Property' },
  { key: 'beds', label: 'Beds', numeric: true, sortKey: 'beds', minWidth: 70, group: 'Property' },
  { key: 'baths', label: 'Baths', numeric: true, sortKey: 'baths', minWidth: 70, group: 'Property' },
  { key: 'yearBuilt', label: 'Year Built', numeric: true, sortKey: 'yearBuilt', minWidth: 95, group: 'Property' },
  { key: 'lotSize', label: 'Lot Size', numeric: true, minWidth: 95, group: 'Property' },
  { key: 'daysOnMarket', label: 'Days on Market', numeric: true, sortKey: 'daysOnMarket', minWidth: 120, group: 'Listing' },
  { key: 'priceDrop', label: 'Price Drop', numeric: true, sortKey: 'priceDrop', minWidth: 105, group: 'Listing' },
  { key: 'priceDropPercent', label: 'Price Drop %', numeric: true, sortKey: 'priceDropPercent', minWidth: 110, group: 'Listing' },
  { key: 'motivation', label: 'Seller Motivation', minWidth: 130, group: 'Lead' },
  { key: 'leadTemperature', label: 'Lead Temperature', minWidth: 135, group: 'Lead' },
  { key: 'followUpDate', label: 'Follow-Up Date', sortKey: 'followUpDate', minWidth: 135, group: 'Lead' },
  { key: 'lastContact', label: 'Last Contact', minWidth: 130, group: 'Lead' },
  { key: 'agent', label: 'Agent', minWidth: 130, group: 'Listing' },
  { key: 'market', label: 'Market', minWidth: 110, group: 'Property' },
  { key: 'zip', label: 'ZIP', minWidth: 80, group: 'Property' },
  { key: 'priority', label: 'Priority', minWidth: 100, group: 'Lead' },
  { key: 'dateAdded', label: 'Date Added', sortKey: 'dateAdded', minWidth: 130, group: 'Record' },
  { key: 'lastUpdated', label: 'Last Updated', sortKey: 'lastUpdated', minWidth: 135, group: 'Record' },
];

export const COLUMN_BY_KEY: Record<PropertyColumnKey, ColumnDef> =
  Object.fromEntries(COLUMN_DEFS.map((c) => [c.key, c])) as Record<PropertyColumnKey, ColumnDef>;

/**
 * The columns the operations view opens with.
 *
 * Lead Source is among them because a workspace fed by several lists cannot be worked without
 * it: which list an address came from decides how much its numbers can be trusted and how it
 * should be approached. It was in the catalogue but hidden, so the answer was a column-menu
 * visit away on every property.
 */
export const DEFAULT_COLUMNS: PropertyColumnKey[] = [
  'property', 'stage', 'source', 'auction', 'askingPrice', 'estimatedOffer', 'assignmentFee', 'arv',
  'sqft', 'bedsBaths', 'daysOnMarket', 'lastUpdated',
];

/** Visible columns in catalogue order, with the locked ones guaranteed present. */
export function orderedVisibleColumns(visible: PropertyColumnKey[]): ColumnDef[] {
  const set = new Set(visible);
  for (const c of COLUMN_DEFS) if (c.locked) set.add(c.key);
  return COLUMN_DEFS.filter((c) => set.has(c.key));
}

// ---------------------------------------------------------------------------
// Query + saved views
// ---------------------------------------------------------------------------

export interface PropertyQuery {
  filters: PropertyFilters;
  sort: PropertySort;
  /** 1-based. */
  page: number;
  pageSize: number;
}

export const PAGE_SIZES = [25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export interface PropertyQueryResult {
  rows: PropertyListRow[];
  /**
   * Every matching property id in sort order, across all pages. This is the walk order the
   * Deal Workspace's Previous/Next buttons step through, so it must span page boundaries —
   * the operator's result set does not end at the bottom of page one.
   */
  allIds: string[];
  /** Rows matching the filters, before paging. */
  total: number;
  /** Rows in the dataset before any filter — distinguishes "no data" from "no matches". */
  totalUnfiltered: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

/**
 * A named, reusable combination of filters, sort and visible columns.
 *
 * Persisted through the existing `savedViews` store: its `filters` field is a
 * `Record<string,string>`, so the payload is JSON-encoded under a single key. That keeps
 * the storage schema (and its migrations) untouched while the view gains structure.
 */
export interface SavedPropertyView {
  id: UUID;
  name: string;
  filters: PropertyFilters;
  sort: PropertySort;
  columns: PropertyColumnKey[];
  pageSize: PageSize;
  /** Built-in views ship with the app and cannot be deleted. */
  builtIn?: boolean;
  /** Short description shown in the views menu. */
  description?: string;
}

export interface PropertyTag {
  id: UUID;
  label: string;
  color?: 'blue' | 'amber' | 'green' | 'purple' | 'slate' | 'red';
}

export type { DealScore };
