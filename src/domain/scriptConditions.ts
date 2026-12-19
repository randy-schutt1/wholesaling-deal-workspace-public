// The building-system condition questions on a call, and what their answers mean for
// Upgrade Needs.
//
// "Roof: NEEDS REPLACEMENT" in the script and a ticked Roof box in Upgrade Needs are the
// same statement about the same property. Recording it twice is not just extra work — it is
// the mechanism by which the two quietly disagree, and the one that moves the offer wins
// silently. So the answer drives the tick.
//
// This module owns both halves of that rule and nothing else: no storage, no components. The
// vocabulary lives here rather than in the seed script so the options an operator picks from
// and the words this rule matches on cannot drift apart — `agentCallFramework` builds its
// dropdowns from `SYSTEM_CONDITION_OPTIONS` below.

import { categoryById } from './upgradeNeeds';

/** The five answers offered for every building system asked about in section 2. */
export const SYSTEM_CONDITION_OPTIONS = [
  'GOOD — no work needed',
  'NEEDS REPAIR',
  'NEEDS REPLACEMENT',
  'AGENT DID NOT KNOW',
  'NOT DISCUSSED',
] as const;

/**
 * Script item id → Upgrade Needs category id.
 *
 * Matched by id, like `RETIRED_SCRIPT_ITEM_IDS`, because published script versions are
 * append-only: an install that already has version 2 of the framework must get this
 * behaviour without the version being rewritten.
 *
 * The six building systems answer with `SYSTEM_CONDITION_OPTIONS`. Impact windows ask a
 * different question ("YES — full impact" / "PARTIAL" / "NO"), so it has its own reading
 * below in `conditionEffect` (owner, 2026-09-06): "NO" or "PARTIAL" is a finding that the
 * windows need doing, and "YES — full impact" is a finding that they do not. Cast iron
 * stays out — "still cast iron" is a repipe question that already has its own row above.
 */
export const CONDITION_ITEM_CATEGORIES: Readonly<Record<string, string>> = {
  f2_roof: 'roof',
  f2_plumbing: 'plumbing',
  f2_hvac: 'hvac',
  f2_electrical: 'electrical',
  f2_flooring: 'floor',
  f2_foundation: 'foundation',
  f2_impact_windows: 'impact_windows',
};

/** Marks sources written by this rule, so a hand-made tick can be told from a derived one. */
export const CALL_SOURCE_PREFIX = 'Call — ';

/**
 * The multi-select in section 4 — "Items to cite when justifying the number" — and the
 * option text each condition category takes there.
 *
 * A component the agent said needs work is a component you cite when you explain the offer,
 * so the answer given in section 2 carries forward instead of being re-ticked in section 4.
 * The options are matched by their exact label because that is what a MULTI_SELECT stores;
 * a category whose label is absent from `f4_scope` simply does not propagate.
 */
export const OFFER_SCOPE_ITEM_ID = 'f4_scope';

export const OFFER_SCOPE_OPTIONS: Readonly<Record<string, string>> = {
  roof: 'Roof',
  plumbing: 'Plumbing',
  hvac: 'HVAC',
  electrical: 'Electrical',
  floor: 'Floor',
  foundation: 'Foundation',
  bathroom: 'Bathroom',
  kitchen: 'Kitchen',
  garage: 'Garage',
  driveway: 'Driveway',
  gate: 'Gate',
  paint: 'Paint',
  impact_windows: 'Impact windows',
};

/**
 * The scope effect of ticking (or unticking) an Upgrade Needs box by hand.
 *
 * The other direction of the same rule: a component the operator marks as needing work is a
 * component to cite when justifying the number, so the checkbox in Upgrade Needs carries
 * forward to section 4 exactly as a script answer does. Null for a category with no scope
 * option (Bedrooms, Mold, Other) — nothing to carry.
 */
export function upgradeToggleEffect(categoryId: string, needed: boolean): ConditionEffect | null {
  const category = categoryById(categoryId);
  if (!category || !OFFER_SCOPE_OPTIONS[categoryId]) return null;
  return {
    kind: needed ? 'MARK' : 'CLEAR',
    categoryId,
    categoryLabel: category.label,
    answer: needed ? 'marked' : 'cleared',
    source: 'Operator',
  };
}

/**
 * Apply one condition effect to the offer-stage scope list.
 *
 * Pure, and returns the same array when nothing changes so a caller can skip the write: the
 * drawer calls this on every answer, and a new array each time would re-save the session for
 * answers that touched nothing.
 */
export function applyEffectToOfferScope(
  effect: ConditionEffect,
  current: readonly string[] | undefined,
): string[] {
  const option = OFFER_SCOPE_OPTIONS[effect.categoryId];
  const list = Array.isArray(current) ? current : [];
  if (!option) return list as string[];
  const present = list.includes(option);
  if (effect.kind === 'MARK') return present ? (list as string[]) : [...list, option];
  return present ? list.filter((o) => o !== option) : (list as string[]);
}

export interface ConditionEffect {
  /** MARK ticks the category; CLEAR unticks it, but only a tick this rule made. */
  kind: 'MARK' | 'CLEAR';
  categoryId: string;
  categoryLabel: string;
  /** The answer that produced it, kept for the source string and the operator-facing echo. */
  answer: string;
  /** What goes in `upgradeNeedSources`, e.g. "Call — Roof: NEEDS REPLACEMENT". */
  source: string;
}

/**
 * What one condition answer means for Upgrade Needs, or null when it means nothing.
 *
 * Three outcomes, deliberately:
 *
 *   NEEDS REPAIR / NEEDS REPLACEMENT → MARK. Work is needed; that is the whole point.
 *   GOOD — no work needed            → CLEAR. A correction has to be able to travel too, or
 *                                      changing a mis-clicked answer leaves a tick behind
 *                                      that inflates the repair estimate with no visible cause.
 *   anything else                    → null. "AGENT DID NOT KNOW" and "NOT DISCUSSED" are
 *                                      absences of information, not findings, and neither
 *                                      one is evidence that a roof is fine.
 *
 * Answers are matched on their leading words rather than compared whole, so an operator who
 * rewords an option in their own published script ("NEEDS REPAIR — quoted at $8k") keeps the
 * behaviour instead of silently losing it.
 */
export function conditionEffect(itemId: string, answer: unknown): ConditionEffect | null {
  const categoryId = CONDITION_ITEM_CATEGORIES[itemId];
  if (!categoryId) return null;
  const category = categoryById(categoryId);
  if (!category) return null;
  if (typeof answer !== 'string') return null;

  const text = answer.trim().toUpperCase();
  if (!text) return null;

  const kind = categoryId === 'impact_windows'
    ? impactWindowsKind(text)
    : text.startsWith('NEEDS REPAIR') || text.startsWith('NEEDS REPLACE') ? 'MARK'
    : text.startsWith('GOOD') ? 'CLEAR'
    : null;
  if (!kind) return null;

  return {
    kind,
    categoryId,
    categoryLabel: category.label,
    answer: answer.trim(),
    source: `${CALL_SOURCE_PREFIX}${category.label}: ${answer.trim()}`,
  };
}

/**
 * "Impact windows?" is answered YES / PARTIAL / NO / UNKNOWN rather than with a condition.
 * NO and PARTIAL mean the buyer is fitting them, so they mark; a full set clears; UNKNOWN is
 * an absence of information and does nothing.
 */
function impactWindowsKind(text: string): ConditionEffect['kind'] | null {
  if (text.startsWith('NO') || text.startsWith('PARTIAL')) return 'MARK';
  if (text.startsWith('YES')) return 'CLEAR';
  return null;
}

/** True when a stored source string was written by this rule rather than by a person. */
export function isCallDerivedSource(source: string | undefined): boolean {
  return !!source && source.startsWith(CALL_SOURCE_PREFIX);
}
