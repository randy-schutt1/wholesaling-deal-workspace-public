// Canonical offer calculator — spec §9. DO NOT change the formula or defaults without
// explicit owner authorization (spec §22 stop condition).
//
//   Estimated Repairs = Repair Cost Per Sqft × Property Sqft
//   Closing Costs     = ARV × Closing Cost Rate
//   Carrying Costs    = ARV × Carrying Cost Rate
//   Formula Offer     = (ARV × ARV Multiplier) − Estimated Repairs − Estimated Assignment Fee
//                       − Closing Costs − Carrying Costs
//
// The assignment-fee term was added by owner authorisation on 2026-09-01 (decision D-012),
// and the two cost terms on 2026-09-03 (D-040). Every one of them defaults to 0 *here*, so a
// run frozen before it existed recomputes to exactly the number it was frozen with. That is
// the opposite of `calculateMAO`, where an omitted cost rate means the owner's 9% and 6%:
// this module replays history, that one prices a live deal, and a silent 0% would be wrong
// in one direction on each. "The two must always agree" means the same inputs give the same
// number — it never meant the same defaults.
//
// Final formula offer is rounded half-up to the nearest whole dollar. Negative results
// are returned as-is (displayed, never clamped).

import type { CalculatorConfig, CalcOptionConfig, ScenarioCell } from './types';
import { applyBp, repairsCents, roundCentsToWholeDollars, MoneyError } from './money';

export const DEFAULT_CALCULATOR_CONFIG: CalculatorConfig = {
  multiplier: {
    mode: 'RANGE',
    min: 6000, // basis points
    max: 8000,
    increment: 500,
    explicitOptions: [6000, 6500, 7000, 7500, 8000],
  },
  repairRatePerSqft: {
    mode: 'RANGE',
    min: 3500, // cents
    max: 5000,
    increment: 500,
    explicitOptions: [3500, 4000, 4500, 5000],
  },
  allowCustomValues: true,
  currency: 'USD',
};

export class CalculatorConfigError extends Error {}

/** Resolve the option list: explicit options win; otherwise generate inclusive range. */
export function resolveOptions(cfg: CalcOptionConfig, label: string): number[] {
  if (cfg.explicitOptions && cfg.explicitOptions.length > 0) {
    const opts = [...cfg.explicitOptions];
    for (const o of opts) {
      if (!Number.isInteger(o) || o <= 0) {
        throw new CalculatorConfigError(`${label}: options must be positive integers`);
      }
    }
    return opts;
  }
  if (cfg.mode !== 'RANGE') throw new CalculatorConfigError(`${label}: no options configured`);
  const { min, max, increment } = cfg;
  if (![min, max, increment].every((v) => Number.isInteger(v) && v > 0) || max < min) {
    throw new CalculatorConfigError(`${label}: invalid range (min ${min}, max ${max}, increment ${increment})`);
  }
  if ((max - min) / increment > 200) {
    throw new CalculatorConfigError(`${label}: range generates more than 200 options`);
  }
  const out: number[] = [];
  for (let v = min; v <= max; v += increment) out.push(v);
  if (out[out.length - 1] !== max && max > min) out.push(max); // inclusive endpoint
  return out;
}

export interface MatrixInputProblem { field: 'arv' | 'sqft'; message: string; }

export function validateMatrixInputs(arvCents: number | null, sqft: number | null): MatrixInputProblem[] {
  const problems: MatrixInputProblem[] = [];
  if (arvCents === null || !Number.isFinite(arvCents)) {
    problems.push({ field: 'arv', message: 'ARV is required to calculate the matrix.' });
  } else if (arvCents <= 0) {
    problems.push({ field: 'arv', message: 'ARV must be greater than $0.' });
  }
  if (sqft === null || !Number.isFinite(sqft)) {
    problems.push({ field: 'sqft', message: 'Property square footage is required to calculate the matrix.' });
  } else if (sqft <= 0) {
    problems.push({ field: 'sqft', message: 'Square footage must be greater than 0 for a rate-based calculation.' });
  }
  return problems;
}

export function validateMultiplierBp(bp: number): void {
  if (!Number.isInteger(bp) || bp <= 0 || bp > 10_000) {
    throw new MoneyError('ARV multiplier must be greater than 0 and no more than 1.00');
  }
}

/** One cell of the scenario matrix. */
export function computeCell(
  arvCents: number,
  sqft: number,
  multiplierBp: number,
  repairRateCentsPerSqft: number,
  isCustom = false,
  assignmentFeeCents = 0,
  /** Basis points of ARV. Zero by default: see the replay note at the top of this file. */
  closingCostBp = 0,
  carryingCostBp = 0,
  /**
   * The double-close stack (D-103). Zero by default for the same replay reason as every term
   * added since: a cell frozen before this existed was computed without it and must recompute
   * to the number it was frozen with.
   */
  secondClosingCostBp = 0,
  transactionalFundingFeeCents = 0,
): ScenarioCell {
  validateMultiplierBp(multiplierBp);
  const fee = Number.isFinite(assignmentFeeCents) ? Math.round(assignmentFeeCents) : 0;
  const closingBp = Number.isFinite(closingCostBp) ? Math.max(0, Math.round(closingCostBp)) : 0;
  const carryingBp = Number.isFinite(carryingCostBp) ? Math.max(0, Math.round(carryingCostBp)) : 0;
  const secondClosingBp = Number.isFinite(secondClosingCostBp) ? Math.max(0, Math.round(secondClosingCostBp)) : 0;
  const fundingFee = Number.isFinite(transactionalFundingFeeCents)
    ? Math.max(0, Math.round(transactionalFundingFeeCents)) : 0;
  const estimatedRepairsCents = repairsCents(repairRateCentsPerSqft, sqft);
  const arvPortion = applyBp(arvCents, multiplierBp);
  const closingCostCents = applyBp(arvCents, closingBp);
  const carryingCostCents = applyBp(arvCents, carryingBp);
  const secondClosingCostCents = applyBp(arvCents, secondClosingBp);
  const formulaOfferCents = roundCentsToWholeDollars(
    arvPortion - estimatedRepairsCents - fee - closingCostCents - carryingCostCents
    - secondClosingCostCents - fundingFee,
  );
  return {
    multiplierBp, repairRateCentsPerSqft, estimatedRepairsCents,
    assignmentFeeCents: fee, closingCostCents, carryingCostCents,
    secondClosingCostCents, transactionalFundingFeeCents: fundingFee,
    formulaOfferCents, isCustom,
  };
}

export interface ScenarioMatrix {
  multiplierOptionsBp: number[];
  repairRateOptionsCents: number[];
  cells: ScenarioCell[]; // row-major: for each rate, each multiplier
}

export function computeMatrix(
  arvCents: number,
  sqft: number,
  config: CalculatorConfig,
  assignmentFeeCents = 0,
  closingCostBp = 0,
  carryingCostBp = 0,
): ScenarioMatrix {
  const multiplierOptionsBp = resolveOptions(config.multiplier, 'ARV multiplier');
  const repairRateOptionsCents = resolveOptions(config.repairRatePerSqft, 'Repair rate');
  const cells: ScenarioCell[] = [];
  for (const rate of repairRateOptionsCents) {
    for (const bp of multiplierOptionsBp) {
      cells.push(computeCell(
        arvCents, sqft, bp, rate, false, assignmentFeeCents, closingCostBp, carryingCostBp,
      ));
    }
  }
  return { multiplierOptionsBp, repairRateOptionsCents, cells };
}

export function findCell(m: ScenarioMatrix, multiplierBp: number, rateCents: number): ScenarioCell | undefined {
  return m.cells.find((c) => c.multiplierBp === multiplierBp && c.repairRateCentsPerSqft === rateCents);
}
