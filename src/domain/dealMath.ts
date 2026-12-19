// Live deal economics for the call workspace — the Maximum Allowable Offer.
//
// CANONICAL FORMULA (owner-authorised 2026-09-03, superseding the version without closing
// and carrying costs):
//
//   Estimated Repairs = Repair Cost Per Sqft × Property Sqft
//   Closing Costs     = ARV × Closing Cost Rate      (default 1%, D-069)
//   Carrying Costs    = ARV × Carrying Cost Rate     (default 1%, D-069)
//   MAO               = (ARV × ARV Multiplier)
//                       − Estimated Repairs − Estimated Assignment Fee
//                       − Closing Costs − Carrying Costs
//                       − Second Closing Costs − Transactional Funding Fee   ← DOUBLE CLOSE ONLY
//
// The last line is owner-authorised 2026-09-09 (D-103) and applies ONLY when a deal's exit is
// DOUBLE_CLOSE. A double close pays the closing twice and pays a transactional lender for the
// hours in between; charging one closing and no funding made every double close read about
// 3-4% too high. Both terms default to ZERO here — unlike the closing and carrying rates,
// which default to the owner's configured values — because the caller decides whether the exit
// applies. `deriveDealNumbers` passes them only for DOUBLE_CLOSE, which is what keeps every
// assignment, and every deal written before this existed, priced at exactly its old number.
//
// Both cost rates are percentages of ARV, not of the offer — owner's decision (D-040). Of
// the offer they would put MAO on both sides of its own definition, and the algebra needed
// to unpick that is not something an operator can check against the screen mid-call.
//
// Worked example carried from the owner's brief and asserted verbatim in
// `tests/unit/deal-math.test.ts`. It passes every rate EXPLICITLY and predates D-069, so its
// 9% / 6% / $15,000 are the example's own inputs, not this module's defaults — which are 1%,
// 1% and $5,000 (see the constants below). The arithmetic it demonstrates is unchanged:
//   ARV $150,000 × 0.70 = $105,000; − $40,000 repairs − $15,000 fee
//   − $13,500 closing (9%) − $9,000 carrying (6%) = MAO $27,500.
//
// All money is integer cents and all multipliers are basis points, routed through
// src/domain/money.ts so nothing here ever touches floating-point dollars. The final MAO is
// rounded half-up to whole dollars; a negative result is returned as-is and displayed, never
// clamped — a deal that cannot work should look like one.
//
// Do not change this formula or the default option sets without explicit owner approval
// (project CLAUDE.md, spec §22 stop condition).

import { applyBp, repairsCents, roundCentsToWholeDollars } from './money';

// ---------- option ranges (owner-defined 2026-09-01) ----------

/**
 * ARV multiplier slider: 0.60 → 0.80 in 0.01 steps.
 *
 * Widened from 0.65–0.75 by owner authorisation on 2026-09-03 (D-040), in the same decision
 * that made closing and carrying costs explicit deductions. The multiplier used to absorb
 * those costs implicitly; now that they come off separately, the same deal needs a different
 * multiplier to reach the same offer, and the old band was too narrow to express it. The
 * default stays 0.70 — the owner did not move it, and it is inside the new band.
 */
export const MULTIPLIER_MIN_BP = 6000;
export const MULTIPLIER_MAX_BP = 8000;
export const MULTIPLIER_STEP_BP = 100;
export const MULTIPLIER_DEFAULT_BP = 7000;

/**
 * Repair rate slider: $0 → $55 per sqft in $1 steps.
 *
 * The floor moved from $35 to $0 by owner authorisation on 2026-09-02 (D-027), so the scale
 * can express "no repair cost has been evidenced". $0 remains a real, reachable position and
 * still means exactly that — but it is no longer where an untouched deal SITS.
 *
 * **The standard rate is $40/sqft (owner-set 2026-09-12, D-114)** and it behaves as a FLOOR
 * under the Upgrade Needs recommendation, not as a starting point that assessment replaces:
 * a deal opens priced at the standard so an offer can be sanity-checked before the call, and
 * assessment moves the number UP when the evidence is worse than standard. Assessment that
 * lands below the standard leaves it where it is — the operator drags the slider themselves
 * if a property really is lighter than standard, which is a deliberate act rather than a
 * side effect of half-finishing a checklist. See `deriveDealNumbers`.
 */
export const REPAIR_RATE_MIN_CENTS = 0;
export const REPAIR_RATE_MAX_CENTS = 5500;
export const REPAIR_RATE_STEP_CENTS = 100;
export const REPAIR_RATE_DEFAULT_CENTS = 4000; // $40/sqft — the standard (D-114)

/**
 * Quick-jump anchors under the repair slider. Manual shortcuts, not band boundaries — the
 * Upgrade Needs recommendation has its own mark on the track.
 *
 * The middle anchor follows the configured standard rate rather than naming a fixed number,
 * so the slider cannot end up offering a "Moderate $45" button while the workspace's standard
 * is $40. The word "moderate" now belongs to exactly one thing — an Upgrade Needs BAND, which
 * describes an assessed profile — instead of meaning two different rates in two places.
 */
export function repairRateAnchors(
  standardCents: number = REPAIR_RATE_DEFAULT_CENTS,
): readonly { cents: number; label: string }[] {
  const standard = clampRepairRateCents(standardCents);
  return [
    { cents: 3500, label: 'Light' },
    { cents: standard, label: 'Standard' },
    { cents: 5500, label: 'Heavy' },
  ].filter((a, i, all) => all.findIndex((b) => b.cents === a.cents) === i)
    .sort((a, b) => a.cents - b.cents);
}

/**
 * Starting assignment fee for a new deal: **5% of ARV** (owner-set 2026-09-14, D-130; replaced
 * the flat $5,000 of D-069, which replaced the $15,000 placeholder).
 *
 * A percentage of ARV, never of the offer — the same D-040 reason as closing and carrying: the
 * fee is deducted to reach the offer, so a share of the offer would put MAO on both sides of its
 * own definition. Resolved when a deal is priced (`deriveDealNumbers`), not stored, because the
 * dollars move with the ARV. A dollar amount the operator types on a deal still wins absolutely.
 */
export const ASSIGNMENT_FEE_DEFAULT_BP = 500; // 5% of ARV
export const ASSIGNMENT_FEE_MAX_BP = 2500;

/**
 * The flat default D-069 shipped ($5,000). No longer a default; kept because a deal stored with
 * exactly this figure and no origin flag inherited it rather than typed it (see below).
 */
export const ASSIGNMENT_FEE_DEFAULT_CENTS = 500_000;

/** Flat fees that were once the shipped default. A stored, unflagged match was inherited. */
export const LEGACY_ASSIGNMENT_FEE_DEFAULTS_CENTS: readonly number[] = [1_500_000, ASSIGNMENT_FEE_DEFAULT_CENTS];

/**
 * The shipped defaults before D-069. A stored deal still carrying exactly these numbers was
 * opened under them and never touched, and is read as "use the current defaults" rather than
 * as a deliberate $15,000 / 9% / 6% position.
 */
export const LEGACY_DEAL_DEFAULTS = { assignmentFeeCents: 1_500_000, closingCostBp: 900, carryingCostBp: 600 } as const;

/**
 * Closing and carrying cost rates, as basis points of ARV (D-040 made them percentages of
 * ARV; owner-set 2026-09-07, D-069: 1% and 1%, down from 9% and 6%).
 *
 * Adjustable per deal like the multiplier and the repair rate, because a cash close on a
 * clean title and a financed close with six months of holding are not the same numbers.
 * The range runs to 25% so an unusual deal can still be modelled honestly rather than
 * pushed into the repair line where it would misdescribe itself.
 */
export const CLOSING_COST_DEFAULT_BP = 100;   // 1%
export const CARRYING_COST_DEFAULT_BP = 100;  // 1%
export const COST_RATE_MIN_BP = 0;
export const COST_RATE_MAX_BP = 2500;
export const COST_RATE_STEP_BP = 25;          // 0.25%

/**
 * Which exit a deal is being priced for, because the two cost different amounts to reach.
 *
 * Only these two are COSTED. `Strategy` (fix-and-flip, turnkey, creative) classifies what a
 * deal could be; costing a flip needs a rehab budget, months of carry and a resale commission,
 * none of which this formula models. Pretending otherwise would be worse than saying so.
 */
export type ExitStrategy = 'WHOLESALE_ASSIGNMENT' | 'DOUBLE_CLOSE';

export const EXIT_STRATEGY_LABELS: Record<ExitStrategy, string> = {
  WHOLESALE_ASSIGNMENT: 'Assignment',
  DOUBLE_CLOSE: 'Double close',
};

/**
 * The second closing a double close pays for, as basis points of ARV — the same unit and the
 * same reason as the first (D-040): a percentage of the OFFER would put MAO on both sides of
 * its own definition. Owner-approved 2026-09-09 (D-103); default 1%, matching the first
 * closing, because it is the same transaction fee paid twice.
 */
export const SECOND_CLOSING_COST_DEFAULT_BP = 100;  // 1%

/**
 * Transactional funding, as a FLAT amount rather than a rate.
 *
 * Deliberately flat: transactional lenders quote a flat fee or a percentage of the purchase
 * price with a minimum, and a percentage of the purchase price is exactly the circular
 * definition D-040 rejected — the purchase price is the MAO being solved for. A flat fee is
 * both closer to how it is actually quoted and free of that circularity.
 */
export const TRANSACTIONAL_FUNDING_FEE_DEFAULT_CENTS = 150_000; // $1,500

/** Shared by both cost rates: they have the same range and the same meaning of zero. */
export function clampCostRateBp(bp: number, fallbackBp: number): number {
  if (!Number.isFinite(bp)) return fallbackBp;
  return Math.min(COST_RATE_MAX_BP, Math.max(COST_RATE_MIN_BP, Math.round(bp)));
}

export function clampMultiplierBp(bp: number): number {
  if (!Number.isFinite(bp)) return MULTIPLIER_DEFAULT_BP;
  return Math.min(MULTIPLIER_MAX_BP, Math.max(MULTIPLIER_MIN_BP, Math.round(bp)));
}

export function clampRepairRateCents(cents: number): number {
  if (!Number.isFinite(cents)) return REPAIR_RATE_DEFAULT_CENTS;
  return Math.min(REPAIR_RATE_MAX_CENTS, Math.max(REPAIR_RATE_MIN_CENTS, Math.round(cents)));
}

// ---------- repairs ----------

export interface RepairEstimateInput {
  ratePerSqftCents: number;
  sqft: number | null;
}

/**
 * Rate-based repair estimate. Null when the property has no usable square footage —
 * a rate model without an area is not an estimate, and inventing one would be a fabricated
 * input to the offer.
 */
export function calculateRepairEstimate(input: RepairEstimateInput): number | null {
  if (input.sqft === null || !Number.isFinite(input.sqft) || input.sqft <= 0) return null;
  return repairsCents(input.ratePerSqftCents, input.sqft);
}

// ---------- MAO ----------

export interface MaoInput {
  arvCents: number | null;
  multiplierBp: number;
  repairsCents: number | null;
  assignmentFeeCents: number | null;
  /** Basis points of ARV. Omitted reads as the owner's default, never as zero. */
  closingCostBp?: number;
  carryingCostBp?: number;
  /**
   * The double-close cost stack. Unlike the two rates above, these DO default to zero when
   * omitted — and that is the point: they are the cost of an exit most deals do not take, so
   * the caller decides whether they apply. `deriveDealNumbers` passes them only when the deal's
   * exit is DOUBLE_CLOSE, which is what keeps every assignment priced exactly as before.
   */
  secondClosingCostBp?: number;
  transactionalFundingFeeCents?: number;
}

export interface MaoResult {
  /** ARV × multiplier, before deductions. */
  arvPortionCents: number | null;
  repairsCents: number;
  assignmentFeeCents: number;
  /** ARV × the closing rate. Zero when there is no ARV to take a percentage of. */
  closingCostCents: number;
  carryingCostCents: number;
  /** The double-close stack. Zero on an assignment, which is every deal by default. */
  secondClosingCostCents: number;
  transactionalFundingFeeCents: number;
  closingCostBp: number;
  carryingCostBp: number;
  secondClosingCostBp: number;
  maoCents: number | null;
  /** Which required inputs are missing, so the UI can say why there is no number. */
  missing: ('arv' | 'repairs')[];
}

/**
 * MAO = (ARV × multiplier) − repairs − assignment fee − closing costs − carrying costs.
 *
 * Missing ARV or missing repairs yields `maoCents: null` with the reason, rather than a
 * number built on a zero that was never entered. A missing assignment fee is genuinely
 * zero — no fee assumed is a real, meaningful position. The cost rates behave the other
 * way: an omitted rate is the owner's configured default, because a rate nobody set is a
 * rate nobody decided was zero, and a silent 0% would quietly overstate every offer it
 * touched.
 */
export function calculateMAO(input: MaoInput): MaoResult {
  const fee = input.assignmentFeeCents ?? 0;
  const closingCostBp = clampCostRateBp(input.closingCostBp ?? CLOSING_COST_DEFAULT_BP, CLOSING_COST_DEFAULT_BP);
  const carryingCostBp = clampCostRateBp(input.carryingCostBp ?? CARRYING_COST_DEFAULT_BP, CARRYING_COST_DEFAULT_BP);
  // Zero unless the caller says this deal takes the double-close exit.
  const secondClosingCostBp = clampCostRateBp(input.secondClosingCostBp ?? 0, 0);
  const fundingFeeCents = Number.isFinite(input.transactionalFundingFeeCents ?? 0)
    ? Math.max(0, Math.round(input.transactionalFundingFeeCents ?? 0)) : 0;
  const missing: ('arv' | 'repairs')[] = [];
  if (input.arvCents === null || !Number.isFinite(input.arvCents) || input.arvCents <= 0) missing.push('arv');
  if (input.repairsCents === null || !Number.isFinite(input.repairsCents)) missing.push('repairs');

  if (missing.length > 0 || input.arvCents === null || input.repairsCents === null) {
    const knownArv = missing.includes('arv') ? null : input.arvCents!;
    return {
      arvPortionCents: knownArv === null ? null : applyBp(knownArv, clampMultiplierBp(input.multiplierBp)),
      repairsCents: input.repairsCents ?? 0,
      assignmentFeeCents: fee,
      // Both are percentages of ARV, so without an ARV there is no cost figure to show —
      // and showing a zero would read as "this deal has no closing costs".
      closingCostCents: knownArv === null ? 0 : applyBp(knownArv, closingCostBp),
      carryingCostCents: knownArv === null ? 0 : applyBp(knownArv, carryingCostBp),
      secondClosingCostCents: knownArv === null ? 0 : applyBp(knownArv, secondClosingCostBp),
      transactionalFundingFeeCents: fundingFeeCents,
      closingCostBp,
      carryingCostBp,
      secondClosingCostBp,
      maoCents: null,
      missing,
    };
  }

  const arvPortionCents = applyBp(input.arvCents, input.multiplierBp);
  const closingCostCents = applyBp(input.arvCents, closingCostBp);
  const carryingCostCents = applyBp(input.arvCents, carryingCostBp);
  const secondClosingCostCents = applyBp(input.arvCents, secondClosingCostBp);
  const maoCents = roundCentsToWholeDollars(
    arvPortionCents - input.repairsCents - fee - closingCostCents - carryingCostCents
    - secondClosingCostCents - fundingFeeCents,
  );
  return {
    arvPortionCents,
    repairsCents: input.repairsCents,
    assignmentFeeCents: fee,
    closingCostCents,
    carryingCostCents,
    secondClosingCostCents,
    transactionalFundingFeeCents: fundingFeeCents,
    closingCostBp,
    carryingCostBp,
    secondClosingCostBp,
    maoCents,
    missing: [],
  };
}

/** The default multiplier/rate/fee set, resolvable globally or per market. */
export interface DealDefaults {
  multiplierBp: number;
  repairRateCentsPerSqft: number;
  /** Default assignment fee, basis points of ARV (D-130). Optional: configs before D-130 lack it. */
  assignmentFeeBp?: number;
  /**
   * RETIRED as a default by D-130 — the flat fee D-069 configured. Still read and written so a
   * stored config round-trips, but no deal is priced from it.
   */
  assignmentFeeCents: number;
  closingCostBp: number;
  carryingCostBp: number;
  /**
   * The double-close stack (D-103). Present in the defaults so the rates are configured once,
   * but only ever DEDUCTED when a deal's exit is DOUBLE_CLOSE — a default is not an
   * application. Optional so a config written before D-103 resolves without a migration.
   */
  secondClosingCostBp?: number;
  transactionalFundingFeeCents?: number;
}

export const GLOBAL_DEAL_DEFAULTS: DealDefaults = {
  multiplierBp: MULTIPLIER_DEFAULT_BP,
  repairRateCentsPerSqft: REPAIR_RATE_DEFAULT_CENTS,
  assignmentFeeBp: ASSIGNMENT_FEE_DEFAULT_BP,
  assignmentFeeCents: ASSIGNMENT_FEE_DEFAULT_CENTS,
  closingCostBp: CLOSING_COST_DEFAULT_BP,
  carryingCostBp: CARRYING_COST_DEFAULT_BP,
  secondClosingCostBp: SECOND_CLOSING_COST_DEFAULT_BP,
  transactionalFundingFeeCents: TRANSACTIONAL_FUNDING_FEE_DEFAULT_CENTS,
};

export interface DealDefaultsConfig {
  global: DealDefaults;
  /** Market name → partial override. Absent keys fall through to `global`. */
  byMarket: Record<string, Partial<DealDefaults>>;
}

export const DEFAULT_DEAL_DEFAULTS_CONFIG: DealDefaultsConfig = {
  global: { ...GLOBAL_DEAL_DEFAULTS },
  byMarket: {},
};

/**
 * Resolve the starting multiplier/rate/fee for a property.
 *
 * Market lookup is case-insensitive and falls back to the global set. Nothing here reads
 * the property record: the caller passes the market so this stays a pure function.
 */
export function resolveDealDefaults(
  config: DealDefaultsConfig | undefined,
  market: string,
): DealDefaults {
  const base = { ...GLOBAL_DEAL_DEFAULTS, ...(config?.global ?? {}) };
  const key = market.trim().toLowerCase();
  if (!key || !config?.byMarket) return normaliseDefaults(base);
  const entry = Object.entries(config.byMarket).find(([name]) => name.trim().toLowerCase() === key);
  return normaliseDefaults(entry ? { ...base, ...entry[1] } : base);
}

function normaliseDefaults(d: DealDefaults): DealDefaults {
  return {
    multiplierBp: clampMultiplierBp(d.multiplierBp),
    repairRateCentsPerSqft: clampRepairRateCents(d.repairRateCentsPerSqft),
    // A config from before D-130 has no percentage and resolves to the new 5%, not to 0%: the
    // owner changed the rule, and a flat fee left in an old config is not a choice against it.
    assignmentFeeBp: Number.isFinite(d.assignmentFeeBp ?? NaN)
      ? Math.min(ASSIGNMENT_FEE_MAX_BP, Math.max(0, Math.round(d.assignmentFeeBp!))) : ASSIGNMENT_FEE_DEFAULT_BP,
    assignmentFeeCents: Number.isFinite(d.assignmentFeeCents) && d.assignmentFeeCents >= 0
      ? Math.round(d.assignmentFeeCents) : 0,
    closingCostBp: clampCostRateBp(d.closingCostBp, CLOSING_COST_DEFAULT_BP),
    carryingCostBp: clampCostRateBp(d.carryingCostBp, CARRYING_COST_DEFAULT_BP),
    // A config written before D-103 carries neither; both fall back to the shipped defaults
    // rather than to zero, because a rate nobody configured is not a rate somebody set to
    // nothing. They are still only deducted on a DOUBLE_CLOSE exit.
    secondClosingCostBp: clampCostRateBp(
      d.secondClosingCostBp ?? SECOND_CLOSING_COST_DEFAULT_BP, SECOND_CLOSING_COST_DEFAULT_BP,
    ),
    transactionalFundingFeeCents:
      Number.isFinite(d.transactionalFundingFeeCents ?? NaN) && (d.transactionalFundingFeeCents ?? -1) >= 0
        ? Math.round(d.transactionalFundingFeeCents!)
        : TRANSACTIONAL_FUNDING_FEE_DEFAULT_CENTS,
  };
}
