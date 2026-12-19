import { deriveProgress, dayKey } from '../domain/progress';
import { repos, repositoryTransaction } from '../storage/repositories/repos';
import { getConfig } from './configService';
import { touch } from '../domain/factories';
import { nowIso, uuid } from '../utils/util';
import type { TimelineEvent } from '../domain/types';
import { closeTransaction, openTransaction } from './transactionService';
import { closeOpenTasksForEndedDeal } from './propertyService';

export async function loadProgress() {
  const [properties, calls, drafts, offers, templates, events, cfg, realtorCalls, buyerCalls] = await Promise.all([
    repos.properties.getAll(), repos.callSessions.getAll(), repos.communicationDrafts.getAll(),
    repos.offerEvents.getAll(), repos.emailTemplates.getAll(), repos.timelineEvents.getAll(), getConfig(), repos.realtorCallSessions.getAll(), repos.buyerCallSessions.getAll(),
  ]);
  return deriveProgress({ properties, calls, drafts, offers, templates, events, realtorCalls, buyerCalls }, cfg.timezone);
}

export async function recordDealMilestone(propertyId: string, kind: 'contracts' | 'closings', actualDate: string, reference: string, operatorId: string) {
  const cfg = await getConfig();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(actualDate) || !Number.isFinite(Date.parse(actualDate)) || new Date(`${actualDate}T12:00:00Z`).toISOString().slice(0,10) !== actualDate || actualDate > dayKey(new Date(), cfg.timezone)) throw new Error('Choose the actual date, today or earlier.');
  if (!reference.trim()) throw new Error('Add a signed-document or closing reference.');
  return repositoryTransaction(['properties', 'timelineEvents'], async (tx) => {
    const pr = repos.properties.inTransaction(tx), er = repos.timelineEvents.inTransaction(tx);
    const property = await pr.get(propertyId);
    if (!property) throw new Error('Property not found.');
    const events = await er.getAll();
    const voided = new Set(events.map((e) => e.metadata.progressVoidId));
    if (events.some((e) => e.propertyId === propertyId && e.metadata.progressKind === kind && !voided.has(e.id))) throw new Error('This milestone is already recorded. Correct the previous record first if needed.');
    const stamp = nowIso();
    const event: TimelineEvent = { id: uuid(), propertyId, eventType: 'OTHER', occurredAt: stamp, operatorId,
      summary: `${kind === 'contracts' ? 'Fully signed contract' : 'Deal closed'} on ${actualDate} — ${reference.trim()}`,
      linkedEntityType: 'property', linkedEntityId: propertyId,
      metadata: { progressKind: kind, actualDate, reference: reference.trim(), previousStage: property.stage } };
    await er.put(event);
    const to = kind === 'closings' ? 'CLOSED' : property.stage === 'CLOSED' ? 'CLOSED' : 'UNDER_CONTRACT';
    await pr.put(touch({ ...property, stage: to }, operatorId));
    await er.put({ ...event, id: uuid(), eventType: 'STAGE_CHANGED', summary: `Stage: ${property.stage} → ${to}`, metadata: { from: property.stage, to } });
    return event;
  }).then(async (event) => {
    // The transaction record is opened AFTER the milestone commits, deliberately outside its
    // transaction (D-100). The milestone events are what the progress score counts and what a
    // correction voids; they must land whether or not the contract record does. Opening the
    // transaction is idempotent, so a failure here leaves a property under contract with no
    // deadline tracking — visible and fixable — rather than a milestone that silently did not
    // record.
    if (kind === 'contracts') {
      await openTransaction({
        propertyId, contractSignedAt: actualDate, documentReference: reference.trim(), operatorId,
      });
    } else {
      await closeTransaction(propertyId, actualDate, operatorId);
      // Recording the closing is how a deal reaches CLOSED, so it closes the deal's tasks the
      // way changeStage does (D-142).
      await closeOpenTasksForEndedDeal(propertyId, 'CLOSED', '', operatorId);
    }
    return event;
  });
}

export async function correctProgress(sourceId: string, propertyId: string, reason: string, operatorId: string, qualityOnly = false) {
  if (!reason.trim()) throw new Error('Enter the reason for this correction.');
  return repositoryTransaction(['timelineEvents', 'followUpTasks', 'properties', 'callSessions', 'communicationDrafts', 'realtorCallSessions', 'buyerCallSessions', 'offerEvents'], async (tx) => {
    const er = repos.timelineEvents.inTransaction(tx);
    const events = await er.getAll();
    if (events.some((e) => e.metadata.progressVoidId === sourceId && (!e.metadata.progressVoidKind || (qualityOnly && e.metadata.progressVoidKind === 'quality')))) return;
    const event = events.find((e) => e.id === sourceId && e.propertyId === propertyId);
    // An offer counted from a verbal offer event or from a move to Offer Made (D-065) is
    // corrected by its event id, like a letter is by its draft id.
    const source = (event?.metadata.progressKind || event?.eventType === 'STAGE_CHANGED') ? event
      : await repos.callSessions.inTransaction(tx).get(sourceId)
        ?? await repos.communicationDrafts.inTransaction(tx).get(sourceId)
        ?? await repos.offerEvents.inTransaction(tx).get(sourceId)
        ?? await repos.realtorCallSessions.inTransaction(tx).get(sourceId)
        ?? await repos.buyerCallSessions.inTransaction(tx).get(sourceId);
    if (!source || source.propertyId !== propertyId) throw new Error('This progress record does not belong to this property.');
    if (qualityOnly && !await repos.callSessions.inTransaction(tx).get(sourceId) && !await repos.realtorCallSessions.inTransaction(tx).get(sourceId)) throw new Error('Quality correction requires a call record.');
    await er.put({ id: uuid(), propertyId, eventType: 'CORRECTION', occurredAt: nowIso(), operatorId,
      summary: `Progress correction: ${reason.trim()}`, linkedEntityType: 'progress', linkedEntityId: sourceId,
      metadata: { progressVoidId: sourceId, ...(qualityOnly ? {progressVoidKind:'quality'} : {}), reason: reason.trim() } });
    // Remove only the follow-up generated by this mistaken send; retain the historical task.
    const tr = repos.followUpTasks.inTransaction(tx);
    for (const task of await tr.getAll()) if (task.sourceDraftId === sourceId && task.status === 'OPEN') {
      await tr.put(touch({ ...task, status: 'CANCELLED', terminalReason: reason.trim() }, operatorId));
    }
    if (event?.metadata.progressKind) {
      const pr = repos.properties.inTransaction(tx), p = await pr.get(propertyId);
      const expected = event.metadata.progressKind === 'closings' ? 'CLOSED' : 'UNDER_CONTRACT';
      if (p?.stage === expected && typeof event.metadata.previousStage === 'string') {
        await pr.put(touch({ ...p, stage: event.metadata.previousStage as typeof p.stage }, operatorId));
      }
    }
  });
}

// Used by offer send confirmation; the date is a calendar date in the configured timezone.
export function nextDayDue(timezone: string, now = new Date()): string {
  const day = dayKey(now, timezone);
  const next = new Date(`${day}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  const target = next.toISOString().slice(0,10);
  // Resolve 09:00 in the configured zone without assuming its UTC offset or DST length.
  let date = new Date(`${target}T09:00:00Z`);
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const get = (k: string) => parts.find((p) => p.type === k)!.value;
    const displayed = Date.parse(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:00Z`);
    date = new Date(date.getTime() + Date.parse(`${target}T09:00:00Z`) - displayed);
  }
  return date.toISOString();
}
