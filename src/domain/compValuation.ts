// Derives the two headline comp-based values for a property:
//
//   Potential ARV        — from RENOVATED comparable sales (what it's worth fixed up)
//   Potential sell price — from AS_IS comparable sales (what it fetches unrenovated)
//
// Both are ESTIMATED sensitivity figures computed from whatever the operator has tagged.
// Comps tagged UNKNOWN support neither number: the condition at sale was never established,
// so counting them would silently mix renovated and distressed sales into one average.

import type { Comp, CompBasis } from './types';
import { mulDivHalfUp } from './money';

export interface BasisValuation {
  basis: CompBasis;
  /** Included comps of this basis that have both a price and a square footage. */
  usableComps: Comp[];
  /** Comps of this basis that are included but lack price or sqft, so cannot be averaged. */
  unusableCount: number;
  /**
   * The median price per square foot — and the one the ARV is built from.
   *
   * Median rather than mean, deliberately. With four to six comps one flip that sold well
   * above the rest drags a mean up several dollars a foot, which is several thousand on the
   * ARV and several thousand on the offer, in the direction that makes you overpay. The median
   * barely notices it. The mean is reported beside it precisely so the gap between the two is
   * visible: when they diverge, one comp does not belong in the set.
   */
  medianPpsfCents: number | null;
  meanPpsfCents: number | null;
  lowPpsfCents: number | null;
  highPpsfCents: number | null;
  /** median $/sqft × subject sqft, or null when it cannot be computed. */
  valueCents: number | null;
  lowCents: number | null;
  highCents: number | null;
}

/** Price per square foot in cents, half-up. Null when either input is missing or zero. */
export function pricePerSqftCents(comp: Comp): number | null {
  if (comp.salePriceCents === null || !comp.sqft || comp.sqft <= 0) return null;
  return mulDivHalfUp(comp.salePriceCents, 1, comp.sqft);
}

/** Median of a numeric list; the mean of the middle pair when the count is even. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return mulDivHalfUp(sorted[mid - 1] + sorted[mid], 1, 2);
}

/**
 * Value the subject from the comps tagged with `basis`. Only comps the operator marked
 * `included` participate — an excluded comp stays visible as research context but never
 * moves a number.
 */
export function valueFromComps(comps: Comp[], basis: CompBasis, subjectSqft: number | null): BasisValuation {
  const ofBasis = comps.filter((c) => c.included && c.compBasis === basis);
  const withPpsf = ofBasis
    .map((comp) => ({ comp, ppsf: pricePerSqftCents(comp) }))
    .filter((x): x is { comp: Comp; ppsf: number } => x.ppsf !== null);

  const ppsfValues = withPpsf.map((x) => x.ppsf);
  const medianPpsfCents = median(ppsfValues);
  const scale = (ppsf: number | null) =>
    ppsf === null || !subjectSqft || subjectSqft <= 0 ? null : mulDivHalfUp(ppsf, subjectSqft, 1);

  return {
    basis,
    usableComps: withPpsf.map((x) => x.comp),
    unusableCount: ofBasis.length - withPpsf.length,
    medianPpsfCents,
    meanPpsfCents: ppsfValues.length
      ? Math.round(ppsfValues.reduce((sum, v) => sum + v, 0) / ppsfValues.length)
      : null,
    lowPpsfCents: ppsfValues.length ? Math.min(...ppsfValues) : null,
    highPpsfCents: ppsfValues.length ? Math.max(...ppsfValues) : null,
    valueCents: scale(medianPpsfCents),
    lowCents: scale(ppsfValues.length ? Math.min(...ppsfValues) : null),
    highCents: scale(ppsfValues.length ? Math.max(...ppsfValues) : null),
  };
}

/**
 * How far a comparable may drift from the subject before it is worth a second look.
 *
 * The same three numbers the extension's picker uses when you choose comps off a results
 * page. They live in both places because they run in two different runtimes; if one moves,
 * move the other (`chrome-extension/src/comps.js`).
 */
export const COMP_SIZE_TOLERANCE = 0.25;
export const COMP_STALE_MONTHS = 12;
export const COMP_FAR_MILES = 1.5;

/**
 * What is questionable about this comparable, in the operator's words.
 *
 * Advisory only — nothing is excluded automatically. The judgement of which sales are
 * comparable belongs to the person making the offer; this only makes sure a weak comp is not
 * weak silently. Price per square foot is the specific thing at risk: it is not comparable
 * between houses of different sizes, and a set that has drifted in size produces a confident
 * ARV built on an invalid average.
 */
export function compQualityFlags(
  comp: Comp, subjectSqft: number | null, now: Date = new Date(),
): string[] {
  const flags: string[] = [];
  if (comp.salePriceCents === null) flags.push('no sale price');
  if (!comp.sqft) flags.push('no sqft');
  if (comp.sqft && subjectSqft) {
    const delta = (comp.sqft - subjectSqft) / subjectSqft;
    if (Math.abs(delta) > COMP_SIZE_TOLERANCE) {
      flags.push(`${Math.round(Math.abs(delta) * 100)}% ${delta > 0 ? 'larger' : 'smaller'}`);
    }
  }
  if (comp.saleDate) {
    const sold = new Date(comp.saleDate);
    if (!Number.isNaN(sold.getTime())) {
      const months = Math.round((now.getTime() - sold.getTime()) / (30.44 * 86400000));
      if (months > COMP_STALE_MONTHS) flags.push(`sold ${months} months ago`);
    }
  }
  if (comp.distanceMiles !== null && comp.distanceMiles > COMP_FAR_MILES) {
    flags.push(`${comp.distanceMiles} mi away`);
  }
  return flags;
}

export const BASIS_LABELS: Record<CompBasis, string> = {
  RENOVATED: 'Renovated (ARV)',
  AS_IS: 'As-is',
  UNKNOWN: 'Condition unknown',
};

/** CSS modifier used for the colour coding shared by comps and the headline values. */
export const BASIS_CLASS: Record<CompBasis, string> = {
  RENOVATED: 'basis-renovated',
  AS_IS: 'basis-asis',
  UNKNOWN: 'basis-unknown',
};

// ---------------------------------------------------------------------------
// Evidence completeness (D-083)
// ---------------------------------------------------------------------------

/**
 * How much of a comp's evidence is actually established.
 *
 * `valueFromComps` above asks only whether a comp is included, has a basis, and carries a
 * price and a sqft. That is enough to compute an average and not enough to trust one: a sale
 * from three years ago, at an unknown distance, recorded from an unnamed source arithmetically
 * outweighs nothing and is worth far less than a verified sale down the street last month.
 *
 * These checks describe what is known. They deliberately do NOT change eligibility. Silently
 * dropping a comp would rewrite an analysis the operator already ran and reasoned about, and
 * an included comp is the operator's own judgement — the job here is to make the basis of that
 * judgement visible, not to overrule it.
 */

/** Owner-set 2026-09-08: within 6 months is strong evidence, past 12 months is stale. */
export const COMP_RECENCY_STRONG_MONTHS = 6;
export const COMP_RECENCY_STALE_MONTHS = 12;

/** A comp more than this far away is flagged; the number itself is still shown. */
export const COMP_DISTANCE_FAR_MILES = 3;

/**
 * `MISSING` — a fact nobody has recorded. `WEAK` — recorded, but it argues against leaning on
 * this comp. Kept apart because they call for different actions: one is research to be done,
 * the other is a judgement the operator has to make with their eyes open.
 */
export type CompGapSeverity = 'MISSING' | 'WEAK';

export interface CompGap {
  /** Stable key, so a caller can filter or count without matching on wording. */
  key: 'SALE_DATE' | 'RECENCY' | 'PRICE' | 'SQFT' | 'DISTANCE' | 'BASIS' | 'SOURCE' | 'EVIDENCE';
  severity: CompGapSeverity;
  /** Operator-facing wording. Says what is not established, never what to conclude. */
  label: string;
}

export interface CompEvidence {
  gaps: CompGap[];
  /** True when nothing is missing or weak — every check below is satisfied. */
  complete: boolean;
  /** Whether this comp can move a number at all (price and sqft present). */
  usable: boolean;
  /** Whole months since the sale, or null when no sale date is recorded. */
  ageMonths: number | null;
}

/** Whole months between a sale date and `asOf`, or null when the date is absent/unparseable. */
export function compAgeMonths(saleDate: string, asOf: Date = new Date()): number | null {
  if (!saleDate) return null;
  const sold = new Date(saleDate);
  if (Number.isNaN(sold.getTime())) return null;
  const months = (asOf.getFullYear() - sold.getFullYear()) * 12
    + (asOf.getMonth() - sold.getMonth());
  // A sale later this month is 0 months old, not negative.
  return Math.max(0, months - (asOf.getDate() < sold.getDate() ? 1 : 0));
}

export function compEvidence(comp: Comp, asOf: Date = new Date()): CompEvidence {
  const gaps: CompGap[] = [];
  const ageMonths = compAgeMonths(comp.saleDate, asOf);

  if (comp.salePriceCents === null) {
    gaps.push({ key: 'PRICE', severity: 'MISSING', label: 'No sale price' });
  }
  if (!comp.sqft || comp.sqft <= 0) {
    gaps.push({ key: 'SQFT', severity: 'MISSING', label: 'No sqft' });
  }
  if (ageMonths === null) {
    gaps.push({ key: 'SALE_DATE', severity: 'MISSING', label: 'No sale date' });
  } else if (ageMonths > COMP_RECENCY_STRONG_MONTHS) {
    // Two tiers past the strong window, and they read differently on purpose: a sale at eight
    // months is ageing evidence, one at twenty is a different market.
    const stale = ageMonths > COMP_RECENCY_STALE_MONTHS;
    gaps.push({
      key: 'RECENCY',
      severity: 'WEAK',
      label: stale
        ? `Sold ${ageMonths} months ago — outside the ${COMP_RECENCY_STALE_MONTHS}-month window`
        : `Sold ${ageMonths} months ago`,
    });
  }
  if (comp.distanceMiles === null) {
    gaps.push({ key: 'DISTANCE', severity: 'MISSING', label: 'No distance recorded' });
  } else if (comp.distanceMiles > COMP_DISTANCE_FAR_MILES) {
    gaps.push({ key: 'DISTANCE', severity: 'WEAK', label: `${comp.distanceMiles} miles away` });
  }
  // UNKNOWN is not a missing field but an unanswered question, and it is the one that keeps a
  // comp out of both headline numbers entirely.
  if (comp.compBasis === 'UNKNOWN') {
    gaps.push({ key: 'BASIS', severity: 'MISSING', label: 'Condition at sale not established' });
  }
  if (!comp.sourceName.trim() && !comp.sourceUrlOrReference.trim()) {
    gaps.push({ key: 'SOURCE', severity: 'MISSING', label: 'No source recorded' });
  }
  if (comp.evidenceStatus === 'UNKNOWN') {
    gaps.push({ key: 'EVIDENCE', severity: 'WEAK', label: 'Sale not verified' });
  } else if (comp.evidenceStatus === 'ESTIMATED') {
    gaps.push({ key: 'EVIDENCE', severity: 'WEAK', label: 'Price is an estimate' });
  }

  return {
    gaps,
    complete: gaps.length === 0,
    usable: pricePerSqftCents(comp) !== null,
    ageMonths,
  };
}
