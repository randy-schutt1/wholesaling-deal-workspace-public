/**
 * How an offer is structured, in words (D-107).
 *
 * Its own module rather than another block in `propertyList`, because this vocabulary belongs
 * to the offer and is read by the offer form, the offer history and the property timeline —
 * none of which are the property list.
 *
 * Two of these are priced. `ASSIGNMENT` and `DOUBLE_CLOSE` correspond to the deal's
 * `exitStrategy` and therefore to a cost stack the MAO carries (D-103). The rest are recorded
 * because they happen, and are deliberately NOT costed: a seller-financed purchase turns on a
 * rate, a term and a balloon this workspace does not model, and a formula that pretended
 * otherwise would be worse than one that says nothing.
 */

import type { DealStructureKind, OfferChannel, OfferKind } from './types';

export const DEAL_STRUCTURES: DealStructureKind[] = [
  'ASSIGNMENT', 'DOUBLE_CLOSE', 'CASH_PURCHASE', 'SELLER_FINANCE', 'SUBJECT_TO',
  'NOVATION', 'OTHER',
];

export const DEAL_STRUCTURE_LABELS: Record<DealStructureKind, string> = {
  ASSIGNMENT: 'Assignment',
  DOUBLE_CLOSE: 'Double close',
  CASH_PURCHASE: 'Cash purchase',
  SELLER_FINANCE: 'Seller financing',
  SUBJECT_TO: 'Subject-to',
  NOVATION: 'Novation',
  OTHER: 'Other',
};

/** The structures whose economics the MAO actually models. The rest are recorded, not priced. */
export const COSTED_STRUCTURES: ReadonlySet<DealStructureKind> = new Set<DealStructureKind>([
  'ASSIGNMENT', 'DOUBLE_CLOSE',
]);

/** True when the workspace records this structure but does not price it — the UI says so. */
export function isUncostedStructure(kind: DealStructureKind): boolean {
  return !COSTED_STRUCTURES.has(kind);
}

/** What each offer event is, in words. `PREEMPTIVE_REJECTION` reads badly as an enum key. */
export const OFFER_KIND_LABELS: Record<OfferKind, string> = {
  OFFER: 'Offer',
  COUNTER: 'Counter',
  ACCEPTANCE_VERBAL: 'Verbal acceptance',
  REJECTION: 'Rejection',
  WITHDRAWAL: 'Withdrawal',
  PREEMPTIVE_REJECTION: 'Refused a hearing',
};

export const OFFER_CHANNEL_LABELS: Record<OfferChannel, string> = {
  VERBAL: 'Verbal', EMAIL: 'Email', LOI: 'LOI', FORMAL_WRITTEN: 'Formal written',
};
