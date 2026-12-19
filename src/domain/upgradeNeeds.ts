// Upgrade Needs — which major components the operator believes need work, and how that
// evidence converts into a recommended repair cost per square foot.
//
// Two separate ideas, deliberately kept apart:
//
//   Upgrade Needs   = evidence. "The seller says the roof leaks and the AC is original."
//   Repair $/sqft   = a financial assumption derived from that evidence.
//
// The conversion is weighted, because the categories are not economically equal — a
// foundation problem is not a gate problem. Weights are mock defaults chosen for V1 by the
// operator's judgement, NOT a costing model; they are isolated in `DEFAULT_UPGRADE_WEIGHT_MODEL`
// so the whole methodology can be replaced (per-market rates, square-foot bands, a real
// estimating table) without touching any component.

/** One checkable component of the property. `id` is what gets stored on the record. */
export interface UpgradeCategory {
  /** Stable storage key. Never renamed — the label is what changes. */
  id: string;
  label: string;
  /**
   * Relative cost impact, unitless. Only the ratios between categories matter; the scale
   * is normalised against `heavyReferenceWeight` below.
   */
  weight: number;
  /** Why this weight, so a later replacement has the original reasoning to argue with. */
  rationale: string;
}

/**
 * The sixteen categories, in display order (alphabetical, with the catch-all last).
 *
 * Weights are a relative cost-impact ladder, not a price list. The spread is what does the
 * work: at the top a foundation or a roof, at the bottom a gate — ten to one. Read the ratio
 * between two rows and it should match the ratio between two real invoices; read a single
 * number on its own and it means nothing.
 *
 * Owner revision 2026-09-02:
 *   - "Bathtub" became "Bathroom" — a whole room, not a fixture — and its weight rose with
 *     its scope. Legacy ticks are carried across by `LEGACY_CATEGORY_IDS` below.
 *   - Bedrooms and Other were added.
 *   - Weights were re-spread so the cheap items stay visibly cheap once the rate scale
 *     starts at $0 (see `DEFAULT_UPGRADE_WEIGHT_MODEL`).
 */
export const UPGRADE_CATEGORIES: readonly UpgradeCategory[] = [
  { id: 'bathroom', label: 'Bathroom', weight: 5, rationale: 'Second-highest-cost room: fixtures, tile, waterproofing, vanity.' },
  { id: 'bedrooms', label: 'Bedrooms', weight: 3, rationale: 'Mostly surfaces — drywall, closets, doors. Flooring is priced separately.' },
  { id: 'driveway', label: 'Driveway', weight: 3, rationale: 'Exterior flatwork; visible but rarely structural.' },
  { id: 'electrical', label: 'Electrical', weight: 7, rationale: 'Panel/rewire risk; can gate insurability and permitting.' },
  { id: 'floor', label: 'Floor', weight: 5, rationale: 'Whole-house surface area; scales with square footage.' },
  { id: 'foundation', label: 'Foundation', weight: 10, rationale: 'Structural. The single largest cost and financing risk.' },
  { id: 'garage', label: 'Garage', weight: 3, rationale: 'Door/opener and surface work; bounded scope.' },
  { id: 'gate', label: 'Gate', weight: 1, rationale: 'Smallest scope on the list — the floor of the ladder.' },
  { id: 'hvac', label: 'HVAC', weight: 6, rationale: 'Full system replacement is a known, sizeable line item.' },
  { id: 'impact_windows', label: 'Impact Windows', weight: 6, rationale: 'Coastal-market cost driver; affects insurance.' },
  { id: 'kitchen', label: 'Kitchen', weight: 8, rationale: 'Highest-cost single room in a standard rehab.' },
  { id: 'mold', label: 'Mold', weight: 6, rationale: 'Remediation plus the hidden damage behind it.' },
  { id: 'paint', label: 'Paint', weight: 2, rationale: 'Cosmetic; assumed in almost every rehab.' },
  { id: 'plumbing', label: 'Plumbing', weight: 7, rationale: 'Repipe risk; disruptive and often discovered late.' },
  { id: 'roof', label: 'Roof', weight: 9, rationale: 'Large, non-deferrable, and an insurance gate in this market.' },
  // Deliberately mid-low. "Other" is an unnamed item, and an unnamed item must never be
  // able to dominate the estimate — if it is genuinely a big-ticket find, the operator
  // moves the slider by hand and the override badge says so.
  { id: 'other', label: 'Other', weight: 3, rationale: 'Placeholder for something not on the list. Weighted low because its scope is unknown.' },
] as const;

/**
 * Category ids that changed meaning, mapped old → new.
 *
 * Applied on read only (`normalizeUpgradeSelection`); nothing on disk is rewritten until the
 * operator next saves that property. A rename without this map would not corrupt anything —
 * it would silently drop the tick, which is worse, because the recommendation would quietly
 * fall and nothing on screen would say why.
 */
export const LEGACY_CATEGORY_IDS: Readonly<Record<string, string>> = {
  bathtub: 'bathroom',
};

/** Rewrites legacy ids to current ones and drops keys no category claims any more. */
export function normalizeUpgradeSelection<T>(stored: Record<string, T> | undefined): Record<string, T> {
  const out: Record<string, T> = {};
  if (!stored) return out;
  for (const [key, value] of Object.entries(stored)) {
    const id = LEGACY_CATEGORY_IDS[key] ?? key;
    if (!UPGRADE_CATEGORIES.some((c) => c.id === id)) continue;
    // A legacy id and its replacement can both be present. The current id wins, since it is
    // the one the operator has been clicking on since the rename.
    if (key !== id && id in out) continue;
    out[id] = value;
  }
  return out;
}

export type SeverityBand = 'VERY_LIGHT' | 'LIGHT' | 'MODERATE' | 'HEAVY' | 'VERY_HEAVY';

export interface SeverityBandDefinition {
  band: SeverityBand;
  label: string;
  /** Inclusive lower bound of the 0–100 score. */
  minScore: number;
}

/** Bands in ascending order. The last one whose `minScore` is met wins. */
export const SEVERITY_BANDS: readonly SeverityBandDefinition[] = [
  { band: 'VERY_LIGHT', label: 'Very Light', minScore: 0 },
  { band: 'LIGHT', label: 'Light', minScore: 15 },
  { band: 'MODERATE', label: 'Moderate', minScore: 35 },
  { band: 'HEAVY', label: 'Heavy', minScore: 65 },
  { band: 'VERY_HEAVY', label: 'Very Heavy', minScore: 85 },
] as const;

/**
 * The whole replaceable methodology in one object.
 *
 * `heavyReferenceWeight` is what a score of 100 means. It is deliberately BELOW the sum of
 * every weight (84): a property does not need all sixteen components replaced before it is a
 * very heavy rehab.
 *
 * The rate window starts at ZERO (owner revision 2026-09-02, D-027). Nothing marked means no
 * repair cost has been evidenced yet, so the estimate is $0 and climbs from there as items
 * are ticked. The previous model opened at $35/sqft, which asserted a five-figure repair bill
 * on a property nobody had assessed, and — because the whole scale then lived in the top
 * $20 — flattened the weights: a gate moved the number $1 and a roof moved it $4, so the
 * ladder was real in the arithmetic and invisible on screen.
 *
 * Calibration against the current numbers (1,500 sqft):
 *   nothing marked      →   0 → $0/sqft   → $0
 *   gate alone          →   2 → $1/sqft   → $1,500
 *   paint alone         →   4 → $2/sqft   → $3,000
 *   roof alone          →  20 → $11/sqft  → $16,500
 *   roof+HVAC+kitchen   →  51 → $28/sqft  → $42,000
 *   the big five        →  91 → $50/sqft  → $75,000
 *   everything          → 100 → $55/sqft  → $82,500
 */
export interface UpgradeWeightModel {
  version: number;
  categories: readonly UpgradeCategory[];
  heavyReferenceWeight: number;
  /** Repair rate, in cents per sqft, at score 0 and at score 100. */
  rateFloorCentsPerSqft: number;
  rateCeilingCentsPerSqft: number;
}

export const DEFAULT_UPGRADE_WEIGHT_MODEL: UpgradeWeightModel = {
  // Bumped with the 2026-09-02 revision. New workspace states stamp this into
  // `DealWorkspaceState.weightModelVersion`; existing ones keep the 1 they were written
  // with, which is what makes an old record identifiable as pre-revision. No stored rate is
  // reinterpreted — `deriveDealNumbers` recomputes the recommendation from the model in
  // force, and a manual override stays exactly where the operator put it.
  version: 2,
  categories: UPGRADE_CATEGORIES,
  heavyReferenceWeight: 45,
  rateFloorCentsPerSqft: 0,
  rateCeilingCentsPerSqft: 5500,
};

export interface UpgradeSeverity {
  /** 0–100. Not a "deal score" — purely how heavy the repair profile looks. */
  score: number;
  band: SeverityBand;
  label: string;
  checkedWeight: number;
  referenceWeight: number;
  checkedCount: number;
  totalCount: number;
  /**
   * False until at least one component is ticked. A score of 0 means "nobody has looked at
   * this yet", which is not the same claim as "very light" — and with the rate scale now
   * starting at $0 the difference is worth real money, so the UI must be able to tell them
   * apart.
   */
  assessed: boolean;
}

export function bandForScore(score: number): SeverityBandDefinition {
  let match = SEVERITY_BANDS[0]!;
  for (const b of SEVERITY_BANDS) if (score >= b.minScore) match = b;
  return match;
}

/** Selected map: category id → true when the operator believes work is needed. */
export type UpgradeSelection = Record<string, boolean>;

export function calculateUpgradeSeverity(
  selection: UpgradeSelection,
  model: UpgradeWeightModel = DEFAULT_UPGRADE_WEIGHT_MODEL,
): UpgradeSeverity {
  // Normalised here as well as at load, because this function is also handed raw selections
  // straight off a stored record (call bindings, the property list) that never passed
  // through `loadDealWorkspaceState`.
  const current = normalizeUpgradeSelection(selection);
  let checkedWeight = 0;
  let checkedCount = 0;
  for (const category of model.categories) {
    if (current[category.id]) {
      checkedWeight += category.weight;
      checkedCount++;
    }
  }
  const reference = model.heavyReferenceWeight > 0 ? model.heavyReferenceWeight : 1;
  const score = Math.min(100, Math.round((checkedWeight / reference) * 100));
  const band = bandForScore(score);
  return {
    score,
    band: band.band,
    label: band.label,
    checkedWeight,
    referenceWeight: model.heavyReferenceWeight,
    checkedCount,
    totalCount: model.categories.length,
    assessed: checkedCount > 0,
  };
}

/**
 * Evidence → assumption. Linear across the configured rate window, rounded to whole
 * dollars per square foot because that is the granularity the slider offers.
 */
export function calculateRecommendedRepairRate(
  severity: UpgradeSeverity,
  model: UpgradeWeightModel = DEFAULT_UPGRADE_WEIGHT_MODEL,
): number {
  const span = model.rateCeilingCentsPerSqft - model.rateFloorCentsPerSqft;
  const raw = model.rateFloorCentsPerSqft + (severity.score / 100) * span;
  return Math.round(raw / 100) * 100;
}

/** Convenience: selection → recommended rate in one call. */
export function recommendedRateForSelection(
  selection: UpgradeSelection,
  model: UpgradeWeightModel = DEFAULT_UPGRADE_WEIGHT_MODEL,
): number {
  return calculateRecommendedRepairRate(calculateUpgradeSeverity(selection, model), model);
}

export function categoryById(id: string): UpgradeCategory | undefined {
  return UPGRADE_CATEGORIES.find((c) => c.id === id);
}

/**
 * Best-effort match of free text (a script answer, a category name from the itemised repair
 * scope) to a category id. Used when a call answer says "the roof is 22 years old and
 * leaking" and the workspace offers to tick Roof. Returns null rather than guessing loosely.
 */
export function matchUpgradeCategory(text: string): UpgradeCategory | null {
  const needle = text.trim().toLowerCase();
  if (!needle) return null;
  for (const c of UPGRADE_CATEGORIES) {
    if (needle === c.id || needle === c.label.toLowerCase()) return c;
  }
  for (const c of UPGRADE_CATEGORIES) {
    // Whole words only, and never the catch-all. Substring matching on a list this short
    // means "brother" ticks Other and "investigate" ticks Gate — a wrong tick is worse than
    // no tick, because it moves the offer and looks like evidence.
    if (c.id === 'other') continue;
    const word = new RegExp(`\\b${c.label.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (word.test(needle)) return c;
  }
  return null;
}
