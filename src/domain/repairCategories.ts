// Standard repair scope categories and the estimate-vs-actual maths for an itemised
// repair breakdown.
//
// Every property starts from the same twelve categories so two properties can be compared
// line for line. The operator can add further categories, which are remembered in app
// configuration and offered on every property afterwards.

import type { RepairItemCondition, RepairLineItem } from './types';
import { UPGRADE_CATEGORIES } from './upgradeNeeds';

/**
 * The categories seeded on every property. Single source of truth is the Upgrade Needs
 * catalogue, so ticking "Roof" on a call and pricing "Roof" in an itemised scope always
 * refer to the same component.
 *
 * Owner-revised 2026-09-01 (D-013): fourteen categories, replacing the earlier twelve.
 * "Bathroom" became "Bathtub", and "Impact Windows" and "Mold" were added.
 *
 * Owner-revised again 2026-09-02 (D-027): sixteen. "Bathtub" went back to "Bathroom", and
 * "Bedrooms" and "Other" were added.
 *
 * Existing line items recorded under a retired name are NOT rewritten — they keep their
 * category text and simply render as operator-added rows, so no historical scope is lost.
 * (Which also means the "Bathroom" lines written before D-013 are standard rows again.)
 */
export const STANDARD_REPAIR_CATEGORIES: readonly string[] =
  UPGRADE_CATEGORIES.map((c) => c.label);

export const CONDITION_LABELS: Record<RepairItemCondition, string> = {
  NOT_ASSESSED: 'Not assessed',
  NEEDS_WORK: 'Needs work',
  GOOD_NO_WORK: 'Good — no rehab needed',
};

/** Older line items predate these fields; read them through this rather than assuming. */
export function normalizeLineItem(item: RepairLineItem): Required<Pick<RepairLineItem,
  'id' | 'category' | 'description' | 'amountCents'>> & {
  actualCents: number | null; condition: RepairItemCondition; isStandard: boolean;
} {
  return {
    id: item.id,
    category: item.category,
    description: item.description,
    amountCents: item.amountCents,
    actualCents: item.actualCents ?? null,
    condition: item.condition ?? (item.amountCents > 0 ? 'NEEDS_WORK' : 'NOT_ASSESSED'),
    isStandard: item.isStandard ?? STANDARD_REPAIR_CATEGORIES.includes(item.category),
  };
}

/**
 * An item marked good needs no work, so it contributes nothing regardless of any figure
 * left in the amount field — that stale number must not quietly inflate the total.
 */
export function countsTowardTotal(item: RepairLineItem): boolean {
  return normalizeLineItem(item).condition !== 'GOOD_NO_WORK';
}

export interface RepairTotals {
  estimatedCents: number;
  /** Null until at least one actual has been entered — an empty column is not "$0 spent". */
  actualCents: number | null;
  varianceCents: number | null;
  itemsWithActuals: number;
  itemsNeedingWork: number;
  itemsGood: number;
  itemsNotAssessed: number;
}

export function repairTotals(lineItems: RepairLineItem[]): RepairTotals {
  let estimatedCents = 0;
  let actualSum = 0;
  let itemsWithActuals = 0;
  let itemsNeedingWork = 0;
  let itemsGood = 0;
  let itemsNotAssessed = 0;
  // Items carrying an estimate but still no actual. An unpriced item ($0, not assessed)
  // is not outstanding — it represents no money either way.
  let awaitingActuals = 0;

  for (const raw of lineItems) {
    const item = normalizeLineItem(raw);
    if (item.condition === 'GOOD_NO_WORK') { itemsGood++; continue; }
    if (item.condition === 'NOT_ASSESSED') itemsNotAssessed++; else itemsNeedingWork++;
    estimatedCents += item.amountCents;
    if (item.actualCents !== null) {
      actualSum += item.actualCents;
      itemsWithActuals++;
    } else if (item.amountCents > 0) {
      awaitingActuals++;
    }
  }

  const actualCents = itemsWithActuals > 0 ? actualSum : null;
  return {
    estimatedCents,
    actualCents,
    // Only comparable once every estimated item has an actual; a partial column would read
    // as a large "under budget" variance that is really just unfinished data entry.
    varianceCents: actualCents !== null && awaitingActuals === 0
      ? actualCents - estimatedCents
      : null,
    itemsWithActuals,
    itemsNeedingWork,
    itemsGood,
    itemsNotAssessed,
  };
}

/** Standard categories first in their canonical order, then any custom ones, then extras. */
export function orderedCategories(custom: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const category of [...STANDARD_REPAIR_CATEGORIES, ...custom]) {
    const key = category.trim();
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    out.push(key);
  }
  return out;
}
