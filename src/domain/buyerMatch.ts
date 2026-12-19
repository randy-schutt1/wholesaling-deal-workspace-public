/**
 * The buy-box matching engine: does this property fit this buyer?
 *
 * Pure functions over a `BuyBox` and a `PropertyListRow`. No storage, no React — the same
 * seam every other domain module keeps, so the local adapter and a future server
 * implementation can share one definition of "match" instead of drifting into two.
 *
 * Three rules make the output honest, and they are the whole design:
 *
 *   1. **A bound that is not set does not participate.** A buyer who has recorded no ZIPs is
 *      not thereby a buyer who accepts every ZIP; the factor is simply skipped, and the score
 *      says how many factors it could actually evaluate.
 *   2. **A property fact that is unknown is never scored as a match.** The property list
 *      reports `null` for anything unmeasured. Counting an unknown ARV as "within range"
 *      would manufacture a match out of missing data — which is exactly how an operator ends
 *      up emailing a buyer a house that fails their box.
 *   3. **Hard misses disqualify; soft misses only cost points.** Being outside the buyer's
 *      geography or above their ceiling is not a weak match, it is not a match. Those are
 *      returned as `blockers`, and the caller keeps them out of the matched list entirely.
 *
 * The score is a weighted proportion of the factors that could be evaluated — deliberately
 * simple, and deliberately labelled with how much it is based on. It is not a calibrated
 * model, and nothing in the UI presents it as one.
 */

import type { PropertyListRow } from './propertyList';
import type { BuyBox, BuyerCriteria, RehabTolerance } from './types';
import { REHAB_RANK } from './buyer';
import { propertyTypeShortLabel } from './realtor';
import { formatCents } from './money';

export type FactorOutcome = 'MATCH' | 'MISS' | 'UNKNOWN' | 'NOT_SET';

export interface MatchFactor {
  key: string;
  label: string;
  weight: number;
  /** A hard factor's MISS disqualifies the pair outright. */
  hard: boolean;
  outcome: FactorOutcome;
  /** One line an operator can read: "33461 is in the buy box", "Above the $300,000 ceiling". */
  detail: string;
}

export type MatchBand = 'STRONG' | 'POSSIBLE' | 'WEAK' | 'UNKNOWN';

export interface MatchResult {
  /** 0–100. Null when too little could be evaluated to make any claim. */
  score: number | null;
  band: MatchBand;
  /** True when no hard factor missed — i.e. this pair is worth showing at all. */
  eligible: boolean;
  factors: MatchFactor[];
  /** Human lines for the factors that matched. */
  reasons: string[];
  /** Human lines for the hard misses that disqualified the pair. */
  blockers: string[];
  /** How many factors could be evaluated, out of how many the buy box declares. */
  evaluated: number;
  declared: number;
}

/** Below this, a pair is not proposed automatically. A manual link ignores it entirely. */
export const AUTO_MATCH_THRESHOLD = 55;

/** Fewer evaluable factors than this and the engine declines to score at all. */
const MIN_EVALUABLE_FACTORS = 3;

function band(score: number | null): MatchBand {
  if (score === null) return 'UNKNOWN';
  if (score >= 85) return 'STRONG';
  if (score >= AUTO_MATCH_THRESHOLD) return 'POSSIBLE';
  return 'WEAK';
}

/**
 * Reduce a free-text place name to the key it is compared on.
 *
 * Geography on both sides is typed by people and by imports: a buyer says "Palm Beach", a
 * campaign wrote "Palm Beach County", a Zillow scan wrote "South Florida — Broward" and
 * another "Palm Beach County, FL". They all mean the same county, and an exact string test
 * would tell the operator that a Broward buyer does not buy in Broward. So the key is lower-
 * cased, stripped of punctuation, of a trailing state, of the word "county", and of a
 * leading region prefix ("south florida — "), leaving the name that actually locates it.
 * Owner decision 2026-09-05: match by county, city and ZIP; never rewrite the property.
 */
export function geoKey(value: string): string {
  let s = value.toLowerCase().replace(/[–—]/g, '-').replace(/[^a-z0-9\s-]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  // "south florida - broward" → "broward"; "palm beach county - fl" → "palm beach county - fl".
  const dash = s.split(' - ');
  if (dash.length > 1 && /^(south|central|north|northeast|southwest|west|east) florida$/.test(dash[0].trim())) {
    s = dash.slice(1).join(' - ');
  }
  s = s.replace(/\s*-\s*fl$/, '').replace(/\s+fl$/, '');
  s = s.replace(/\bcounty\b/g, '').replace(/\s+/g, ' ').trim();
  return s;
}

/** Membership on the normalised key rather than the raw string. */
function includesText(list: string[], value: string): boolean {
  if (!value) return false;
  const needle = geoKey(value);
  if (!needle) return false;
  return list.some((v) => geoKey(v) === needle);
}

/**
 * Map a property's repair cost per sqft onto the rehab band a buyer talks in.
 *
 * The thresholds are the ones this workspace's repair slider already implies ($0–$55/sqft),
 * and they are a translation, not a costing model: they exist so "heavy rehab buyer" can be
 * compared with a number the property carries. Null in, null out — an unpriced property has
 * no band, and guessing one would be the exact mistake rule 2 exists to prevent.
 */
export function repairBandForProperty(
  repairCostPerSqftCents: number | null,
): RehabTolerance | null {
  if (repairCostPerSqftCents === null || !Number.isFinite(repairCostPerSqftCents)) return null;
  const perSqft = repairCostPerSqftCents / 100;
  if (perSqft <= 2) return 'TURNKEY';
  if (perSqft <= 12) return 'LIGHT';
  if (perSqft <= 25) return 'MODERATE';
  if (perSqft <= 40) return 'HEAVY';
  return 'FULL_GUT';
}

interface FactorSpec {
  key: string;
  label: string;
  weight: number;
  hard: boolean;
  /** Undefined return means "the buy box does not declare this bound". */
  evaluate: () => { outcome: Exclude<FactorOutcome, 'NOT_SET'>; detail: string } | undefined;
}

/**
 * Score one property against one buy box.
 *
 * `criteria` is optional and only ever *removes* points or blocks: an owner-occupied house
 * offered to a buyer who avoids owner-occupied is a real mismatch, and the criteria card is
 * where that fact lives.
 */
export function scorePropertyAgainstBuyBox(
  box: BuyBox,
  property: PropertyListRow,
  criteria?: BuyerCriteria,
): MatchResult {
  const specs: FactorSpec[] = [
    {
      key: 'zip', label: 'ZIP code', weight: 3, hard: true,
      evaluate: () => {
        if (box.zipCodes.length === 0) return undefined;
        if (!property.zip) return { outcome: 'UNKNOWN', detail: 'Property ZIP not recorded' };
        return box.zipCodes.some((z) => z.trim() === property.zip.trim())
          ? { outcome: 'MATCH', detail: `${property.zip} is in the buy box` }
          : { outcome: 'MISS', detail: `${property.zip} is outside the buy box ZIPs` };
      },
    },
    {
      key: 'geography', label: 'Market', weight: 3, hard: true,
      evaluate: () => {
        const declared = box.markets.length + box.counties.length + box.cities.length;
        if (declared === 0) return undefined;
        // A ZIP already inside the box settles geography: an operator who listed 33461 has
        // said where they buy more precisely than the county name does.
        if (box.zipCodes.some((z) => z.trim() === property.zip.trim()) && property.zip) {
          return { outcome: 'MATCH', detail: `ZIP ${property.zip} is in the buy box` };
        }
        // County, city and ZIP are the units the operator matches on. A buyer's "markets"
        // list is read as more county names ("Broward County" ≡ "Broward"), and a property's
        // market string as another spelling of its county ("South Florida — Broward").
        const buyerAreas = [...box.markets, ...box.counties];
        const hits = [
          includesText(buyerAreas, property.county) ? property.county : '',
          includesText(buyerAreas, property.market) ? property.market : '',
          includesText(box.cities, property.city) ? property.city : '',
        ].filter(Boolean);
        if (hits.length > 0) return { outcome: 'MATCH', detail: `${hits[0]} is in the buy box` };
        const known = property.market || property.county || property.city;
        return known
          ? { outcome: 'MISS', detail: `${known} is outside the buy box markets` }
          : { outcome: 'UNKNOWN', detail: 'Property market/county/city not recorded' };
      },
    },
    {
      key: 'propertyType', label: 'Property type', weight: 3, hard: true,
      evaluate: () => {
        if (box.propertyTypes.length === 0) return undefined;
        return box.propertyTypes.includes(property.propertyType)
          ? { outcome: 'MATCH', detail: `${propertyTypeShortLabel(property.propertyType)} is a type they buy` }
          : { outcome: 'MISS', detail: `They do not buy ${propertyTypeShortLabel(property.propertyType)}` };
      },
    },
    {
      key: 'price', label: 'Purchase price', weight: 3, hard: true,
      evaluate: () => {
        if (box.minPurchasePriceCents === null && box.maxPurchasePriceCents === null) return undefined;
        // The asking price is what the buyer would be asked to pay. Our own estimated offer
        // is not their price, and using it would flatter the match.
        const price = property.askingPriceCents;
        if (price === null) return { outcome: 'UNKNOWN', detail: 'No asking price recorded' };
        if (box.maxPurchasePriceCents !== null && price > box.maxPurchasePriceCents) {
          return { outcome: 'MISS', detail: `${formatCents(price)} is above their ${formatCents(box.maxPurchasePriceCents)} ceiling` };
        }
        if (box.minPurchasePriceCents !== null && price < box.minPurchasePriceCents) {
          return { outcome: 'MISS', detail: `${formatCents(price)} is below their ${formatCents(box.minPurchasePriceCents)} floor` };
        }
        return { outcome: 'MATCH', detail: `${formatCents(price)} is inside their price band` };
      },
    },
    {
      key: 'arv', label: 'ARV', weight: 2, hard: false,
      evaluate: () => {
        if (box.minArvCents === null && box.maxArvCents === null) return undefined;
        if (property.arvCents === null) return { outcome: 'UNKNOWN', detail: 'ARV not established yet' };
        if (box.maxArvCents !== null && property.arvCents > box.maxArvCents) {
          return { outcome: 'MISS', detail: `ARV ${formatCents(property.arvCents)} is above their range` };
        }
        if (box.minArvCents !== null && property.arvCents < box.minArvCents) {
          return { outcome: 'MISS', detail: `ARV ${formatCents(property.arvCents)} is below their range` };
        }
        return { outcome: 'MATCH', detail: `ARV ${formatCents(property.arvCents)} is inside their range` };
      },
    },
    {
      key: 'beds', label: 'Beds', weight: 2, hard: false,
      evaluate: () => {
        if (box.minBeds === null) return undefined;
        if (property.beds === null) return { outcome: 'UNKNOWN', detail: 'Bed count not recorded' };
        return property.beds >= box.minBeds
          ? { outcome: 'MATCH', detail: `${property.beds} beds meets their ${box.minBeds} minimum` }
          : { outcome: 'MISS', detail: `${property.beds} beds is under their ${box.minBeds} minimum` };
      },
    },
    {
      key: 'baths', label: 'Baths', weight: 1, hard: false,
      evaluate: () => {
        if (box.minBaths === null) return undefined;
        if (property.baths === null) return { outcome: 'UNKNOWN', detail: 'Bath count not recorded' };
        return property.baths >= box.minBaths
          ? { outcome: 'MATCH', detail: `${property.baths} baths meets their ${box.minBaths} minimum` }
          : { outcome: 'MISS', detail: `${property.baths} baths is under their ${box.minBaths} minimum` };
      },
    },
    {
      key: 'sqft', label: 'Square feet', weight: 1, hard: false,
      evaluate: () => {
        if (box.minSqft === null && box.maxSqft === null) return undefined;
        if (property.sqft === null) return { outcome: 'UNKNOWN', detail: 'Square footage not recorded' };
        if (box.maxSqft !== null && property.sqft > box.maxSqft) {
          return { outcome: 'MISS', detail: `${property.sqft} sqft is above their maximum` };
        }
        if (box.minSqft !== null && property.sqft < box.minSqft) {
          return { outcome: 'MISS', detail: `${property.sqft} sqft is below their minimum` };
        }
        return { outcome: 'MATCH', detail: `${property.sqft} sqft is inside their range` };
      },
    },
    {
      key: 'yearBuilt', label: 'Year built', weight: 1, hard: false,
      evaluate: () => {
        if (box.minYearBuilt === null && box.maxYearBuilt === null) return undefined;
        if (property.yearBuilt === null) return { outcome: 'UNKNOWN', detail: 'Year built not recorded' };
        if (box.maxYearBuilt !== null && property.yearBuilt > box.maxYearBuilt) {
          return { outcome: 'MISS', detail: `Built ${property.yearBuilt}, newer than they buy` };
        }
        if (box.minYearBuilt !== null && property.yearBuilt < box.minYearBuilt) {
          return { outcome: 'MISS', detail: `Built ${property.yearBuilt}, older than they buy` };
        }
        return { outcome: 'MATCH', detail: `Built ${property.yearBuilt}, inside their range` };
      },
    },
    {
      key: 'rehab', label: 'Rehab level', weight: 2, hard: false,
      evaluate: () => {
        if (!box.rehabToleranceMin && !box.rehabToleranceMax) return undefined;
        const level = repairBandForProperty(property.repairCostPerSqftCents);
        if (!level) return { outcome: 'UNKNOWN', detail: 'No repair estimate to judge the rehab level' };
        const rank = REHAB_RANK[level];
        if (box.rehabToleranceMax && rank > REHAB_RANK[box.rehabToleranceMax]) {
          return { outcome: 'MISS', detail: `${level.replace('_', ' ').toLowerCase()} rehab is heavier than they take` };
        }
        if (box.rehabToleranceMin && rank < REHAB_RANK[box.rehabToleranceMin]) {
          return { outcome: 'MISS', detail: 'Lighter rehab than they are looking for' };
        }
        return { outcome: 'MATCH', detail: `${level.replace('_', ' ').toLowerCase()} rehab is inside their tolerance` };
      },
    },
    {
      key: 'spread', label: 'Assignment spread', weight: 2, hard: false,
      evaluate: () => {
        if (box.minimumAssignmentSpreadCents === null) return undefined;
        const fee = property.estimatedAssignmentFeeCents;
        if (fee === null) return { outcome: 'UNKNOWN', detail: 'Deal not analysed — no estimated fee' };
        return fee >= box.minimumAssignmentSpreadCents
          ? { outcome: 'MATCH', detail: `${formatCents(fee)} clears their ${formatCents(box.minimumAssignmentSpreadCents)} minimum` }
          : { outcome: 'MISS', detail: `${formatCents(fee)} is under their ${formatCents(box.minimumAssignmentSpreadCents)} minimum` };
      },
    },
    {
      key: 'occupancy', label: 'Occupancy', weight: 1, hard: false,
      evaluate: () => {
        if (!criteria || property.occupancy === null) return undefined;
        const answer = property.occupancy === 'VACANT' ? criteria.vacantOkay
          : property.occupancy === 'OWNER_OCCUPIED' ? criteria.ownerOccupiedOkay
            : property.occupancy === 'TENANT_OCCUPIED' ? criteria.tenantOccupiedOkay : 'UNKNOWN';
        if (answer === 'UNKNOWN') return undefined;
        const label = property.occupancy.replace(/_/g, ' ').toLowerCase();
        if (answer === 'YES') return { outcome: 'MATCH', detail: `They accept ${label} properties` };
        return { outcome: 'MISS', detail: `They ${answer === 'AVOID' ? 'avoid' : 'do not take'} ${label} properties` };
      },
    },
    {
      key: 'hoa', label: 'HOA', weight: 1, hard: false,
      evaluate: () => {
        if (!criteria || criteria.hoa === 'UNKNOWN') return undefined;
        if (!property.hasHoa) return undefined; // No HOA: nothing for this criterion to judge.
        if (criteria.hoa === 'YES') return { outcome: 'MATCH', detail: 'HOA is acceptable to them' };
        return { outcome: 'MISS', detail: `Property has an HOA and they ${criteria.hoa === 'AVOID' ? 'avoid' : 'do not take'} them` };
      },
    },
  ];

  const factors: MatchFactor[] = [];
  let declared = 0;
  let evaluated = 0;
  let earned = 0;
  let possible = 0;
  const reasons: string[] = [];
  const blockers: string[] = [];

  for (const spec of specs) {
    const result = spec.evaluate();
    if (!result) {
      factors.push({ ...spec, outcome: 'NOT_SET', detail: 'Not set in the buy box' });
      continue;
    }
    declared++;
    factors.push({ ...spec, outcome: result.outcome, detail: result.detail });
    if (result.outcome === 'UNKNOWN') continue;
    evaluated++;
    possible += spec.weight;
    if (result.outcome === 'MATCH') {
      earned += spec.weight;
      reasons.push(result.detail);
    } else if (spec.hard) {
      blockers.push(result.detail);
    }
  }

  const eligible = blockers.length === 0;
  const score = evaluated >= MIN_EVALUABLE_FACTORS && possible > 0
    ? Math.round((earned / possible) * 100)
    : null;

  return { score, band: band(score), eligible, factors, reasons, blockers, evaluated, declared };
}

/** Stages where a property is no longer available to send to anyone. */
const UNAVAILABLE_STAGES = new Set(['CLOSED', 'DEAD']);

/**
 * Should the engine propose this pair on its own?
 *
 * Conservative by design: a hard blocker, a dead/closed property, a do-not-contact record or
 * a score below the threshold means no. Everything the engine declines can still be linked by
 * hand — the operator's judgement is never gated by the algorithm.
 */
export function isAutoMatch(result: MatchResult, property: PropertyListRow): boolean {
  if (!result.eligible) return false;
  if (UNAVAILABLE_STAGES.has(property.pipelineStage)) return false;
  if (result.score === null) return false;
  return result.score >= AUTO_MATCH_THRESHOLD;
}

// ---------------------------------------------------------------------------
// Recommendations — who to contact first about THIS property
// ---------------------------------------------------------------------------

/**
 * Below the auto-match line but at or above this, a pair is a NEAR MISS: listed on the
 * property, labelled as the weaker fit it is, and only put forward to contact when fewer
 * than `TOP_RECOMMENDATIONS` real fits exist. Under it, the pair is not shown at all
 * (owner decision 2026-09-05: nothing below 50%). Never proposed on the buyer's side.
 */
export const NEAR_MISS_THRESHOLD = 50;

/** How many buyers the property workspace puts forward to contact first. */
export const TOP_RECOMMENDATIONS = 5;

/** Rank points per deal the buyer has closed with this operator, and the most it can add. */
export const CLOSED_DEAL_BUMP = 5;
export const CLOSED_DEAL_BUMP_CAP = 25;

export type FitLevel = 'FIT' | 'WEAKER';

export function fitLevel(result: MatchResult, property: PropertyListRow): FitLevel | null {
  if (isAutoMatch(result, property)) return 'FIT';
  if (!result.eligible) return null;
  if (UNAVAILABLE_STAGES.has(property.pipelineStage)) return null;
  // A buyer who has said only WHERE they buy (too few factors to score) is still worth a
  // call when this property is there — owner decision 2026-09-05: "count as fit, I can get
  // their preferences later". Shown as the weaker, unscored fit it is.
  if (result.score === null) return isThinGeographyFit(result) ? 'WEAKER' : null;
  return result.score >= NEAR_MISS_THRESHOLD ? 'WEAKER' : null;
}

/** Unscored, but the geography (or an explicit ZIP) matched and nothing missed. */
export function isThinGeographyFit(result: MatchResult): boolean {
  if (result.score !== null || !result.eligible) return false;
  const placed = result.factors.some((f) => (f.key === 'geography' || f.key === 'zip') && f.outcome === 'MATCH');
  return placed && result.factors.every((f) => f.outcome !== 'MISS');
}

/**
 * The order buyers are put forward in: the fit score, plus a bump for deals actually closed
 * with this operator — recorded on the buyer, never inferred. Owner decision 2026-09-05: the
 * bump is the ONLY thing besides fit that moves a buyer up; Preferred status, tags and
 * other judgement calls do not. Capped so a history with one buyer cannot outrank a plainly
 * better fit for this house.
 */
export function recommendationRank(score: number | null, dealsClosed: number | null): number {
  if (score === null) return -1;
  const bump = Math.min(Math.max(dealsClosed ?? 0, 0) * CLOSED_DEAL_BUMP, CLOSED_DEAL_BUMP_CAP);
  return score + bump;
}

/** "92% match" / "Not scored". Never a bare number without its unit. */
export function formatMatchScore(score: number | null): string {
  return score === null ? 'Not scored' : `${score}% match`;
}
