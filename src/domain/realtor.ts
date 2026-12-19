/**
 * Realtor relationship domain — the vocabulary of the Realtors screen.
 *
 * The sibling of `domain/propertyList.ts`, and it follows the same two rules so the module
 * can outlive the local IndexedDB adapter:
 *   1. Every filter is a plain, serialisable value, so a saved view, a URL and a future
 *      `WHERE` clause can all be built from the same object.
 *   2. No I/O, no React, no repository imports. `services/realtorListService.ts` answers the
 *      query today; a Supabase/REST adapter could answer it tomorrow with no component
 *      change at all.
 *
 * The product question this module exists to serve is not "what is this agent's phone
 * number" — it is "which agents repeatedly bring us workable opportunities, and what do I
 * do next about them". That is why the row carries deal counts, response time and the
 * investor-friendly read alongside the identity fields.
 */

import type {
  AgentType, ContactMethod, ISODate, InvestorFriendlyScore, Priority, PropertyType,
  RealtorDealType, RealtorPreferences, RealtorPropertyRelationshipType, RealtorSpecialty,
  RealtorStatus, Stage, TriState, UUID,
} from './types';

export type {
  AgentType, ContactMethod, InvestorFriendlyScore, RealtorSpecialty, RealtorStatus,
  RealtorDealType, RealtorPropertyRelationshipType, TriState,
};

// ---------------------------------------------------------------------------
// Enumerations + labels
// ---------------------------------------------------------------------------

export const REALTOR_STATUSES: RealtorStatus[] = [
  'NEW', 'ACTIVE', 'PREFERRED', 'INACTIVE', 'DO_NOT_CONTACT',
];

export const REALTOR_STATUS_LABELS: Record<RealtorStatus, string> = {
  NEW: 'New', ACTIVE: 'Active', PREFERRED: 'Preferred', INACTIVE: 'Inactive',
  DO_NOT_CONTACT: 'Do Not Contact',
};

/** Badge tone per status, matching the tone palette in app/styles.css. */
export const REALTOR_STATUS_TONE: Record<RealtorStatus, string> = {
  NEW: 'blue', ACTIVE: 'green', PREFERRED: 'amber', INACTIVE: 'slate', DO_NOT_CONTACT: 'red',
};

export const AGENT_TYPES: AgentType[] = [
  'LISTING_AGENT', 'BUYER_AGENT', 'INVESTOR_AGENT', 'COMMERCIAL_AGENT', 'LAND_AGENT',
  'BROKER', 'TEAM_LEAD', 'OTHER',
];

export const AGENT_TYPE_LABELS: Record<AgentType, string> = {
  LISTING_AGENT: 'Listing Agent', BUYER_AGENT: 'Buyer Agent', INVESTOR_AGENT: 'Investor Agent',
  COMMERCIAL_AGENT: 'Commercial Agent', LAND_AGENT: 'Land Agent', BROKER: 'Broker',
  TEAM_LEAD: 'Team Lead', OTHER: 'Other',
};

export const REALTOR_SPECIALTIES: RealtorSpecialty[] = [
  'LISTING', 'BUYER', 'INVESTOR', 'COMMERCIAL', 'RESIDENTIAL', 'LAND', 'MULTIFAMILY',
  'PROBATE', 'LUXURY', 'REO_FORECLOSURE', 'OTHER',
];

export const REALTOR_SPECIALTY_LABELS: Record<RealtorSpecialty, string> = {
  LISTING: 'Listing Agent', BUYER: 'Buyer Agent', INVESTOR: 'Investor Agent',
  COMMERCIAL: 'Commercial', RESIDENTIAL: 'Residential', LAND: 'Land',
  MULTIFAMILY: 'Multifamily', PROBATE: 'Probate', LUXURY: 'Luxury',
  REO_FORECLOSURE: 'REO / Foreclosure', OTHER: 'Other',
};

export const REALTOR_DEAL_TYPES: RealtorDealType[] = [
  'ON_MARKET', 'OFF_MARKET_REFERRAL', 'POCKET_LISTING', 'AUCTION_REO',
  'WHOLESALE_ASSIGNMENT', 'OTHER',
];

export const REALTOR_DEAL_TYPE_LABELS: Record<RealtorDealType, string> = {
  ON_MARKET: 'On-Market', OFF_MARKET_REFERRAL: 'Off-Market Referrals',
  POCKET_LISTING: 'Pocket Listings', AUCTION_REO: 'Auction / REO',
  WHOLESALE_ASSIGNMENT: 'Wholesale Assignment', OTHER: 'Other',
};

export const CONTACT_METHODS: ContactMethod[] = ['CALL', 'TEXT', 'EMAIL', 'OTHER'];

export const CONTACT_METHOD_LABELS: Record<ContactMethod, string> = {
  CALL: 'Call', TEXT: 'Text', EMAIL: 'Email', OTHER: 'Other',
};

export const TRI_STATES: TriState[] = ['YES', 'NO', 'UNKNOWN'];

export const TRI_STATE_LABELS: Record<TriState, string> = {
  YES: 'Yes', NO: 'No', UNKNOWN: 'Unknown',
};

export const INVESTOR_FRIENDLY_SCORES: InvestorFriendlyScore[] = ['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];

export const INVESTOR_FRIENDLY_SCORE_LABELS: Record<InvestorFriendlyScore, string> = {
  HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', UNKNOWN: 'Unknown',
};

export const RELATIONSHIP_TYPES: RealtorPropertyRelationshipType[] = [
  'LISTING_AGENT', 'SELLER_AGENT', 'BUYER_AGENT', 'REFERRAL_SOURCE', 'PROPERTY_SOURCE',
  'COMP_SOURCE', 'INTRODUCED_BUYER', 'MARKET_CONTACT', 'OTHER',
];

export const RELATIONSHIP_TYPE_LABELS: Record<RealtorPropertyRelationshipType, string> = {
  LISTING_AGENT: 'Listing Agent', SELLER_AGENT: 'Seller Agent', BUYER_AGENT: 'Buyer Agent',
  REFERRAL_SOURCE: 'Referral Source', PROPERTY_SOURCE: 'Property Source',
  COMP_SOURCE: 'Comp Source', INTRODUCED_BUYER: 'Introduced Buyer',
  MARKET_CONTACT: 'Market Contact', OTHER: 'Other',
};

/**
 * Markets offered in the filter menu when the workspace config has none of its own. The
 * filter is a free string, so an operator working somewhere else is never locked out — these
 * are only the shortcuts for the markets this workspace was built around.
 */
export const DEFAULT_REALTOR_MARKETS = [
  'Palm Beach County', 'Broward County', 'Miami-Dade', 'Treasure Coast',
];

/** How an agent came into the database. Free text on the record; this drives the menu. */
export const REALTOR_LEAD_SOURCES = [
  'MLS Listing', 'Cold Call', 'Referral', 'Networking Event', 'Zillow', 'Realtor.com',
  'Facebook Group', 'REIA', 'Existing Deal', 'Other',
];

// ---------------------------------------------------------------------------
// Working preferences
// ---------------------------------------------------------------------------

export type PreferenceKey = keyof RealtorPreferences;

export interface PreferenceDef {
  key: PreferenceKey;
  label: string;
  /** Shown on the profile card today; the rest are stored and editable but not on the card. */
  primary: boolean;
  /**
   * Which answer indicates an investor-workable agent. `mlsOnly` is the one that inverts:
   * an MLS-only agent is *less* useful for off-market sourcing.
   */
  investorSignal: 'YES' | 'NO';
}

/**
 * The full preference catalogue. Order here is the order they appear, both on the profile
 * card (the primaries) and in the edit drawer (all of them).
 */
export const PREFERENCE_DEFS: PreferenceDef[] = [
  { key: 'investorFriendly', label: 'Investor-Friendly', primary: true, investorSignal: 'YES' },
  { key: 'cashBuyersOkay', label: 'Cash Buyers Okay', primary: true, investorSignal: 'YES' },
  { key: 'assignmentsFamiliar', label: 'Assignments Familiar', primary: true, investorSignal: 'YES' },
  { key: 'fixerUppersOkay', label: 'Fixer-Uppers Okay', primary: true, investorSignal: 'YES' },
  { key: 'mlsOnly', label: 'MLS Only', primary: true, investorSignal: 'NO' },
  { key: 'prefersFastClosings', label: 'Prefers Fast Closings', primary: true, investorSignal: 'YES' },
  { key: 'openToAsIsDeals', label: 'Open to As-Is Deals', primary: true, investorSignal: 'YES' },
  { key: 'doubleCloseFamiliar', label: 'Double Close Familiar', primary: false, investorSignal: 'YES' },
  { key: 'wholesaleFriendlyTitleCompany', label: 'Wholesale-Friendly Title Company', primary: false, investorSignal: 'YES' },
  { key: 'comfortableWithLowOffers', label: 'Comfortable With Low Offers', primary: false, investorSignal: 'YES' },
  { key: 'canProvideComps', label: 'Can Provide Comps', primary: false, investorSignal: 'YES' },
  { key: 'canSendPocketListings', label: 'Can Send Pocket Listings', primary: false, investorSignal: 'YES' },
  { key: 'worksWithLandlords', label: 'Works With Landlords', primary: false, investorSignal: 'YES' },
  { key: 'worksWithFlippers', label: 'Works With Flippers', primary: false, investorSignal: 'YES' },
  { key: 'hasInvestorBuyers', label: 'Has Investor Buyers', primary: false, investorSignal: 'YES' },
  { key: 'openToJvOrReferral', label: 'Open to JV / Referral', primary: false, investorSignal: 'YES' },
];

export function blankPreferences(): RealtorPreferences {
  const out = {} as RealtorPreferences;
  for (const def of PREFERENCE_DEFS) out[def.key] = 'UNKNOWN';
  return out;
}

export interface InvestorFriendlyReading {
  score: InvestorFriendlyScore;
  /** MANUAL when the operator judged it; DERIVED when read off the preferences. */
  basis: 'MANUAL' | 'DERIVED';
  /** Preferences with a Yes/No answer on file. */
  answered: number;
  /** Of those, how many point toward investor-workable. */
  favourable: number;
  /** One line the profile shows under the value, so the number is never bare. */
  explanation: string;
}

/**
 * How workable this agent looks for investor business.
 *
 * Deliberately not a weighted model. It counts the working preferences that have an answer
 * on file and reports the proportion that point the investor-friendly way, which is exactly
 * as much as the recorded data supports. Fewer than three answers is `UNKNOWN` — with one
 * or two data points, "Low" would be a claim about the agent rather than about our notes.
 *
 * An explicit operator judgement always wins. Replacing this function with a real score
 * later touches nothing else: every caller reads `score` and shows `explanation`.
 */
export function deriveInvestorFriendlyScore(
  preferences: RealtorPreferences,
  manual: InvestorFriendlyScore | null,
): InvestorFriendlyReading {
  let answered = 0;
  let favourable = 0;
  for (const def of PREFERENCE_DEFS) {
    const value = preferences[def.key];
    if (value === 'UNKNOWN') continue;
    answered++;
    if (value === def.investorSignal) favourable++;
  }
  if (manual) {
    return {
      score: manual, basis: 'MANUAL', answered, favourable,
      explanation: 'Set by the operator on this record.',
    };
  }
  if (answered < 3) {
    return {
      score: 'UNKNOWN', basis: 'DERIVED', answered, favourable,
      explanation: `Only ${answered} working preference${answered === 1 ? '' : 's'} recorded — not enough to read.`,
    };
  }
  const ratio = favourable / answered;
  const score: InvestorFriendlyScore = ratio >= 0.7 ? 'HIGH' : ratio >= 0.4 ? 'MEDIUM' : 'LOW';
  return {
    score, basis: 'DERIVED', answered, favourable,
    explanation: `${favourable} of ${answered} recorded working preferences point this way.`,
  };
}

// ---------------------------------------------------------------------------
// Row view model
// ---------------------------------------------------------------------------

/** One property connected to a realtor, as the profile's Related Properties card shows it. */
export interface RelatedPropertySummary {
  relationshipId: UUID;
  propertyId: UUID;
  address: string;
  locality: string;
  stage: Stage;
  relationshipType: RealtorPropertyRelationshipType;
  isPrimary: boolean;
  /** Estimated assignment fee in cents. Null when the deal has not been analysed. */
  estimatedFeeCents: number | null;
  /** Whether a call/email has happened with this agent about this property. */
  contacted: boolean;
  updatedAt: ISODate;
}

/**
 * One row of the realtor list.
 *
 * Flat and pre-derived, exactly like `PropertyListRow`: filter, sort and render all read the
 * same shape, so a server adapter only has to produce these fields. `null` means "not known"
 * everywhere and is rendered as an em dash, never as zero.
 */
export interface RealtorListRow {
  id: UUID;
  displayName: string;
  firstName: string;
  lastName: string;
  brokerageName: string;
  avatarUrl: string;
  licenseNumber: string;

  phone: string;
  email: string;
  hasPhone: boolean;
  hasEmail: boolean;

  agentTypes: AgentType[];
  /** The badge shown on the row — the first agent type, which is the one that identifies them. */
  primaryAgentType: AgentType | null;
  specialties: RealtorSpecialty[];
  status: RealtorStatus;
  markets: string[];
  primaryMarket: string;
  zipCodes: string[];
  propertyTypes: PropertyType[];
  dealTypes: RealtorDealType[];
  leadSource: string;
  tags: string[];

  investorFriendly: TriState;
  investorFriendlyScore: InvestorFriendlyScore;
  investorFriendlyBasis: 'MANUAL' | 'DERIVED';

  /** Recorded closed-deal count. Null when the operator has not recorded one. */
  dealsTogether: number | null;
  /** Properties linked to this agent — always a real count, never null. */
  relatedPropertyCount: number;
  activePropertyCount: number;
  averageResponseMinutes: number | null;
  lastActivityAt: ISODate | '';
  lastContactAt: ISODate | '';
  nextFollowUpAt: ISODate | '';
  followUpOverdue: boolean;
  followUpReason: string;
  followUpPriority: Priority | '';

  minPriceCents: number | null;
  maxPriceCents: number | null;

  archived: boolean;
  createdAt: ISODate;
  updatedAt: ISODate;

  /** Free-text haystack for the search box, pre-lowercased. */
  searchIndex: string;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** Tri-state used by every "has it / doesn't have it" filter. Mirrors the property list. */
export type Presence = 'ANY' | 'YES' | 'NO';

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
 * `primary` are the four controls on the panel — Market, Specialty, Status,
 * Investor-Friendly — plus search. `advanced` holds everything the spec asked to be
 * *architected* now and surfaced later. The split is presentational only: both halves run
 * through the same predicate, so promoting a filter onto the panel is a one-line change with
 * no behavioural consequence, and a saved view can already express any of them.
 */
export interface RealtorFilters {
  search: string;
  market: string;
  specialty: RealtorSpecialty | '';
  status: RealtorStatus | '';
  investorFriendly: TriState | '';
  advanced: AdvancedRealtorFilters;
}

export interface AdvancedRealtorFilters {
  brokerage: string;
  agentType: AgentType | '';
  propertyType: PropertyType | '';
  dealType: RealtorDealType | '';
  zip: string;
  leadSource: string;
  /** Minimum number of deals worked together. */
  dealsTogether: NumericRange;
  /** Maximum acceptable average response, in minutes. */
  responseMinutes: NumericRange;
  investorFriendlyScore: InvestorFriendlyScore | '';
  /** Contacted at least this recently, in days. */
  lastContactWithinDays: number | null;
  followUpDue: Presence;
  hasActiveProperties: Presence;
  hasEmail: Presence;
  hasPhone: Presence;
  tags: string[];
  includeArchived: boolean;
}

export function emptyAdvancedRealtorFilters(): AdvancedRealtorFilters {
  return {
    brokerage: '', agentType: '', propertyType: '', dealType: '', zip: '', leadSource: '',
    dealsTogether: emptyRange(), responseMinutes: emptyRange(), investorFriendlyScore: '',
    lastContactWithinDays: null, followUpDue: 'ANY', hasActiveProperties: 'ANY',
    hasEmail: 'ANY', hasPhone: 'ANY', tags: [], includeArchived: false,
  };
}

export function emptyRealtorFilters(): RealtorFilters {
  return {
    search: '', market: '', specialty: '', status: '', investorFriendly: '',
    advanced: emptyAdvancedRealtorFilters(),
  };
}

export function countAdvancedRealtorFilters(a: AdvancedRealtorFilters): number {
  const base = emptyAdvancedRealtorFilters();
  let n = 0;
  for (const key of Object.keys(base) as (keyof AdvancedRealtorFilters)[]) {
    const value = a[key];
    const initial = base[key];
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) { if (value.length > 0) n++; continue; }
    if (typeof value === 'object') { if (rangeActive(value as NumericRange)) n++; continue; }
    if (value !== initial) n++;
  }
  return n;
}

export function countActiveRealtorFilters(f: RealtorFilters): number {
  let n = countAdvancedRealtorFilters(f.advanced);
  if (f.search.trim()) n++;
  if (f.market) n++;
  if (f.specialty) n++;
  if (f.status) n++;
  if (f.investorFriendly) n++;
  return n;
}

export function realtorFiltersAreEmpty(f: RealtorFilters): boolean {
  return countActiveRealtorFilters(f) === 0;
}

/**
 * A short, human list of what the result set is narrowed by. Shown beside Previous/Next so
 * the operator knows *which* cohort those buttons are walking — "1 of 96" and "1 of 96
 * investor-friendly listing agents in Palm Beach County" are different claims.
 */
export function describeActiveRealtorFilters(f: RealtorFilters): string[] {
  const out: string[] = [];
  if (f.search.trim()) out.push(`Search: ${f.search.trim()}`);
  if (f.market) out.push(`Market: ${f.market}`);
  if (f.specialty) out.push(`Specialty: ${REALTOR_SPECIALTY_LABELS[f.specialty]}`);
  if (f.status) out.push(`Status: ${REALTOR_STATUS_LABELS[f.status]}`);
  if (f.investorFriendly) out.push(`Investor-friendly: ${TRI_STATE_LABELS[f.investorFriendly]}`);

  const a = f.advanced;
  if (a.brokerage) out.push(`Brokerage: ${a.brokerage}`);
  if (a.agentType) out.push(`Agent type: ${AGENT_TYPE_LABELS[a.agentType]}`);
  if (a.zip) out.push(`ZIP: ${a.zip}`);
  if (a.leadSource) out.push(`Source: ${a.leadSource}`);
  if (a.followUpDue === 'YES') out.push('Follow-up due');
  if (a.hasActiveProperties === 'YES') out.push('Has active properties');
  if (a.tags.length > 0) out.push(`Tags: ${a.tags.join(', ')}`);

  // Anything not named above is still counted, so the line never claims a narrower filter
  // set than is actually applied.
  const remaining = countActiveRealtorFilters(f) - out.length;
  if (remaining > 0) out.push(`+${remaining} more filter${remaining === 1 ? '' : 's'}`);
  return out;
}

// ---------------------------------------------------------------------------
// Sort
// ---------------------------------------------------------------------------

export type RealtorSortKey =
  | 'lastUpdated' | 'name' | 'lastActivity' | 'dealsTogether' | 'responseTime'
  | 'investorFriendly' | 'dateAdded' | 'market' | 'followUpDate' | 'status';

export type SortDirection = 'asc' | 'desc';

export interface RealtorSort {
  key: RealtorSortKey;
  direction: SortDirection;
}

export const REALTOR_SORT_OPTIONS: { key: RealtorSortKey; label: string }[] = [
  { key: 'lastUpdated', label: 'Last Updated' },
  { key: 'name', label: 'Name' },
  { key: 'lastActivity', label: 'Last Activity' },
  { key: 'dealsTogether', label: 'Deals Together' },
  { key: 'responseTime', label: 'Response Time' },
  { key: 'investorFriendly', label: 'Investor-Friendly' },
  { key: 'dateAdded', label: 'Date Added' },
  { key: 'market', label: 'Market' },
  { key: 'followUpDate', label: 'Follow-Up Date' },
  { key: 'status', label: 'Status' },
];

export const DEFAULT_REALTOR_SORT: RealtorSort = { key: 'lastUpdated', direction: 'desc' };

// ---------------------------------------------------------------------------
// Query + saved views
// ---------------------------------------------------------------------------

export interface RealtorQuery {
  filters: RealtorFilters;
  sort: RealtorSort;
  /** 1-based. */
  page: number;
  pageSize: number;
}

export interface RealtorQueryResult {
  rows: RealtorListRow[];
  /**
   * Every matching realtor id in sort order, across all pages. This is the cohort
   * Previous/Next walks — an operator's result set does not end at the bottom of page one.
   */
  allIds: string[];
  total: number;
  totalUnfiltered: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

/** A named, reusable combination of filters and sort. */
export interface RealtorSavedView {
  id: UUID;
  name: string;
  description?: string;
  filters: RealtorFilters;
  sort: RealtorSort;
  /** Built-in views ship with the app and cannot be deleted. */
  builtIn?: boolean;
}

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

export function realtorDisplayName(r: {
  displayName?: string; firstName?: string; lastName?: string; brokerageName?: string;
}): string {
  const explicit = (r.displayName ?? '').trim();
  if (explicit) return explicit;
  const person = [r.firstName, r.lastName].map((s) => (s ?? '').trim()).filter(Boolean).join(' ');
  return person || (r.brokerageName ?? '').trim() || '(unnamed realtor)';
}

/** Up to two initials for the avatar fallback. Never empty — falls back to a dot. */
export function realtorInitials(name: string): string {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2)
    .map((w) => w[0]!.toUpperCase()).join('');
  return letters || '·';
}

/** "Fixer-Friendly, SFR, Multifamily" — the one-line specialty summary on a list row. */
export function specialtySummary(specialties: RealtorSpecialty[], propertyTypes: PropertyType[]): string {
  const parts = [
    ...specialties.map((s) => REALTOR_SPECIALTY_LABELS[s]),
    ...propertyTypes.map(propertyTypeShortLabel),
  ];
  return [...new Set(parts)].join(', ');
}

/** Compact property-type labels — a list row has no room for "Single Family Residence". */
export function propertyTypeShortLabel(t: PropertyType): string {
  switch (t) {
    case 'SINGLE_FAMILY': return 'SFR';
    case 'MULTI_FAMILY': return 'Multifamily';
    case 'CONDO': return 'Condo';
    case 'TOWNHOUSE': return 'Townhouse';
    case 'MOBILE_HOME': return 'Manufactured';
    case 'LAND': return 'Vacant Land';
    default: return 'Other';
  }
}

/** "2.4 hrs" / "35 min" / "1.2 days". Null renders as an em dash by the caller, not here. */
export function formatResponseMinutes(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return '—';
  if (minutes < 90) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  if (hours < 48) return `${hours.toFixed(1)} hrs`;
  return `${(hours / 24).toFixed(1)} days`;
}

/** "1 day ago" / "3 hours ago" / "Never". Relative, because that is how recency is judged. */
export function relativeTime(iso: string | '', now = Date.now()): string {
  if (!iso) return 'Never';
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '—';
  const diffMs = now - then;
  if (diffMs < 0) return 'Scheduled';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? '' : 's'} ago`;
  return `${Math.floor(months / 12)} year${Math.floor(months / 12) === 1 ? '' : 's'} ago`;
}
