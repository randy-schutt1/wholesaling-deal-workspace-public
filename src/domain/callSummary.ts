/**
 * The numbers a calling sitting ends on (D-127), folded out of the call sessions themselves.
 *
 * Never stored. A sitting's summary is whatever its call sessions say, counted with the same
 * definitions Analytics uses — `isContactMade` for a contact, the operator's quality confirmation
 * for a quality conversation — so the summary card and the Analytics page cannot disagree.
 */

import type { CallSession } from './types';
import { isContactMade } from './callOutcomes';

export interface CallSummary {
  calls: number;
  contacts: number;
  qualityConversations: number;
  offers: number;
  followUpsScheduled: number;
  notInterested: number;
  doNotCall: number;
  /** contacts / calls, 0–1. Null with no calls. */
  contactRate: number | null;
  /** offers / contacts, 0–1. Null with no contacts. */
  offerRateFromContacts: number | null;
}

export function summarizeCalls(sessions: CallSession[]): CallSummary {
  const done = sessions.filter((s) => s.status === 'COMPLETED' && s.outcomes.length > 0);
  const calls = done.filter((s) => s.direction === 'OUTBOUND').length;
  const contacts = done.filter((s) => isContactMade(s.outcomes)).length;
  const offers = done.filter((s) => !!s.offerEventId || s.outcomes.includes('VERBAL_OFFER_MADE')).length;
  return {
    calls,
    contacts,
    qualityConversations: done.filter((s) => s.qualityConversation === true).length,
    offers,
    followUpsScheduled: done.filter((s) => !!s.nextActionTaskId).length,
    notInterested: done.filter((s) => s.outcomes.includes('NOT_INTERESTED')).length,
    doNotCall: done.filter((s) => s.outcomes.includes('DO_NOT_CONTACT')).length,
    contactRate: calls > 0 ? contacts / calls : null,
    offerRateFromContacts: contacts > 0 ? offers / contacts : null,
  };
}

/** "30.8%", or "—" when the rate has no denominator. */
export function formatRate(rate: number | null): string {
  return rate === null ? '—' : `${(Math.round(rate * 1000) / 10).toFixed(1)}%`;
}
