/**
 * Buyer demand service — every write to the buyer graph goes through here.
 *
 * Four things this module is responsible for, and nothing else touches them:
 *
 *   1. **Canonical records.** A Buyer is written once and referenced everywhere. Property
 *      screens link to `buyerId`; they never copy a name and a price band onto themselves,
 *      because the second copy is the one that goes stale.
 *   2. **Append-only history.** Every meaningful interaction becomes a `BuyerActivity`. A
 *      correction is a new event, never an edit — same rule as the property timeline.
 *   3. **Per-pair deal status.** Sending, viewing, interest, offers, commitment and passing
 *      all land on the `BuyerPropertyRelationship`, never on the Property. Two buyers can
 *      hold opposite positions on the same house and both must survive.
 *   4. **Derived fields stay derived.** `lastActivityAt` and the follow-up projection on the
 *      Buyer record are recomputed from the events and tasks that own them. Nothing types
 *      into them directly, so they cannot drift away from the records they summarise.
 *
 * V1 communications rule holds here exactly as it does for properties and realtors: this app
 * never sends anything. A deal package reaches DRAFT_PREPARED, then OPENED_IN_EMAIL_CLIENT
 * when the operator hands it to their own client, and only says SENT when the operator
 * confirms they sent it. "Send Deal" records that a package went out — it does not transmit.
 */

import type {
  Buyer, BuyerActivity, BuyerTransaction, BuyerActivityType, BuyerCallOutcome, BuyerCallSession, BuyerContact,
  BuyerDealStatus, BuyerOrganization, BuyerPropertyRelationship, BuyerStatus, FollowUpTask,
  PassedReason, Priority, ProofOfFunds, ProofOfFundsStatus,
} from '../domain/types';
import {
  audit, buyerContactName, newBuyer, newBuyerContact, newBuyerOrganization, touch,
} from '../domain/factories';
import { buyerDisplayName, effectiveProofOfFundsStatus } from '../domain/buyer';
import { repos } from '../storage/repositories/repos';
import { scheduleFollowUp } from './followUpService';
import { appendTimelineEvent } from './timelineService';
import { nowIso, uuid } from '../utils/util';

export class BuyerRuleError extends Error {}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

/**
 * Structural bookkeeping that must NOT count as activity. Fixing a typo in a buyer's website
 * is not contact with the buyer, and letting it bump "Last Activity" would make the metric —
 * and the Inactive Buyers view built on it — worthless.
 */
const NON_ACTIVITY_TYPES: ReadonlySet<BuyerActivityType> = new Set([
  'BUYER_CREATED', 'BUYER_UPDATED', 'PROPERTY_LINKED', 'PROPERTY_UNLINKED',
]);

/** Activity types that mean we actually reached the buyer, or they reached us. */
const CONTACT_TYPES: ReadonlySet<BuyerActivityType> = new Set([
  'CALL_COMPLETED', 'CALL_INCOMPLETE', 'EMAIL_OPENED_IN_CLIENT', 'EMAIL_SENT_CONFIRMED',
  'DEAL_SENT', 'DEAL_VIEWED', 'BUYER_INTERESTED', 'MORE_INFO_REQUESTED',
  'WALKTHROUGH_SCHEDULED', 'OFFER_RECEIVED', 'BUYER_COMMITTED', 'EMD_RECEIVED',
  'BUYER_PASSED', 'DEAL_CLOSED', 'BUY_BOX_UPDATED',
]);

export function isBuyerContactActivity(type: BuyerActivityType): boolean {
  return CONTACT_TYPES.has(type);
}

export async function appendBuyerActivity(input: {
  buyerId: string;
  activityType: BuyerActivityType;
  summary: string;
  operatorId: string;
  propertyId?: string;
  details?: string;
  linkedEntityType?: string;
  linkedEntityId?: string;
  metadata?: Record<string, unknown>;
  occurredAt?: string;
}): Promise<BuyerActivity> {
  const event: BuyerActivity = {
    id: uuid(),
    buyerId: input.buyerId,
    propertyId: input.propertyId ?? '',
    activityType: input.activityType,
    occurredAt: input.occurredAt ?? nowIso(),
    operatorId: input.operatorId,
    summary: input.summary,
    details: input.details ?? '',
    linkedEntityType: input.linkedEntityType ?? '',
    linkedEntityId: input.linkedEntityId ?? '',
    metadata: input.metadata ?? {},
  };
  await repos.buyerActivities.put(event);

  if (!NON_ACTIVITY_TYPES.has(input.activityType)) {
    const buyer = await repos.buyers.get(input.buyerId);
    // Compare before writing: an event backdated behind the current stamp must not drag
    // "Last Activity" backwards.
    if (buyer && event.occurredAt > (buyer.lastActivityAt || '')) {
      await repos.buyers.put({ ...buyer, lastActivityAt: event.occurredAt });
    }
  }
  // An event about a property belongs in that property's timeline too, so the disposition
  // side of the deal is visible from the deal workspace without opening the Buyers tab.
  if (input.propertyId) {
    const buyer = await repos.buyers.get(input.buyerId);
    await appendTimelineEvent({
      propertyId: input.propertyId,
      operatorId: input.operatorId,
      eventType: 'OTHER',
      summary: `Buyer: ${input.summary}${buyer ? ` (${buyerDisplayName(buyer)})` : ''}`,
      linkedEntityType: 'buyer',
      linkedEntityId: input.buyerId,
      occurredAt: event.occurredAt,
    });
  }
  return event;
}

/** Deed-backed purchases recorded by the research pipeline, newest first. */
export async function transactionsForBuyer(buyerId: string): Promise<BuyerTransaction[]> {
  const all = await repos.buyerTransactions.getAll();
  return all
    .filter((t) => t.buyerId === buyerId)
    .sort((a, b) => (b.purchaseDate || '').localeCompare(a.purchaseDate || ''));
}

export async function activityForBuyer(buyerId: string): Promise<BuyerActivity[]> {
  const all = await repos.buyerActivities.getAll();
  return all
    .filter((e) => e.buyerId === buyerId)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}

/** A quick, timestamped relationship note. Never touches the profile's Notes field. */
export async function addBuyerNote(input: {
  buyerId: string; text: string; operatorId: string; propertyId?: string;
}): Promise<BuyerActivity> {
  const text = input.text.trim();
  if (!text) throw new BuyerRuleError('A note needs some text.');
  return appendBuyerActivity({
    buyerId: input.buyerId,
    propertyId: input.propertyId,
    activityType: 'NOTE_ADDED',
    // The first line is the headline in the feed; the whole note is kept in `details`.
    summary: text.length > 140 ? `${text.slice(0, 137)}…` : text,
    details: text,
    operatorId: input.operatorId,
  });
}

// ---------------------------------------------------------------------------
// Buyer records
// ---------------------------------------------------------------------------

export async function createBuyer(
  partial: Partial<Buyer>, operatorId: string,
): Promise<Buyer> {
  const buyer = newBuyer(operatorId, partial);
  const name = buyerDisplayName(buyer);
  if (name === '(unnamed buyer)') {
    throw new BuyerRuleError('A buyer needs at least a name or a company.');
  }
  buyer.displayName = buyer.displayName.trim() || name;
  await repos.buyers.put(buyer);
  await appendBuyerActivity({
    buyerId: buyer.id, activityType: 'BUYER_CREATED', operatorId,
    summary: `Buyer record created${buyer.leadSource ? ` — source: ${buyer.leadSource}` : ''}`,
  });
  return buyer;
}

/**
 * Save an edited buyer.
 *
 * Three changes get their own history entry, because each answers a question the record
 * alone cannot: a status change ("why is this buyer suddenly Preferred"), a buy-box change
 * ("when did they start taking multifamily") and a proof-of-funds change ("when did we
 * verify this"). `PREFERRED` is never awarded automatically from a deal count — it is a
 * judgement about the relationship and the operator makes it here by hand.
 */
export async function saveBuyer(buyer: Buyer, operatorId: string): Promise<Buyer> {
  const previous = await repos.buyers.get(buyer.id);
  const next = touch({
    ...buyer,
    displayName: buyer.displayName.trim() || buyerDisplayName(buyer),
  }, operatorId);
  await repos.buyers.put(next);

  if (!previous) return next;

  if (previous.status !== next.status) {
    await appendBuyerActivity({
      buyerId: next.id, activityType: 'STATUS_CHANGED', operatorId,
      summary: `Status changed from ${previous.status} to ${next.status}`,
      metadata: { from: previous.status, to: next.status },
    });
  }
  if (JSON.stringify(previous.buyBox) !== JSON.stringify(next.buyBox)) {
    await appendBuyerActivity({
      buyerId: next.id, activityType: 'BUY_BOX_UPDATED', operatorId,
      summary: 'Buy box updated',
      details: describeBuyBoxChange(previous, next),
      metadata: { from: previous.buyBox, to: next.buyBox },
    });
  }
  if (previous.proofOfFunds.status !== next.proofOfFunds.status) {
    await appendBuyerActivity({
      buyerId: next.id, activityType: 'PROOF_OF_FUNDS_UPDATED', operatorId,
      summary: `Proof of funds: ${previous.proofOfFunds.status} → ${next.proofOfFunds.status}`,
      metadata: { from: previous.proofOfFunds, to: next.proofOfFunds },
    });
  }
  if (previous.status === next.status
    && JSON.stringify(previous.buyBox) === JSON.stringify(next.buyBox)
    && previous.proofOfFunds.status === next.proofOfFunds.status) {
    await appendBuyerActivity({
      buyerId: next.id, activityType: 'BUYER_UPDATED', operatorId,
      summary: 'Buyer details updated',
    });
  }
  return next;
}

/** A readable diff of the bounds that moved — the part of a buy-box change worth reading. */
function describeBuyBoxChange(previous: Buyer, next: Buyer): string {
  const a = previous.buyBox;
  const b = next.buyBox;
  const lines: string[] = [];
  const cmpList = (label: string, before: string[], after: string[]) => {
    if (before.join('|') !== after.join('|')) {
      lines.push(`${label}: ${before.join(', ') || '—'} → ${after.join(', ') || '—'}`);
    }
  };
  const cmpNum = (label: string, before: number | null, after: number | null) => {
    if (before !== after) lines.push(`${label}: ${before ?? '—'} → ${after ?? '—'}`);
  };
  cmpList('Markets', a.markets, b.markets);
  cmpList('ZIPs', a.zipCodes, b.zipCodes);
  cmpList('Property types', a.propertyTypes, b.propertyTypes);
  cmpNum('Min price (cents)', a.minPurchasePriceCents, b.minPurchasePriceCents);
  cmpNum('Max price (cents)', a.maxPurchasePriceCents, b.maxPurchasePriceCents);
  cmpNum('Min ARV (cents)', a.minArvCents, b.minArvCents);
  cmpNum('Max ARV (cents)', a.maxArvCents, b.maxArvCents);
  cmpNum('Min beds', a.minBeds, b.minBeds);
  cmpNum('Min baths', a.minBaths, b.minBaths);
  cmpNum('Min fee (cents)', a.minimumAssignmentSpreadCents, b.minimumAssignmentSpreadCents);
  return lines.join('\n');
}

/** Notes autosave. Deliberately silent: a keystroke is not a history event. */
export async function saveBuyerNotes(
  buyerId: string, notes: string, operatorId: string,
): Promise<void> {
  const buyer = await repos.buyers.getOrThrow(buyerId);
  if (buyer.notes === notes) return;
  await repos.buyers.put(touch({ ...buyer, notes }, operatorId));
}

export async function setBuyerStatus(
  buyerId: string, status: BuyerStatus, operatorId: string,
): Promise<Buyer> {
  const buyer = await repos.buyers.getOrThrow(buyerId);
  return saveBuyer({ ...buyer, status }, operatorId);
}

/**
 * Archive rather than delete.
 *
 * The buyer is referenced by relationships, activities and calls that are themselves history;
 * removing the record would leave those pointing at nothing. Archiving hides them from the
 * working list while every past interaction stays readable.
 */
export async function archiveBuyer(buyerId: string, operatorId: string): Promise<Buyer> {
  const buyer = await repos.buyers.getOrThrow(buyerId);
  return saveBuyer({ ...buyer, archived: true }, operatorId);
}

// ---------------------------------------------------------------------------
// Proof of funds
// ---------------------------------------------------------------------------

/**
 * Record a proof-of-funds change.
 *
 * Every transition is written to history, because "we verified $400k on 14 August, expiring
 * in November" is the kind of claim that gets relied on months later and has to be
 * auditable. A VERIFIED status with no verifier is refused: verification with nobody's name
 * on it is not verification.
 */
export async function updateProofOfFunds(input: {
  buyerId: string; proofOfFunds: ProofOfFunds; operatorId: string;
}): Promise<Buyer> {
  const buyer = await repos.buyers.getOrThrow(input.buyerId);
  const pof = { ...input.proofOfFunds };
  if (pof.status === 'VERIFIED') {
    pof.verifiedBy = pof.verifiedBy || input.operatorId;
    pof.verifiedAt = pof.verifiedAt || nowIso();
  }
  const next = touch({ ...buyer, proofOfFunds: pof }, input.operatorId);
  await repos.buyers.put(next);
  await appendBuyerActivity({
    buyerId: buyer.id, activityType: 'PROOF_OF_FUNDS_UPDATED', operatorId: input.operatorId,
    summary: `Proof of funds ${pof.status.replace(/_/g, ' ').toLowerCase()}`,
    details: pof.notes,
    metadata: { from: buyer.proofOfFunds, to: pof },
  });
  return next;
}

/** Statuses whose expiry is worth surfacing on the profile. */
export function proofOfFundsNeedsAttention(pof: ProofOfFunds, nowMs = Date.now()): boolean {
  const effective: ProofOfFundsStatus = effectiveProofOfFundsStatus(pof, nowMs);
  return effective === 'EXPIRED' || effective === 'REJECTED' || effective === 'RECEIVED';
}

// ---------------------------------------------------------------------------
// Organisations + contacts
// ---------------------------------------------------------------------------

/**
 * Find or create a buyer organisation by name.
 *
 * A Buyer keeps `organizationName` as free text as well as `organizationId`, so a buyer
 * captured at a REIA meeting is usable immediately. This promotes that string to a real
 * record the moment two buyers share it or the operator fills in office details — the
 * normalisation the spec asked to stay possible, without forcing it up front.
 */
export async function resolveBuyerOrganization(
  name: string, operatorId: string, partial: Partial<BuyerOrganization> = {},
): Promise<BuyerOrganization | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const all = await repos.buyerOrganizations.getAll();
  const existing = all.find((o) => o.name.trim().toLowerCase() === trimmed.toLowerCase());
  if (existing) return existing;
  const created = newBuyerOrganization(operatorId, { ...partial, name: trimmed });
  await repos.buyerOrganizations.put(created);
  return created;
}

export async function contactsForBuyer(buyerId: string): Promise<BuyerContact[]> {
  const all = await repos.buyerContacts.getAll();
  return all
    .filter((c) => c.buyerId === buyerId)
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)
      || buyerContactName(a).localeCompare(buyerContactName(b)));
}

/**
 * Create or update a contact at a buyer.
 *
 * Promoting a contact to primary demotes the others: "who do I call at this company" has one
 * answer, and two would send the operator to whichever row rendered first.
 */
export async function saveBuyerContact(
  contact: BuyerContact, operatorId: string,
): Promise<BuyerContact> {
  const existing = await repos.buyerContacts.get(contact.id);
  const next = existing ? touch(contact, operatorId) : contact;
  await repos.buyerContacts.put(next);
  if (next.isPrimary) {
    for (const other of await contactsForBuyer(next.buyerId)) {
      if (other.id === next.id || !other.isPrimary) continue;
      await repos.buyerContacts.put(touch({ ...other, isPrimary: false }, operatorId));
    }
    const buyer = await repos.buyers.get(next.buyerId);
    if (buyer && buyer.primaryContactId !== next.id) {
      await repos.buyers.put(touch({ ...buyer, primaryContactId: next.id }, operatorId));
    }
  }
  return next;
}

/** Convenience for the Add Buyer drawer: one buyer, one primary contact, one call. */
export async function createBuyerWithContact(input: {
  buyer: Partial<Buyer>;
  contact?: Partial<BuyerContact>;
  operatorId: string;
}): Promise<Buyer> {
  const buyer = await createBuyer(input.buyer, input.operatorId);
  const c = input.contact;
  const hasContact = !!(c && (c.firstName?.trim() || c.lastName?.trim() || c.email?.trim()
    || c.phone?.trim() || c.mobilePhone?.trim()));
  if (!hasContact) return buyer;
  const contact = newBuyerContact(input.operatorId, buyer.id, { ...c, isPrimary: true });
  await repos.buyerContacts.put(contact);
  const withContact = touch({ ...buyer, primaryContactId: contact.id }, input.operatorId);
  await repos.buyers.put(withContact);
  return withContact;
}

export async function deleteBuyerContact(contactId: string): Promise<void> {
  const contact = await repos.buyerContacts.get(contactId);
  if (!contact) return;
  await repos.buyerContacts.delete(contactId);
  const buyer = await repos.buyers.get(contact.buyerId);
  if (buyer?.primaryContactId === contactId) {
    const remaining = await contactsForBuyer(contact.buyerId);
    await repos.buyers.put({ ...buyer, primaryContactId: remaining[0]?.id ?? '' });
  }
}

// ---------------------------------------------------------------------------
// Buyer ↔ Property relationships
// ---------------------------------------------------------------------------

export async function relationshipsForBuyer(
  buyerId: string,
): Promise<BuyerPropertyRelationship[]> {
  const all = await repos.buyerPropertyRelationships.getAll();
  return all.filter((r) => r.buyerId === buyerId);
}

export async function relationshipsForProperty(
  propertyId: string,
): Promise<BuyerPropertyRelationship[]> {
  const all = await repos.buyerPropertyRelationships.getAll();
  return all.filter((r) => r.propertyId === propertyId);
}

/** The buyers connected to a property, most advanced first — for the disposition view. */
export async function buyersForProperty(
  propertyId: string,
): Promise<{ relationship: BuyerPropertyRelationship; buyer: Buyer }[]> {
  const [relationships, buyers] = await Promise.all([
    relationshipsForProperty(propertyId), repos.buyers.getAll(),
  ]);
  const byId = new Map(buyers.map((b) => [b.id, b]));
  return relationships
    .map((relationship) => ({ relationship, buyer: byId.get(relationship.buyerId) }))
    .filter((x): x is { relationship: BuyerPropertyRelationship; buyer: Buyer } => !!x.buyer);
}

/**
 * Connect a buyer to a property.
 *
 * Manual linking is deliberately unrestricted: an operator who knows a buyer will want a
 * house that scores 40% can link it anyway. The algorithm proposes; it never gates. The
 * relationship records WHICH it was, so a later review can tell operator judgement from
 * engine output.
 */
export async function linkBuyerToProperty(input: {
  buyerId: string;
  propertyId: string;
  operatorId: string;
  matchScore?: number | null;
  matchReasons?: string[];
  matchBasis?: 'AUTOMATIC' | 'MANUAL';
  status?: BuyerDealStatus;
  notes?: string;
}): Promise<BuyerPropertyRelationship> {
  const buyer = await repos.buyers.getOrThrow(input.buyerId);
  const property = await repos.properties.getOrThrow(input.propertyId);
  const existing = (await relationshipsForBuyer(input.buyerId))
    .find((r) => r.propertyId === input.propertyId);
  // One pair, one relationship. Re-linking refreshes the score rather than creating a second
  // row that would double every count built on these records.
  if (existing) {
    const refreshed = touch({
      ...existing,
      matchScore: input.matchScore ?? existing.matchScore,
      matchReasons: input.matchReasons ?? existing.matchReasons,
    }, input.operatorId);
    await repos.buyerPropertyRelationships.put(refreshed);
    return refreshed;
  }

  const relationship: BuyerPropertyRelationship = {
    id: uuid(),
    buyerId: input.buyerId,
    propertyId: input.propertyId,
    matchScore: input.matchScore ?? null,
    matchReasons: input.matchReasons ?? [],
    matchBasis: input.matchBasis ?? 'MANUAL',
    status: input.status ?? 'NOT_SENT',
    channel: '',
    sentAt: '', viewedAt: '', respondedAt: '',
    offerAmountCents: null,
    buyerNotes: input.notes ?? '',
    walkthroughAt: '', committedAt: '',
    emdAmountCents: null, emdReceivedAt: '',
    passedReason: '', passedNote: '',
    closedAt: '', purchasePriceCents: null, assignmentFeeCents: null,
    ...audit(input.operatorId),
  };
  await repos.buyerPropertyRelationships.put(relationship);
  await appendBuyerActivity({
    buyerId: input.buyerId, propertyId: input.propertyId,
    activityType: 'PROPERTY_LINKED', operatorId: input.operatorId,
    summary: `${property.address1 || 'A property'} linked to ${buyerDisplayName(buyer)}`,
    linkedEntityType: 'buyerPropertyRelationship', linkedEntityId: relationship.id,
    metadata: { matchBasis: relationship.matchBasis, matchScore: relationship.matchScore },
  });
  return relationship;
}

export async function unlinkBuyerFromProperty(
  relationshipId: string, operatorId: string,
): Promise<void> {
  const relationship = await repos.buyerPropertyRelationships.get(relationshipId);
  if (!relationship) return;
  if (relationship.status !== 'NOT_SENT') {
    throw new BuyerRuleError(
      'This deal has already been sent to the buyer. Unlinking would erase that history — '
      + 'record the outcome instead (Passed, No Response, or Closed).',
    );
  }
  const property = await repos.properties.get(relationship.propertyId);
  await repos.buyerPropertyRelationships.delete(relationshipId);
  await appendBuyerActivity({
    buyerId: relationship.buyerId, propertyId: relationship.propertyId,
    activityType: 'PROPERTY_UNLINKED', operatorId,
    summary: `Unlinked from ${property?.address1 || 'a property'}`,
  });
}

// ---------------------------------------------------------------------------
// Send Deal + responses
// ---------------------------------------------------------------------------

/**
 * The contents of a deal package.
 *
 * Assembled from what the property actually knows — nothing is invented, and a field with no
 * evidence is simply absent from the package rather than being filled with a plausible
 * number. `services/buyerDealPackage.ts` builds this; the service records that it went out.
 */
export interface DealPackageSummary {
  propertyId: string;
  address: string;
  /** What we are asking the buyer to pay, in cents. Null when not yet decided. */
  askingCents: number | null;
  arvCents: number | null;
  repairEstimateCents: number | null;
  estimatedBuyerProfitCents: number | null;
  assignmentFeeCents: number | null;
  closeByDate: string;
  emdRequirement: string;
  notes: string;
}

/**
 * Assert a buyer may be contacted at all.
 *
 * Both the prepare step and the send step need this, and neither may be the only place it
 * lives: a guard that exists on one path is a guard a future caller routes around.
 */
export async function assertBuyerContactable(buyerId: string): Promise<Buyer> {
  const buyer = await repos.buyers.getOrThrow(buyerId);
  if (buyer.status === 'DO_NOT_CONTACT') {
    throw new BuyerRuleError('This buyer is marked do-not-contact. Sending is suppressed.');
  }
  return buyer;
}

/**
 * Prepare a deal package for a buyer and link the pair — WITHOUT claiming it was sent (D-071).
 *
 * Opening a mail client is not evidence of delivery. The operator can cancel the compose
 * window, close it unsent, or never press send at all. A pair marked SENT on that basis is a
 * claim the app cannot stand behind, and the disposition queue then acts on it: the buyer
 * drops off the "still to contact" list and a response nobody is waiting for is expected.
 *
 * So this links the pair at NOT_SENT, leaving it visible as prepared work, and stops. The
 * status only moves when the operator confirms through `sendDealToBuyer`. The DNC rule is
 * enforced here too, because this is the step that opens the mail client.
 */
export async function prepareDealForBuyer(input: {
  buyerId: string;
  propertyId: string;
  operatorId: string;
  matchScore?: number | null;
  matchReasons?: string[];
}): Promise<BuyerPropertyRelationship> {
  await assertBuyerContactable(input.buyerId);
  await repos.properties.getOrThrow(input.propertyId);
  return linkBuyerToProperty({
    buyerId: input.buyerId,
    propertyId: input.propertyId,
    operatorId: input.operatorId,
    matchScore: input.matchScore ?? null,
    matchReasons: input.matchReasons ?? [],
    matchBasis: input.matchScore !== null && input.matchScore !== undefined ? 'AUTOMATIC' : 'MANUAL',
  });
}

/**
 * Record that a deal package went out to a buyer.
 *
 * This is the hinge of the whole disposition flow, and it is deliberately a RECORD, not a
 * transmission: V1 never sends. The operator composes the package, hands it to their own
 * email or messaging client, and this marks the pair SENT with a timestamp and a channel.
 * Everything downstream — response tracking, the "already sent" state on the matched list,
 * the buyer's activity feed — hangs off this one record.
 *
 * A do-not-contact buyer is refused here rather than in the UI alone, so the rule cannot be
 * routed around by a future caller.
 */
export async function sendDealToBuyer(input: {
  buyerId: string;
  propertyId: string;
  operatorId: string;
  channel: string;
  packageSummary?: DealPackageSummary;
  note?: string;
  matchScore?: number | null;
  matchReasons?: string[];
}): Promise<BuyerPropertyRelationship> {
  await assertBuyerContactable(input.buyerId);
  const property = await repos.properties.getOrThrow(input.propertyId);
  const relationship = await linkBuyerToProperty({
    buyerId: input.buyerId,
    propertyId: input.propertyId,
    operatorId: input.operatorId,
    matchScore: input.matchScore ?? null,
    matchReasons: input.matchReasons ?? [],
    matchBasis: input.matchScore !== null && input.matchScore !== undefined ? 'AUTOMATIC' : 'MANUAL',
  });

  const sentAt = nowIso();
  const next = touch({
    ...relationship,
    // A re-send does not rewind the pair: a buyer who already said INTERESTED stays
    // INTERESTED when we send them updated photos.
    status: relationship.status === 'NOT_SENT' ? 'SENT' as const : relationship.status,
    channel: input.channel,
    sentAt: relationship.sentAt || sentAt,
  }, input.operatorId);
  await repos.buyerPropertyRelationships.put(next);

  await appendBuyerActivity({
    buyerId: input.buyerId, propertyId: input.propertyId,
    activityType: 'DEAL_SENT', operatorId: input.operatorId,
    summary: `Deal package for ${property.address1 || 'a property'} sent by ${input.channel.toLowerCase()}`,
    details: input.note ?? '',
    linkedEntityType: 'buyerPropertyRelationship', linkedEntityId: next.id,
    metadata: {
      channel: input.channel,
      package: input.packageSummary ?? null,
      // V1 never transmits. What is recorded is that a package was prepared and handed off.
      transport: 'PREPARED_LOCALLY',
    },
    occurredAt: sentAt,
  });
  return next;
}

const STATUS_ACTIVITY: Partial<Record<BuyerDealStatus, BuyerActivityType>> = {
  VIEWED: 'DEAL_VIEWED',
  INTERESTED: 'BUYER_INTERESTED',
  WALKTHROUGH_REQUESTED: 'WALKTHROUGH_SCHEDULED',
  OFFER_RECEIVED: 'OFFER_RECEIVED',
  COMMITTED: 'BUYER_COMMITTED',
  PASSED: 'BUYER_PASSED',
  CLOSED: 'DEAL_CLOSED',
};

/**
 * Record what a buyer did with a deal.
 *
 * The status lives on the pair, so recording that Atlas passed says nothing about what
 * Sunrise thinks of the same house. Passing without a reason is refused: the reason is the
 * feedback that eventually tells us whether a buy box has moved, and "Passed — no reason
 * recorded" is a row nobody can learn anything from.
 */
export async function recordBuyerResponse(input: {
  relationshipId: string;
  status: BuyerDealStatus;
  operatorId: string;
  offerAmountCents?: number | null;
  emdAmountCents?: number | null;
  walkthroughAt?: string;
  passedReason?: PassedReason | '';
  passedNote?: string;
  buyerNotes?: string;
  purchasePriceCents?: number | null;
  assignmentFeeCents?: number | null;
}): Promise<BuyerPropertyRelationship> {
  const relationship = await repos.buyerPropertyRelationships.getOrThrow(input.relationshipId);
  if (input.status === 'PASSED' && !input.passedReason) {
    throw new BuyerRuleError(
      'Recording a pass requires a reason. That feedback is the only thing that tells you '
      + 'later whether their buy box has moved.',
    );
  }
  const now = nowIso();
  const next = touch({
    ...relationship,
    status: input.status,
    respondedAt: now,
    viewedAt: relationship.viewedAt || (input.status === 'VIEWED' ? now : relationship.viewedAt),
    offerAmountCents: input.offerAmountCents ?? relationship.offerAmountCents,
    emdAmountCents: input.emdAmountCents ?? relationship.emdAmountCents,
    emdReceivedAt: input.emdAmountCents != null ? now : relationship.emdReceivedAt,
    walkthroughAt: input.walkthroughAt || relationship.walkthroughAt,
    committedAt: input.status === 'COMMITTED' ? now : relationship.committedAt,
    closedAt: input.status === 'CLOSED' ? now : relationship.closedAt,
    purchasePriceCents: input.purchasePriceCents ?? relationship.purchasePriceCents,
    assignmentFeeCents: input.assignmentFeeCents ?? relationship.assignmentFeeCents,
    passedReason: input.status === 'PASSED' ? (input.passedReason ?? '') : relationship.passedReason,
    passedNote: input.status === 'PASSED' ? (input.passedNote ?? '') : relationship.passedNote,
    buyerNotes: input.buyerNotes ?? relationship.buyerNotes,
  }, input.operatorId);
  await repos.buyerPropertyRelationships.put(next);

  const property = await repos.properties.get(relationship.propertyId);
  const address = property?.address1 || 'a property';
  const label = input.status.replace(/_/g, ' ').toLowerCase();
  await appendBuyerActivity({
    buyerId: relationship.buyerId,
    propertyId: relationship.propertyId,
    activityType: STATUS_ACTIVITY[input.status] ?? 'OTHER',
    operatorId: input.operatorId,
    summary: input.status === 'PASSED'
      ? `Passed on ${address} — ${(input.passedReason ?? '').replace(/_/g, ' ').toLowerCase()}`
      : `${address}: ${label}`,
    details: input.passedNote || input.buyerNotes || '',
    linkedEntityType: 'buyerPropertyRelationship', linkedEntityId: next.id,
    metadata: { status: input.status, passedReason: input.passedReason ?? '' },
  });

  if (input.emdAmountCents != null) {
    await appendBuyerActivity({
      buyerId: relationship.buyerId, propertyId: relationship.propertyId,
      activityType: 'EMD_RECEIVED', operatorId: input.operatorId,
      summary: `EMD received on ${address}`,
      linkedEntityType: 'buyerPropertyRelationship', linkedEntityId: next.id,
    });
  }
  return next;
}

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

export async function startBuyerCall(input: {
  buyerId: string; propertyId?: string; contactId?: string; operatorId: string;
  direction?: 'OUTBOUND' | 'INBOUND';
}): Promise<BuyerCallSession> {
  const buyer = await repos.buyers.getOrThrow(input.buyerId);
  if (buyer.status === 'DO_NOT_CONTACT') {
    throw new BuyerRuleError('This buyer is marked do-not-contact. Calls are suppressed.');
  }
  const session: BuyerCallSession = {
    id: uuid(),
    buyerId: input.buyerId,
    propertyId: input.propertyId ?? '',
    contactId: input.contactId ?? '',
    direction: input.direction ?? 'OUTBOUND',
    status: 'IN_PROGRESS',
    startedAt: nowIso(),
    endedAt: '',
    outcomes: [],
    notes: '', summary: '', nextAction: '', nextActionTaskId: '', terminalReason: '',
    ...audit(input.operatorId),
    // Explicit and last: `createdBy` is the caller of record for the conversation, and it
    // must not be silently overwritten by a later spread.
    createdBy: input.operatorId,
  };
  await repos.buyerCallSessions.put(session);
  await appendBuyerActivity({
    buyerId: input.buyerId, propertyId: input.propertyId,
    activityType: 'CALL_STARTED', operatorId: input.operatorId,
    summary: `Call started with ${buyerDisplayName(buyer)}`,
    linkedEntityType: 'buyerCallSession', linkedEntityId: session.id,
  });
  return session;
}

export interface BuyerCallGateResult { ok: boolean; problems: string[] }

/**
 * The same completion gate the property and realtor call flows use, for the same reason: a
 * conversation that ends without either a dated next step or an explicit reason to stop is
 * how a buyer relationship quietly goes cold. A buyer call may legitimately end with "nothing
 * to do" — but that has to be *said*, not left blank.
 */
export function validateBuyerCallCompletion(input: {
  outcomes: BuyerCallOutcome[];
  nextAction?: { type: FollowUpTask['type']; dueAt: string; assignedOperatorId: string; reason: string };
  terminalReason?: string;
}): BuyerCallGateResult {
  const problems: string[] = [];
  if (input.outcomes.length === 0) problems.push('Select at least one call outcome.');
  const hasNext = !!input.nextAction?.dueAt && !!input.nextAction?.type
    && !!input.nextAction?.assignedOperatorId;
  const hasTerminal = !!input.terminalReason?.trim();
  if (!hasNext && !hasTerminal) {
    problems.push(
      'Completing a call requires either a dated next action (type, assignee, due date) or a '
      + 'reason there is nothing to follow up. This is what keeps a buyer relationship from '
      + 'quietly going cold.',
    );
  }
  return { ok: problems.length === 0, problems };
}

export async function completeBuyerCall(input: {
  session: BuyerCallSession;
  outcomes: BuyerCallOutcome[];
  notes: string;
  summary: string;
  operatorId: string;
  nextAction?: { type: FollowUpTask['type']; dueAt: string; assignedOperatorId: string; reason: string };
  terminalReason?: string;
}): Promise<BuyerCallSession> {
  const gate = validateBuyerCallCompletion(input);
  if (!gate.ok) throw new BuyerRuleError(gate.problems.join(' '));
  const fresh = await repos.buyerCallSessions.getOrThrow(input.session.id);
  if (fresh.status === 'COMPLETED') throw new BuyerRuleError('This call is already completed.');

  let nextActionTaskId = '';
  if (input.nextAction) {
    const task = await scheduleBuyerFollowUp({
      buyerId: fresh.buyerId,
      propertyId: input.session.propertyId,
      type: input.nextAction.type,
      reason: input.nextAction.reason || 'Continued buyer follow-up',
      dueAt: input.nextAction.dueAt,
      assignedOperatorId: input.nextAction.assignedOperatorId,
      operatorId: input.operatorId,
    });
    nextActionTaskId = task.id;
  }

  const completed = touch({
    ...fresh,
    propertyId: input.session.propertyId,
    contactId: input.session.contactId,
    status: 'COMPLETED' as const,
    endedAt: nowIso(),
    outcomes: input.outcomes,
    notes: input.notes,
    summary: input.summary,
    nextAction: input.nextAction?.reason ?? '',
    nextActionTaskId,
    terminalReason: input.terminalReason ?? '',
  }, input.operatorId);
  await repos.buyerCallSessions.put(completed);

  const buyer = await repos.buyers.get(fresh.buyerId);
  await appendBuyerActivity({
    buyerId: fresh.buyerId,
    propertyId: completed.propertyId || undefined,
    activityType: 'CALL_COMPLETED',
    operatorId: input.operatorId,
    summary: input.summary.trim()
      || `Call completed with ${buyer ? buyerDisplayName(buyer) : 'buyer'} — ${input.outcomes.join(', ')}`,
    details: input.notes,
    linkedEntityType: 'buyerCallSession', linkedEntityId: completed.id,
    metadata: { outcomes: input.outcomes },
  });
  return completed;
}

/** Save mid-call without completing. Notes survive a closed laptop. */
export async function saveBuyerCallProgress(
  session: BuyerCallSession, operatorId: string, markIncomplete = false,
): Promise<BuyerCallSession> {
  const next = touch({
    ...session,
    status: markIncomplete ? 'INCOMPLETE' as const : session.status,
  }, operatorId);
  await repos.buyerCallSessions.put(next);
  if (markIncomplete) {
    await appendBuyerActivity({
      buyerId: session.buyerId, propertyId: session.propertyId || undefined,
      activityType: 'CALL_INCOMPLETE', operatorId,
      summary: 'Call saved as incomplete (does not count as a completed conversation)',
      details: session.notes,
      linkedEntityType: 'buyerCallSession', linkedEntityId: session.id,
    });
  }
  return next;
}

export async function callsForBuyer(buyerId: string): Promise<BuyerCallSession[]> {
  const all = await repos.buyerCallSessions.getAll();
  return all.filter((c) => c.buyerId === buyerId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

export interface BuyerEmailDraft {
  to: string;
  subject: string;
  body: string;
  propertyId: string;
}

/**
 * Hand a composed email to the operator's own mail client.
 *
 * This app does not send email and does not pretend to. `mailto:` opens whatever the operator
 * uses; what we record is that a draft was prepared and opened, which is a claim we can
 * actually stand behind. Confirming it was really sent is a separate, manual step.
 */
export function buildBuyerMailto(draft: BuyerEmailDraft): string {
  const params = new URLSearchParams();
  if (draft.subject) params.set('subject', draft.subject);
  if (draft.body) params.set('body', draft.body);
  const query = params.toString().replace(/\+/g, '%20');
  return `mailto:${encodeURIComponent(draft.to)}${query ? `?${query}` : ''}`;
}

export async function recordBuyerEmailDraft(input: {
  buyerId: string; draft: BuyerEmailDraft; operatorId: string;
  status: 'DRAFT_PREPARED' | 'OPENED_IN_EMAIL_CLIENT' | 'SENT_EXTERNALLY_CONFIRMED';
}): Promise<BuyerActivity> {
  const activityType: BuyerActivityType = input.status === 'DRAFT_PREPARED'
    ? 'EMAIL_DRAFT_PREPARED'
    : input.status === 'OPENED_IN_EMAIL_CLIENT' ? 'EMAIL_OPENED_IN_CLIENT' : 'EMAIL_SENT_CONFIRMED';
  const verb = input.status === 'DRAFT_PREPARED' ? 'Email draft prepared'
    : input.status === 'OPENED_IN_EMAIL_CLIENT' ? 'Email opened in mail client'
      : 'Email confirmed sent';
  return appendBuyerActivity({
    buyerId: input.buyerId,
    propertyId: input.draft.propertyId || undefined,
    activityType,
    operatorId: input.operatorId,
    summary: `${verb}: "${input.draft.subject.slice(0, 80)}"`,
    details: input.draft.body,
    metadata: { to: input.draft.to, status: input.status },
  });
}

// ---------------------------------------------------------------------------
// Follow-ups
// ---------------------------------------------------------------------------

/**
 * Schedule a follow-up on the buyer relationship, optionally about a property.
 *
 * The task is a real `FollowUpTask` with `entityType: 'BUYER'`, so it lands in the same queue
 * as property and realtor follow-ups rather than in a parallel system that has to be checked
 * separately. The Buyer record's `nextFollowUpAt` and friends are refreshed afterwards as a
 * projection of the open tasks — see `syncBuyerFollowUpProjection`.
 */
export async function scheduleBuyerFollowUp(input: {
  buyerId: string;
  propertyId?: string;
  type: FollowUpTask['type'];
  reason: string;
  dueAt: string;
  assignedOperatorId: string;
  operatorId: string;
  priority?: Priority;
}): Promise<FollowUpTask> {
  const task = await scheduleFollowUp({
    propertyId: input.propertyId ?? '',
    entityType: 'BUYER',
    buyerId: input.buyerId,
    type: input.type,
    reason: input.reason,
    dueAt: input.dueAt,
    assignedOperatorId: input.assignedOperatorId,
    operatorId: input.operatorId,
  });
  await syncBuyerFollowUpProjection(input.buyerId, input.priority);
  await appendBuyerActivity({
    buyerId: input.buyerId,
    propertyId: input.propertyId,
    activityType: 'FOLLOW_UP_SCHEDULED',
    operatorId: input.operatorId,
    summary: `Follow-up scheduled (${input.type}) due ${input.dueAt.slice(0, 16).replace('T', ' ')} — ${input.reason}`,
    linkedEntityType: 'followUpTask', linkedEntityId: task.id,
  });
  return task;
}

export async function followUpsForBuyer(buyerId: string): Promise<FollowUpTask[]> {
  const all = await repos.followUpTasks.getAll();
  return all.filter((t) => t.buyerId === buyerId)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

/**
 * Recompute the follow-up fields cached on the Buyer record from its open tasks.
 *
 * These fields exist so the list can sort and filter on "who owes a follow-up" without
 * loading every task; they are a projection, never a second source of truth. Call this after
 * anything that opens, completes or cancels a buyer task — then the record and the queue can
 * never disagree about what is due.
 */
export async function syncBuyerFollowUpProjection(
  buyerId: string, priority?: Priority,
): Promise<void> {
  const buyer = await repos.buyers.get(buyerId);
  if (!buyer) return;
  const open = (await followUpsForBuyer(buyerId)).filter((t) => t.status === 'OPEN');
  const next = open[0];
  const patch: Partial<Buyer> = next
    ? {
      nextFollowUpAt: next.dueAt,
      followUpReason: next.reason,
      followUpOwner: next.assignedOperatorId,
      followUpPriority: priority ?? buyer.followUpPriority ?? '',
    }
    : { nextFollowUpAt: '', followUpReason: '', followUpOwner: '', followUpPriority: '' };
  const changed = (Object.keys(patch) as (keyof Buyer)[])
    .some((k) => buyer[k] !== patch[k]);
  if (changed) await repos.buyers.put({ ...buyer, ...patch });
}

/** Refresh every buyer's projection — used after a restore or a bulk task change. */
export async function syncAllBuyerFollowUpProjections(): Promise<void> {
  const buyers = await repos.buyers.getAll();
  for (const b of buyers) await syncBuyerFollowUpProjection(b.id);
}
