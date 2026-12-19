/**
 * Deal scoring — ranks live records for the dashboard's "Best Opportunities" table.
 *
 * A score is DERIVED AND NEVER STORED. It is a triage aid for deciding what to work next,
 * not an analysis result: the canonical offer formula (`src/domain/calculator.ts`) and the
 * reviewed recommended offer remain the only numbers that drive an actual offer. Because
 * the score is advisory it may combine ESTIMATED inputs — but a record missing the inputs
 * that matter is marked `provisional` rather than being silently ranked as if complete.
 *
 * Weights live in one table below so the model can be tuned (or replaced by a learned one)
 * without touching any component.
 */

import type { DealScore, DealScoreBand, DealScoreFactor } from '../domain/dashboard';
import type { Stage } from '../domain/types';
import { nowIso } from '../utils/util';

/** Inputs the scorer needs, assembled by the caller from repositories. */
export interface DealScoreInput {
  propertyId: string;
  stage: Stage;
  askingCents: number | null;
  /** Reviewed/recommended offer, when the property has one. */
  estimatedOfferCents: number | null;
  /** As-is sell price less the recommended offer, when both are known. */
  potentialFeeCents: number | null;
  arvCents: number | null;
  sqft: number | null;
  hasRepairEstimate: boolean;
  hasReachableContact: boolean;
  doNotContact: boolean;
  /** Completed outbound call attempts. */
  attempts: number;
  /** ISO stamp of the most recent timeline activity, '' when none. */
  lastActivityAt: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
}

const WEIGHTS = {
  spread: 0.34,
  stage: 0.2,
  completeness: 0.19,
  contactability: 0.15,
  momentum: 0.12,
} as const;

/** Pipeline progress, 0–100. A record deep in negotiation is closer to revenue. */
const STAGE_PROGRESS: Record<Stage, number> = {
  RESEARCH: 10, READY_TO_CALL: 25, CONTACT_ATTEMPTED: 35, CONTACTED: 50, QUALIFIED: 65,
  ANALYSIS: 75, OFFER_MADE: 88, FOLLOW_UP: 70, UNDER_CONTRACT: 95, TITLE_DUE_DILIGENCE: 96,
  DISPOSITION: 97, CLOSING: 98, CLOSED: 100, DEAD: 0,
};

const PRIORITY_NUDGE: Record<DealScoreInput['priority'], number> = {
  LOW: -4, NORMAL: 0, HIGH: 3, URGENT: 6,
};

function clamp(n: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, n));
}

/** Spread as a share of asking price: 0% → 0, 20%+ → 100. */
function spreadScore(input: DealScoreInput): { score: number; detail: string } {
  const { potentialFeeCents, askingCents } = input;
  if (potentialFeeCents === null || askingCents === null || askingCents <= 0) {
    return { score: 35, detail: 'No modelled spread yet — needs comps and a reviewed offer.' };
  }
  const pct = (potentialFeeCents / askingCents) * 100;
  return {
    score: clamp((pct / 20) * 100),
    detail: `Modelled spread is ${pct.toFixed(1)}% of asking.`,
  };
}

function completenessScore(input: DealScoreInput): { score: number; detail: string } {
  const checks: [boolean, string][] = [
    [input.arvCents !== null, 'ARV'],
    [input.sqft !== null && input.sqft > 0, 'square footage'],
    [input.hasRepairEstimate, 'repair estimate'],
    [input.estimatedOfferCents !== null, 'recommended offer'],
  ];
  const missing = checks.filter(([ok]) => !ok).map(([, name]) => name);
  const score = ((checks.length - missing.length) / checks.length) * 100;
  return {
    score,
    detail: missing.length === 0 ? 'Analysis inputs are complete.' : `Missing ${missing.join(', ')}.`,
  };
}

function contactabilityScore(input: DealScoreInput): { score: number; detail: string } {
  if (input.doNotContact) return { score: 0, detail: 'Marked do-not-contact — cannot be worked.' };
  if (!input.hasReachableContact) return { score: 20, detail: 'No phone or email on file.' };
  // Some contact history is good; a long unanswered streak is not.
  const attemptPenalty = Math.min(input.attempts * 8, 40);
  return {
    score: clamp(100 - attemptPenalty),
    detail: input.attempts === 0
      ? 'Reachable contact on file, not yet called.'
      : `${input.attempts} outbound attempt${input.attempts === 1 ? '' : 's'} so far.`,
  };
}

function momentumScore(input: DealScoreInput): { score: number; detail: string } {
  if (!input.lastActivityAt) return { score: 30, detail: 'No recorded activity yet.' };
  const days = (Date.now() - new Date(input.lastActivityAt).getTime()) / 86_400_000;
  if (!Number.isFinite(days)) return { score: 30, detail: 'No recorded activity yet.' };
  if (days <= 2) return { score: 100, detail: 'Active in the last 48 hours.' };
  if (days <= 7) return { score: 80, detail: 'Active this week.' };
  if (days <= 14) return { score: 55, detail: `Last activity ${Math.round(days)} days ago.` };
  if (days <= 30) return { score: 30, detail: `Going stale — ${Math.round(days)} days quiet.` };
  return { score: 10, detail: `Stalled — ${Math.round(days)} days with no activity.` };
}

export function bandFor(value: number, provisional: boolean): DealScoreBand {
  if (provisional && value < 55) return 'UNSCORED';
  if (value >= 75) return 'STRONG';
  if (value >= 60) return 'MEDIUM';
  return 'WEAK';
}

export function computeDealScore(input: DealScoreInput): DealScore {
  const spread = spreadScore(input);
  const completeness = completenessScore(input);
  const contact = contactabilityScore(input);
  const momentum = momentumScore(input);
  const stage = STAGE_PROGRESS[input.stage] ?? 0;

  const factors: DealScoreFactor[] = [
    { key: 'spread', label: 'Modelled spread', score: spread.score, weight: WEIGHTS.spread, detail: spread.detail },
    { key: 'stage', label: 'Pipeline progress', score: stage, weight: WEIGHTS.stage, detail: `Stage progress ${stage}/100.` },
    { key: 'completeness', label: 'Analysis completeness', score: completeness.score, weight: WEIGHTS.completeness, detail: completeness.detail },
    { key: 'contactability', label: 'Contactability', score: contact.score, weight: WEIGHTS.contactability, detail: contact.detail },
    { key: 'momentum', label: 'Momentum', score: momentum.score, weight: WEIGHTS.momentum, detail: momentum.detail },
  ];

  const weighted = factors.reduce((sum, f) => sum + f.score * f.weight, 0);
  const value = Math.round(clamp(weighted + PRIORITY_NUDGE[input.priority]));
  const provisional = input.arvCents === null || !input.hasRepairEstimate || input.estimatedOfferCents === null;

  return { propertyId: input.propertyId, value, band: bandFor(value, provisional), factors, computedAt: nowIso(), provisional };
}

export const SCORE_BAND_LABELS: Record<DealScoreBand, string> = {
  STRONG: 'Strong', MEDIUM: 'Medium', WEAK: 'Weak', UNSCORED: 'Needs data',
};
