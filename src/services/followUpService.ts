// Follow-up tasks, sequences and completion rules (spec §6.8, §7.2, FR-020).

import type { FollowUpEntityType, FollowUpTask } from '../domain/types';
import { audit, touch } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import { appendTimelineEvent } from './timelineService';
import { changeStage } from './propertyService';
import { canTransition } from '../domain/stages';
import { uuid, nowIso } from '../utils/util';

export class FollowUpRuleError extends Error {}

/**
 * Schedule a follow-up.
 *
 * A task belongs to a property, a realtor, a buyer, or a combination. `propertyId` may be ''
 * for a relationship task with no address ("ask Sarah what is coming up in 33461", "ask Maya
 * whether the Palm Beach budget moved"); one of the three ids must be present, because a
 * task attached to nothing is a task nobody will ever see.
 *
 * The do-not-contact suppression applies to whichever owner is in play: a do-not-contact
 * property blocks outreach about it, and a do-not-contact agent or buyer blocks outreach to
 * them.
 */
export async function scheduleFollowUp(input: {
  propertyId: string; contactId?: string; type: FollowUpTask['type']; reason: string;
  dueAt: string; assignedOperatorId: string; operatorId: string; preferredChannel?: string;
  entityType?: FollowUpEntityType; realtorId?: string; buyerId?: string;
}): Promise<FollowUpTask> {
  const entityType: FollowUpEntityType = input.entityType ?? 'PROPERTY';
  const realtorId = input.realtorId ?? '';
  const buyerId = input.buyerId ?? '';
  if (!input.propertyId && !realtorId && !buyerId) {
    throw new FollowUpRuleError('A follow-up must belong to a property, a realtor or a buyer.');
  }
  const isOutreach = ['CALL', 'TEXT', 'EMAIL'].includes(input.type);
  if (input.propertyId) {
    const property = await repos.properties.getOrThrow(input.propertyId);
    if (property.doNotContact && isOutreach) {
      throw new FollowUpRuleError('This property is do-not-contact; outreach tasks cannot be created.');
    }
  }
  if (realtorId) {
    const realtor = await repos.realtors.getOrThrow(realtorId);
    if (realtor.status === 'DO_NOT_CONTACT' && isOutreach) {
      throw new FollowUpRuleError('This realtor is marked do-not-contact; outreach tasks to them cannot be created.');
    }
  }
  if (buyerId) {
    const buyer = await repos.buyers.getOrThrow(buyerId);
    if (buyer.status === 'DO_NOT_CONTACT' && isOutreach) {
      throw new FollowUpRuleError('This buyer is marked do-not-contact; outreach tasks to them cannot be created.');
    }
  }
  if (input.contactId) {
    const contact = await repos.contacts.get(input.contactId);
    if (!contact) {
      throw new FollowUpRuleError('The follow-up contact does not exist.');
    }
    if (isOutreach && contact.doNotContact) {
      throw new FollowUpRuleError('This contact is marked do-not-contact; outreach tasks to them cannot be created.');
    }
  }
  if (!input.dueAt) throw new FollowUpRuleError('A follow-up requires a due date/time.');
  // The sequence counts attempts against THIS owner — "#3" on a realtor means the third
  // follow-up with that agent, not the third across the workspace.
  const existing = (await repos.followUpTasks.getAll()).filter((t) => (
    buyerId ? t.buyerId === buyerId
      : realtorId ? t.realtorId === realtorId
        : t.propertyId === input.propertyId
  ));
  const sequenceNumber = existing.reduce((m, t) => Math.max(m, t.sequenceNumber), 0) + 1;
  const task: FollowUpTask = {
    id: uuid(),
    propertyId: input.propertyId,
    entityType,
    realtorId,
    buyerId,
    contactId: input.contactId ?? '',
    type: input.type,
    reason: input.reason,
    sequenceNumber,
    dueAt: input.dueAt,
    assignedOperatorId: input.assignedOperatorId,
    preferredChannel: input.preferredChannel ?? '',
    status: 'OPEN', completedAt: '', outcomeNote: '', nextTaskId: '', terminalReason: '',
    ...audit(input.operatorId),
  };
  await repos.followUpTasks.put(task);
  // The property timeline is per-property; a task with no property has nothing to append to
  // there. Realtor- and buyer-side history is written by their own services instead.
  if (input.propertyId) {
    await appendTimelineEvent({
      propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'FOLLOW_UP_SCHEDULED',
      summary: `Follow-up #${sequenceNumber} scheduled (${input.type}) due ${input.dueAt.slice(0, 16).replace('T', ' ')}`,
      linkedEntityType: 'followUpTask', linkedEntityId: task.id,
    });
  }
  return task;
}

/**
 * Edit an open follow-up (owner, 2026-09-07): type, reason, due date, assignee, contact.
 * Completed and cancelled tasks are history and stay as they were; a change of mind about a
 * finished task is a new task. The same do-not-contact rules apply as when scheduling, so an
 * edit cannot turn a research task into a call to someone who must not be called.
 */
export async function updateFollowUp(input: {
  taskId: string; type: FollowUpTask['type']; reason: string; dueAt: string;
  assignedOperatorId: string; contactId?: string; operatorId: string;
}): Promise<FollowUpTask> {
  const task = await repos.followUpTasks.getOrThrow(input.taskId);
  if (task.status !== 'OPEN') throw new FollowUpRuleError('Only an open follow-up can be edited; finished tasks are history.');
  if (!input.dueAt || !Number.isFinite(Date.parse(input.dueAt))) throw new FollowUpRuleError('A follow-up requires a due date/time.');
  const isOutreach = ['CALL', 'TEXT', 'EMAIL'].includes(input.type);
  if (task.propertyId && isOutreach) {
    const property = await repos.properties.getOrThrow(task.propertyId);
    if (property.doNotContact) throw new FollowUpRuleError('This property is do-not-contact; outreach tasks cannot be created.');
  }
  const contactId = input.contactId ?? task.contactId;
  if (contactId) {
    const contact = await repos.contacts.get(contactId);
    if (!contact) throw new FollowUpRuleError('The follow-up contact does not exist.');
    if (isOutreach && contact.doNotContact) throw new FollowUpRuleError('This contact is marked do-not-contact; outreach tasks to them cannot be created.');
  }
  const changes: string[] = [];
  if (task.type !== input.type) changes.push(`type ${task.type} → ${input.type}`);
  if (task.reason !== input.reason) changes.push('reason');
  if (task.dueAt !== input.dueAt) changes.push(`due ${task.dueAt.slice(0, 16).replace('T', ' ')} → ${input.dueAt.slice(0, 16).replace('T', ' ')}`);
  if (task.assignedOperatorId !== input.assignedOperatorId) changes.push('assignee');
  if (task.contactId !== contactId) changes.push('contact');
  if (changes.length === 0) return task;
  const next = touch({
    ...task, type: input.type, reason: input.reason, dueAt: input.dueAt,
    assignedOperatorId: input.assignedOperatorId, contactId,
  }, input.operatorId);
  await repos.followUpTasks.put(next);
  if (task.propertyId) {
    await appendTimelineEvent({
      propertyId: task.propertyId, operatorId: input.operatorId, eventType: 'FOLLOW_UP_SCHEDULED',
      summary: `Follow-up #${task.sequenceNumber} edited: ${changes.join(', ')}`,
      linkedEntityType: 'followUpTask', linkedEntityId: task.id,
    });
  }
  return next;
}

/** Cancel an open follow-up with a reason. It stays in history as CANCELLED. */
export async function cancelFollowUp(input: { taskId: string; reason: string; operatorId: string }): Promise<FollowUpTask> {
  const task = await repos.followUpTasks.getOrThrow(input.taskId);
  if (task.status !== 'OPEN') throw new FollowUpRuleError('Only an open follow-up can be cancelled.');
  const reason = input.reason.trim();
  if (!reason) throw new FollowUpRuleError('Say why the follow-up is being cancelled.');
  const next = touch({ ...task, status: 'CANCELLED' as const, terminalReason: reason, completedAt: nowIso() }, input.operatorId);
  await repos.followUpTasks.put(next);
  if (task.propertyId) {
    await appendTimelineEvent({
      propertyId: task.propertyId, operatorId: input.operatorId, eventType: 'FOLLOW_UP_CANCELLED',
      summary: `Follow-up #${task.sequenceNumber} cancelled: ${reason}`,
      linkedEntityType: 'followUpTask', linkedEntityId: task.id,
    });
  }
  return next;
}

/** Completion requires another dated next action or a terminal reason (spec §6.8). */
export async function completeFollowUp(input: {
  taskId: string; outcomeNote: string; operatorId: string;
  nextAction?: { type: FollowUpTask['type']; dueAt: string; assignedOperatorId: string; reason: string };
  terminalReason?: string;
}): Promise<FollowUpTask> {
  const task = await repos.followUpTasks.getOrThrow(input.taskId);
  if (task.status !== 'OPEN') throw new FollowUpRuleError('Only open tasks can be completed.');
  const hasNext = !!input.nextAction?.dueAt && !!input.nextAction?.assignedOperatorId;
  const hasTerminal = !!input.terminalReason?.trim();
  if (!hasNext && !hasTerminal) {
    throw new FollowUpRuleError('Completing a follow-up requires another dated next action or a terminal reason.');
  }
  // Closing out a follow-up on a lead closes the lead out: the reason is a dead reason, and a lead
  // whose last task was closed with one must not sit in Research looking alive (D-140). Checked
  // BEFORE anything is written, so a lead that cannot move to Dead leaves the task open too.
  // Realtor and buyer tasks close only themselves.
  const entity = task.entityType ?? 'PROPERTY';
  const killsLead = hasTerminal && !hasNext && !!task.propertyId && (entity === 'PROPERTY' || entity === 'SELLER');
  const property = killsLead ? await repos.properties.get(task.propertyId) : undefined;
  if (property && property.stage !== 'DEAD') {
    const check = canTransition(property.stage, 'DEAD');
    if (!check.allowed) throw new FollowUpRuleError(check.reason ?? 'This lead cannot be moved to Dead from its current stage.');
  }
  let nextTaskId = '';
  if (input.nextAction) {
    const next = await scheduleFollowUp({
      propertyId: task.propertyId,
      entityType: task.entityType ?? 'PROPERTY',
      realtorId: task.realtorId ?? '',
      buyerId: task.buyerId ?? '',
      contactId: task.contactId,
      type: input.nextAction.type,
      reason: input.nextAction.reason || 'Continued follow-up',
      dueAt: input.nextAction.dueAt,
      assignedOperatorId: input.nextAction.assignedOperatorId,
      operatorId: input.operatorId,
    });
    nextTaskId = next.id;
  }
  const completed = touch({
    ...task, status: 'COMPLETED' as const, completedAt: nowIso(),
    outcomeNote: input.outcomeNote, nextTaskId, terminalReason: input.terminalReason ?? '',
  }, input.operatorId);
  await repos.followUpTasks.put(completed);
  if (task.propertyId) {
    await appendTimelineEvent({
      propertyId: task.propertyId, operatorId: input.operatorId, eventType: 'FOLLOW_UP_COMPLETED',
      summary: `Follow-up #${task.sequenceNumber} completed${hasTerminal ? ` — terminal: ${input.terminalReason}` : ''}`,
      linkedEntityType: 'followUpTask', linkedEntityId: task.id,
    });
  }
  if (property && property.stage !== 'DEAD') {
    await changeStage(property.id, 'DEAD', input.operatorId, input.terminalReason!.trim());
  }
  return completed;
}

/**
 * Settle the follow-ups a call has just dealt with (D-127).
 *
 * `completeCall` schedules the next action but never touched the task that caused the call, so a
 * follow-up answered by dialling stayed OPEN and would put the same seller back in tomorrow's
 * queue beside the new one. Two different things happen here:
 *
 *   - `answeredTaskIds` — the due tasks the call was made for — are COMPLETED, pointing at the
 *     next task, exactly as completing them by hand would.
 *   - every other open CALL task to the SAME person (or to nobody in particular) is CANCELLED as
 *     superseded: the call produced a newer plan, and two dated call-backs for one seller is the
 *     duplicate the queue would dial twice. Only CALL tasks — research, paperwork and appointments
 *     are not replaced by a call — and never a call-back owed to someone else on the property: a
 *     conversation with the listing agent does not answer the owner's request to be rung Friday.
 *
 * Idempotent: a task that is no longer OPEN is left alone, so a retried close-out is harmless.
 */
export async function settleTasksForCall(input: {
  propertyId: string; answeredTaskIds: string[]; nextTaskId: string; callSessionId: string;
  /** Who was called. Call-backs owed to anyone else on the property are left alone. */
  contactId: string;
  outcomeNote: string; operatorId: string;
  /** Set when the call closed the lead out instead of scheduling another step. */
  terminalReason?: string;
}): Promise<{ completed: string[]; cancelled: string[] }> {
  const open = (await repos.followUpTasks.getAll())
    .filter((t) => t.propertyId === input.propertyId && t.status === 'OPEN' && t.id !== input.nextTaskId);
  const completed: string[] = [];
  const cancelled: string[] = [];
  for (const task of open) {
    if (input.answeredTaskIds.includes(task.id)) {
      await repos.followUpTasks.put(touch({
        ...task, status: 'COMPLETED' as const, completedAt: nowIso(),
        outcomeNote: input.outcomeNote, nextTaskId: input.nextTaskId,
        terminalReason: input.terminalReason ?? '',
      }, input.operatorId));
      await appendTimelineEvent({
        propertyId: task.propertyId, operatorId: input.operatorId, eventType: 'FOLLOW_UP_COMPLETED',
        summary: `Follow-up #${task.sequenceNumber} completed by a call — ${input.outcomeNote}`,
        linkedEntityType: 'followUpTask', linkedEntityId: task.id,
        metadata: { callSessionId: input.callSessionId },
      });
      completed.push(task.id);
    } else if (task.type === 'CALL' && (!task.contactId || task.contactId === input.contactId)) {
      await repos.followUpTasks.put(touch({
        ...task, status: 'CANCELLED' as const, completedAt: nowIso(),
        terminalReason: 'Superseded by a later call',
      }, input.operatorId));
      await appendTimelineEvent({
        propertyId: task.propertyId, operatorId: input.operatorId, eventType: 'FOLLOW_UP_CANCELLED',
        summary: `Follow-up #${task.sequenceNumber} cancelled — superseded by a later call`,
        linkedEntityType: 'followUpTask', linkedEntityId: task.id,
        metadata: { callSessionId: input.callSessionId },
      });
      cancelled.push(task.id);
    }
  }
  return { completed, cancelled };
}

export interface FollowUpBuckets {
  today: FollowUpTask[]; overdue: FollowUpTask[]; upcoming: FollowUpTask[];
  completed: FollowUpTask[]; cancelled: FollowUpTask[];
}

export function bucketTasks(tasks: FollowUpTask[], now = new Date()): FollowUpBuckets {
  const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(now); endOfDay.setHours(23, 59, 59, 999);
  const buckets: FollowUpBuckets = { today: [], overdue: [], upcoming: [], completed: [], cancelled: [] };
  for (const t of tasks) {
    if (t.status === 'COMPLETED') { buckets.completed.push(t); continue; }
    if (t.status === 'CANCELLED') { buckets.cancelled.push(t); continue; }
    const due = new Date(t.dueAt);
    if (due < startOfDay) buckets.overdue.push(t);
    else if (due <= endOfDay) buckets.today.push(t);
    else buckets.upcoming.push(t);
  }
  const byDue = (a: FollowUpTask, b: FollowUpTask) => a.dueAt.localeCompare(b.dueAt);
  buckets.today.sort(byDue); buckets.overdue.sort(byDue); buckets.upcoming.sort(byDue);
  return buckets;
}
