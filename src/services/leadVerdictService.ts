/**
 * Acting on a lead verdict (D-134): read it for one property, dead-mark one, or clean up many.
 *
 * Every write goes through `propertyService.changeStage`, so a verdict dead is the same record,
 * timeline event and reason as a hand-marked one — and the verdict is re-read from storage at the
 * moment of the write, never trusted from a list row that may be minutes old.
 */
import { readForeclosureTimeline, type ForeclosureTimeline } from '../domain/foreclosureTimeline';
import { eligibleForAutoDead, KEEPABLE_STATES, readLeadVerdict, type LeadVerdict } from '../domain/leadVerdict';
import { touch } from '../domain/factories';
import { appendTimelineEvent } from './timelineService';
import { dayKey } from '../domain/progress';
import { repos } from '../storage/repositories/repos';
import { getConfig } from './configService';
import { signalsForProperty } from './distressService';
import { changeStage } from './propertyService';

export interface PropertyLeadStatus { verdict: LeadVerdict; timeline: ForeclosureTimeline }

export async function leadStatusForProperty(propertyId: string): Promise<PropertyLeadStatus> {
  const [property, sources, signals, cfg] = await Promise.all([
    repos.properties.getOrThrow(propertyId), repos.propertyLeadSources.getAll(), signalsForProperty(propertyId), getConfig(),
  ]);
  const mine = sources.filter((s) => s.propertyId === propertyId);
  const timeline = readForeclosureTimeline({ sources: mine, signals, today: dayKey(new Date(), cfg.timezone) });
  return { verdict: readLeadVerdict({ stage: property.stage, deadReason: property.deadReason, sources: mine, timeline, keep: property.verdictKeep }), timeline };
}

/** Dead-mark one property with the reason its verdict gives. Refuses when the verdict no longer says so. */
export async function markDeadPerVerdict(propertyId: string, operatorId: string): Promise<LeadVerdict> {
  const { verdict } = await leadStatusForProperty(propertyId);
  if (verdict.state !== 'NOT_A_LEAD' || !verdict.suggestedDeadReason) {
    throw new Error('This lead is no longer marked "not a lead" by its lists — choose a reason instead.');
  }
  await changeStage(propertyId, 'DEAD', operatorId, verdict.suggestedDeadReason);
  return verdict;
}

export interface CleanupResult { marked: number; skipped: number; failed: number; byReason: Record<string, number> }

/** The bulk clean-up. Only leads still eligible when their turn comes are touched; worked leads never are. */
export async function markListRejectsDead(propertyIds: string[], operatorId: string): Promise<CleanupResult> {
  const result: CleanupResult = { marked: 0, skipped: 0, failed: 0, byReason: {} };
  for (const id of propertyIds) {
    try {
      const property = await repos.properties.getOrThrow(id);
      const { verdict } = await leadStatusForProperty(id);
      if (!eligibleForAutoDead(property.stage, verdict)) { result.skipped++; continue; }
      await changeStage(id, 'DEAD', operatorId, verdict.suggestedDeadReason);
      result.marked++;
      result.byReason[verdict.suggestedDeadReason] = (result.byReason[verdict.suggestedDeadReason] ?? 0) + 1;
    } catch {
      result.failed++;
    }
  }
  return result;
}

export interface KeepResult { kept: number; skipped: number; failed: number }

/**
 * Keep leads their lists rejected or held for verification (D-139). The verdict is re-read at the
 * moment of the write, and the reason it gives then is the one the keep answers.
 */
export async function keepLeads(propertyIds: string[], operatorId: string): Promise<KeepResult> {
  const result: KeepResult = { kept: 0, skipped: 0, failed: 0 };
  for (const id of propertyIds) {
    try {
      const property = await repos.properties.getOrThrow(id);
      const { verdict } = await leadStatusForProperty(id);
      if (property.stage === 'DEAD' || !KEEPABLE_STATES.includes(verdict.state)) { result.skipped++; continue; }
      const at = new Date().toISOString();
      await repos.properties.put(touch({ ...property, verdictKeep: { reason: verdict.reason, at, by: operatorId } }, operatorId));
      await appendTimelineEvent({
        propertyId: id, operatorId, eventType: 'OTHER',
        summary: `Kept by the operator — the list said: ${verdict.reason}`,
        metadata: { verdictKeep: true, overrode: verdict.state, reason: verdict.reason },
      });
      result.kept++;
    } catch {
      result.failed++;
    }
  }
  return result;
}

/** Take a keep back: the lists' verdict applies again. */
export async function undoKeep(propertyId: string, operatorId: string): Promise<void> {
  const property = await repos.properties.getOrThrow(propertyId);
  if (!property.verdictKeep) return;
  const { verdictKeep: _dropped, ...rest } = property;
  await repos.properties.put(touch(rest, operatorId));
  await appendTimelineEvent({
    propertyId, operatorId, eventType: 'OTHER',
    summary: 'Keep undone — the lists\' verdict applies again',
    metadata: { verdictKeep: false },
  });
}
