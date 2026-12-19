/**
 * Call dispositions on the Calls page (D-127) — one button, translated into the records WDW
 * already keeps.
 *
 * A disposition is not a new vocabulary. Every button resolves to `CallOutcome` values the rest
 * of the app already reads (stage bookkeeping, the contact rate, the quality step), and to the
 * one thing `completeCall` insists on: a dated next action or a terminal reason. Pure, so the
 * mapping can be proved without storage.
 */

import type { CallOutcome, ContactRole, FollowUpType } from './types';
import { NO_CONNECT_OUTCOMES, canHoldQualityConversation } from './callOutcomes';

export type DispositionKind =
  | 'NO_ANSWER' | 'VOICEMAIL' | 'CONTACTED' | 'FOLLOW_UP' | 'OFFER_MADE' | 'NOT_INTERESTED'
  | 'WRONG_NUMBER' | 'DISCONNECTED' | 'DNC' | 'CALL_BACK_LATER' | 'INTERESTED'
  | 'NEEDS_INFO' | 'APPOINTMENT' | 'CONTRACT' | 'OTHER';

export type FollowUpPreset = 'TOMORROW' | 'DAYS_3' | 'DAYS_7' | 'DAYS_14' | 'DAYS_30' | 'CUSTOM';

export const FOLLOW_UP_PRESETS: readonly { preset: FollowUpPreset; label: string; days: number }[] = [
  { preset: 'TOMORROW', label: 'Tomorrow', days: 1 },
  { preset: 'DAYS_3', label: '3 Days', days: 3 },
  { preset: 'DAYS_7', label: '7 Days', days: 7 },
  { preset: 'DAYS_14', label: '14 Days', days: 14 },
  { preset: 'DAYS_30', label: '30 Days', days: 30 },
  { preset: 'CUSTOM', label: 'Custom Date', days: 0 },
];

/**
 * What a button asks for before it can save.
 *   INSTANT — nothing; one click records it.
 *   SCHEDULE — when to call next (a preset), optionally why.
 *   OFFER — the amount, then when to follow up.
 *   CLOSE_OR_NURTURE — close the lead out, or check back later.
 *   REASON — a sentence, required (do-not-contact, other).
 */
export type DispositionForm = 'INSTANT' | 'SCHEDULE' | 'OFFER' | 'CLOSE_OR_NURTURE' | 'REASON';

export interface DispositionMeta {
  kind: DispositionKind;
  label: string;
  form: DispositionForm;
  defaultPreset: FollowUpPreset;
  hint: string;
  /** The operator's default for the quality-conversation confirmation on this ending. */
  qualityDefault: boolean;
}

export const DISPOSITIONS: Record<DispositionKind, DispositionMeta> = {
  NO_ANSWER: { kind: 'NO_ANSWER', label: 'No Answer', form: 'INSTANT', defaultPreset: 'TOMORROW', hint: 'Rang out. Retry tomorrow.', qualityDefault: false },
  VOICEMAIL: { kind: 'VOICEMAIL', label: 'Voicemail', form: 'INSTANT', defaultPreset: 'TOMORROW', hint: 'Left a message. Retry tomorrow.', qualityDefault: false },
  CONTACTED: { kind: 'CONTACTED', label: 'Contacted', form: 'SCHEDULE', defaultPreset: 'DAYS_7', hint: 'Spoke with them. Choose when to call next.', qualityDefault: true },
  FOLLOW_UP: { kind: 'FOLLOW_UP', label: 'Follow Up', form: 'SCHEDULE', defaultPreset: 'DAYS_3', hint: 'Schedule the next call.', qualityDefault: false },
  OFFER_MADE: { kind: 'OFFER_MADE', label: 'Offer Made', form: 'OFFER', defaultPreset: 'DAYS_3', hint: 'Record the number you put to them.', qualityDefault: true },
  NOT_INTERESTED: { kind: 'NOT_INTERESTED', label: 'Not Interested', form: 'CLOSE_OR_NURTURE', defaultPreset: 'DAYS_30', hint: 'Close the lead, or check back later.', qualityDefault: false },
  WRONG_NUMBER: { kind: 'WRONG_NUMBER', label: 'Wrong Number', form: 'INSTANT', defaultPreset: 'TOMORROW', hint: 'Not their number. It is not rung again.', qualityDefault: false },
  DISCONNECTED: { kind: 'DISCONNECTED', label: 'Disconnected', form: 'INSTANT', defaultPreset: 'TOMORROW', hint: 'Dead line or out of service. It is not rung again.', qualityDefault: false },
  DNC: { kind: 'DNC', label: 'Do Not Call', form: 'REASON', defaultPreset: 'TOMORROW', hint: 'They asked not to be contacted. Suppresses all outreach.', qualityDefault: false },
  CALL_BACK_LATER: { kind: 'CALL_BACK_LATER', label: 'Call Back Later', form: 'SCHEDULE', defaultPreset: 'TOMORROW', hint: 'They asked for a better time.', qualityDefault: false },
  INTERESTED: { kind: 'INTERESTED', label: 'Interested', form: 'SCHEDULE', defaultPreset: 'DAYS_3', hint: 'Real motivation — worth underwriting.', qualityDefault: true },
  NEEDS_INFO: { kind: 'NEEDS_INFO', label: 'Needs More Information', form: 'SCHEDULE', defaultPreset: 'DAYS_3', hint: 'Something to send or find out first.', qualityDefault: true },
  APPOINTMENT: { kind: 'APPOINTMENT', label: 'Appointment', form: 'SCHEDULE', defaultPreset: 'CUSTOM', hint: 'A walkthrough or meeting at a set time.', qualityDefault: true },
  CONTRACT: { kind: 'CONTRACT', label: 'Contract / Agreement', form: 'SCHEDULE', defaultPreset: 'TOMORROW', hint: 'They agreed. Get the paperwork signed.', qualityDefault: true },
  OTHER: { kind: 'OTHER', label: 'Other', form: 'REASON', defaultPreset: 'DAYS_7', hint: 'Anything the list does not describe.', qualityDefault: false },
};

export const PRIMARY_DISPOSITIONS: readonly DispositionKind[] = [
  'NO_ANSWER', 'VOICEMAIL', 'CONTACTED', 'FOLLOW_UP', 'OFFER_MADE', 'NOT_INTERESTED',
];

export const SECONDARY_DISPOSITIONS: readonly DispositionKind[] = [
  'WRONG_NUMBER', 'DISCONNECTED', 'DNC', 'CALL_BACK_LATER', 'INTERESTED', 'NEEDS_INFO',
  'APPOINTMENT', 'CONTRACT', 'OTHER',
];

export class DispositionError extends Error {}

export interface DispositionInput {
  kind: DispositionKind;
  role: ContactRole;
  /** The attempt being recorded (1 for the first dial). */
  attemptNumber: number;
  /** Whether this contact set has another usable number after this one. */
  hasOtherNumber: boolean;
  preset?: FollowUpPreset;
  /** `datetime-local` value, for CUSTOM. */
  customDueAt?: string;
  /** Why the next call — or, for DNC/OTHER, the required sentence. */
  reason?: string;
  /** Follow Up: the seller asked for this callback. */
  callbackRequested?: boolean;
  /** Follow Up: somebody who could answer for the property was on the phone. */
  spokeWithThem?: boolean;
  qualityConversation?: boolean;
  offerCents?: number;
  /** Not Interested: close the lead, or keep a check-back on file. */
  notInterestedAction?: 'CLOSE' | 'NURTURE';
  now: Date;
}

export interface DispositionPlan {
  kind: DispositionKind;
  outcomes: CallOutcome[];
  qualityConversation: boolean;
  nextAction: { type: FollowUpType; dueAt: string; reason: string } | null;
  terminalReason: string;
  offerCents: number | null;
  dncReason: string;
  /** One line for the call summary: "Offer Made — $78,000". */
  summary: string;
}

/** 9:00 in the browser's local day `days` from now, as an ISO stamp (D-110: local, not UTC). */
export function dueAtForPreset(preset: FollowUpPreset, now: Date, customDueAt = ''): string {
  if (preset === 'CUSTOM') {
    const d = new Date(customDueAt);
    if (!customDueAt || !Number.isFinite(d.getTime())) {
      throw new DispositionError('Choose the date and time for the next call.');
    }
    return d.toISOString();
  }
  const days = FOLLOW_UP_PRESETS.find((p) => p.preset === preset)!.days;
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  d.setHours(9, 0, 0, 0);
  return d.toISOString();
}

function money(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString('en-US')}`;
}

const AGENT_ROLES: readonly ContactRole[] = ['LISTING_AGENT', 'BUYER_AGENT', 'BROKER'];

export function planDisposition(input: DispositionInput): DispositionPlan {
  const meta = DISPOSITIONS[input.kind];
  const reached: CallOutcome = AGENT_ROLES.includes(input.role) ? 'AGENT_REACHED' : 'SELLER_REACHED';
  const reason = (input.reason ?? '').trim();
  const nextAttempt = input.attemptNumber + 1;
  const schedule = (type: FollowUpType, fallbackReason: string) => ({
    type,
    dueAt: dueAtForPreset(input.preset ?? meta.defaultPreset, input.now, input.customDueAt),
    reason: reason || fallbackReason,
  });

  let outcomes: CallOutcome[];
  let nextAction: DispositionPlan['nextAction'] = null;
  let terminalReason = '';
  let offerCents: number | null = null;
  let dncReason = '';
  let detail = '';

  switch (input.kind) {
    case 'NO_ANSWER':
      outcomes = ['NO_ANSWER'];
      nextAction = schedule('CALL', `Attempt #${nextAttempt} — no answer`);
      break;
    case 'VOICEMAIL':
      outcomes = ['VOICEMAIL_LEFT'];
      nextAction = schedule('CALL', `Attempt #${nextAttempt} — follow up on the voicemail`);
      break;
    case 'WRONG_NUMBER':
    case 'DISCONNECTED':
      outcomes = [input.kind === 'WRONG_NUMBER' ? 'WRONG_NUMBER' : 'NUMBER_UNREACHABLE'];
      // Redialling a dead number accomplishes nothing (D-109). With another number on file the
      // next attempt rings that one; without one, what is owed is research, not a call.
      nextAction = input.hasOtherNumber
        ? schedule('CALL', `Attempt #${nextAttempt} — try the next number`)
        : schedule('RESEARCH', 'Find a working number for this owner');
      break;
    case 'CONTACTED':
      outcomes = [reached];
      nextAction = schedule('CALL', 'Continue the conversation');
      break;
    case 'FOLLOW_UP':
      outcomes = [
        ...(input.spokeWithThem !== false ? [reached] : []),
        input.callbackRequested ? 'CALLBACK_REQUESTED' : 'FOLLOW_UP_REQUIRED',
      ];
      nextAction = schedule('CALL', input.callbackRequested ? 'They asked to be called back' : 'Scheduled follow-up');
      break;
    case 'CALL_BACK_LATER':
      outcomes = ['CALLBACK_REQUESTED'];
      nextAction = schedule('CALL', 'They asked to be called back');
      break;
    case 'INTERESTED':
      outcomes = ['INTERESTED_NEEDS_ANALYSIS'];
      nextAction = schedule('CALL', 'Interested — run the numbers and call back');
      break;
    case 'NEEDS_INFO':
      outcomes = [reached, 'FOLLOW_UP_REQUIRED'];
      nextAction = schedule('CALL', 'Needs more information');
      break;
    case 'APPOINTMENT':
      outcomes = [reached];
      // A meeting is not a dial: it lands in the follow-up queue on its date, not the call queue.
      nextAction = schedule('OTHER', 'Appointment');
      break;
    case 'CONTRACT':
      outcomes = [reached];
      nextAction = schedule('WAIT_FOR_DOCS', 'Get the signed agreement back');
      break;
    case 'OFFER_MADE': {
      const cents = input.offerCents ?? 0;
      if (!Number.isInteger(cents) || cents <= 0) {
        throw new DispositionError('Enter the offer amount you put to them.');
      }
      offerCents = cents;
      outcomes = ['VERBAL_OFFER_MADE'];
      detail = money(cents);
      nextAction = schedule('CALL', `Offer follow-up — ${money(cents)}`);
      break;
    }
    case 'NOT_INTERESTED':
      outcomes = ['NOT_INTERESTED'];
      if ((input.notInterestedAction ?? 'CLOSE') === 'CLOSE') {
        terminalReason = reason ? `Seller not interested — ${reason}` : 'Seller not interested';
      } else {
        nextAction = schedule('CALL', 'Check back — not interested last time');
      }
      break;
    case 'DNC':
      if (!reason) throw new DispositionError('Say why this contact is do-not-call.');
      outcomes = ['DO_NOT_CONTACT'];
      dncReason = reason;
      terminalReason = `Do not contact — ${reason}`;
      break;
    case 'OTHER':
      if (!reason) throw new DispositionError('Describe what happened on the call.');
      outcomes = ['OTHER'];
      nextAction = schedule('CALL', reason);
      break;
  }

  // The same two guards `completeCall` enforces, applied here so the button never offers a
  // confirmation the service would refuse.
  const quality = (input.qualityConversation ?? meta.qualityDefault)
    && canHoldQualityConversation(input.role)
    && !outcomes.some((o) => NO_CONNECT_OUTCOMES.includes(o))
    && input.kind !== 'DNC';

  const summary = [meta.label, detail, input.kind === 'DNC' || input.kind === 'OTHER' ? reason : '']
    .filter(Boolean).join(' — ');
  return {
    kind: input.kind, outcomes, qualityConversation: quality, nextAction, terminalReason,
    offerCents, dncReason, summary,
  };
}
