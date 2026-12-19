/**
 * Buyer demand domain — the vocabulary of the Buyers screen.
 *
 * The sibling of `domain/realtor.ts` and `domain/propertyList.ts`, following the same two
 * rules so the module can outlive the local IndexedDB adapter:
 *   1. Every filter is a plain, serialisable value, so a saved view, a URL and a future
 *      `WHERE` clause can all be built from the same object.
 *   2. No I/O, no React, no repository imports. `services/buyerListService.ts` answers the
 *      query today; a Supabase/REST adapter could answer it tomorrow with no component
 *      change at all.
 *
 * What this module is NOT is a renamed copy of the realtor one. A Realtor is a SOURCE of
 * opportunity and its questions are about coverage and responsiveness. A Buyer is DEMAND,
 * and its questions are about the buy box, the money behind it, and what they actually
 * bought — which is why the row carries price bounds, proof-of-funds state and closed-deal
 * counts rather than specialties and response times.
 */

import type {
  BuyBox, Buyer, BuyerActiveStatus, BuyerCriteria, BuyerDealPreference, BuyerDealStatus,
  BuyerFundingProfile, BuyerIntelTier, BuyerStatus, BuyerStrategy, BuyerType, BuyingCapacity,
  ContactMethod, CriteriaAnswer, InferenceConfidence, ISODate, PassedReason, Priority,
  ProofOfFunds, ProofOfFundsStatus, PropertyType, PurchaseMethod, RehabTolerance, Stage, UUID,
} from './types';

export type {
  BuyBox, BuyerCriteria, BuyerDealPreference, BuyerDealStatus, BuyerStatus, BuyerStrategy,
  BuyerType, BuyingCapacity, ContactMethod, CriteriaAnswer, PassedReason, ProofOfFundsStatus,
  PropertyType, PurchaseMethod, RehabTolerance,
};

// Shared with the realtor module rather than redefined: "1 day ago" must read the same way
// on every screen, and a second copy of the formatter is a second set of edge cases.
export { propertyTypeShortLabel, relativeTime } from './realtor';
import { propertyTypeShortLabel } from './realtor';

// ---------------------------------------------------------------------------
// Enumerations + labels
// ---------------------------------------------------------------------------

export const BUYER_STATUSES: BuyerStatus[] = [
  'NEW', 'ACTIVE', 'PREFERRED', 'INACTIVE', 'DO_NOT_CONTACT',
];

export const BUYER_STATUS_LABELS: Record<BuyerStatus, string> = {
  NEW: 'New', ACTIVE: 'Active', PREFERRED: 'Preferred', INACTIVE: 'Inactive',
  DO_NOT_CONTACT: 'Do Not Contact',
};

/** Badge tone per status, matching the tone palette in app/styles.css. */
export const BUYER_STATUS_TONE: Record<BuyerStatus, string> = {
  NEW: 'blue', ACTIVE: 'green', PREFERRED: 'amber', INACTIVE: 'slate', DO_NOT_CONTACT: 'red',
};

export const BUYER_TYPES: BuyerType[] = [
  'CASH_BUYER', 'FLIPPER', 'LANDLORD', 'WHOLETAILER', 'DEVELOPER', 'BUILDER', 'LAND_BUYER',
  'INSTITUTIONAL', 'FUND', 'OTHER',
];

export const BUYER_TYPE_LABELS: Record<BuyerType, string> = {
  CASH_BUYER: 'Cash Buyer', FLIPPER: 'Flipper', LANDLORD: 'Landlord',
  WHOLETAILER: 'Wholetailer', DEVELOPER: 'Developer', BUILDER: 'Builder',
  LAND_BUYER: 'Land Buyer', INSTITUTIONAL: 'Institutional', FUND: 'Fund',
  WHOLESALER: 'Wholesaler / JV', OTHER: 'Other',
};

// ---------------------------------------------------------------------------
// Researched intelligence — labels for the tier, active status and confidence enums.
// ---------------------------------------------------------------------------

export const BUYER_TIER_LABELS: Record<BuyerIntelTier, string> = {
  A: 'Tier A · Verified active buyer', B: 'Tier B · Probable buyer',
  C: 'Tier C · Unverified', JV: 'Wholesaler / JV',
};
export const BUYER_TIER_SHORT: Record<BuyerIntelTier, string> = { A: 'Tier A', B: 'Tier B', C: 'Tier C', JV: 'JV' };
export const BUYER_TIER_TONE: Record<BuyerIntelTier, string> = { A: 'green', B: 'blue', C: 'slate', JV: 'amber' };

export const ACTIVE_STATUS_LABELS: Record<BuyerActiveStatus, string> = {
  VERY_ACTIVE: 'Very active', ACTIVE: 'Active', POSSIBLY_ACTIVE: 'Possibly active',
  HISTORICAL: 'Historical', UNKNOWN: 'Unknown',
};
export const ACTIVE_STATUS_TONE: Record<BuyerActiveStatus, string> = {
  VERY_ACTIVE: 'green', ACTIVE: 'green', POSSIBLY_ACTIVE: 'amber', HISTORICAL: 'slate', UNKNOWN: 'slate',
};

export const CONFIDENCE_LABELS: Record<InferenceConfidence, string> = {
  VERIFIED: 'Verified', HIGH: 'Strongly inferred', MEDIUM: 'Moderately inferred',
  LOW: 'Weakly inferred', UNKNOWN: 'Unknown',
};

/** Wholesalers are never counted as end buyers, whatever else their record says. */
export function isEndBuyer(buyer: Pick<Buyer, 'buyerTypes' | 'intel'>): boolean {
  if (buyer.intel?.tier === 'JV') return false;
  return !buyer.buyerTypes.includes('WHOLESALER');
}

export const BUYER_STRATEGIES: BuyerStrategy[] = [
  'FLIP', 'BUY_AND_HOLD', 'BRRRR', 'WHOLETAIL', 'SHORT_TERM_RENTAL', 'MID_TERM_RENTAL',
  'LONG_TERM_RENTAL', 'DEVELOPMENT', 'NEW_CONSTRUCTION', 'LAND_HOLD', 'COMMERCIAL', 'OTHER',
];

export const BUYER_STRATEGY_LABELS: Record<BuyerStrategy, string> = {
  FLIP: 'Flip', BUY_AND_HOLD: 'Buy and Hold', BRRRR: 'BRRRR', WHOLETAIL: 'Wholetail',
  SHORT_TERM_RENTAL: 'Short-Term Rental', MID_TERM_RENTAL: 'Mid-Term Rental',
  LONG_TERM_RENTAL: 'Long-Term Rental', DEVELOPMENT: 'Development',
  NEW_CONSTRUCTION: 'New Construction', LAND_HOLD: 'Land Hold', COMMERCIAL: 'Commercial',
  OTHER: 'Other',
};

/** Ordered lightest → heaviest. The order IS the semantics: a buy box is a range. */
export const REHAB_TOLERANCES: RehabTolerance[] = [
  'TURNKEY', 'LIGHT', 'MODERATE', 'HEAVY', 'FULL_GUT',
];

export const REHAB_TOLERANCE_LABELS: Record<RehabTolerance, string> = {
  TURNKEY: 'Turnkey', LIGHT: 'Light', MODERATE: 'Moderate', HEAVY: 'Heavy',
  FULL_GUT: 'Full Gut',
};

export const REHAB_RANK: Record<RehabTolerance, number> = {
  TURNKEY: 0, LIGHT: 1, MODERATE: 2, HEAVY: 3, FULL_GUT: 4,
};

export const BUYING_CAPACITIES: BuyingCapacity[] = ['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];

export const BUYING_CAPACITY_LABELS: Record<BuyingCapacity, string> = {
  HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', UNKNOWN: 'Unknown',
};

export const PURCHASE_METHODS: PurchaseMethod[] = [
  'CASH', 'HARD_MONEY', 'PRIVATE_MONEY', 'CONVENTIONAL_DSCR', 'OTHER',
];

export const PURCHASE_METHOD_LABELS: Record<PurchaseMethod, string> = {
  CASH: 'Cash', HARD_MONEY: 'Hard Money', PRIVATE_MONEY: 'Private Money',
  CONVENTIONAL_DSCR: 'Conventional / DSCR', OTHER: 'Other',
};

export const PROOF_OF_FUNDS_STATUSES: ProofOfFundsStatus[] = [
  'NOT_REQUESTED', 'REQUESTED', 'RECEIVED', 'VERIFIED', 'EXPIRED', 'REJECTED',
];

export const PROOF_OF_FUNDS_LABELS: Record<ProofOfFundsStatus, string> = {
  NOT_REQUESTED: 'Not Requested', REQUESTED: 'Requested', RECEIVED: 'Received',
  VERIFIED: 'Verified', EXPIRED: 'Expired', REJECTED: 'Rejected / Invalid',
};

/** Only VERIFIED counts as proof. RECEIVED means we hold a document nobody has checked. */
export function proofOfFundsIsVerified(pof: ProofOfFunds, nowMs = Date.now()): boolean {
  if (pof.status !== 'VERIFIED') return false;
  if (!pof.expiresAt) return true;
  const expiry = new Date(pof.expiresAt).getTime();
  return !Number.isFinite(expiry) || expiry >= nowMs;
}

/** VERIFIED but past its expiry date reads as EXPIRED without rewriting the record. */
export function effectiveProofOfFundsStatus(
  pof: ProofOfFunds, nowMs = Date.now(),
): ProofOfFundsStatus {
  if (pof.status === 'VERIFIED' && pof.expiresAt) {
    const expiry = new Date(pof.expiresAt).getTime();
    if (Number.isFinite(expiry) && expiry < nowMs) return 'EXPIRED';
  }
  return pof.status;
}

export const CRITERIA_ANSWERS: CriteriaAnswer[] = ['YES', 'NO', 'AVOID', 'UNKNOWN'];

export const CRITERIA_ANSWER_LABELS: Record<CriteriaAnswer, string> = {
  YES: 'Yes', NO: 'No', AVOID: 'Avoid', UNKNOWN: 'Unknown',
};

export const BUYER_DEAL_PREFERENCES: BuyerDealPreference[] = [
  'OFF_MARKET_IMMEDIATELY', 'ANALYZED_DEALS_ONLY', 'REQUIRES_REPAIR_ESTIMATE',
  'REQUIRES_ARV_COMPS', 'REQUIRES_PHOTOS', 'REQUIRES_WALKTHROUGH_VIDEO',
  'REQUIRES_INSPECTION_BEFORE_COMMIT', 'FEE_DISCLOSED_UP_FRONT', 'PREFERS_TEXT_ALERTS',
  'PREFERS_EMAIL_PACKAGES', 'PREFERS_BULK_LISTS',
];

export const BUYER_DEAL_PREFERENCE_LABELS: Record<BuyerDealPreference, string> = {
  OFF_MARKET_IMMEDIATELY: 'Wants off-market deals immediately',
  ANALYZED_DEALS_ONLY: 'Only send analysed deals',
  REQUIRES_REPAIR_ESTIMATE: 'Requires repair estimate',
  REQUIRES_ARV_COMPS: 'Requires ARV comps',
  REQUIRES_PHOTOS: 'Requires photos',
  REQUIRES_WALKTHROUGH_VIDEO: 'Requires walkthrough video',
  REQUIRES_INSPECTION_BEFORE_COMMIT: 'Requires inspection before commitment',
  FEE_DISCLOSED_UP_FRONT: 'Wants assignment fee disclosed up front',
  PREFERS_TEXT_ALERTS: 'Prefers text alerts',
  PREFERS_EMAIL_PACKAGES: 'Prefers email packages',
  PREFERS_BULK_LISTS: 'Prefers bulk deal lists',
};

/**
 * Deal status on ONE buyer/property pair. Ordered roughly by progress so the disposition
 * view can sort by "how far did this buyer get".
 */
export const BUYER_DEAL_STATUSES: BuyerDealStatus[] = [
  'NOT_SENT', 'SENT', 'VIEWED', 'INTERESTED', 'WALKTHROUGH_REQUESTED', 'OFFER_RECEIVED',
  'COMMITTED', 'BUYER_SELECTED', 'CLOSED', 'PASSED', 'NO_RESPONSE',
];

export const BUYER_DEAL_STATUS_LABELS: Record<BuyerDealStatus, string> = {
  NOT_SENT: 'Not Sent', SENT: 'Sent', VIEWED: 'Viewed', INTERESTED: 'Interested',
  WALKTHROUGH_REQUESTED: 'Walkthrough Requested', OFFER_RECEIVED: 'Offer Received',
  COMMITTED: 'Committed', PASSED: 'Passed', NO_RESPONSE: 'No Response',
  BUYER_SELECTED: 'Buyer Selected', CLOSED: 'Closed',
};

export const BUYER_DEAL_STATUS_TONE: Record<BuyerDealStatus, string> = {
  NOT_SENT: 'slate', SENT: 'blue', VIEWED: 'blue', INTERESTED: 'amber',
  WALKTHROUGH_REQUESTED: 'amber', OFFER_RECEIVED: 'purple', COMMITTED: 'green',
  PASSED: 'red', NO_RESPONSE: 'slate', BUYER_SELECTED: 'green', CLOSED: 'green',
};

/** How far along the disposition each status is — used for sorting, never for maths. */
export const BUYER_DEAL_STATUS_RANK: Record<BuyerDealStatus, number> = {
  NOT_SENT: 0, NO_RESPONSE: 1, PASSED: 1, SENT: 2, VIEWED: 3, INTERESTED: 4,
  WALKTHROUGH_REQUESTED: 5, OFFER_RECEIVED: 6, COMMITTED: 7, BUYER_SELECTED: 8, CLOSED: 9,
};

export const PASSED_REASONS: PassedReason[] = [
  'PRICE_TOO_HIGH', 'REPAIRS_TOO_HEAVY', 'AREA', 'HOA', 'TOO_SMALL', 'TOO_LARGE',
  'ARV_UNSUPPORTED', 'LOW_RENTAL_RETURN', 'FOUNDATION', 'ROOF', 'MOLD', 'FLOOD_ZONE',
  'NO_INTEREST_AT_PRICE', 'OWNS_TOO_MUCH_NEARBY', 'FINANCING', 'CLOSING_TIMELINE', 'OTHER',
];

export const PASSED_REASON_LABELS: Record<PassedReason, string> = {
  PRICE_TOO_HIGH: 'Price too high', REPAIRS_TOO_HEAVY: 'Repairs too heavy', AREA: 'Area',
  HOA: 'Too much HOA', TOO_SMALL: 'Too small', TOO_LARGE: 'Too large',
  ARV_UNSUPPORTED: 'ARV unsupported', LOW_RENTAL_RETURN: 'Low rental return',
  FOUNDATION: 'Foundation', ROOF: 'Roof', MOLD: 'Mold', FLOOD_ZONE: 'Flood zone',
  NO_INTEREST_AT_PRICE: 'No interest at current price',
  OWNS_TOO_MUCH_NEARBY: 'Already owns too much nearby', FINANCING: 'Financing issue',
  CLOSING_TIMELINE: 'Closing timeline', OTHER: 'Other',
};

/**
 * Markets offered in the filter menu when the workspace config has none of its own. The
 * filter is a free string, so an operator working elsewhere is never locked out — these are
 * only the shortcuts for the markets this workspace was built around.
 */
export const DEFAULT_BUYER_MARKETS = [
  'Palm Beach County', 'Broward County', 'Miami-Dade', 'Treasure Coast',
];

/** How a buyer came into the database. Free text on the record; this drives the menu. */
export const BUYER_LEAD_SOURCES = [
  'REIA', 'Networking Event', 'Referral', 'Cold Call', 'Facebook Group', 'Cash Buyer List',
  'Public Records', 'Past Deal', 'Website', 'Other',
];

/** Budget bands offered by the Budget filter. Cents, so the query needs no parsing. */
export const BUDGET_BANDS: { value: string; label: string; min: number | null; max: number | null }[] = [
  { value: 'u100', label: 'Under $100k', min: null, max: 100_000_00 },
  { value: '100-250', label: '$100k – $250k', min: 100_000_00, max: 250_000_00 },
  { value: '250-500', label: '$250k – $500k', min: 250_000_00, max: 500_000_00 },
  { value: '500-1m', label: '$500k – $1M', min: 500_000_00, max: 1_000_000_00 },
  { value: '1m+', label: '$1M and up', min: 1_000_000_00, max: null },
];

// ---------------------------------------------------------------------------
// Buying criteria catalogue
// ---------------------------------------------------------------------------

export type CriteriaKey = keyof BuyerCriteria;

export interface CriteriaDef {
  key: CriteriaKey;
  label: string;
  /** Shown on the profile card today; the rest are stored and editable but not on the card. */
  primary: boolean;
  /**
   * Which answers this criterion actually accepts. `hoa` and the condition criteria use
   * Avoid; a plain yes/no question would force "avoid" to be recorded as "no", which is a
   * different and stronger claim.
   */
  answers: CriteriaAnswer[];
  /** One line explaining what a Yes means, for the edit drawer. */
  hint?: string;
}

/**
 * The full criteria catalogue. Order here is the order they appear, both on the profile card
 * (the primaries) and in the edit drawer (all of them).
 */
const YN: CriteriaAnswer[] = ['YES', 'NO', 'UNKNOWN'];
const YNA: CriteriaAnswer[] = ['YES', 'NO', 'AVOID', 'UNKNOWN'];

export const CRITERIA_DEFS: CriteriaDef[] = [
  { key: 'cashOnly', label: 'Cash Only', primary: true, answers: YN,
    hint: 'Yes means they never use financing — a hard requirement, not a preference.' },
  { key: 'ownerOccupiedOkay', label: 'Owner-Occupied', primary: true, answers: YNA },
  { key: 'vacantOkay', label: 'Vacant Okay', primary: true, answers: YNA },
  { key: 'hoa', label: 'HOA', primary: true, answers: YNA },
  { key: 'prefersThreeTwoPlus', label: 'Prefers 3/2+', primary: true, answers: YN },
  { key: 'interestedInPriceDrops', label: 'Interested in Price Drops', primary: true, answers: YN },
  { key: 'wantsOffMarketFirstLook', label: 'Wants Off-Market First Look', primary: true, answers: YN },
  { key: 'tenantOccupiedOkay', label: 'Tenant-Occupied Okay', primary: false, answers: YNA },
  { key: 'financingAllowed', label: 'Financing Allowed', primary: false, answers: YN },
  { key: 'foundationIssuesOkay', label: 'Foundation Issues Okay', primary: false, answers: YNA },
  { key: 'moldOkay', label: 'Mold Okay', primary: false, answers: YNA },
  { key: 'roofReplacementOkay', label: 'Roof Replacement Okay', primary: false, answers: YNA },
  { key: 'hvacReplacementOkay', label: 'HVAC Replacement Okay', primary: false, answers: YNA },
  { key: 'floodZoneOkay', label: 'Flood Zone Okay', primary: false, answers: YNA },
  { key: 'poolOkay', label: 'Pool Okay', primary: false, answers: YNA },
  { key: 'septicOkay', label: 'Septic Okay', primary: false, answers: YNA },
  { key: 'wellOkay', label: 'Well Okay', primary: false, answers: YNA },
  { key: 'landBuildableOnly', label: 'Land: Buildable Only', primary: false, answers: YN },
  { key: 'landUtilitiesRequired', label: 'Land: Utilities Required', primary: false, answers: YN },
  { key: 'landInfillOnly', label: 'Land: Infill Only', primary: false, answers: YN },
  { key: 'landRuralOkay', label: 'Land: Rural Okay', primary: false, answers: YN },
];

export function blankCriteria(): BuyerCriteria {
  const out = {} as BuyerCriteria;
  for (const def of CRITERIA_DEFS) out[def.key] = 'UNKNOWN';
  return out;
}

export function blankBuyBox(): BuyBox {
  return {
    markets: [], counties: [], cities: [], zipCodes: [], propertyTypes: [],
    minBeds: null, minBaths: null, minSqft: null, maxSqft: null,
    minPurchasePriceCents: null, maxPurchasePriceCents: null,
    minArvCents: null, maxArvCents: null,
    rehabToleranceMin: null, rehabToleranceMax: null,
    minimumAssignmentSpreadCents: null,
    preferredCloseDaysMin: null, preferredCloseDaysMax: null,
    minYearBuilt: null, maxYearBuilt: null,
    notes: '',
  };
}

export function blankFundingProfile(): BuyerFundingProfile {
  return {
    purchaseMethods: [], fundingSource: '', lender: '', maxPurchaseCapacityCents: null,
    typicalEmdCents: null, typicalInspectionDays: null, typicalCloseDays: null,
  };
}

export function blankProofOfFunds(): ProofOfFunds {
  return {
    status: 'NOT_REQUESTED', documentReference: '', verifiedAmountCents: null,
    verifiedAt: '', expiresAt: '', verifiedBy: '', notes: '',
  };
}

// ---------------------------------------------------------------------------
// Buying capacity
// ---------------------------------------------------------------------------

export interface BuyingCapacityReading {
  capacity: BuyingCapacity;
  /** MANUAL when the operator judged it; DERIVED when read off recorded evidence. */
  basis: 'MANUAL' | 'DERIVED';
  /** The evidence lines that produced it — shown so the band is never bare. */
  evidence: string[];
  explanation: string;
}

/**
 * How much this buyer can absorb, from what is actually on file.
 *
 * Deliberately not a formula over their balance sheet — we do not have one. It counts
 * evidence that is either recorded or not: verified proof of funds, a stated maximum
 * purchase capacity, a closed-deal history, and recent purchasing activity. Two or more
 * strong signals reads High, one reads Medium, none reads Unknown — and Low is only ever
 * reported when the operator says so, because "we have no evidence" is not the same claim as
 * "this buyer is small".
 *
 * An explicit operator judgement always wins. Replacing this function with a real model
 * later touches nothing else: every caller reads `capacity` and shows `explanation`.
 */
export function deriveBuyingCapacity(input: {
  proofOfFunds: ProofOfFunds;
  funding: BuyerFundingProfile;
  dealsClosed: number | null;
  purchasesLast12Months: number;
  manual: BuyingCapacity | null;
  nowMs?: number;
}): BuyingCapacityReading {
  const nowMs = input.nowMs ?? Date.now();
  const evidence: string[] = [];
  let strong = 0;

  if (proofOfFundsIsVerified(input.proofOfFunds, nowMs)) {
    strong++;
    evidence.push(input.proofOfFunds.verifiedAmountCents !== null
      ? 'Verified proof of funds on file'
      : 'Proof of funds verified (amount not recorded)');
  }
  if (input.funding.maxPurchaseCapacityCents !== null) {
    strong++;
    evidence.push('Stated maximum purchase capacity recorded');
  }
  if ((input.dealsClosed ?? 0) >= 3) {
    strong++;
    evidence.push(`${input.dealsClosed} deals closed with us`);
  } else if ((input.dealsClosed ?? 0) > 0) {
    evidence.push(`${input.dealsClosed} deal${input.dealsClosed === 1 ? '' : 's'} closed with us`);
  }
  if (input.purchasesLast12Months >= 2) {
    strong++;
    evidence.push(`${input.purchasesLast12Months} purchases in the last 12 months`);
  }

  if (input.manual) {
    return {
      capacity: input.manual, basis: 'MANUAL', evidence,
      explanation: 'Set by the operator on this record.',
    };
  }
  if (strong >= 2) {
    return {
      capacity: 'HIGH', basis: 'DERIVED', evidence,
      explanation: `${strong} strong capacity signals on file.`,
    };
  }
  if (strong === 1 || evidence.length > 0) {
    return {
      capacity: 'MEDIUM', basis: 'DERIVED', evidence,
      explanation: 'Some capacity evidence on file, but not enough to read as high.',
    };
  }
  return {
    capacity: 'UNKNOWN', basis: 'DERIVED', evidence,
    explanation: 'No funds, capacity or purchase history recorded yet.',
  };
}

// ---------------------------------------------------------------------------
// Row + summary view models
// ---------------------------------------------------------------------------

/** One property connected to a buyer, as the Matched Properties card shows it. */
export interface BuyerPropertySummary {
  /** '' when the pair is an engine suggestion with no stored relationship yet. */
  relationshipId: UUID | '';
  propertyId: UUID;
  address: string;
  locality: string;
  stage: Stage;
  /** Estimated assignment fee in cents. Null when the deal has not been analysed. */
  estimatedFeeCents: number | null;
  askingPriceCents: number | null;
  arvCents: number | null;
  /** Status on THIS pair — never a property-wide status. */
  status: BuyerDealStatus;
  matchScore: number | null;
  matchReasons: string[];
  matchBasis: 'AUTOMATIC' | 'MANUAL';
  /** True when an operator linked this pair by hand rather than the engine proposing it. */
  manual: boolean;
  sentAt: ISODate | '';
  respondedAt: ISODate | '';
  passedReason: PassedReason | '';
  updatedAt: ISODate;
}

/** A closed purchase, as the Purchase History card shows it. */
export interface BuyerPurchaseSummary {
  relationshipId: UUID;
  propertyId: UUID;
  address: string;
  locality: string;
  propertyType: PropertyType;
  market: string;
  closedAt: ISODate | '';
  purchasePriceCents: number | null;
  assignmentFeeCents: number | null;
}

/**
 * One row of the buyer list.
 *
 * Flat and pre-derived, exactly like `PropertyListRow` and `RealtorListRow`: filter, sort and
 * render all read the same shape, so a server adapter only has to produce these fields.
 * `null` means "not known" everywhere and is rendered as an em dash, never as zero.
 */
export interface BuyerListRow {
  id: UUID;
  displayName: string;
  organizationName: string;
  logoUrl: string;

  primaryContactName: string;
  phone: string;
  phoneKind: string;
  email: string;
  website: string;
  hasPhone: boolean;
  hasEmail: boolean;

  buyerTypes: BuyerType[];
  /** The badge shown on the row — the first buyer type, which is the one that identifies them. */
  primaryBuyerType: BuyerType | null;
  strategies: BuyerStrategy[];
  status: BuyerStatus;
  /** From the research pipeline; null for a buyer that was never enriched. */
  intelTier: BuyerIntelTier | null;
  activeStatus: BuyerActiveStatus | null;
  activityScore: number | null;

  markets: string[];
  primaryMarket: string;
  counties: string[];
  cities: string[];
  zipCodes: string[];
  propertyTypes: PropertyType[];

  minPurchasePriceCents: number | null;
  maxPurchasePriceCents: number | null;
  minArvCents: number | null;
  maxArvCents: number | null;
  rehabToleranceMin: RehabTolerance | null;
  rehabToleranceMax: RehabTolerance | null;
  minimumAssignmentSpreadCents: number | null;
  preferredCloseDaysMin: number | null;
  preferredCloseDaysMax: number | null;

  cashOnly: CriteriaAnswer;
  financingAllowed: CriteriaAnswer;
  hoa: CriteriaAnswer;

  purchaseMethods: PurchaseMethod[];
  proofOfFundsStatus: ProofOfFundsStatus;
  proofOfFundsVerified: boolean;
  proofOfFundsAmountCents: number | null;
  buyingCapacity: BuyingCapacity;
  buyingCapacityBasis: 'MANUAL' | 'DERIVED';

  /** Recorded closed-deal count. Null when the operator has not recorded one. */
  dealsClosed: number | null;
  /** Relationships whose status is CLOSED — always a real count, never null. */
  closedRelationshipCount: number;
  averageAssignmentFeeCents: number | null;
  /** Properties currently matching this buyer's box (engine + manual links). */
  matchedPropertyCount: number;
  /** Deals sent and not yet resolved. */
  openDealCount: number;
  dealsSentCount: number;
  passedCount: number;

  lastActivityAt: ISODate | '';
  lastContactAt: ISODate | '';
  lastDealSentAt: ISODate | '';
  lastPurchaseAt: ISODate | '';
  nextFollowUpAt: ISODate | '';
  followUpOverdue: boolean;
  followUpReason: string;
  followUpPriority: Priority | '';

  leadSource: string;
  tags: string[];
  preferredContactMethod: ContactMethod[];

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
 * A "buy box" filter — the panel control that narrows to buyers whose configured box has a
 * particular shape. Kept as a small enum rather than a free-form expression because the
 * panel has one select's worth of room, and the underlying predicate is the same one the
 * advanced filters use.
 */
export type BuyBoxFilter =
  | '' | 'HAS_ZIPS' | 'HAS_PRICE_RANGE' | 'HAS_ARV_RANGE' | 'ACCEPTS_HEAVY_REHAB'
  | 'TURNKEY_ONLY' | 'FAST_CLOSE' | 'HAS_MIN_SPREAD' | 'INCOMPLETE';

export const BUY_BOX_FILTER_LABELS: Record<Exclude<BuyBoxFilter, ''>, string> = {
  HAS_ZIPS: 'ZIP codes set',
  HAS_PRICE_RANGE: 'Price range set',
  HAS_ARV_RANGE: 'ARV range set',
  ACCEPTS_HEAVY_REHAB: 'Takes heavy rehab',
  TURNKEY_ONLY: 'Turnkey / light only',
  FAST_CLOSE: 'Closes in 14 days or less',
  HAS_MIN_SPREAD: 'Minimum fee set',
  INCOMPLETE: 'Buy box incomplete',
};

/**
 * The complete filter state.
 *
 * `primary` are the five controls on the panel — Market, Property Type, Budget, Buy Box,
 * Status — plus search, exactly as the reference layout shows them. `advanced` holds
 * everything the spec asked to be *architected* now and surfaced later. The split is
 * presentational only: both halves run through the same predicate, so promoting a filter
 * onto the panel is a one-line change with no behavioural consequence, and a saved view can
 * already express any of them.
 */
export interface BuyerFilters {
  search: string;
  market: string;
  propertyType: PropertyType | '';
  /** A `BUDGET_BANDS` value, or '' for no budget filter. */
  budget: string;
  buyBox: BuyBoxFilter;
  status: BuyerStatus | '';
  advanced: AdvancedBuyerFilters;
}

export interface AdvancedBuyerFilters {
  zip: string;
  city: string;
  county: string;
  buyerType: BuyerType | '';
  strategy: BuyerStrategy | '';
  /** Buyer's max purchase price must be at least this (cents). */
  purchasePrice: NumericRange;
  arv: NumericRange;
  rehabTolerance: RehabTolerance | '';
  cashOnly: Presence;
  financingAllowed: Presence;
  proofOfFundsVerified: Presence;
  proofOfFundsStatus: ProofOfFundsStatus | '';
  buyingCapacity: BuyingCapacity | '';
  /** Buyer must be able to close within this many days. */
  maxCloseDays: number | null;
  /** Buyer's minimum acceptable fee must be at or below this (cents). */
  maxMinimumSpreadCents: number | null;
  hoaTolerance: CriteriaAnswer | '';
  occupancy: 'ANY' | 'VACANT_OKAY' | 'OWNER_OCCUPIED_OKAY' | 'TENANT_OCCUPIED_OKAY';
  dealsClosed: NumericRange;
  /** Any activity at least this recently, in days. */
  activeWithinDays: number | null;
  lastDealSentWithinDays: number | null;
  lastPurchaseWithinDays: number | null;
  hasActiveMatches: Presence;
  hasOpenDeals: Presence;
  followUpDue: Presence;
  hasEmail: Presence;
  hasPhone: Presence;
  dealPreference: BuyerDealPreference | '';
  leadSource: string;
  tags: string[];
  includeArchived: boolean;
}

export function emptyAdvancedBuyerFilters(): AdvancedBuyerFilters {
  return {
    zip: '', city: '', county: '', buyerType: '', strategy: '',
    purchasePrice: emptyRange(), arv: emptyRange(), rehabTolerance: '',
    cashOnly: 'ANY', financingAllowed: 'ANY', proofOfFundsVerified: 'ANY',
    proofOfFundsStatus: '', buyingCapacity: '', maxCloseDays: null,
    maxMinimumSpreadCents: null, hoaTolerance: '', occupancy: 'ANY',
    dealsClosed: emptyRange(), activeWithinDays: null, lastDealSentWithinDays: null,
    lastPurchaseWithinDays: null, hasActiveMatches: 'ANY', hasOpenDeals: 'ANY',
    followUpDue: 'ANY', hasEmail: 'ANY', hasPhone: 'ANY', dealPreference: '',
    leadSource: '', tags: [], includeArchived: false,
  };
}

export function emptyBuyerFilters(): BuyerFilters {
  return {
    search: '', market: '', propertyType: '', budget: '', buyBox: '', status: '',
    advanced: emptyAdvancedBuyerFilters(),
  };
}

export function countAdvancedBuyerFilters(a: AdvancedBuyerFilters): number {
  const base = emptyAdvancedBuyerFilters();
  let n = 0;
  for (const key of Object.keys(base) as (keyof AdvancedBuyerFilters)[]) {
    const value = a[key];
    const initial = base[key];
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) { if (value.length > 0) n++; continue; }
    if (typeof value === 'object') { if (rangeActive(value as NumericRange)) n++; continue; }
    if (value !== initial) n++;
  }
  return n;
}

export function countActiveBuyerFilters(f: BuyerFilters): number {
  let n = countAdvancedBuyerFilters(f.advanced);
  if (f.search.trim()) n++;
  if (f.market) n++;
  if (f.propertyType) n++;
  if (f.budget) n++;
  if (f.buyBox) n++;
  if (f.status) n++;
  return n;
}

export function buyerFiltersAreEmpty(f: BuyerFilters): boolean {
  return countActiveBuyerFilters(f) === 0;
}

/**
 * A short, human list of what the result set is narrowed by. Shown beside Previous/Next so
 * the operator knows *which* cohort those buttons are walking — "1 of 128" and "1 of 12
 * verified-funds Palm Beach flippers" are different claims.
 */
export function describeActiveBuyerFilters(f: BuyerFilters): string[] {
  const out: string[] = [];
  if (f.search.trim()) out.push(`Search: ${f.search.trim()}`);
  if (f.market) out.push(`Market: ${f.market}`);
  if (f.propertyType) out.push(`Type: ${propertyTypeShortLabel(f.propertyType)}`);
  if (f.budget) {
    const band = BUDGET_BANDS.find((b) => b.value === f.budget);
    if (band) out.push(`Budget: ${band.label}`);
  }
  if (f.buyBox) out.push(`Buy box: ${BUY_BOX_FILTER_LABELS[f.buyBox]}`);
  if (f.status) out.push(`Status: ${BUYER_STATUS_LABELS[f.status]}`);

  const a = f.advanced;
  if (a.zip) out.push(`ZIP: ${a.zip}`);
  if (a.buyerType) out.push(`Buyer type: ${BUYER_TYPE_LABELS[a.buyerType]}`);
  if (a.strategy) out.push(`Strategy: ${BUYER_STRATEGY_LABELS[a.strategy]}`);
  if (a.proofOfFundsVerified === 'YES') out.push('Verified funds');
  if (a.hasActiveMatches === 'YES') out.push('Has active matches');
  if (a.followUpDue === 'YES') out.push('Follow-up due');
  if (a.tags.length > 0) out.push(`Tags: ${a.tags.join(', ')}`);

  // Anything not named above is still counted, so the line never claims a narrower filter
  // set than is actually applied.
  const remaining = countActiveBuyerFilters(f) - out.length;
  if (remaining > 0) out.push(`+${remaining} more filter${remaining === 1 ? '' : 's'}`);
  return out;
}

// ---------------------------------------------------------------------------
// Sort
// ---------------------------------------------------------------------------

export type BuyerSortKey =
  | 'lastUpdated' | 'name' | 'lastActivity' | 'dealsClosed' | 'averageFee' | 'buyingCapacity'
  | 'matches' | 'maxBudget' | 'dateAdded' | 'market' | 'followUpDate' | 'status'
  | 'lastDealSent';

export type SortDirection = 'asc' | 'desc';

export interface BuyerSort {
  key: BuyerSortKey;
  direction: SortDirection;
}

export const BUYER_SORT_OPTIONS: { key: BuyerSortKey; label: string }[] = [
  { key: 'lastUpdated', label: 'Last Updated' },
  { key: 'name', label: 'Name' },
  { key: 'lastActivity', label: 'Last Activity' },
  { key: 'matches', label: 'Active Matches' },
  { key: 'dealsClosed', label: 'Deals Closed' },
  { key: 'averageFee', label: 'Avg Assignment Fee' },
  { key: 'buyingCapacity', label: 'Buying Capacity' },
  { key: 'maxBudget', label: 'Max Budget' },
  { key: 'lastDealSent', label: 'Last Deal Sent' },
  { key: 'dateAdded', label: 'Date Added' },
  { key: 'market', label: 'Market' },
  { key: 'followUpDate', label: 'Follow-Up Date' },
  { key: 'status', label: 'Status' },
];

export const DEFAULT_BUYER_SORT: BuyerSort = { key: 'lastUpdated', direction: 'desc' };

// ---------------------------------------------------------------------------
// Query + saved views
// ---------------------------------------------------------------------------

export interface BuyerQuery {
  filters: BuyerFilters;
  sort: BuyerSort;
  /** 1-based. */
  page: number;
  pageSize: number;
}

export interface BuyerQueryResult {
  rows: BuyerListRow[];
  /**
   * Every matching buyer id in sort order, across all pages. This is the cohort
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
export interface BuyerSavedView {
  id: UUID;
  name: string;
  description?: string;
  filters: BuyerFilters;
  sort: BuyerSort;
  /** Built-in views ship with the app and cannot be deleted. */
  builtIn?: boolean;
}

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

export function buyerDisplayName(b: {
  displayName?: string; organizationName?: string;
}): string {
  const explicit = (b.displayName ?? '').trim();
  if (explicit) return explicit;
  return (b.organizationName ?? '').trim() || '(unnamed buyer)';
}

/** Up to two initials for the logo fallback. Never empty — falls back to a dot. */
export function buyerInitials(name: string): string {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2)
    .map((w) => w[0]!.toUpperCase()).join('');
  return letters || '·';
}

/** "$90k–$300k" — the compact price band a list row has room for. Null ends are open. */
export function compactPriceRange(min: number | null, max: number | null): string {
  if (min === null && max === null) return '';
  const short = (cents: number) => {
    const dollars = cents / 100;
    if (dollars >= 1_000_000) {
      const m = dollars / 1_000_000;
      return `$${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
    }
    if (dollars >= 1_000) return `$${Math.round(dollars / 1_000)}k`;
    return `$${Math.round(dollars)}`;
  };
  if (min !== null && max !== null) return `${short(min)}–${short(max)}`;
  if (min !== null) return `${short(min)}+`;
  return `Up to ${short(max!)}`;
}

/** "Light to Heavy" / "Light" / "" — how a rehab band reads on the profile. */
export function rehabRangeLabel(
  min: RehabTolerance | null, max: RehabTolerance | null,
): string {
  if (!min && !max) return '';
  if (min && max) {
    return min === max
      ? REHAB_TOLERANCE_LABELS[min]
      : `${REHAB_TOLERANCE_LABELS[min]} to ${REHAB_TOLERANCE_LABELS[max]}`;
  }
  const one = (min ?? max)!;
  return min ? `${REHAB_TOLERANCE_LABELS[one]} and up` : `Up to ${REHAB_TOLERANCE_LABELS[one]}`;
}

/** "7–14 days" / "14 days or less" / "". */
export function closeWindowLabel(min: number | null, max: number | null): string {
  if (min === null && max === null) return '';
  if (min !== null && max !== null) {
    return min === max ? `${min} days` : `${min}–${max} days`;
  }
  if (min !== null) return `${min}+ days`;
  return `${max} days or less`;
}

/** "SFR, Multifamily" — the property-type summary on a list row. */
export function propertyTypeSummary(types: PropertyType[]): string {
  return [...new Set(types.map(propertyTypeShortLabel))].join(', ');
}

/**
 * Whether a buy box has enough in it to be matched against anything.
 *
 * A box with no geography and no price band matches every property in the database, which is
 * the same as matching nothing useful. The list shows this so an operator can find the buyers
 * whose box still needs a conversation.
 */
export function buyBoxIsUsable(box: BuyBox): boolean {
  const hasGeography = box.markets.length > 0 || box.zipCodes.length > 0
    || box.counties.length > 0 || box.cities.length > 0;
  const hasPrice = box.minPurchasePriceCents !== null || box.maxPurchasePriceCents !== null;
  return hasGeography && hasPrice;
}

/** The full buyer record's buy box, defaulted — records written before a field existed. */
export function readBuyBox(buyer: Pick<Buyer, 'buyBox'>): BuyBox {
  return { ...blankBuyBox(), ...(buyer.buyBox ?? {}) };
}
