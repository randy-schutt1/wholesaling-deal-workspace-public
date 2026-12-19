// Property, contact-link, stage, strategy and dead/DNC workflows.

import type {
  Contact, ContactRole, ListingKind, Property, PropertyContactRole, Stage, Strategy,
  StrategyClassification,
} from '../domain/types';
import { canTransition, STAGE_LABELS } from '../domain/stages';
import { LISTING_KIND_LABELS } from '../domain/propertyList';
import { normalizedAddressKey } from '../domain/normalize';
import { audit, touch } from '../domain/factories';
import { repos, repositoryTransaction } from '../storage/repositories/repos';
import { NotFoundError } from '../storage/repositories/repos';
import { createWriteQueue } from '../utils/writeQueue';
import { appendTimelineEvent } from './timelineService';
import { nowIso, uuid } from '../utils/util';

export class WorkflowRuleError extends Error {}

/**
 * Change one property as it is NOW, in one transaction (D-150 audit F1): the read, the rule check
 * inside `change` and the write cannot interleave with another tab's or another service's write, so
 * a do-not-contact flag, a stage change, a note and an attribution projection landing together all
 * survive. `change` must be synchronous; throwing from it aborts with nothing written.
 */
export async function patchProperty(
  propertyId: string, change: (current: Property) => Property, operatorId: string,
): Promise<{ before: Property; after: Property }> {
  return repositoryTransaction(['properties'], async (tx) => {
    const store = repos.properties.inTransaction(tx);
    const before = await store.get(propertyId);
    if (!before) throw new NotFoundError(`properties/${propertyId} not found`);
    const after = await store.put(touch(change(before), operatorId));
    return { before, after };
  });
}

export async function saveProperty(p: Property, operatorId: string, isNew: boolean): Promise<Property> {
  const next = touch({ ...p, normalizedAddressKey: normalizedAddressKey(p.address1, p.zip, p.unit) }, operatorId);
  await repos.properties.put(next);
  await appendTimelineEvent({
    propertyId: next.id,
    eventType: isNew ? 'PROPERTY_CREATED' : 'PROPERTY_UPDATED',
    summary: isNew ? `Property created: ${next.address1}` : 'Property record updated',
    operatorId,
  });
  return next;
}

/**
 * One in-flight chain per property, so two inline edits cannot interleave.
 *
 * Re-reading the record inside the call is not enough on its own: tab from Year Built to
 * County quickly and the second read still happens before the first write lands, so the
 * second save carries a stale year and silently reverts it. The operator sees the value they
 * typed disappear on the next reload, with nothing to explain it.
 */
const queuePropertyWrite = createWriteQueue();

/**
 * Commit one field edited in place, without going through the full property form.
 *
 * The record is re-read inside the call rather than patched from whatever copy the caller
 * is holding: the Key Facts card, a live call, and a background refetch can all be looking
 * at the same property at once, and a stale spread would silently revert someone else's
 * field. `apply` therefore receives the current record and returns the next one.
 *
 * The timeline summary is required, not optional — an inline edit is the easiest kind of
 * change to make by accident, so it is the kind that most needs a trail.
 */
export async function updatePropertyField(input: {
  propertyId: string;
  operatorId: string;
  summary: string;
  apply: (current: Property) => Property;
}): Promise<Property> {
  return queuePropertyWrite(input.propertyId, async () => {
    const { after: next } = await patchProperty(input.propertyId, (current) => {
      const applied = input.apply(current);
      return { ...applied, normalizedAddressKey: normalizedAddressKey(applied.address1, applied.zip, applied.unit) };
    }, input.operatorId);
    await appendTimelineEvent({
      propertyId: next.id,
      eventType: 'FIELD_VALUE_UPDATED',
      summary: input.summary,
      operatorId: input.operatorId,
      linkedEntityType: 'property',
      linkedEntityId: next.id,
    });
    return next;
  });
}

/**
 * Archive a property, or bring it back (D-089).
 *
 * Archiving was a one-way door: the list loader dropped archived records, no control existed
 * to show them, and nothing could clear the flag. The only way back was restoring a whole
 * backup — which the audit named specifically as the thing archive recovery must not be, since
 * it trades one mistaken row for every change made since the backup.
 *
 * The record is untouched apart from the flag. Nothing is deleted, no history is rewritten,
 * and the timeline keeps both halves so an archive and its restore are both accounted for.
 */
export async function setPropertyArchived(
  propertyId: string, archived: boolean, operatorId: string,
): Promise<Property> {
  const p = await repos.properties.getOrThrow(propertyId);
  if (p.archived === archived) return p;
  const next = touch({ ...p, archived }, operatorId);
  await repos.properties.put(next);
  await appendTimelineEvent({
    propertyId, operatorId, eventType: 'FIELD_VALUE_UPDATED',
    summary: archived
      ? 'Archived — hidden from the property list, and restorable from it'
      : 'Restored from the archive',
    linkedEntityType: 'property', linkedEntityId: propertyId,
  });
  return next;
}

/**
 * Record whether a listing was for sale or for rent (D-090).
 *
 * Separate from the property form because the common case is a batch: a list pulled from one
 * rental source is all rentals, and marking forty of them one dialog at a time is how the field
 * stays UNKNOWN forever. Timeline-logged like any other material change — which of the two a
 * listing was is exactly the sort of fact a later reader needs to explain a call.
 */
export async function setListingKind(
  propertyId: string, listingKind: ListingKind, operatorId: string,
): Promise<Property> {
  const p = await repos.properties.getOrThrow(propertyId);
  if ((p.listingKind ?? 'UNKNOWN') === listingKind) return p;
  const next = touch({ ...p, listingKind }, operatorId);
  await repos.properties.put(next);
  await appendTimelineEvent({
    propertyId, operatorId, eventType: 'FIELD_VALUE_UPDATED',
    summary: `Listing recorded as ${LISTING_KIND_LABELS[listingKind].toLowerCase()}`,
    linkedEntityType: 'property', linkedEntityId: propertyId,
  });
  return next;
}

export async function changeStage(propertyId: string, to: Stage, operatorId: string, deadReason = ''): Promise<Property> {
  // Checked and written against the record as it is at the moment of writing (audit F1).
  const { before: p, after: next } = await patchProperty(propertyId, (current) => {
    const check = canTransition(current.stage, to);
    if (!check.allowed) throw new WorkflowRuleError(check.reason ?? 'Stage change not allowed.');
    if (to === 'DEAD' && !deadReason.trim() && !current.deadReason.trim()) {
      throw new WorkflowRuleError('Marking a property DEAD requires a dead reason.');
    }
    return { ...current, stage: to, deadReason: to === 'DEAD' ? (deadReason || current.deadReason) : current.deadReason };
  }, operatorId);
  const from = p.stage;
  await appendTimelineEvent({
    propertyId, operatorId,
    eventType: to === 'DEAD' ? 'MARKED_DEAD' : 'STAGE_CHANGED',
    summary: to === 'DEAD'
      ? `Marked DEAD — ${deadReason || p.deadReason}`
      : `Stage: ${STAGE_LABELS[from]} → ${STAGE_LABELS[to]}`,
    metadata: { from, to },
  });
  if (to === 'DEAD' || to === 'CLOSED') {
    await closeOpenTasksForEndedDeal(propertyId, to, next.deadReason, operatorId);
  }
  return next;
}

/**
 * A dead or closed deal has nothing left to do (owner, 2026-09-16, D-142): every OPEN task on the
 * property — seller, realtor and buyer tasks alike — is CANCELLED with the reason, so its next
 * action clears and nothing about it stays in Follow-ups, the dashboard or tomorrow's Calls queue.
 * CANCELLED rather than COMPLETED because the work was not done; it stopped mattering. Moving the
 * deal back out of Dead does not reopen them — schedule the next action again.
 *
 * Idempotent: only OPEN tasks are touched, so running it twice cancels nothing twice.
 */
export async function closeOpenTasksForEndedDeal(
  propertyId: string, stage: 'DEAD' | 'CLOSED', deadReason: string, operatorId: string,
): Promise<string[]> {
  const open = (await repos.followUpTasks.getAll())
    .filter((t) => t.propertyId === propertyId && t.status === 'OPEN');
  const why = stage === 'DEAD'
    ? `Lead marked dead${deadReason.trim() ? ` — ${deadReason.trim()}` : ''}`
    : 'Deal closed';
  for (const task of open) {
    await repos.followUpTasks.put(touch({
      ...task, status: 'CANCELLED' as const, completedAt: nowIso(), terminalReason: why,
    }, operatorId));
    await appendTimelineEvent({
      propertyId, operatorId, eventType: 'FOLLOW_UP_CANCELLED',
      summary: `Follow-up #${task.sequenceNumber} closed automatically — ${why.charAt(0).toLowerCase()}${why.slice(1)}`,
      linkedEntityType: 'followUpTask', linkedEntityId: task.id,
      metadata: { autoClosedBy: stage },
    });
  }
  return open.map((t) => t.id);
}

/**
 * The same rule over leads that were already dead or closed before D-142, run on every load.
 * Cheap and idempotent: a workspace with no stranded task writes nothing.
 */
export async function closeTasksOnEndedDeals(operatorId: string): Promise<number> {
  const [properties, tasks] = await Promise.all([repos.properties.getAll(), repos.followUpTasks.getAll()]);
  const withOpenTasks = new Set(tasks.filter((t) => t.status === 'OPEN' && t.propertyId).map((t) => t.propertyId));
  let closed = 0;
  for (const p of properties) {
    if ((p.stage !== 'DEAD' && p.stage !== 'CLOSED') || !withOpenTasks.has(p.id)) continue;
    closed += (await closeOpenTasksForEndedDeal(p.id, p.stage, p.deadReason, operatorId)).length;
  }
  return closed;
}

/**
 * Star (or unstar) a property as a top prospect.
 *
 * Two things it deliberately does not do. It writes no timeline event, because a star is the
 * operator's own triage marker rather than a fact about the deal, and a history that logs
 * every star and unstar buries the calls and offers it exists to hold. And it does not
 * `touch` the record: Last Updated is what the list sorts by out of the box, and starring ten
 * prospects must not rewrite the top of that list — the star is not a change to what the
 * record says about the house. The write still reaches the cloud, because sync is driven by
 * the write itself and not by a timestamp comparison.
 */
export async function setPropertyFavorite(
  propertyId: string, favorite: boolean, now = new Date(),
): Promise<Property> {
  const p = await repos.properties.getOrThrow(propertyId);
  if (!!p.favoritedAt === favorite) return p;
  const next: Property = { ...p, favoritedAt: favorite ? now.toISOString() : '' };
  await repos.properties.put(next);
  return next;
}

/** The same, for a selection. Returns how many actually changed. */
export async function setPropertiesFavorite(
  propertyIds: string[], favorite: boolean, now = new Date(),
): Promise<number> {
  let changed = 0;
  for (const id of propertyIds) {
    const before = await repos.properties.get(id);
    if (!before || !!before.favoritedAt === favorite) continue;
    await setPropertyFavorite(id, favorite, now);
    changed += 1;
  }
  return changed;
}

export async function setDoNotContact(propertyId: string, operatorId: string): Promise<void> {
  await patchProperty(propertyId, (p) => ({ ...p, doNotContact: true }), operatorId);
  // Cancel open outreach tasks (CALL/TEXT/EMAIL) — spec §16.
  const tasks = (await repos.followUpTasks.getAll()).filter(
    (t) => t.propertyId === propertyId && t.status === 'OPEN' && ['CALL', 'TEXT', 'EMAIL'].includes(t.type),
  );
  for (const t of tasks) {
    await repos.followUpTasks.put(touch({ ...t, status: 'CANCELLED', terminalReason: 'DO_NOT_CONTACT set' }, operatorId));
    await appendTimelineEvent({
      propertyId, operatorId, eventType: 'FOLLOW_UP_CANCELLED',
      summary: `Outreach task cancelled (${t.type}) — do-not-contact`, linkedEntityType: 'followUpTask', linkedEntityId: t.id,
    });
  }
  await appendTimelineEvent({
    propertyId, operatorId, eventType: 'DO_NOT_CONTACT_SET',
    summary: 'Do-not-contact set; outreach quick actions suppressed and open outreach tasks cancelled',
  });
}

export async function linkContact(input: {
  propertyId: string; contact: Contact; role: ContactRole; isPrimary: boolean; operatorId: string;
  roleDetails?: Partial<PropertyContactRole>;
}): Promise<PropertyContactRole> {
  await repos.contacts.put(input.contact);
  if (input.isPrimary) {
    // Only one primary per property: clear others.
    const existing = (await repos.propertyContactRoles.getAll()).filter(
      (r) => r.propertyId === input.propertyId && r.isPrimary,
    );
    for (const r of existing) {
      await repos.propertyContactRoles.put(touch({ ...r, isPrimary: false }, input.operatorId));
    }
  }
  const link: PropertyContactRole = {
    id: uuid(),
    propertyId: input.propertyId,
    contactId: input.contact.id,
    role: input.role,
    isPrimary: input.isPrimary,
    ownershipOrDecisionStatus: '', agencyRepresentationStatus: '',
    buyerSideParticipationStatus: '', brokerApprovalStatus: '', requiredDisclosures: '',
    validFrom: '', validTo: '', notes: '',
    ...audit(input.operatorId),
    ...input.roleDetails,
  };
  await repos.propertyContactRoles.put(link);
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'CONTACT_LINKED',
    summary: `Contact linked as ${input.role}`, linkedEntityType: 'contact', linkedEntityId: input.contact.id,
  });
  return link;
}

/**
 * Remove a contact from a property (owner, 2026-09-06).
 *
 * The link is what goes; the person only goes with it when no other property still points
 * at them, because a listing agent linked to six houses is not deleted by removing them from
 * one. History keeps the name: calls, drafts and timeline rows still carry the contact id
 * they were recorded against, and the timeline line written here says who was removed.
 */
export async function unlinkContact(input: {
  propertyId: string; roleId: string; operatorId: string;
}): Promise<{ contactDeleted: boolean }> {
  const role = await repos.propertyContactRoles.get(input.roleId);
  if (!role || role.propertyId !== input.propertyId) {
    throw new WorkflowRuleError('That contact is not linked to this property.');
  }
  const contact = await repos.contacts.get(role.contactId);
  await repos.propertyContactRoles.delete(role.id);
  const stillLinked = (await repos.propertyContactRoles.getAll()).some((r) => r.contactId === role.contactId);
  if (!stillLinked && contact) await repos.contacts.delete(contact.id);
  const name = contact ? `${contact.firstName} ${contact.lastName}`.trim() || '(unnamed)' : '(unknown)';
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'OTHER',
    summary: `Contact removed: ${name} (${role.role})${stillLinked ? ' — still linked to other properties' : ''}`,
    linkedEntityType: 'contact', linkedEntityId: role.contactId,
  });
  return { contactDeleted: !stillLinked && !!contact };
}

export async function classifyStrategy(input: {
  propertyId: string; strategy: Strategy; status: StrategyClassification['status'];
  rationale: string; evidenceReferences: string; risksOpenQuestions: string;
  deadReasons: string[]; operatorId: string;
}): Promise<StrategyClassification> {
  if (input.strategy === 'PASS_DEAD' && input.deadReasons.filter((r) => r.trim()).length === 0) {
    throw new WorkflowRuleError('PASS_DEAD requires at least one reason.');
  }
  if (!input.rationale.trim()) {
    throw new WorkflowRuleError('A strategy classification requires a rationale.');
  }
  const record: StrategyClassification = {
    id: uuid(),
    propertyId: input.propertyId,
    strategy: input.strategy,
    status: input.status,
    rationale: input.rationale,
    evidenceReferences: input.evidenceReferences,
    risksOpenQuestions: input.risksOpenQuestions,
    deadReasons: input.deadReasons,
    classifiedBy: input.operatorId,
    classifiedAt: nowIso(),
    ...audit(input.operatorId),
  };
  await repos.strategyClassifications.put(record); // append-only
  const p = await repos.properties.getOrThrow(input.propertyId);
  await repos.properties.put(touch({ ...p, currentStrategyClassificationId: record.id }, input.operatorId));
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'STRATEGY_CLASSIFIED',
    summary: `Strategy classified: ${input.strategy} (${input.status})`,
    linkedEntityType: 'strategyClassification', linkedEntityId: record.id,
  });
  return record;
}

/** Completed outbound call attempts for a property. */
export async function attemptCount(propertyId: string): Promise<number> {
  const sessions = await repos.callSessions.getAll();
  return sessions.filter(
    (s) => s.propertyId === propertyId && s.status === 'COMPLETED' && s.direction === 'OUTBOUND',
  ).length;
}

/**
 * The operator says who a linked contact is (D-150) — usually a contact a Zillow capture could
 * not place (an FSBO page that did not say whose number it showed). The role link is updated in
 * place, marked confirmed, and a timeline row records the answer. A later capture never changes
 * a role, so the answer holds.
 */
export async function confirmContactRole(input: {
  propertyId: string; contactId: string; role: 'SELLER' | 'LISTING_AGENT' | 'CO_OWNER' | 'OTHER'; operatorId: string;
}): Promise<PropertyContactRole> {
  const link = (await repos.propertyContactRoles.getAll())
    .find((r) => r.propertyId === input.propertyId && r.contactId === input.contactId);
  if (!link) throw new WorkflowRuleError('That contact is no longer linked to this property.');
  const next = touch({
    ...link,
    role: input.role,
    ownershipOrDecisionStatus: link.ownershipOrDecisionStatus === 'ROLE_TO_REVIEW' ? 'ROLE_CONFIRMED' : link.ownershipOrDecisionStatus,
    notes: [link.notes, `Role confirmed as ${input.role} by the operator.`].filter(Boolean).join(' '),
  }, input.operatorId);
  await repos.propertyContactRoles.put(next);
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'FIELD_VALUE_UPDATED',
    summary: `Contact role confirmed: ${input.role === 'SELLER' ? 'seller (owner)' : input.role === 'LISTING_AGENT' ? 'listing agent' : input.role.toLowerCase()}`,
    linkedEntityType: 'contact', linkedEntityId: input.contactId,
    metadata: { confirmedRole: input.role },
  });
  return next;
}

/**
 * The operator's answer to "how is this listed" (D-150). Wins over every captured observation
 * until cleared (`value: null`). The captured observations are left exactly as they are.
 */
export async function setListingClassification(input: {
  propertyId: string; value: 'FSBO' | 'AGENT_LISTED' | 'NOT_LISTED' | null; operatorId: string;
}): Promise<Property> {
  return updatePropertyField({
    propertyId: input.propertyId, operatorId: input.operatorId,
    summary: input.value ? `Listing type set by the operator: ${input.value === 'FSBO' ? 'for sale by owner' : input.value === 'AGENT_LISTED' ? 'agent-listed' : 'not listed'}`
      : 'Listing type override cleared — the listing evidence decides again',
    apply: (current) => {
      const next = { ...current };
      if (input.value) next.listingClassification = { value: input.value, at: nowIso(), by: input.operatorId };
      else delete next.listingClassification;
      return next;
    },
  });
}
