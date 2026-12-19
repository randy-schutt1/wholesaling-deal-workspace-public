// Pipeline stages and transition rules — spec §4.1, §16.

import type { Stage } from './types';

export const ALL_STAGES: Stage[] = [
  'RESEARCH', 'READY_TO_CALL', 'CONTACT_ATTEMPTED', 'CONTACTED', 'QUALIFIED', 'ANALYSIS',
  'OFFER_MADE', 'FOLLOW_UP', 'UNDER_CONTRACT', 'TITLE_DUE_DILIGENCE', 'DISPOSITION',
  'CLOSING', 'CLOSED', 'DEAD',
];

/** V2-only stages: visible placeholders, not selectable in V1. */
export const V2_PLACEHOLDER_STAGES: Stage[] = [
  'TITLE_DUE_DILIGENCE', 'DISPOSITION', 'CLOSING',
];

export const V1_ACTIVE_STAGES: Stage[] = [
  'RESEARCH', 'READY_TO_CALL', 'CONTACT_ATTEMPTED', 'CONTACTED', 'QUALIFIED', 'ANALYSIS',
  'OFFER_MADE', 'FOLLOW_UP', 'UNDER_CONTRACT',
];

export const TERMINAL_STAGES: Stage[] = ['CLOSED', 'DEAD'];

export const STAGE_LABELS: Record<Stage, string> = {
  RESEARCH: 'Research', READY_TO_CALL: 'Ready to Call', CONTACT_ATTEMPTED: 'Contact Attempted',
  CONTACTED: 'Contacted', QUALIFIED: 'Qualified', ANALYSIS: 'Analysis', OFFER_MADE: 'Offer Made',
  FOLLOW_UP: 'Follow-Up', UNDER_CONTRACT: 'Under Contract',
  TITLE_DUE_DILIGENCE: 'Title / Due Diligence (V2)', DISPOSITION: 'Disposition (V2)',
  CLOSING: 'Closing (V2)', CLOSED: 'Closed', DEAD: 'Dead',
};

export interface StageChangeResult { allowed: boolean; reason?: string; }

/**
 * V1 rules:
 * - V2 placeholder stages are never enterable.
 * - DEAD requires a dead reason (checked by caller/service).
 * - A property cannot enter UNDER_CONTRACT merely because an offer was made/accepted
 *   verbally — use the dated signed-contract confirmation workflow.
 * - Any movement among V1 active stages and to CLOSED/DEAD is operator-driven and allowed.
 */
export function canTransition(from: Stage, to: Stage): StageChangeResult {
  if (from === to) return { allowed: true };
  if (to === 'UNDER_CONTRACT') return { allowed: false, reason: 'Record a fully signed contract with its actual signing date on the property.' };
  if (V2_PLACEHOLDER_STAGES.includes(to)) {
    return { allowed: false, reason: `${STAGE_LABELS[to]} is a V2 placeholder stage. Its workflow does not exist in V1 and it cannot be entered.` };
  }
  if (!ALL_STAGES.includes(to)) return { allowed: false, reason: 'Unknown stage.' };
  return { allowed: true };
}

/**
 * Sale-cycle phase for each stage. Pipeline columns are coloured by phase so the board
 * reads as a progression (sourcing → contact → evaluation → negotiation → outcome) rather
 * than fourteen identical columns.
 */
export type StagePhase = 'SOURCING' | 'CONTACT' | 'EVALUATION' | 'NEGOTIATION' | 'V2' | 'WON' | 'LOST';

export const STAGE_PHASE: Record<Stage, StagePhase> = {
  RESEARCH: 'SOURCING', READY_TO_CALL: 'SOURCING',
  CONTACT_ATTEMPTED: 'CONTACT', CONTACTED: 'CONTACT',
  QUALIFIED: 'EVALUATION', ANALYSIS: 'EVALUATION',
  OFFER_MADE: 'NEGOTIATION', FOLLOW_UP: 'NEGOTIATION',
  UNDER_CONTRACT: 'NEGOTIATION', TITLE_DUE_DILIGENCE: 'V2', DISPOSITION: 'V2', CLOSING: 'V2',
  CLOSED: 'WON', DEAD: 'LOST',
};

export const PHASE_LABELS: Record<StagePhase, string> = {
  SOURCING: 'Sourcing', CONTACT: 'Contact', EVALUATION: 'Evaluation',
  NEGOTIATION: 'Negotiation', V2: 'Not in V1', WON: 'Closed', LOST: 'Dead',
};

/** Phases in board order, for the pipeline legend. */
export const ORDERED_PHASES: StagePhase[] = ['SOURCING', 'CONTACT', 'EVALUATION', 'NEGOTIATION', 'V2', 'WON', 'LOST'];
