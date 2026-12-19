// Lead provenance — every recorded appearance of a property in a list, portal or campaign.
//
// The rule this module exists to enforce: a property surfacing in a SECOND source never
// erases the first. `Property.source` used to be one free string, so a code-violation lead
// that later appeared on Zillow silently became a Zillow lead and the campaign that actually
// produced it lost its credit. Sources are now append-only records, and the fields on the
// Property are a projection recomputed from them.

import type {
  EvidenceStatus, ISODate, LeadChannel, Property, PropertyLeadSource, UUID,
} from '../domain/types';
import { audit } from '../domain/factories';
import { channelKey, resolveChannel } from '../domain/propertyList';
import { effectiveLeadSources } from '../domain/leadIdentity';
import { repos, repositoryTransaction } from '../storage/repositories/repos';
import { uuid } from '../utils/util';

export interface RecordLeadSourceInput {
  propertyId: UUID;
  channel: LeadChannel;
  leadSource: string;
  operatorId: string;
  sourceDate?: ISODate | '';
  campaign?: string;
  listName?: string;
  originalSourceFile?: string;
  sourceRecordId?: string;
  sourceScore?: string;
  sourceTier?: string;
  sourceUrlOrReference?: string;
  evidenceStatus?: EvidenceStatus;
  importBatchId?: UUID | '';
  rawSourceData?: Record<string, string> | null;
  notes?: string;
  /** D-150: a provider's own record of a pay-per-lead lead (LeadZolo capture/import). */
  acquisitionType?: 'PPL';
  provider?: string;
  assertion?: 'OPERATOR_REPORTED' | 'PROVIDER_RECORD';
}

/**
 * When this source observed the lead, for ordering purposes.
 *
 * `sourceDate` is what the SOURCE said (the list run date, the listing date) and is the
 * honest answer to "which came first". It is frequently absent — a portal export rarely
 * carries one — so the import timestamp stands in. Ordering by import date alone would call
 * an August list "newer" than a September listing merely because it was uploaded later.
 */
function observedAt(s: PropertyLeadSource): string {
  return s.sourceDate || s.importedAt || s.createdAt;
}

/** Earliest first; ties broken by creation order so the result is stable. */
export function orderLeadSources(sources: PropertyLeadSource[]): PropertyLeadSource[] {
  return [...sources].sort((a, b) => {
    const byObserved = observedAt(a).localeCompare(observedAt(b));
    return byObserved !== 0 ? byObserved : a.createdAt.localeCompare(b.createdAt);
  });
}

export async function leadSourcesFor(propertyId: UUID): Promise<PropertyLeadSource[]> {
  const all = await repos.propertyLeadSources.getAll();
  return orderLeadSources(all.filter((s) => s.propertyId === propertyId));
}

/** The provenance fields on a Property that are a projection of its source records. */
export type LeadSourceProjection = Pick<Property,
  'source' | 'channel' | 'originalSourceAt' | 'latestLeadSource' | 'latestChannel' | 'latestSourceAt' | 'leadSourceCount' | 'campaign'>;

/**
 * The projection a property's source records imply, or null for a legacy property with no
 * records at all (it keeps whatever `source` string it already had).
 *
 * `source` / `channel` track the ORIGINAL touch and deliberately never churn as new sources
 * arrive: that pair is the campaign-attribution anchor, and a lead credited to the
 * code-violation list must stay credited to it when the same house later shows up on Zillow.
 * `latestLeadSource` / `latestChannel` track the most recent touch, which is what tells the
 * operator how to approach the property today.
 *
 * D-150: only the sources that still count. A retracted or superseded assertion stays in the
 * store as history and stops deciding the original/latest touch. Records that exist but of which
 * NONE still counts (every source withdrawn — locally refused, but two devices can each withdraw
 * one offline) project as honestly unknown: no source, channel UNKNOWN, count 0. The old values
 * are never left standing as if they were still evidenced (audit F10).
 */
export function projectLeadSources(property: Pick<Property, 'campaign'>, all: PropertyLeadSource[]): LeadSourceProjection | null {
  if (all.length === 0) return null;
  const sources = effectiveLeadSources(orderLeadSources(all));
  if (sources.length === 0) {
    return {
      source: '', channel: 'UNKNOWN', originalSourceAt: '', latestLeadSource: '', latestChannel: 'UNKNOWN',
      latestSourceAt: '', leadSourceCount: 0, campaign: property.campaign,
    };
  }
  const first = sources[0];
  const last = sources[sources.length - 1];
  return {
    source: first.leadSource,
    channel: first.channel,
    originalSourceAt: first.sourceDate || '',
    latestLeadSource: last.leadSource,
    latestChannel: last.channel,
    latestSourceAt: last.sourceDate || '',
    leadSourceCount: sources.length,
    // Campaign follows the ORIGINAL source for the same attribution reason. Only filled from
    // provenance when the property does not already carry one the operator typed in.
    campaign: property.campaign || first.campaign,
  };
}

const PROJECTION_KEYS: (keyof LeadSourceProjection)[] = [
  'source', 'channel', 'originalSourceAt', 'latestLeadSource', 'latestChannel', 'latestSourceAt', 'leadSourceCount', 'campaign',
];

/**
 * Re-project INSIDE the caller's transaction (which must cover `properties` and
 * `propertyLeadSources`): read the LATEST property and its sources, and patch only the projection
 * fields onto it (audit F1). Every other field — do-not-contact, notes, stage, anything another
 * tab saved a moment ago — is the stored one, untouched. Nothing is written when nothing changed.
 */
export async function projectLeadSourcesInTransaction(tx: IDBTransaction, propertyId: UUID): Promise<Property | undefined> {
  return (await projectInTx(tx, propertyId)).property;
}

async function projectInTx(tx: IDBTransaction, propertyId: UUID): Promise<{ property: Property | undefined; changed: boolean }> {
  const properties = repos.properties.inTransaction(tx);
  const property = await properties.get(propertyId);
  if (!property) return { property: undefined, changed: false };
  const all = (await repos.propertyLeadSources.inTransaction(tx).getAll()).filter((s) => s.propertyId === propertyId);
  const projection = projectLeadSources(property, all);
  if (!projection || sameProjection(property, projection)) return { property, changed: false };
  const next: Property = { ...property, ...projection, updatedAt: new Date().toISOString() };
  await properties.put(next, { derived: true });
  return { property: next, changed: true };
}

function sameProjection(p: Property, projection: LeadSourceProjection): boolean {
  return PROJECTION_KEYS.every((k) => (p[k] ?? '') === (projection[k] ?? ''));
}

/**
 * Recompute the property's provenance projection from its source records, atomically: the
 * read of the property, the read of its sources and the patch are one transaction, so a
 * concurrent edit can never be overwritten by a stale copy (audit F1). A property with no source
 * records is left completely untouched.
 */
export async function syncLeadSourceProjection(propertyId: UUID): Promise<Property | undefined> {
  return repositoryTransaction(['properties', 'propertyLeadSources'],
    (tx) => projectLeadSourcesInTransaction(tx, propertyId));
}

/**
 * Bring every projection back in line with its records (audit F10, cross-device). Two devices
 * can each write a source and a projection computed without the other's source; cloud sync then
 * delivers both sources but only one of the two projections. This re-derives the projection for
 * every property whose stored fields disagree with its records — reading first, then patching each
 * mismatch in its own transaction. Idempotent: a consistent workspace writes nothing.
 */
export async function reconcileLeadSourceProjections(maxRepairs = 200): Promise<{ examined: number; repaired: number }> {
  const [properties, sources] = await Promise.all([repos.properties.getAll(), repos.propertyLeadSources.getAll()]);
  const byProperty = new Map<string, PropertyLeadSource[]>();
  for (const s of sources) {
    const list = byProperty.get(s.propertyId);
    if (list) list.push(s); else byProperty.set(s.propertyId, [s]);
  }
  let repaired = 0;
  for (const p of properties) {
    const projection = projectLeadSources(p, byProperty.get(p.id) ?? []);
    if (!projection || sameProjection(p, projection)) continue;
    // Bounded per pass, so a workspace with old mismatches never floods the sync outbox at once;
    // the next source change (or the next pass) continues where this one stopped.
    if (repaired >= maxRepairs) break;
    const { changed } = await repositoryTransaction(['properties', 'propertyLeadSources'], (tx) => projectInTx(tx, p.id));
    if (changed) repaired++;
  }
  return { examined: properties.length, repaired };
}

/**
 * Append one lead source to a property and refresh its projection.
 *
 * `isOriginal` is computed, not passed in: whichever recorded source observed the property
 * earliest is the original, even when a back-dated list is imported after a newer one. Adding
 * an older source therefore correctly demotes the previous original, and the flag is rewritten
 * on the existing records — the only permitted mutation, because it is bookkeeping about
 * ordering rather than a change to what any source said.
 */
export async function recordLeadSource(input: RecordLeadSourceInput): Promise<PropertyLeadSource> {
  const now = new Date().toISOString();
  const record: PropertyLeadSource = {
    id: uuid(),
    propertyId: input.propertyId,
    channel: channelKey(input.channel) || 'UNKNOWN',
    leadSource: input.leadSource.trim(),
    sourceDate: input.sourceDate ?? '',
    campaign: input.campaign ?? '',
    listName: input.listName ?? '',
    originalSourceFile: input.originalSourceFile ?? '',
    sourceRecordId: input.sourceRecordId ?? '',
    sourceScore: input.sourceScore ?? '',
    sourceTier: input.sourceTier ?? '',
    sourceUrlOrReference: input.sourceUrlOrReference ?? '',
    evidenceStatus: input.evidenceStatus ?? 'REPORTED',
    importBatchId: input.importBatchId ?? '',
    importedAt: now,
    rawSourceData: input.rawSourceData ?? null,
    notes: input.notes ?? '',
    ...(input.acquisitionType ? { acquisitionType: input.acquisitionType } : {}),
    ...(input.provider !== undefined ? { provider: input.provider } : {}),
    ...(input.assertion ? { assertion: input.assertion } : {}),
    ...audit(input.operatorId),
  };
  // The record and the projection it changes land together, or not at all.
  await repositoryTransaction(['propertyLeadSources', 'properties'], async (tx) => {
    await repos.propertyLeadSources.inTransaction(tx).put(record);
    await projectLeadSourcesInTransaction(tx, input.propertyId);
  });
  return record;
}

/**
 * Which of a property's sources is the original.
 *
 * Derived from the ordering rather than stored, so that importing a BACK-DATED list after a
 * newer one correctly re-answers the question. A stored flag would have to be rewritten on
 * existing records to stay true, and rewriting records is exactly what an append-only store
 * exists to prevent.
 */
export function isOriginalSource(sources: PropertyLeadSource[], candidateId: UUID): boolean {
  const ordered = orderLeadSources(sources);
  return ordered.length > 0 && ordered[0].id === candidateId;
}

/**
 * Whether this property has already been recorded as coming from this exact source.
 *
 * Re-importing the same list must not stack duplicate provenance rows. The identity of a
 * source appearance is (lead source + campaign + list) — the same list re-run later IS a new
 * appearance and should be recorded, so the source date is deliberately not part of the key,
 * but the same file imported twice by accident is not.
 */
export function hasSameSource(
  sources: PropertyLeadSource[],
  candidate: { leadSource: string; campaign: string; listName: string },
): boolean {
  const norm = (v: string) => v.trim().toLowerCase();
  return sources.some((s) =>
    norm(s.leadSource) === norm(candidate.leadSource)
    && norm(s.campaign) === norm(candidate.campaign)
    && norm(s.listName) === norm(candidate.listName));
}

/**
 * Give every property that predates lead provenance one source record, built only from what
 * it already carries — its `source` string, `campaign`, and originating import batch.
 *
 * Nothing is invented: a property whose source string is blank gets a record whose lead
 * source is 'Manual Entry' only when it has no import batch, and its channel is whatever the
 * recorded source implies (UNKNOWN when it implies nothing). Idempotent — a property that
 * already has a source record is skipped, so this is safe to run repeatedly.
 */
export async function backfillLegacyLeadSources(
  operatorId: string,
): Promise<{ examined: number; created: number; skipped: number }> {
  const [properties, existing, batches] = await Promise.all([
    repos.properties.getAll(),
    repos.propertyLeadSources.getAll(),
    repos.importBatches.getAll(),
  ]);
  const withSources = new Set(existing.map((s) => s.propertyId));
  const batchById = new Map(batches.map((b) => [b.id, b]));
  let created = 0;
  let skipped = 0;
  for (const p of properties) {
    if (withSources.has(p.id)) { skipped++; continue; }
    const batch = p.importBatchId ? batchById.get(p.importBatchId) : undefined;
    await recordLeadSource({
      propertyId: p.id,
      // Reuse the same read-only resolution the list layer uses, so a backfilled record and
      // an un-backfilled one display identically.
      channel: resolveChannel(p),
      leadSource: p.source || (batch ? 'Imported' : 'Manual Entry'),
      operatorId,
      sourceDate: '',
      campaign: p.campaign || '',
      listName: batch?.originalFilename ?? '',
      originalSourceFile: batch?.originalFilename ?? '',
      sourceUrlOrReference: p.listingUrl || '',
      evidenceStatus: 'REPORTED',
      importBatchId: p.importBatchId || '',
      notes: 'Backfilled from the record’s existing source fields; no new information was added.',
    });
    created++;
  }
  return { examined: properties.length, created, skipped };
}
