/**
 * Distress signals — reading, recording, and deriving them (D-102).
 *
 * The rules are pure and live in `domain/distress`. This module gathers, writes, and — the
 * part that matters most for a workspace holding 1,334 properties — derives signals from the
 * columns the importer already preserved on lead-source records.
 *
 * **The derivation never runs on its own.** No migration backfills it, nothing triggers it in
 * the background. It is an explicit action with a dry run that reports exactly what it would
 * write, the same shape `realtorBackfillService` uses, for the same reason: a bulk write over
 * every property in the workspace is something an operator should see before it happens.
 *
 * Re-running is safe. Every derived signal carries `derivedFrom`, naming the exact source
 * record and column it came from, so a second run recognises what it already produced and
 * adds only what is new.
 */

import type { DistressSignal, DistressSignalKind, EvidenceStatus } from '../domain/types';
import { audit, blankProvenance, touch } from '../domain/factories';
import { deriveFromLeadSource, readMotivation, type MotivationRead } from '../domain/distress';
import { readForeclosureTimeline, type ForeclosureTimeline } from '../domain/foreclosureTimeline';
import { dayKey } from '../domain/progress';
import { readPreForeclosureFacts, type PreForeclosureFacts } from '../domain/preForeclosureFacts';
import { getConfig } from './configService';
import { repos } from '../storage/repositories/repos';
import { appendTimelineEvent } from './timelineService';
import { nowIso, uuid } from '../utils/util';

export class DistressSignalError extends Error {}

export async function signalsForProperty(propertyId: string): Promise<DistressSignal[]> {
  return (await repos.distressSignals.getAll())
    .filter((s) => s.propertyId === propertyId)
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'ACTIVE' ? -1 : 1;
      return b.observedAt.localeCompare(a.observedAt) || b.createdAt.localeCompare(a.createdAt);
    });
}

/** The motivation read for one property, from its signals. */
export async function motivationForProperty(propertyId: string): Promise<MotivationRead> {
  return readMotivation(await signalsForProperty(propertyId));
}

/**
 * The foreclosure clock for one property (D-128), on the operator's calendar day. The same pure
 * rule the list uses, so the property page and the list row can never show different days.
 */
export async function foreclosureTimelineForProperty(propertyId: string): Promise<ForeclosureTimeline> {
  const [sources, signals, cfg] = await Promise.all([
    repos.propertyLeadSources.getAll(), signalsForProperty(propertyId), getConfig(),
  ]);
  return readForeclosureTimeline({
    sources: sources.filter((s) => s.propertyId === propertyId),
    signals,
    today: dayKey(new Date(), cfg.timezone),
  });
}

/** What the property's pre-foreclosure lists said about the case and the money (D-132). Derived, never stored. */
export async function preForeclosureFactsForProperty(propertyId: string): Promise<PreForeclosureFacts> {
  const sources = await repos.propertyLeadSources.getAll();
  return readPreForeclosureFacts(sources.filter((s) => s.propertyId === propertyId));
}

/** Record a signal an operator observed themselves — on a call, on a drive-by. */
export async function recordSignal(input: {
  propertyId: string;
  kind: DistressSignalKind;
  detail: string;
  evidenceStatus?: EvidenceStatus;
  sourceName?: string;
  operatorId: string;
}): Promise<DistressSignal> {
  const detail = input.detail.trim();
  if (!detail) throw new DistressSignalError('Say what the signal is — a bare label is not evidence.');
  const property = await repos.properties.get(input.propertyId);
  if (!property) throw new DistressSignalError('Property not found.');

  const signal: DistressSignal = {
    id: uuid(),
    propertyId: input.propertyId,
    kind: input.kind,
    detail,
    status: 'ACTIVE',
    resolvedAt: '',
    resolvedNote: '',
    derivedFrom: '',
    ...blankProvenance(input.operatorId),
    // Told to us, unless the operator says otherwise. Not VERIFIED: hearing it on a call is
    // not the same as reading it on a county record.
    evidenceStatus: input.evidenceStatus ?? 'REPORTED',
    sourceName: input.sourceName ?? 'Operator',
    observedAt: nowIso(),
    ...audit(input.operatorId),
  };
  await repos.distressSignals.put(signal);
  await appendTimelineEvent({
    propertyId: input.propertyId,
    eventType: 'FIELD_VALUE_UPDATED',
    summary: `Motivation signal recorded: ${input.kind.replace(/_/g, ' ').toLowerCase()} — ${detail}`,
    operatorId: input.operatorId,
    linkedEntityType: 'distressSignal',
    linkedEntityId: signal.id,
  });
  return signal;
}

/**
 * Mark a signal no longer true.
 *
 * Not a delete. "This was vacant in September" stays a fact about the lead after somebody
 * moves in, and it is part of why the property was worked at all.
 */
export async function resolveSignal(
  id: string, note: string, operatorId: string,
): Promise<DistressSignal> {
  const existing = await repos.distressSignals.get(id);
  if (!existing) throw new DistressSignalError('This signal no longer exists.');
  const resolved = touch({
    ...existing,
    status: 'RESOLVED' as const,
    resolvedAt: nowIso(),
    resolvedNote: note.trim(),
  }, operatorId);
  await repos.distressSignals.put(resolved);
  return resolved;
}

export async function reactivateSignal(id: string, operatorId: string): Promise<void> {
  const existing = await repos.distressSignals.get(id);
  if (!existing) return;
  await repos.distressSignals.put(touch({
    ...existing, status: 'ACTIVE' as const, resolvedAt: '', resolvedNote: '',
  }, operatorId));
}

// ---------------------------------------------------------------------------
// Derivation
// ---------------------------------------------------------------------------

export interface DistressDerivationReport {
  /** Lead-source records examined. */
  sourcesRead: number;
  /** Properties that gained at least one signal. */
  propertiesAffected: number;
  /** Signals that would be / were created. */
  created: number;
  /** Signals already on file from a previous run, left alone. */
  alreadyPresent: number;
  /** How many of each kind, so the preview says what it found rather than only how much. */
  byKind: { kind: DistressSignalKind; count: number }[];
}

/**
 * Derive signals from every lead source in the workspace.
 *
 * `dryRun` returns exactly the same report without writing, so the operator can see what a
 * bulk write over their whole list would do before it does it.
 *
 * `propertyId` scopes the run to one property's sources. A single-lead capture uses it (D-146):
 * the operator saw the lead's flags in the capture preview and pressed Send, which is the
 * explicit, previewed action a bulk run's dry run exists to provide.
 */
export async function deriveDistressSignals(
  operatorId: string,
  options: { dryRun?: boolean; propertyId?: string } = {},
): Promise<DistressDerivationReport> {
  const { dryRun = false, propertyId } = options;
  const [sources, existing, properties] = await Promise.all([
    repos.propertyLeadSources.getAll(),
    repos.distressSignals.getAll(),
    repos.properties.getAll(),
  ]);
  const liveProperties = new Set(properties.filter((p) => !p.archived).map((p) => p.id));
  // A derived signal is identified by the exact input that produced it, so a re-run adds only
  // what is new and never a second copy of what it already wrote.
  const seen = new Set(existing.filter((s) => s.derivedFrom).map((s) => s.derivedFrom));

  const report: DistressDerivationReport = {
    sourcesRead: 0, propertiesAffected: 0, created: 0, alreadyPresent: 0, byKind: [],
  };
  const counts = new Map<DistressSignalKind, number>();
  const touchedProperties = new Set<string>();

  for (const source of sources) {
    if (!liveProperties.has(source.propertyId)) continue;
    if (propertyId && source.propertyId !== propertyId) continue;
    report.sourcesRead++;
    for (const derived of deriveFromLeadSource(source)) {
      if (seen.has(derived.derivedFrom)) { report.alreadyPresent++; continue; }
      seen.add(derived.derivedFrom);
      report.created++;
      counts.set(derived.kind, (counts.get(derived.kind) ?? 0) + 1);
      touchedProperties.add(source.propertyId);

      if (dryRun) continue;
      const signal: DistressSignal = {
        id: uuid(),
        propertyId: source.propertyId,
        kind: derived.kind,
        detail: derived.detail,
        status: 'ACTIVE',
        resolvedAt: '',
        resolvedNote: '',
        derivedFrom: derived.derivedFrom,
        ...blankProvenance(operatorId),
        evidenceStatus: derived.evidenceStatus,
        sourceName: derived.sourceName,
        sourceUrlOrReference: source.sourceUrlOrReference,
        observedAt: derived.observedAt,
        notes: 'Derived from the imported list; not confirmed with the owner.',
        ...audit(operatorId),
      };
      // Written one at a time as they are derived, never buffered: a run interrupted halfway
      // leaves the signals it already found, and a re-run picks up from there.
      await repos.distressSignals.put(signal);
    }
  }

  report.propertiesAffected = touchedProperties.size;
  report.byKind = [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count);
  return report;
}

/**
 * Remove every signal a derivation produced, leaving anything a person recorded.
 *
 * The undo for a run that read a list wrongly. Operator-recorded signals have no `derivedFrom`
 * and are never touched.
 */
export async function clearDerivedSignals(operatorId: string): Promise<number> {
  const all = await repos.distressSignals.getAll();
  const derived = all.filter((s) => s.derivedFrom);
  for (const signal of derived) await repos.distressSignals.delete(signal.id);
  if (derived.length > 0) {
    await appendTimelineEvent({
      propertyId: derived[0]!.propertyId,
      eventType: 'CORRECTION',
      summary: `Cleared ${derived.length} derived motivation signal${derived.length === 1 ? '' : 's'}`,
      operatorId,
      linkedEntityType: 'distressSignal',
      linkedEntityId: '',
    });
  }
  return derived.length;
}
