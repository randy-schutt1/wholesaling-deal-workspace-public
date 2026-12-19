// The operator-facing call outcome list.
//
// The owner's list is the vocabulary used at the end of a call; `CallOutcome` is the stored
// enum the rest of the app (stage bookkeeping, dashboards, the follow-up gate) already reads.
// Mapping the labels onto the existing values keeps both: the operator picks the words they
// use, and no historical record has to be migrated to a new vocabulary.

import type { CallOutcome } from '../../domain/types';
import { NO_CONNECT_OUTCOMES, isNoConnect } from '../../domain/callOutcomes';

export { NO_CONNECT_OUTCOMES, isNoConnect };

export interface CallOutcomeOption {
  /** What the operator sees. */
  label: string;
  /** What is stored. */
  value: CallOutcome;
  hint: string;
}

export const CALL_OUTCOME_OPTIONS: readonly CallOutcomeOption[] = [
  { label: 'Qualified', value: 'INTERESTED_NEEDS_ANALYSIS', hint: 'Real seller, real motivation — worth underwriting.' },
  { label: 'Follow-Up', value: 'FOLLOW_UP_REQUIRED', hint: 'Live lead, but not ready to move today.' },
  { label: 'Offer Needed', value: 'WRITTEN_OFFER_REQUESTED', hint: 'They asked for something in writing.' },
  { label: 'Offer Made', value: 'VERBAL_OFFER_MADE', hint: 'A number was put to them on this call.' },
  { label: 'Not Interested', value: 'NOT_INTERESTED', hint: 'Declined, but the number and property are valid.' },
  { label: 'Agent Conversation', value: 'AGENT_REACHED', hint: 'Spoke with the listing agent or broker.' },
  { label: 'Dead Lead', value: 'PASS', hint: 'No supported path — closes the property out.' },
  { label: 'Other', value: 'OTHER', hint: 'Anything the list above does not describe.' },
] as const;

/**
 * How the dial ENDED, when it did not become a conversation with a decision maker.
 *
 * This list leads the close-out (D-109). It used to sit behind a collapsed disclosure below
 * the nine conversation outcomes, which had the frequencies backwards: most dials do not
 * connect, so the most common ending was the one that took an extra click to reach, while
 * nine "how did the conversation go" options — every one of which presumes somebody picked
 * up — held the primary grid.
 */
export const NO_CONNECT_OUTCOME_OPTIONS: readonly CallOutcomeOption[] = [
  { label: 'No answer', value: 'NO_ANSWER', hint: 'Rang out. Nobody picked up.' },
  { label: 'Voicemail left', value: 'VOICEMAIL_LEFT', hint: 'Went to voicemail and I left a message.' },
  { label: 'No voicemail left', value: 'VOICEMAIL_NO_MESSAGE', hint: 'Went to voicemail and I hung up.' },
  { label: 'Busy / disconnected', value: 'NUMBER_UNREACHABLE', hint: 'Busy signal, dead line, or the number is out of service.' },
  { label: 'Wrong number', value: 'WRONG_NUMBER', hint: 'A real person, not connected to the property.' },
  { label: 'Gatekeeper', value: 'GATEKEEPER_REACHED', hint: 'Someone answered, but not the decision maker.' },
  { label: 'Callback requested', value: 'CALLBACK_REQUESTED', hint: 'Asked to be called back at a better time.' },
] as const;

/**
 * The remaining endings that are neither "how did it go" nor "did it connect" — recorded on
 * the conversation side because reaching any of them means somebody was on the phone.
 */
export const CONNECTION_OUTCOME_OPTIONS: readonly CallOutcomeOption[] = [
  { label: 'Seller reached', value: 'SELLER_REACHED', hint: 'Spoke with an owner/decision maker.' },
  { label: 'Counter received', value: 'COUNTER_RECEIVED', hint: 'They named their own number.' },
  { label: 'Property unavailable', value: 'PROPERTY_UNAVAILABLE', hint: 'Sold, pending, or withdrawn.' },
  { label: 'Do not contact', value: 'DO_NOT_CONTACT', hint: 'They asked not to be contacted again. Suppresses all outreach.' },
] as const;

/**
 * The retry each ending earns.
 *
 * A dial that did not connect still has to leave a dated next step behind — that rule is what
 * keeps a lead from quietly vanishing — but making the operator compose one from scratch after
 * every unanswered ring is how a hundred dials a day becomes twenty. The close-out offers this
 * as a filled-in default the operator can change or replace.
 *
 * Two of them are not calls. Redialling a number that rang out is sensible; redialling one that
 * is disconnected, or that belongs to a stranger, is not — what those need is a better number,
 * which is research.
 */
export const RETRY_DEFAULT: Partial<Record<CallOutcome, { type: 'CALL' | 'RESEARCH'; reason: string }>> = {
  NO_ANSWER: { type: 'CALL', reason: 'Second attempt — no answer' },
  VOICEMAIL_LEFT: { type: 'CALL', reason: 'Follow up on the voicemail left' },
  VOICEMAIL_NO_MESSAGE: { type: 'CALL', reason: 'Second attempt — rang to voicemail' },
  NUMBER_UNREACHABLE: { type: 'RESEARCH', reason: 'Number unreachable — find a working one' },
  WRONG_NUMBER: { type: 'RESEARCH', reason: 'Find a working number for this owner' },
  GATEKEEPER_REACHED: { type: 'CALL', reason: 'Call back for the decision maker' },
  CALLBACK_REQUESTED: { type: 'CALL', reason: 'They asked to be called back' },
};

/** Tomorrow at 9am local, as the value a `datetime-local` input expects. */
export function tomorrowMorningLocal(now: Date = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    + `T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Outcomes that should push the operator to record a terminal reason rather than a next step. */
export const TERMINAL_LEANING_OUTCOMES: readonly CallOutcome[] = ['PASS', 'DO_NOT_CONTACT', 'WRONG_NUMBER'];

export function labelForOutcome(value: CallOutcome): string {
  const all = [...CALL_OUTCOME_OPTIONS, ...NO_CONNECT_OUTCOME_OPTIONS, ...CONNECTION_OUTCOME_OPTIONS];
  return all.find((o) => o.value === value)?.label ?? value;
}

/**
 * The compact call summary appended to the property's general Notes when the operator opts
 * in. Deliberately a few lines — never a dump of every script answer, which would drown the
 * operator's own working notes.
 */
export function buildCallSummaryEntry(input: {
  endedAt: string;
  contactName: string;
  contactRole: string;
  outcomes: CallOutcome[];
  summary: string;
  callNotes: string;
  nextActionLine: string;
  /** "Paths discussed: …" for a seller call with conversation paths (D-152); '' otherwise. */
  pathsLine?: string;
}): string {
  const when = new Date(input.endedAt).toLocaleString();
  const lines = [
    `— Call ${when} · ${input.contactName || 'contact'} (${input.contactRole}) —`,
    `Outcome: ${input.outcomes.map(labelForOutcome).join(', ') || 'not recorded'}`,
  ];
  if (input.summary.trim()) lines.push(input.summary.trim());
  else if (input.callNotes.trim()) lines.push(firstLines(input.callNotes.trim(), 3));
  if (input.pathsLine) lines.push(input.pathsLine);
  if (input.nextActionLine) lines.push(`Next: ${input.nextActionLine}`);
  return lines.join('\n');
}

function firstLines(text: string, count: number): string {
  const lines = text.split('\n').filter((l) => l.trim());
  const kept = lines.slice(0, count).join('\n');
  return lines.length > count ? `${kept}\n…` : kept;
}
