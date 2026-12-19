/**
 * The disposition queue: who to contact about which deal, and why (D-084).
 *
 * Matching and per-pair statuses already existed; what was missing was the question an
 * operator actually asks in the afternoon — "which of these is waiting on me?" Answering it
 * meant opening properties one at a time and remembering what had been sent to whom.
 *
 * Deal-centric on purpose: rows group by property, because disposition work is done per deal
 * and one property's buyers are alternatives to each other, not separate tasks. It is a
 * projection over existing records — no new stored state, nothing here decides anything, and
 * a signal disappearing is always the result of a record changing rather than of being
 * dismissed.
 *
 * Every rule is a fact plus a threshold. None of them acts: they say what is true and let the
 * operator decide, because "this buyer has not replied in six days" is information and
 * "therefore drop them" is a judgement about a relationship the app cannot see.
 */

import type {
  Buyer, BuyerPropertyRelationship, ProofOfFunds, Property,
} from './types';

/** Owner-set 2026-09-08. A sent package with no reply surfaces at 3 days, escalates at 7. */
export const CHASE_SURFACE_DAYS = 3;
export const CHASE_URGENT_DAYS = 7;
export const CHASE_COLD_DAYS = 14;

/** Proof of funds within this many days of expiry counts as a problem, not a warning. */
export const POF_EXPIRING_DAYS = 14;

/**
 * A figure has to move by more than this to call a sent package stale. Comps shift by a few
 * hundred dollars all the time; that is not a buyer holding a wrong number.
 */
export const STALE_PACKAGE_TOLERANCE_CENTS = 500_00;

export type DispositionUrgency = 'URGENT' | 'DUE' | 'WATCH';

export type DispositionSignalKind =
  | 'NO_RESPONSE' | 'STALE_PACKAGE' | 'FUNDS_NOT_EVIDENCED' | 'NO_BUYER_UNDER_CONTRACT';

export interface DispositionSignal {
  kind: DispositionSignalKind;
  urgency: DispositionUrgency;
  /** The buyer this concerns, when it concerns one. Null for property-level signals. */
  buyerId: string | null;
  buyerName: string;
  /** What is true. Never what to conclude. */
  reason: string;
  /** The action this suggests, phrased as the operator's choice. */
  suggestion: string;
}

export interface DispositionRow {
  propertyId: string;
  address: string;
  stage: Property['stage'];
  signals: DispositionSignal[];
  /** The most pressing urgency among this row's signals, for sorting and display. */
  urgency: DispositionUrgency;
}

const URGENCY_RANK: Record<DispositionUrgency, number> = { URGENT: 0, DUE: 1, WATCH: 2 };

/** Whole days between an ISO timestamp and `asOf`. Null when the stamp is absent/unparseable. */
export function daysSince(iso: string, asOf: Date): number | null {
  if (!iso) return null;
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return null;
  return Math.floor((asOf.getTime() - then.getTime()) / 86_400_000);
}

/** Statuses that mean this buyer is the one taking the deal. */
const COMMITTED: ReadonlySet<string> = new Set(['COMMITTED', 'BUYER_SELECTED']);

/** A pair that is over, either way. Nothing is chased and nothing is flagged. */
const SETTLED: ReadonlySet<string> = new Set(['PASSED', 'CLOSED']);

function pofProblem(pof: ProofOfFunds, asOf: Date): string | null {
  if (pof.status === 'VERIFIED') {
    if (!pof.expiresAt) return null;
    const days = -(daysSince(pof.expiresAt, asOf) ?? 0);
    if (days < 0) return `proof of funds expired ${Math.abs(days)} days ago`;
    if (days <= POF_EXPIRING_DAYS) return `proof of funds expires in ${days} days`;
    return null;
  }
  if (pof.status === 'EXPIRED') return 'proof of funds has expired';
  if (pof.status === 'REJECTED') return 'proof of funds was rejected';
  if (pof.status === 'RECEIVED') return 'proof of funds received but not verified';
  if (pof.status === 'REQUESTED') return 'proof of funds requested but not received';
  return 'no proof of funds on file';
}

/**
 * What a buyer was actually sent, for the staleness check. Only the figures that change the
 * shape of a deal — a buyer does not care that a note was reworded.
 */
export interface SentFigures {
  arvCents: number | null;
  repairEstimateCents: number | null;
  askingCents: number | null;
}

export interface DispositionInput {
  properties: Property[];
  relationships: BuyerPropertyRelationship[];
  buyers: Buyer[];
  /** Figures as sent, keyed by relationship id. Absent when no package was recorded. */
  sentByRelationship: Map<string, SentFigures>;
  /** Current figures per property, so a package can be compared with what is true now. */
  currentByProperty: Map<string, SentFigures>;
  asOf: Date;
}

function movedBeyondTolerance(sent: number | null, now: number | null): boolean {
  if (sent === null || now === null) return false;
  return Math.abs(sent - now) > STALE_PACKAGE_TOLERANCE_CENTS;
}

export function buildDispositionQueue(input: DispositionInput): DispositionRow[] {
  const { properties, relationships, buyers, asOf } = input;
  const buyerById = new Map(buyers.map((b) => [b.id, b]));
  const propertyById = new Map(properties.map((p) => [p.id, p]));
  const rows = new Map<string, DispositionRow>();

  const rowFor = (property: Property): DispositionRow => {
    const existing = rows.get(property.id);
    if (existing) return existing;
    const created: DispositionRow = {
      propertyId: property.id,
      address: property.address1 || '(no address)',
      stage: property.stage,
      signals: [],
      urgency: 'WATCH',
    };
    rows.set(property.id, created);
    return created;
  };

  for (const rel of relationships) {
    if (SETTLED.has(rel.status)) continue;
    const property = propertyById.get(rel.propertyId);
    if (!property || property.archived) continue;
    const buyer = buyerById.get(rel.buyerId);
    if (!buyer || buyer.status === 'DO_NOT_CONTACT') continue;
    const buyerName = buyer.displayName;

    // --- silence -----------------------------------------------------------------
    const sentDays = daysSince(rel.sentAt, asOf);
    if (rel.status === 'SENT' && sentDays !== null && sentDays >= CHASE_SURFACE_DAYS) {
      const cold = sentDays >= CHASE_COLD_DAYS;
      rowFor(property).signals.push({
        kind: 'NO_RESPONSE',
        urgency: sentDays >= CHASE_URGENT_DAYS ? 'URGENT' : 'DUE',
        buyerId: buyer.id,
        buyerName,
        reason: `sent ${sentDays} days ago, no response`,
        suggestion: cold
          ? 'Chase, or record a pass so the deal stops waiting on them'
          : 'Follow up',
      });
    }

    // --- stale package -----------------------------------------------------------
    const sent = input.sentByRelationship.get(rel.id);
    const now = input.currentByProperty.get(rel.propertyId);
    // Applies whatever the buyer has said. A buyer who is already interested holding a
    // number that has since moved matters more than a silent one, not less.
    if (sent && now) {
      const movedArv = movedBeyondTolerance(sent.arvCents, now.arvCents);
      const movedRepairs = movedBeyondTolerance(sent.repairEstimateCents, now.repairEstimateCents);
      if (movedArv || movedRepairs) {
        const parts: string[] = [];
        if (movedArv) parts.push('ARV');
        if (movedRepairs) parts.push('repairs');
        rowFor(property).signals.push({
          kind: 'STALE_PACKAGE',
          urgency: 'DUE',
          buyerId: buyer.id,
          buyerName,
          // Reads correctly for one figure or two: "the ARV they were sent has since
          // changed", "the ARV and repairs they were sent have since changed".
          reason: `the ${parts.join(' and ')} they were sent `
            + `${parts.length > 1 ? 'have' : 'has'} since changed`,
          suggestion: 'Re-send the package, or tell them the number moved',
        });
      }
    }

    // --- funds -------------------------------------------------------------------
    if (COMMITTED.has(rel.status)) {
      const problem = pofProblem(buyer.proofOfFunds, asOf);
      if (problem) {
        rowFor(property).signals.push({
          kind: 'FUNDS_NOT_EVIDENCED',
          urgency: 'URGENT',
          buyerId: buyer.id,
          buyerName,
          reason: problem,
          suggestion: 'Get current proof of funds before relying on this buyer',
        });
      }
    }
  }

  // --- under contract with nobody lined up ---------------------------------------
  for (const property of properties) {
    if (property.archived) continue;
    if (property.stage !== 'UNDER_CONTRACT' && property.stage !== 'DISPOSITION') continue;
    const pairs = relationships.filter((r) => r.propertyId === property.id);
    const engaged = pairs.some((r) => r.status !== 'NOT_SENT' && !SETTLED.has(r.status));
    if (!engaged) {
      rowFor(property).signals.push({
        kind: 'NO_BUYER_UNDER_CONTRACT',
        urgency: 'URGENT',
        buyerId: null,
        buyerName: '',
        reason: pairs.length === 0
          ? 'under contract with no buyer matched yet'
          : 'under contract with no buyer past “sent”',
        suggestion: 'Match and send to buyers',
      });
    }
  }

  const out = [...rows.values()].filter((r) => r.signals.length > 0);
  for (const row of out) {
    row.signals.sort((a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]);
    row.urgency = row.signals[0]!.urgency;
  }
  return out.sort((a, b) =>
    URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]
    || b.signals.length - a.signals.length
    || a.address.localeCompare(b.address));
}
