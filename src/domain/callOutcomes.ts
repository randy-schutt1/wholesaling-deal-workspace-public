/**
 * What a call outcome MEANS, as opposed to what it is labelled.
 *
 * The operator-facing lists and wording live in `features/conversations/callOutcomes.ts`.
 * This module holds the one question several rules need to agree on — did this call reach a
 * decision maker, and could that person have answered — because services may not import from
 * features, and because several separate rules ask it: the quality-conversation guard on seller calls, the same guard on agent calls,
 * the stage bookkeeping that chooses CONTACT_ATTEMPTED over CONTACTED, and the retry the
 * close-out offers. Each of those used to carry its own inline list of three values, which is
 * how one of them silently starts disagreeing with the others.
 */

import type { CallOutcome, ContactRole } from './types';
import { SELLER_SIDE_ROLES } from './sellerList';

/**
 * Endings that mean no decision maker was reached (D-109).
 *
 * `GATEKEEPER_REACHED` belongs here despite somebody having picked up: talking to a
 * receptionist is an attempt, not a conversation with the person who can sell the house.
 * `CALLBACK_REQUESTED` likewise — being told "call back Thursday" is a deferral, not the call.
 */
export const NO_CONNECT_OUTCOMES: readonly CallOutcome[] = [
  'NO_ANSWER', 'VOICEMAIL_LEFT', 'VOICEMAIL_NO_MESSAGE', 'NUMBER_UNREACHABLE',
  'WRONG_NUMBER', 'GATEKEEPER_REACHED', 'CALLBACK_REQUESTED',
];

/** True when every recorded outcome is a way the dial ended without a conversation. */
export function isNoConnect(outcomes: readonly CallOutcome[]): boolean {
  return outcomes.length > 0 && outcomes.every((o) => NO_CONNECT_OUTCOMES.includes(o));
}

/**
 * Endings that mean a decision maker actually spoke to us.
 *
 * Deliberately an explicit list rather than "not a no-connect": `OTHER` and
 * `FOLLOW_UP_REQUIRED` are recorded after voicemails as often as after conversations, and a
 * contact rate is only worth reading if its numerator is certain. Counting an ambiguous
 * ending as a contact inflates the one number that tells the operator whether the problem is
 * the list or the pitch.
 *
 * `NOT_INTERESTED`, `PASS`, `PROPERTY_UNAVAILABLE` and `DO_NOT_CONTACT` belong here: each of
 * them is something a person said. Being told no is a conversation, and excluding it would
 * make the contact rate rise every time a call went badly.
 */
export const CONNECTED_OUTCOMES: readonly CallOutcome[] = [
  'AGENT_REACHED', 'SELLER_REACHED', 'NOT_INTERESTED', 'INTERESTED_NEEDS_ANALYSIS',
  'VERBAL_OFFER_MADE', 'COUNTER_RECEIVED', 'WRITTEN_OFFER_REQUESTED', 'DO_NOT_CONTACT',
  'PROPERTY_UNAVAILABLE', 'PASS',
];

/** True when at least one recorded outcome means the intended party was actually reached. */
export function isContactMade(outcomes: readonly CallOutcome[]): boolean {
  return outcomes.some((o) => CONNECTED_OUTCOMES.includes(o));
}

// ---------------------------------------------------------------------------
// Who was on the other end
// ---------------------------------------------------------------------------

/**
 * The roles that can hold a quality conversation about acquiring a property.
 *
 * A quality conversation is the operator's confirmation that real motivation, property or
 * deal information was gathered, and it is worth points — so it is gated on having spoken to
 * someone who could actually supply that. The gate used to name three roles: listing agent,
 * buyer agent, broker. Which meant a conversation with the OWNER — the person whose house it
 * is and whose motivation the whole call exists to find out — could not be recorded as a
 * quality conversation at all. Every off-market campaign therefore reported an empty quality
 * step no matter how the calls went (owner-authorised fix, 2026-09-12, D-118).
 *
 * The seller side comes from `SELLER_SIDE_ROLES` rather than being restated, so the two lists
 * cannot drift. `ATTORNEY` is here because on a probate or estate deal the attorney routinely
 * IS the decision maker, and the alternative is the same unrecordable-conversation bug in a
 * narrower place.
 *
 * Everyone else stays out, and for the same reason the gate exists: a tenant cannot sell the
 * house, a title contact, lender or vendor is not the seller side of an acquisition, and an
 * investor buyer is the other side of the marketplace entirely.
 */
export const DECISION_MAKER_ROLES: readonly ContactRole[] = [
  ...SELLER_SIDE_ROLES, 'LISTING_AGENT', 'BUYER_AGENT', 'BROKER', 'ATTORNEY',
];

/** True when this role could have supplied motivation, property or deal information. */
export function canHoldQualityConversation(role: ContactRole): boolean {
  return DECISION_MAKER_ROLES.includes(role);
}

/**
 * What to call the person in that role, for wording the confirmation the operator ticks.
 * "I reached the agent" is wrong on a seller call and was part of why the gate read as
 * agent-only in the first place.
 */
export function decisionMakerNoun(role: ContactRole): string {
  if ((SELLER_SIDE_ROLES as readonly ContactRole[]).includes(role)) return 'owner';
  if (role === 'ATTORNEY') return 'attorney';
  return 'agent';
}
