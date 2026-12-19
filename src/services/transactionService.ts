/**
 * The executed contract — from signature through funding (D-100).
 *
 * A signed contract used to be one timeline event carrying a date and a line of free text.
 * That is enough to score a milestone and move a stage, and nothing at all for running the
 * deal. This module owns the record that fills the gap, and one rule shapes all of it:
 *
 *   **A deadline that is written down but never surfaces is not tracked, it is remembered.**
 *
 * So every date on a transaction generates a dated `FollowUpTask` — the queue the operator
 * already works from every morning — rather than a badge on a screen nobody opens on the day
 * it matters. Moving a date reschedules the task it produced; clearing one cancels it. That is
 * what `deadlineTaskIds` is for, and it is why a deadline cannot quietly leave two tasks
 * behind.
 *
 * What this module does NOT do: it does not touch the milestone timeline events, which are
 * still what the progress score counts. This record sits beside them. Nothing that counted
 * before counts differently now.
 */

import type {
  FollowUpTask, Transaction, TransactionDeadlineKey, TransactionStatus,
} from '../domain/types';
import { audit, touch } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import { appendTimelineEvent } from './timelineService';
import { cancelFollowUp, scheduleFollowUp, updateFollowUp } from './followUpService';
import { nowIso, uuid } from '../utils/util';

export class TransactionRuleError extends Error {}

/**
 * The deadlines, in the order a contract runs them, with the wording that reaches the queue.
 *
 * The reason text is what the operator sees in Today's list at 9am, so it says what falls due
 * rather than naming a field: "Inspection period ends" is an instruction, `inspectionDeadline`
 * is a column.
 */
export const TRANSACTION_DEADLINES: readonly {
  key: TransactionDeadlineKey;
  field: keyof Pick<Transaction,
    'inspectionDeadline' | 'dueDiligenceDeadline' | 'financingDeadline' | 'scheduledCloseAt'>;
  label: string;
  reason: string;
  type: FollowUpTask['type'];
}[] = [
  { key: 'inspection', field: 'inspectionDeadline', label: 'Inspection deadline', reason: 'Inspection period ends', type: 'RESEARCH' },
  { key: 'dueDiligence', field: 'dueDiligenceDeadline', label: 'Due diligence deadline', reason: 'Due diligence period ends — last day to walk without losing the deposit', type: 'RESEARCH' },
  { key: 'financing', field: 'financingDeadline', label: 'Financing deadline', reason: 'Financing contingency expires', type: 'WAIT_FOR_DOCS' },
  { key: 'scheduledClose', field: 'scheduledCloseAt', label: 'Scheduled close', reason: 'Scheduled closing date', type: 'OTHER' },
] as const;

export const TRANSACTION_STATUS_LABELS: Record<TransactionStatus, string> = {
  UNDER_CONTRACT: 'Under contract',
  DUE_DILIGENCE: 'Due diligence',
  CLEAR_TO_CLOSE: 'Clear to close',
  CLOSED: 'Closed',
  TERMINATED: 'Terminated',
};

/**
 * A date-only deadline becomes a task due at 9am local on that day.
 *
 * Deliberately not midnight: a deadline task that comes due at 00:00 is already overdue by the
 * time anybody looks at the queue, and the whole point is to be told before it passes.
 */
function dueAtFor(dateOnly: string): string {
  return new Date(`${dateOnly}T09:00:00`).toISOString();
}

function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
}

/** The transaction for a property, if one has been opened. Newest first when several exist. */
export async function transactionForProperty(propertyId: string): Promise<Transaction | undefined> {
  return (await repos.transactions.getAll())
    .filter((t) => t.propertyId === propertyId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

/** A blank transaction for a property that has just gone under contract. */
export function newTransaction(
  propertyId: string, contractSignedAt: string, documentReference: string, operatorId: string,
): Transaction {
  return {
    id: uuid(),
    propertyId,
    status: 'UNDER_CONTRACT',
    contractSignedAt,
    purchasePriceCents: null,
    documentReference,
    emdAmountCents: null,
    emdHeldBy: '',
    emdReceivedAt: '',
    inspectionDeadline: '',
    dueDiligenceDeadline: '',
    financingDeadline: '',
    scheduledCloseAt: '',
    titleCompany: '',
    closingContactId: '',
    assignedBuyerId: '',
    assignmentFeeCents: null,
    feeReceivedCents: null,
    actualCloseAt: '',
    notes: '',
    deadlineTaskIds: {},
    ...audit(operatorId),
  };
}

/**
 * Open the transaction for a property that has just gone under contract.
 *
 * Idempotent by design: `recordDealMilestone` already refuses a second contract milestone, but
 * this is called from inside that flow and must not be the thing that breaks if it is ever
 * called twice. An existing transaction is returned untouched rather than replaced — its
 * deadlines and earnest money are the operator's work, not something a re-run may discard.
 */
export async function openTransaction(input: {
  propertyId: string; contractSignedAt: string; documentReference: string; operatorId: string;
}): Promise<Transaction> {
  const existing = await transactionForProperty(input.propertyId);
  if (existing) return existing;
  const transaction = newTransaction(
    input.propertyId, input.contractSignedAt, input.documentReference, input.operatorId,
  );
  await repos.transactions.put(transaction);
  await appendTimelineEvent({
    propertyId: input.propertyId,
    eventType: 'OTHER',
    summary: `Contract opened — signed ${input.contractSignedAt}`,
    operatorId: input.operatorId,
    linkedEntityType: 'transaction',
    linkedEntityId: transaction.id,
  });
  return transaction;
}

/** Mark the transaction closed when the closing milestone is recorded. */
export async function closeTransaction(
  propertyId: string, actualCloseAt: string, operatorId: string,
): Promise<Transaction | undefined> {
  const existing = await transactionForProperty(propertyId);
  if (!existing) return undefined;
  const closed = touch({ ...existing, status: 'CLOSED' as const, actualCloseAt }, operatorId);
  await repos.transactions.put(closed);
  // A closed deal's deadlines are history; leaving them open would put a closed property back
  // in tomorrow's queue.
  await cancelDeadlineTasks(closed, operatorId, 'Deal closed');
  return closed;
}

/** Cancel every open deadline task this transaction generated. */
async function cancelDeadlineTasks(
  transaction: Transaction, operatorId: string, reason: string,
): Promise<void> {
  for (const taskId of Object.values(transaction.deadlineTaskIds)) {
    if (!taskId) continue;
    const task = await repos.followUpTasks.get(taskId);
    if (task?.status === 'OPEN') await cancelFollowUp({ taskId, reason, operatorId });
  }
}

/**
 * Save the operator's edits and bring the deadline tasks into line with the dates.
 *
 * Three cases, and each is a different action on the queue rather than a rewrite of it:
 *   - a date that was blank and now is not → schedule a task
 *   - a date that moved                    → reschedule the task it already made
 *   - a date that was cleared              → cancel that task
 *
 * The task ids live on the transaction so none of this depends on matching by reason text.
 */
export async function saveTransaction(
  changes: Transaction, operatorId: string,
): Promise<Transaction> {
  const previous = await repos.transactions.get(changes.id);
  if (!previous) throw new TransactionRuleError('This transaction no longer exists.');
  const property = await repos.properties.get(changes.propertyId);
  if (!property) throw new TransactionRuleError('Property not found.');

  for (const { field } of TRANSACTION_DEADLINES) {
    const value = changes[field];
    if (value && !isDateOnly(value)) {
      throw new TransactionRuleError('Deadlines must be real calendar dates.');
    }
  }
  if (changes.feeReceivedCents !== null && changes.feeReceivedCents < 0) {
    throw new TransactionRuleError('A received fee cannot be negative.');
  }

  const deadlineTaskIds = { ...previous.deadlineTaskIds };
  for (const deadline of TRANSACTION_DEADLINES) {
    const next = changes[deadline.field];
    const before = previous[deadline.field];
    const taskId = deadlineTaskIds[deadline.key];
    if (next === before && taskId) continue;

    if (!next) {
      if (taskId) {
        const task = await repos.followUpTasks.get(taskId);
        if (task?.status === 'OPEN') {
          await cancelFollowUp({ taskId, reason: 'Deadline removed', operatorId });
        }
        delete deadlineTaskIds[deadline.key];
      }
      continue;
    }

    const existingTask = taskId ? await repos.followUpTasks.get(taskId) : undefined;
    if (existingTask && existingTask.status === 'OPEN') {
      await updateFollowUp({
        taskId: existingTask.id,
        type: existingTask.type,
        reason: existingTask.reason,
        dueAt: dueAtFor(next),
        assignedOperatorId: existingTask.assignedOperatorId,
        operatorId,
      });
      continue;
    }
    const task = await scheduleFollowUp({
      propertyId: changes.propertyId,
      type: deadline.type,
      reason: `${deadline.reason} — ${property.address1 || 'this property'}`,
      dueAt: dueAtFor(next),
      assignedOperatorId: operatorId,
      operatorId,
    });
    deadlineTaskIds[deadline.key] = task.id;
  }

  const saved = touch({ ...changes, deadlineTaskIds, updatedAt: nowIso() }, operatorId);
  await repos.transactions.put(saved);
  return saved;
}

/**
 * What is outstanding on this contract, for the panel's header.
 *
 * Only ever reports what is true — a date that has passed, a deposit with no received stamp, a
 * closed deal whose fee was never recorded. It does not conclude anything from silence.
 */
export interface TransactionAlert {
  key: string;
  tone: 'DANGER' | 'WARN' | 'INFO';
  text: string;
}

export function transactionAlerts(t: Transaction, today: string): TransactionAlert[] {
  const out: TransactionAlert[] = [];
  if (t.status !== 'CLOSED' && t.status !== 'TERMINATED') {
    for (const deadline of TRANSACTION_DEADLINES) {
      const value = t[deadline.field];
      if (!value) continue;
      if (value < today) {
        out.push({ key: deadline.key, tone: 'DANGER', text: `${deadline.label} passed on ${value}` });
      } else if (value === today) {
        out.push({ key: deadline.key, tone: 'WARN', text: `${deadline.label} is today` });
      }
    }
    if (t.emdAmountCents !== null && !t.emdReceivedAt) {
      out.push({ key: 'emd', tone: 'WARN', text: 'Earnest money is not recorded as received' });
    }
  }
  if (t.status === 'CLOSED' && t.feeReceivedCents === null) {
    out.push({ key: 'fee', tone: 'INFO', text: 'Closed, but the fee received has not been recorded' });
  }
  return out;
}
