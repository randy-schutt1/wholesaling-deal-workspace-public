/**
 * Realtor relationship service — every write to the agent graph goes through here.
 *
 * Three things this module is responsible for, and nothing else touches them:
 *
 *   1. **Canonical records.** A Realtor is written once and referenced everywhere. Property
 *      screens link to `realtorId`; they never copy a name and a phone number onto
 *      themselves, because the second copy is the one that goes stale.
 *   2. **Append-only history.** Every meaningful interaction becomes a `RealtorActivity`.
 *      A correction is a new event, never an edit — same rule as the property timeline.
 *   3. **Derived fields stay derived.** `lastActivityAt` and the follow-up projection on the
 *      Realtor record are recomputed from the events and tasks that own them. Nothing types
 *      into them directly, so they cannot drift away from the records they summarise.
 *
 * V1 communications rule holds here exactly as it does for properties: this app never sends
 * anything. An email reaches DRAFT_PREPARED, then OPENED_IN_EMAIL_CLIENT when the operator
 * hands it to their own client, and only says SENT when the operator confirms they sent it.
 */

import type {
  Brokerage, CallOutcome, FollowUpTask, Priority, Realtor, RealtorActivity,
  RealtorActivityType, RealtorCallSession, RealtorPropertyRelationship,
  RealtorPropertyRelationshipType, RealtorStatus,
} from '../domain/types';
import { audit, newBrokerage, newRealtor, touch } from '../domain/factories';
import { realtorDisplayName } from '../domain/realtor';
import { repos } from '../storage/repositories/repos';
import { NO_CONNECT_OUTCOMES } from '../domain/callOutcomes';
import { scheduleFollowUp } from './followUpService';
import { appendTimelineEvent } from './timelineService';
import { nowIso, uuid } from '../utils/util';

export class RealtorRuleError extends Error {}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

/**
 * Record an interaction and refresh the record's `lastActivityAt`.
 *
 * Both halves happen together on purpose: an event that does not move the recency stamp
 * would leave the list sorted by a timestamp that disagrees with the history beneath it.
 * Structural bookkeeping (`REALTOR_UPDATED`) deliberately does NOT count as activity —
 * fixing a typo in a license number is not contact with an agent, and letting it bump the
 * "Last Activity" metric would make that metric worthless.
 */
const NON_ACTIVITY_TYPES: ReadonlySet<RealtorActivityType> = new Set([
  'REALTOR_CREATED', 'REALTOR_UPDATED', 'PROPERTY_LINKED', 'PROPERTY_UNLINKED',
]);

/** Activity types that mean we actually reached out to or heard from the agent. */
const CONTACT_TYPES: ReadonlySet<RealtorActivityType> = new Set([
  'CALL_COMPLETED', 'CALL_INCOMPLETE', 'EMAIL_OPENED_IN_CLIENT', 'EMAIL_SENT_CONFIRMED',
  'COMP_REQUEST_SENT', 'LEAD_SHARED', 'OPPORTUNITY_RECEIVED',
  'OFFER_SUBMITTED_THROUGH_AGENT', 'COMPS_PROVIDED', 'BUYER_INTRODUCED',
]);

export function isContactActivity(type: RealtorActivityType): boolean {
  return CONTACT_TYPES.has(type);
}

export async function appendRealtorActivity(input: {
  realtorId: string;
  activityType: RealtorActivityType;
  summary: string;
  operatorId: string;
  propertyId?: string;
  details?: string;
  linkedEntityType?: string;
  linkedEntityId?: string;
  metadata?: Record<string, unknown>;
  occurredAt?: string;
}): Promise<RealtorActivity> {
  const event: RealtorActivity = {
    id: uuid(),
    realtorId: input.realtorId,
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
  await repos.realtorActivities.put(event);

  if (!NON_ACTIVITY_TYPES.has(input.activityType)) {
    const realtor = await repos.realtors.get(input.realtorId);
    // Compare before writing: an event backdated behind the current stamp must not drag
    // "Last Activity" backwards.
    if (realtor && event.occurredAt > (realtor.lastActivityAt || '')) {
      await repos.realtors.put({ ...realtor, lastActivityAt: event.occurredAt });
    }
  }
  // An event about a property belongs in that property's timeline too, so the agent side of
  // the conversation is visible from the deal workspace without opening the Realtors tab.
  if (input.propertyId) {
    const realtor = await repos.realtors.get(input.realtorId);
    await appendTimelineEvent({
      propertyId: input.propertyId,
      operatorId: input.operatorId,
      eventType: 'OTHER',
      summary: `Realtor: ${input.summary}${realtor ? ` (${realtorDisplayName(realtor)})` : ''}`,
      linkedEntityType: 'realtor',
      linkedEntityId: input.realtorId,
      occurredAt: event.occurredAt,
    });
  }
  return event;
}

export async function activityForRealtor(realtorId: string): Promise<RealtorActivity[]> {
  const all = await repos.realtorActivities.getAll();
  return all
    .filter((e) => e.realtorId === realtorId)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}

/** A quick, timestamped relationship note. Never touches the profile's Notes field. */
export async function addRealtorNote(input: {
  realtorId: string; text: string; operatorId: string; propertyId?: string;
}): Promise<RealtorActivity> {
  const text = input.text.trim();
  if (!text) throw new RealtorRuleError('A note needs some text.');
  return appendRealtorActivity({
    realtorId: input.realtorId,
    propertyId: input.propertyId,
    activityType: 'NOTE_ADDED',
    // The first line is the headline in the feed; the whole note is kept in `details`.
    summary: text.length > 140 ? `${text.slice(0, 137)}…` : text,
    details: text,
    operatorId: input.operatorId,
  });
}

// ---------------------------------------------------------------------------
// Realtor records
// ---------------------------------------------------------------------------

export async function createRealtor(
  partial: Partial<Realtor>, operatorId: string,
): Promise<Realtor> {
  const realtor = newRealtor(operatorId, partial);
  const name = realtorDisplayName(realtor);
  if (name === '(unnamed realtor)') {
    throw new RealtorRuleError('A realtor needs at least a name or a brokerage.');
  }
  realtor.displayName = realtor.displayName.trim() || name;
  await repos.realtors.put(realtor);
  await appendRealtorActivity({
    realtorId: realtor.id, activityType: 'REALTOR_CREATED', operatorId,
    summary: `Realtor record created${realtor.leadSource ? ` — source: ${realtor.leadSource}` : ''}`,
  });
  return realtor;
}

/**
 * Save an edited realtor.
 *
 * A status change is recorded as its own event: "why is this agent suddenly Preferred" is a
 * question the history should be able to answer. `PREFERRED` is never awarded automatically
 * from a transaction count — it is a judgement about the relationship, and the operator makes
 * it here by hand.
 */
export async function saveRealtor(realtor: Realtor, operatorId: string): Promise<Realtor> {
  const previous = await repos.realtors.get(realtor.id);
  const next = touch({
    ...realtor,
    displayName: realtor.displayName.trim() || realtorDisplayName(realtor),
  }, operatorId);
  await repos.realtors.put(next);

  if (previous && previous.status !== next.status) {
    await appendRealtorActivity({
      realtorId: next.id, activityType: 'STATUS_CHANGED', operatorId,
      summary: `Status changed from ${previous.status} to ${next.status}`,
      metadata: { from: previous.status, to: next.status },
    });
  } else if (previous) {
    await appendRealtorActivity({
      realtorId: next.id, activityType: 'REALTOR_UPDATED', operatorId,
      summary: 'Realtor details updated',
    });
  }
  return next;
}

/** Notes autosave. Deliberately silent: a keystroke is not a history event. */
export async function saveRealtorNotes(
  realtorId: string, notes: string, operatorId: string,
): Promise<void> {
  const realtor = await repos.realtors.getOrThrow(realtorId);
  if (realtor.notes === notes) return;
  await repos.realtors.put(touch({ ...realtor, notes }, operatorId));
}

export async function setRealtorStatus(
  realtorId: string, status: RealtorStatus, operatorId: string,
): Promise<Realtor> {
  const realtor = await repos.realtors.getOrThrow(realtorId);
  return saveRealtor({ ...realtor, status }, operatorId);
}

/**
 * Archive rather than delete.
 *
 * The agent is referenced by relationships, activities and calls that are themselves
 * history; removing the record would leave those pointing at nothing. Archiving hides them
 * from the working list while every past interaction stays readable.
 */
export async function archiveRealtor(realtorId: string, operatorId: string): Promise<Realtor> {
  const realtor = await repos.realtors.getOrThrow(realtorId);
  return saveRealtor({ ...realtor, archived: true }, operatorId);
}

// ---------------------------------------------------------------------------
// Brokerages
// ---------------------------------------------------------------------------

/**
 * Find or create a brokerage by name.
 *
 * A Realtor keeps `brokerageName` as free text as well as `brokerageId`, so an agent
 * captured from a business card is usable immediately. This promotes that string to a real
 * record the moment two agents share it or the operator fills in office details — which is
 * the normalisation the spec asked to stay possible, without forcing it up front.
 */
export async function resolveBrokerage(
  name: string, operatorId: string, partial: Partial<Brokerage> = {},
): Promise<Brokerage | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const all = await repos.brokerages.getAll();
  const existing = all.find((b) => b.name.trim().toLowerCase() === trimmed.toLowerCase());
  if (existing) return existing;
  const created = newBrokerage(operatorId, { ...partial, name: trimmed });
  await repos.brokerages.put(created);
  return created;
}

// ---------------------------------------------------------------------------
// Realtor ↔ Property relationships
// ---------------------------------------------------------------------------

export async function linkRealtorToProperty(input: {
  realtorId: string;
  propertyId: string;
  relationshipType: RealtorPropertyRelationshipType;
  isPrimary?: boolean;
  notes?: string;
  operatorId: string;
}): Promise<RealtorPropertyRelationship> {
  const realtor = await repos.realtors.getOrThrow(input.realtorId);
  const property = await repos.properties.getOrThrow(input.propertyId);
  const all = await repos.realtorPropertyRelationships.getAll();

  // The same agent in the same role on the same property is one relationship, not two.
  const duplicate = all.find((r) => r.realtorId === input.realtorId
    && r.propertyId === input.propertyId && r.relationshipType === input.relationshipType);
  if (duplicate) return duplicate;

  const relationship: RealtorPropertyRelationship = {
    id: uuid(),
    realtorId: input.realtorId,
    propertyId: input.propertyId,
    relationshipType: input.relationshipType,
    isPrimary: input.isPrimary ?? false,
    notes: input.notes ?? '',
    ...audit(input.operatorId),
  };
  await repos.realtorPropertyRelationships.put(relationship);

  // At most one primary agent per property — "who do I call about this house" has one
  // answer, and two would send the operator to whichever row rendered first.
  if (relationship.isPrimary) await demoteOtherPrimaries(relationship, input.operatorId);

  await appendRealtorActivity({
    realtorId: input.realtorId, propertyId: input.propertyId,
    activityType: 'PROPERTY_LINKED', operatorId: input.operatorId,
    summary: `Linked to ${property.address1 || 'a property'} as ${input.relationshipType.replace(/_/g, ' ').toLowerCase()}`,
    linkedEntityType: 'realtorPropertyRelationship', linkedEntityId: relationship.id,
    metadata: { realtorName: realtorDisplayName(realtor) },
  });
  return relationship;
}

async function demoteOtherPrimaries(
  relationship: RealtorPropertyRelationship, operatorId: string,
): Promise<void> {
  const all = await repos.realtorPropertyRelationships.getAll();
  for (const other of all) {
    if (other.id === relationship.id) continue;
    if (other.propertyId !== relationship.propertyId || !other.isPrimary) continue;
    await repos.realtorPropertyRelationships.put(touch({ ...other, isPrimary: false }, operatorId));
  }
}

export async function updateRelationship(
  relationship: RealtorPropertyRelationship, operatorId: string,
): Promise<RealtorPropertyRelationship> {
  const next = touch(relationship, operatorId);
  await repos.realtorPropertyRelationships.put(next);
  if (next.isPrimary) await demoteOtherPrimaries(next, operatorId);
  return next;
}

export async function unlinkRealtorFromProperty(
  relationshipId: string, operatorId: string,
): Promise<void> {
  const relationship = await repos.realtorPropertyRelationships.get(relationshipId);
  if (!relationship) return;
  const property = await repos.properties.get(relationship.propertyId);
  await repos.realtorPropertyRelationships.delete(relationshipId);
  await appendRealtorActivity({
    realtorId: relationship.realtorId, propertyId: relationship.propertyId,
    activityType: 'PROPERTY_UNLINKED', operatorId,
    summary: `Unlinked from ${property?.address1 || 'a property'}`,
  });
}

export async function relationshipsForRealtor(realtorId: string): Promise<RealtorPropertyRelationship[]> {
  const all = await repos.realtorPropertyRelationships.getAll();
  return all.filter((r) => r.realtorId === realtorId);
}

export async function relationshipsForProperty(propertyId: string): Promise<RealtorPropertyRelationship[]> {
  const all = await repos.realtorPropertyRelationships.getAll();
  return all.filter((r) => r.propertyId === propertyId);
}

/** The agents linked to a property, primary first, for the deal workspace's card. */
export async function realtorsForProperty(
  propertyId: string,
): Promise<{ relationship: RealtorPropertyRelationship; realtor: Realtor }[]> {
  const [relationships, realtors] = await Promise.all([
    relationshipsForProperty(propertyId), repos.realtors.getAll(),
  ]);
  const byId = new Map(realtors.map((r) => [r.id, r]));
  return relationships
    .map((relationship) => ({ relationship, realtor: byId.get(relationship.realtorId) }))
    .filter((x): x is { relationship: RealtorPropertyRelationship; realtor: Realtor } => !!x.realtor)
    .sort((a, b) => Number(b.relationship.isPrimary) - Number(a.relationship.isPrimary));
}

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

export async function startRealtorCall(input: {
  realtorId: string; propertyId?: string; operatorId: string;
  direction?: 'OUTBOUND' | 'INBOUND';
}): Promise<RealtorCallSession> {
  const realtor = await repos.realtors.getOrThrow(input.realtorId);
  if (realtor.status === 'DO_NOT_CONTACT') {
    throw new RealtorRuleError('This realtor is marked do-not-contact. Calls are suppressed.');
  }
  const session: RealtorCallSession = {
    id: uuid(),
    realtorId: input.realtorId,
    propertyId: input.propertyId ?? '',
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
  await repos.realtorCallSessions.put(session);
  await appendRealtorActivity({
    realtorId: input.realtorId, propertyId: input.propertyId,
    activityType: 'CALL_STARTED', operatorId: input.operatorId,
    summary: `Call started with ${realtorDisplayName(realtor)}`,
    linkedEntityType: 'realtorCallSession', linkedEntityId: session.id,
  });
  return session;
}

export interface RealtorCallGateResult { ok: boolean; problems: string[] }

/**
 * The same completion gate the property call flow uses, for the same reason: a conversation
 * that ends without either a dated next step or an explicit reason to stop is how a
 * relationship quietly goes cold. An agent call may legitimately end with "nothing to do" —
 * but that has to be *said*, not left blank.
 */
export function validateRealtorCallCompletion(input: {
  outcomes: CallOutcome[];
  nextAction?: { type: FollowUpTask['type']; dueAt: string; assignedOperatorId: string; reason: string };
  terminalReason?: string;
}): RealtorCallGateResult {
  const problems: string[] = [];
  if (input.outcomes.length === 0) problems.push('Select at least one call outcome.');
  const hasNext = !!input.nextAction?.dueAt && !!input.nextAction?.type
    && !!input.nextAction?.assignedOperatorId;
  const hasTerminal = !!input.terminalReason?.trim();
  if (!hasNext && !hasTerminal) {
    problems.push(
      'Completing a call requires either a dated next action (type, assignee, due date) or a '
      + 'reason there is nothing to follow up. This is what keeps a relationship from quietly '
      + 'going cold.',
    );
  }
  return { ok: problems.length === 0, problems };
}

export async function completeRealtorCall(input: {
  qualityConversation?: boolean;
  session: RealtorCallSession;
  outcomes: CallOutcome[];
  notes: string;
  summary: string;
  operatorId: string;
  nextAction?: { type: FollowUpTask['type']; dueAt: string; assignedOperatorId: string; reason: string };
  terminalReason?: string;
}): Promise<RealtorCallSession> {
  const gate = validateRealtorCallCompletion(input);
  if (!gate.ok) throw new RealtorRuleError(gate.problems.join(' '));
  const fresh = await repos.realtorCallSessions.getOrThrow(input.session.id);
  if (fresh.status === 'COMPLETED') throw new RealtorRuleError('This call is already completed.');
  if (input.qualityConversation && (!fresh.propertyId || (!input.notes.trim() && !input.summary.trim()) || input.outcomes.some(o=>NO_CONNECT_OUTCOMES.includes(o)))) throw new RealtorRuleError('Quality credit requires a linked property, a reached agent and collected property information in the notes.');

  let nextActionTaskId = '';
  if (input.nextAction) {
    const task = await scheduleRealtorFollowUp({
      realtorId: fresh.realtorId,
      propertyId: fresh.propertyId,
      type: input.nextAction.type,
      reason: input.nextAction.reason || 'Continued agent follow-up',
      dueAt: input.nextAction.dueAt,
      assignedOperatorId: input.nextAction.assignedOperatorId,
      operatorId: input.operatorId,
    });
    nextActionTaskId = task.id;
  }

  const completed = touch({
    ...fresh,
    status: 'COMPLETED' as const,
    endedAt: nowIso(),
    outcomes: input.outcomes,
    qualityConversation: input.qualityConversation === true,
    notes: input.notes,
    summary: input.summary,
    nextAction: input.nextAction?.reason ?? '',
    nextActionTaskId,
    terminalReason: input.terminalReason ?? '',
  }, input.operatorId);
  await repos.realtorCallSessions.put(completed);

  const realtor = await repos.realtors.get(fresh.realtorId);
  await appendRealtorActivity({
    realtorId: fresh.realtorId,
    propertyId: fresh.propertyId || undefined,
    activityType: 'CALL_COMPLETED',
    operatorId: input.operatorId,
    summary: input.summary.trim()
      || `Call completed with ${realtor ? realtorDisplayName(realtor) : 'agent'} — ${input.outcomes.join(', ')}`,
    details: input.notes,
    linkedEntityType: 'realtorCallSession', linkedEntityId: completed.id,
    metadata: { outcomes: input.outcomes },
  });
  return completed;
}

/** Save mid-call without completing. Notes survive a closed laptop. */
export async function saveRealtorCallProgress(
  session: RealtorCallSession, operatorId: string, markIncomplete = false,
): Promise<RealtorCallSession> {
  const next = touch({
    ...session,
    status: markIncomplete ? 'INCOMPLETE' as const : session.status,
  }, operatorId);
  await repos.realtorCallSessions.put(next);
  if (markIncomplete) {
    await appendRealtorActivity({
      realtorId: session.realtorId, propertyId: session.propertyId || undefined,
      activityType: 'CALL_INCOMPLETE', operatorId,
      summary: 'Call saved as incomplete (does not count as a completed conversation)',
      details: session.notes,
      linkedEntityType: 'realtorCallSession', linkedEntityId: session.id,
    });
  }
  return next;
}

export async function callsForRealtor(realtorId: string): Promise<RealtorCallSession[]> {
  const all = await repos.realtorCallSessions.getAll();
  return all.filter((c) => c.realtorId === realtorId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

export interface RealtorEmailDraft {
  to: string;
  subject: string;
  body: string;
  propertyId: string;
}

/**
 * Hand a composed email to the operator's own mail client.
 *
 * This app does not send email and does not pretend to. `mailto:` opens whatever the
 * operator uses; what we record is that a draft was prepared and opened, which is a claim we
 * can actually stand behind. Confirming it was really sent is a separate, manual step.
 *
 * Returns the `mailto:` URL so the caller decides how to open it.
 */
export function buildRealtorMailto(draft: RealtorEmailDraft): string {
  const params = new URLSearchParams();
  if (draft.subject) params.set('subject', draft.subject);
  if (draft.body) params.set('body', draft.body);
  const query = params.toString().replace(/\+/g, '%20');
  return `mailto:${encodeURIComponent(draft.to)}${query ? `?${query}` : ''}`;
}

export async function recordRealtorEmailDraft(input: {
  realtorId: string; draft: RealtorEmailDraft; operatorId: string;
  status: 'DRAFT_PREPARED' | 'OPENED_IN_EMAIL_CLIENT' | 'SENT_EXTERNALLY_CONFIRMED';
}): Promise<RealtorActivity> {
  const activityType: RealtorActivityType = input.status === 'DRAFT_PREPARED'
    ? 'EMAIL_DRAFT_PREPARED'
    : input.status === 'OPENED_IN_EMAIL_CLIENT' ? 'EMAIL_OPENED_IN_CLIENT' : 'EMAIL_SENT_CONFIRMED';
  const verb = input.status === 'DRAFT_PREPARED' ? 'Email draft prepared'
    : input.status === 'OPENED_IN_EMAIL_CLIENT' ? 'Email opened in mail client'
      : 'Email confirmed sent';
  return appendRealtorActivity({
    realtorId: input.realtorId,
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
 * Schedule a follow-up on the relationship, optionally about a property.
 *
 * The task is a real `FollowUpTask` with `entityType: 'REALTOR'`, so it lands in the same
 * queue as property follow-ups rather than in a parallel system that has to be checked
 * separately. The Realtor record's `nextFollowUpAt` and friends are refreshed afterwards as
 * a projection of the open tasks — see `syncRealtorFollowUpProjection`.
 */
export async function scheduleRealtorFollowUp(input: {
  realtorId: string;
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
    entityType: 'REALTOR',
    realtorId: input.realtorId,
    type: input.type,
    reason: input.reason,
    dueAt: input.dueAt,
    assignedOperatorId: input.assignedOperatorId,
    operatorId: input.operatorId,
  });
  await syncRealtorFollowUpProjection(input.realtorId, input.priority);
  await appendRealtorActivity({
    realtorId: input.realtorId,
    propertyId: input.propertyId,
    activityType: 'FOLLOW_UP_SCHEDULED',
    operatorId: input.operatorId,
    summary: `Follow-up scheduled (${input.type}) due ${input.dueAt.slice(0, 16).replace('T', ' ')} — ${input.reason}`,
    linkedEntityType: 'followUpTask', linkedEntityId: task.id,
  });
  return task;
}

export async function followUpsForRealtor(realtorId: string): Promise<FollowUpTask[]> {
  const all = await repos.followUpTasks.getAll();
  return all.filter((t) => t.realtorId === realtorId)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

/**
 * Recompute the follow-up fields cached on the Realtor record from its open tasks.
 *
 * These fields exist so the list can sort and filter on "who owes a follow-up" without
 * loading every task; they are a projection, never a second source of truth. Call this after
 * anything that opens, completes or cancels a realtor task — then the record and the queue
 * can never disagree about what is due.
 */
export async function syncRealtorFollowUpProjection(
  realtorId: string, priority?: Priority,
): Promise<void> {
  const realtor = await repos.realtors.get(realtorId);
  if (!realtor) return;
  const open = (await followUpsForRealtor(realtorId)).filter((t) => t.status === 'OPEN');
  const next = open[0];
  const patch: Partial<Realtor> = next
    ? {
      nextFollowUpAt: next.dueAt,
      followUpReason: next.reason,
      followUpOwner: next.assignedOperatorId,
      followUpPriority: priority ?? realtor.followUpPriority ?? '',
    }
    : { nextFollowUpAt: '', followUpReason: '', followUpOwner: '', followUpPriority: '' };
  const changed = (Object.keys(patch) as (keyof Realtor)[])
    .some((k) => realtor[k] !== patch[k]);
  if (changed) await repos.realtors.put({ ...realtor, ...patch });
}

/** Refresh every realtor's projection — used after a restore or a bulk task change. */
export async function syncAllRealtorFollowUpProjections(): Promise<void> {
  const realtors = await repos.realtors.getAll();
  for (const r of realtors) await syncRealtorFollowUpProjection(r.id);
}
