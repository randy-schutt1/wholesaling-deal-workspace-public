/**
 * Loads the records the disposition queue reads, and hands them to the rules (D-084).
 *
 * The rules themselves live in `domain/disposition.ts` and are pure. This module's only job is
 * gathering: which properties, which pairs, which buyers, what each buyer was actually sent,
 * and what the deal says now.
 *
 * "What they were sent" comes from the DEAL_SENT activity's recorded package rather than from
 * anything re-derived. That is the whole reason a stale package can be detected at all: the
 * figures quoted to a buyer are kept as they were quoted, so a later change to the deal cannot
 * quietly rewrite what we believe they were told.
 */

import { repos } from '../storage/repositories/repos';
import {
  buildDispositionQueue, type DispositionRow, type SentFigures,
} from '../domain/disposition';
import { loadSavedDealNumbers } from './dealWorkspaceService';
import type { DealPackageSummary } from './buyerService';

/** Statuses whose pairs are finished; their properties need no gathering work. */
const SETTLED = new Set(['PASSED', 'CLOSED']);

function packageFrom(metadata: Record<string, unknown>): SentFigures | null {
  const pkg = metadata.package as DealPackageSummary | null | undefined;
  if (!pkg) return null;
  return {
    arvCents: pkg.arvCents ?? null,
    repairEstimateCents: pkg.repairEstimateCents ?? null,
    askingCents: pkg.askingCents ?? null,
  };
}

export async function loadDispositionQueue(
  operatorId: string,
  asOf: Date = new Date(),
): Promise<DispositionRow[]> {
  // The pair store is read first because it decides whether the other two are worth reading
  // at all. Every buyer-shaped signal — silence, a stale package, unevidenced funds — is
  // raised inside `buildDispositionQueue`'s loop over relationships, and that loop skips a
  // settled pair before it touches a buyer. With no live pair the buyer and activity stores
  // are provably unused, and the only signal left (under contract with nobody lined up) reads
  // properties and pairs alone. This queue now sits on Today, so it runs on every dashboard
  // load: reading 700-odd buyers and their whole activity history to answer a question about
  // no pairs is work worth not doing.
  const relationships = await repos.buyerPropertyRelationships.getAll();
  const hasLivePair = relationships.some((r) => !SETTLED.has(r.status));
  const [properties, buyers, activities] = await Promise.all([
    repos.properties.getAll(),
    hasLivePair ? repos.buyers.getAll() : [],
    hasLivePair ? repos.buyerActivities.getAll() : [],
  ]);

  // The latest package per pair. A re-send supersedes the earlier one: the buyer is working
  // from the most recent thing we handed them, not the first.
  const sentByRelationship = new Map<string, SentFigures>();
  const sentAtByRelationship = new Map<string, string>();
  for (const a of activities) {
    if (a.activityType !== 'DEAL_SENT' || !a.linkedEntityId) continue;
    const figures = packageFrom(a.metadata);
    if (!figures) continue;
    const seen = sentAtByRelationship.get(a.linkedEntityId);
    if (seen && seen >= a.occurredAt) continue;
    sentAtByRelationship.set(a.linkedEntityId, a.occurredAt);
    sentByRelationship.set(a.linkedEntityId, figures);
  }

  // Current figures are read only for properties that actually have a live pair — deriving
  // them for every property in the workspace would read the whole deal store to answer a
  // question about a handful of records.
  const live = new Set(
    relationships.filter((r) => !SETTLED.has(r.status)).map((r) => r.propertyId),
  );
  const byId = new Map(properties.map((p) => [p.id, p]));
  const currentByProperty = new Map<string, SentFigures>();
  await Promise.all([...live].map(async (propertyId) => {
    const property = byId.get(propertyId);
    if (!property || property.archived) return;
    const numbers = await loadSavedDealNumbers(property, operatorId);
    if (!numbers) return;
    currentByProperty.set(propertyId, {
      arvCents: numbers.arv.cents,
      repairEstimateCents: numbers.repairsCents,
      askingCents: property.askingPriceCents.value,
    });
  }));

  return buildDispositionQueue({
    properties, relationships, buyers, sentByRelationship, currentByProperty, asOf,
  });
}
