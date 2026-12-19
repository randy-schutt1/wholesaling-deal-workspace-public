/**
 * Is this lead still worth a call — in one word, with the reason and what to do (D-134).
 *
 * Pure and derived like the foreclosure clock (D-128): it reads what the lists already said on
 * their lead-source records, the clock, and the property's own stage. Nothing is stored, so a
 * refreshed list that stops rejecting a lead clears the verdict the moment it is imported.
 *
 * States, strongest first:
 *   DEAD         the operator already marked it dead
 *   NOT_A_LEAD   a source says it cannot be worked: title transferred, case dismissed or resolved,
 *                or the list's own gate rejected it (Polk ACTIONABILITY_STATUS = REJECT)
 *   VERIFY_FIRST something must be checked before dialling: an auction date that passed with no
 *                outcome on file, a list that put it on hold, an unknown case status
 *   WORKABLE     a list put it forward and nothing says otherwise
 *   NO_VERDICT   no list has an opinion (a Zillow listing, a hand-entered property)
 *
 * "Unknown is not no": a newer list that is silent does not clear an older rejection, but a newer
 * list that positively calls the lead workable does — the newest list that SPEAKS wins.
 */

import type { ForeclosureTimeline } from './foreclosureTimeline';
import type { Stage } from './types';
import { foreclosureEndedIn, titleTransferredIn } from './distress';
import { factNumber, readPreForeclosureFacts } from './preForeclosureFacts';

/**
 * The owner's bar for a pristine list (owner-set 2026-09-15, D-137). Declared once: the verdict,
 * the import gate and the clean-up all read these.
 *   - estimated equity must be at least `minEquityPercent`; equity nobody could estimate is kept
 *     and flagged for comps (unknown is not no), never excluded.
 *
 * A near auction is NOT a bar any more (owner decision, 2026-09-15): a sale inside the old 21-day
 * runway is an execution-speed problem, not a dead lead. The foreclosure clock (D-128) already
 * shouts about it, so the lead stays workable and the countdown does the warning.
 */
export const PRISTINE_RULES = { minEquityPercent: 25 } as const;

export type LeadVerdictState = 'DEAD' | 'NOT_A_LEAD' | 'VERIFY_FIRST' | 'WORKABLE' | 'KEPT' | 'NO_VERDICT';

export interface LeadVerdict {
  state: LeadVerdictState;
  /** A few words for a badge. */
  headline: string;
  /** Why, in the source's own words where it gave them. */
  reason: string;
  /** The dead reason to record when the operator accepts the verdict. '' when not applicable. */
  suggestedDeadReason: string;
  /** The list that said it, and when. */
  sourceName: string;
  observedAt: string;
  /** A foreclosure lead whose equity no list could estimate — kept, but comps come first. */
  equityUnknown?: boolean;
  /** On a KEPT verdict: what the lists said before the operator kept it. */
  keptOver?: LeadVerdictState;
}

/** Dead reasons this module suggests. Added to the configured list once (configService). */
export const VERDICT_DEAD_REASONS = {
  TITLE_TRANSFERRED: 'Foreclosure completed — title transferred',
  AUCTION_PASSED: 'Auction passed',
  /** No longer suggested automatically — kept as a reason the operator can choose by hand. */
  AUCTION_TOO_SOON: 'Auction inside 3-week runway',
  CASE_ENDED: 'Foreclosure dismissed or resolved',
  NO_EQUITY: 'Insufficient equity',
  WRONG_TYPE: 'Wrong property type',
  LIST_REJECTED: 'Out of buy box',
} as const;

/** Stages where a person is working the deal — never dead-marked in bulk. */
export const WORKED_STAGES: readonly Stage[] = [
  'CONTACTED', 'QUALIFIED', 'ANALYSIS', 'OFFER_MADE', 'FOLLOW_UP', 'UNDER_CONTRACT',
  'TITLE_DUE_DILIGENCE', 'DISPOSITION', 'CLOSING', 'CLOSED',
];

export interface VerdictSource {
  leadSource: string;
  /** The list's own tier. Polk writes REJECT / HOLD_VERIFY here when PRIORITY is mapped to it. */
  sourceTier?: string;
  sourceDate: string;
  importedAt: string;
  rawSourceData: Record<string, string> | null;
}

interface Spoken { state: LeadVerdictState; reason: string; dead: string }

function deadReasonFor(text: string): string {
  if (/title already transferred|sold_third_party|\breo\b|certificate of title/i.test(text)) return VERDICT_DEAD_REASONS.TITLE_TRANSFERRED;
  if (/equity|spread/i.test(text)) return VERDICT_DEAD_REASONS.NO_EQUITY;
  if (/property type|condo|mobile|land\b/i.test(text)) return VERDICT_DEAD_REASONS.WRONG_TYPE;
  return VERDICT_DEAD_REASONS.LIST_REJECTED;
}

/** What ONE source says, or null when it has no opinion. */
function speak(raw: Record<string, string>, tier = ''): Spoken | null {
  const blockers = (raw.BLOCKERS ?? '').trim();
  if (titleTransferredIn(raw)) {
    return { state: 'NOT_A_LEAD', reason: blockers || 'Foreclosure completed — the title has transferred', dead: VERDICT_DEAD_REASONS.TITLE_TRANSFERRED };
  }
  if (foreclosureEndedIn(raw)) {
    return { state: 'NOT_A_LEAD', reason: (raw.foreclosure_status_reason ?? '').trim() || 'Foreclosure dismissed or resolved', dead: VERDICT_DEAD_REASONS.CASE_ENDED };
  }
  // The list's verdict column, or its tier when the verdict was mapped there on import (a Polk
  // list imported after D-131 carries PRIORITY = REJECT on the source tier, not the raw column).
  const t = tier.trim().toUpperCase();
  const action = (raw.ACTIONABILITY_STATUS ?? '').trim().toUpperCase()
    || (t === 'REJECT' || t === 'HOLD_VERIFY' ? t : '');
  if (action === 'REJECT') return { state: 'NOT_A_LEAD', reason: blockers || 'The list rejected it', dead: deadReasonFor(blockers) };
  if (action === 'HOLD_VERIFY') {
    // Polk holds a lead whose auction date went by without a recorded outcome. A passed auction is
    // outside the owner's runway whatever happened at it (D-135).
    if (/PAST_AUCTION/i.test(blockers)) return { state: 'NOT_A_LEAD', reason: 'The auction date has passed', dead: VERDICT_DEAD_REASONS.AUCTION_PASSED };
    return { state: 'VERIFY_FIRST', reason: blockers || 'The list says to verify before contact', dead: '' };
  }
  if (action === 'CALLABLE' || action === 'NURTURE' || action === 'RESEARCH_FIRST') {
    return { state: 'WORKABLE', reason: action === 'CALLABLE' ? 'Callable per the list' : `${action.replace('_', ' ').toLowerCase()} per the list`, dead: '' };
  }
  const status = (raw.foreclosure_status ?? '').trim().toUpperCase();
  if (status === 'ACTIVE' || status === 'SALE_SCHEDULED') return { state: 'WORKABLE', reason: (raw.priority_rule ?? '').trim() || 'Active foreclosure', dead: '' };
  if (status === 'UNKNOWN_REQUIRES_REVIEW' || status === 'BANKRUPTCY_OTHER_HOLD') {
    return { state: 'VERIFY_FIRST', reason: (raw.foreclosure_status_reason ?? '').trim() || 'Case status unknown', dead: '' };
  }
  return null;
}

const observed = (s: VerdictSource) => (s.sourceDate || s.importedAt || '').slice(0, 10);

/** States the operator may override with Keep (D-139). */
export const KEEPABLE_STATES: readonly LeadVerdictState[] = ['NOT_A_LEAD', 'VERIFY_FIRST'];

/**
 * The lead's verdict: what its lists say, then the operator's Keep (D-139).
 *
 * A keep answers the reason the operator was shown and nothing else. While the lists still give
 * that reason the lead reads KEPT — out of the clean-up, back in the Calls queue. When a newer list
 * gives a different reason, the keep no longer applies and the operator is asked again.
 */
export function readLeadVerdict(input: {
  stage: Stage;
  deadReason?: string;
  sources: VerdictSource[];
  timeline?: Pick<ForeclosureTimeline, 'urgency' | 'auctionDate' | 'daysToAuction'>;
  keep?: { reason: string; at: string } | null;
}): LeadVerdict {
  const verdict = listVerdict(input);
  if (!input.keep || !KEEPABLE_STATES.includes(verdict.state) || verdict.reason !== input.keep.reason) return verdict;
  return {
    ...verdict, state: 'KEPT', headline: 'Kept by you', suggestedDeadReason: '',
    reason: `You kept it on ${input.keep.at.slice(0, 10)} — the list said: ${verdict.reason}`,
    keptOver: verdict.state,
  };
}

function listVerdict(input: {
  stage: Stage;
  deadReason?: string;
  sources: VerdictSource[];
  timeline?: Pick<ForeclosureTimeline, 'urgency' | 'auctionDate' | 'daysToAuction'>;
}): LeadVerdict {
  const none = { suggestedDeadReason: '', sourceName: '', observedAt: '' };
  if (input.stage === 'DEAD') {
    return { state: 'DEAD', headline: 'Dead', reason: input.deadReason || 'Marked dead', ...none };
  }
  const newestFirst = [...input.sources].sort((a, b) =>
    observed(b).localeCompare(observed(a)) || (b.importedAt || '').localeCompare(a.importedAt || ''));
  let verdict: LeadVerdict | null = null;
  for (const source of newestFirst) {
    const said = speak(source.rawSourceData ?? {}, source.sourceTier);
    if (!said) continue;
    verdict = {
      state: said.state,
      headline: headlineFor(said.state),
      reason: said.reason, suggestedDeadReason: said.dead,
      sourceName: source.leadSource, observedAt: observed(source),
    };
    break;
  }
  if (verdict?.state === 'NOT_A_LEAD') return verdict;
  const from = { sourceName: verdict?.sourceName ?? '', observedAt: verdict?.observedAt ?? '' };
  const notALead = (reason: string, dead: string): LeadVerdict =>
    ({ state: 'NOT_A_LEAD', headline: 'Not a lead', reason, suggestedDeadReason: dead, ...from });

  // --- the pristine rules (D-135), in the order a caller would give up on the lead ---
  const t = input.timeline;
  if (t?.urgency === 'TITLE_TRANSFERRED') {
    return notALead('Foreclosure completed — the title has transferred', VERDICT_DEAD_REASONS.TITLE_TRANSFERRED);
  }
  if (t?.urgency === 'AUCTION_PASSED') {
    return notALead(`The auction date (${t.auctionDate}) has passed`, VERDICT_DEAD_REASONS.AUCTION_PASSED);
  }
  const facts = readPreForeclosureFacts(input.sources);
  const equity = factNumber(facts.equityPercent);
  if (equity !== null && equity < PRISTINE_RULES.minEquityPercent) {
    return { ...notALead(`Estimated equity ${equity}% — under the ${PRISTINE_RULES.minEquityPercent}% bar`, VERDICT_DEAD_REASONS.NO_EQUITY),
      sourceName: facts.equityPercent!.sourceName, observedAt: facts.equityPercent!.observedAt };
  }
  if (!verdict) return { state: 'NO_VERDICT', headline: '', reason: '', ...none };
  // A foreclosure lead the lists spoke about but could not price: kept, flagged for comps.
  const equityUnknown = equity === null && Object.keys(facts).length > 0;
  return equityUnknown ? { ...verdict, equityUnknown } : verdict;
}

function headlineFor(state: LeadVerdictState): string {
  return state === 'NOT_A_LEAD' ? 'Not a lead' : state === 'VERIFY_FIRST' ? 'Verify first' : state === 'WORKABLE' ? 'Workable' : state === 'KEPT' ? 'Kept by you' : '';
}

/** Whether a bulk clean-up may dead-mark this lead: the list says it is not a lead, and nobody is working it. */
export function eligibleForAutoDead(stage: Stage, verdict: LeadVerdict): boolean {
  return verdict.state === 'NOT_A_LEAD' && stage !== 'DEAD' && !WORKED_STAGES.includes(stage) && !!verdict.suggestedDeadReason;
}
