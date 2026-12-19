/**
 * The local adapter that answers the realtor query.
 *
 * Same seam as `services/propertyListService.ts`: this module knows about IndexedDB, and
 * `domain/realtorQuery.ts` knows about filtering. Swapping this file for a Supabase/REST
 * implementation is the whole migration — every component upstream reads `RealtorListRow`
 * and never touches a repository.
 *
 * The related-property numbers deliberately come from `loadPropertyListRows()` rather than
 * being recomputed here. The estimated assignment fee is derived from the recommended offer
 * and the as-is value through rules that live in the property list service; reproducing them
 * would create a second definition of "fee" that could silently disagree with the one the
 * Properties table shows.
 */

import type {
  RealtorListRow, RelatedPropertySummary,
} from '../domain/realtor';
import { deriveInvestorFriendlyScore, realtorDisplayName } from '../domain/realtor';
import type {
  FollowUpTask, Realtor, RealtorActivity, RealtorPropertyRelationship,
} from '../domain/types';
import { repos } from '../storage/repositories/repos';
import { isContactActivity } from './realtorService';
import { loadPropertyListRows } from './propertyListService';

/** The contract a backend must satisfy to serve the Realtors page. */
export interface RealtorListSource {
  loadRows(): Promise<RealtorListRow[]>;
}

/** Stages that mean the deal is finished, one way or the other. */
const CLOSED_STAGES = new Set(['CLOSED', 'DEAD']);

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item); else map.set(k, [item]);
  }
  return map;
}

/**
 * Everything the search box can match, pre-lowercased.
 *
 * Phone numbers go in twice — as stored and as bare digits — so typing "5615550142" finds an
 * agent recorded as "(561) 555-0142" and vice versa.
 */
function buildSearchIndex(realtor: Realtor, addresses: string[]): string {
  const phones = [realtor.phone, realtor.mobilePhone, realtor.officePhone].filter(Boolean);
  return [
    realtorDisplayName(realtor), realtor.firstName, realtor.lastName, realtor.brokerageName,
    realtor.licenseNumber, realtor.leadSource, realtor.website, realtor.assistantName,
    realtor.email, realtor.officeEmail, realtor.secondaryEmail, realtor.assistantEmail,
    ...phones, ...phones.map((p) => p.replace(/\D/g, '')),
    ...realtor.markets, ...realtor.zipCodes, ...realtor.tags,
    ...realtor.specialties, ...realtor.agentTypes, ...realtor.propertyTypes,
    ...realtor.dealTypes,
    realtor.notes, realtor.coverageNotes,
    // Addresses of connected properties: "who did I talk to about Pine Rd" is a real search.
    ...addresses,
  ].filter(Boolean).join(' ').toLowerCase();
}

export function toRealtorListRow(input: {
  realtor: Realtor;
  relationships: RealtorPropertyRelationship[];
  related: RelatedPropertySummary[];
  activities: RealtorActivity[];
  tasks: FollowUpTask[];
  nowMs: number;
}): RealtorListRow {
  const { realtor, related, activities, tasks, nowMs } = input;
  const reading = deriveInvestorFriendlyScore(realtor.preferences, realtor.investorFriendlyScore);

  // "Last contact" is stricter than "last activity": linking a property or fixing a typo is
  // activity, but it is not evidence anyone spoke to this agent.
  const lastContact = activities
    .filter((a) => isContactActivity(a.activityType))
    .reduce((max, a) => (a.occurredAt > max ? a.occurredAt : max), '');

  const openTasks = tasks.filter((t) => t.status === 'OPEN');
  const nextTask = [...openTasks].sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
  const nextFollowUpAt = nextTask?.dueAt ?? realtor.nextFollowUpAt ?? '';

  return {
    id: realtor.id,
    displayName: realtorDisplayName(realtor),
    firstName: realtor.firstName,
    lastName: realtor.lastName,
    brokerageName: realtor.brokerageName,
    avatarUrl: realtor.avatarUrl,
    licenseNumber: realtor.licenseNumber,

    phone: realtor.mobilePhone || realtor.phone || realtor.officePhone,
    email: realtor.email || realtor.officeEmail || realtor.secondaryEmail,
    hasPhone: !!(realtor.phone || realtor.mobilePhone || realtor.officePhone),
    hasEmail: !!(realtor.email || realtor.officeEmail || realtor.secondaryEmail),

    agentTypes: realtor.agentTypes,
    primaryAgentType: realtor.agentTypes[0] ?? null,
    specialties: realtor.specialties,
    status: realtor.status,
    markets: realtor.markets,
    primaryMarket: realtor.markets[0] ?? '',
    zipCodes: realtor.zipCodes,
    propertyTypes: realtor.propertyTypes,
    dealTypes: realtor.dealTypes,
    leadSource: realtor.leadSource,
    tags: realtor.tags,

    investorFriendly: realtor.preferences.investorFriendly,
    investorFriendlyScore: reading.score,
    investorFriendlyBasis: reading.basis,

    dealsTogether: realtor.dealsTogether,
    relatedPropertyCount: related.length,
    activePropertyCount: related.filter((r) => !CLOSED_STAGES.has(r.stage)).length,
    averageResponseMinutes: realtor.averageResponseMinutes,
    lastActivityAt: realtor.lastActivityAt,
    lastContactAt: lastContact,
    nextFollowUpAt,
    followUpOverdue: !!nextFollowUpAt && new Date(nextFollowUpAt).getTime() < nowMs,
    followUpReason: nextTask?.reason ?? realtor.followUpReason ?? '',
    followUpPriority: realtor.followUpPriority ?? '',

    minPriceCents: realtor.minPriceCents,
    maxPriceCents: realtor.maxPriceCents,

    archived: realtor.archived,
    createdAt: realtor.createdAt,
    updatedAt: realtor.updatedAt,

    searchIndex: buildSearchIndex(realtor, related.map((r) => `${r.address} ${r.locality}`)),
  };
}

/**
 * Load every realtor as a list row, with the related-property summaries attached.
 *
 * One pass over each store, then in-memory joins. The dataset is local and small — the
 * property list already reads every property on every render — so an index would buy
 * nothing but a migration.
 */
export async function loadRealtorListData(nowMs = Date.now()): Promise<{
  rows: RealtorListRow[];
  relatedByRealtor: Map<string, RelatedPropertySummary[]>;
}> {
  const [realtors, relationships, activities, tasks, propertyRows] = await Promise.all([
    repos.realtors.getAll(),
    repos.realtorPropertyRelationships.getAll(),
    repos.realtorActivities.getAll(),
    repos.followUpTasks.getAll(),
    loadPropertyListRows(),
  ]);

  const propertyById = new Map(propertyRows.map((p) => [p.id, p]));
  const relationshipsByRealtor = groupBy(relationships, (r) => r.realtorId);
  const activitiesByRealtor = groupBy(activities, (a) => a.realtorId);
  const tasksByRealtor = groupBy(
    tasks.filter((t) => !!t.realtorId), (t) => t.realtorId as string,
  );

  // Which (realtor, property) pairs we have actually communicated about — drives the
  // "Contacted" state on the Related Properties card. An event with no property is a
  // relationship conversation and says nothing about any particular address.
  const contactedPairs = new Set(
    activities
      .filter((a) => a.propertyId && isContactActivity(a.activityType))
      .map((a) => `${a.realtorId}|${a.propertyId}`),
  );

  const relatedByRealtor = new Map<string, RelatedPropertySummary[]>();
  for (const realtor of realtors) {
    const summaries: RelatedPropertySummary[] = [];
    for (const relationship of relationshipsByRealtor.get(realtor.id) ?? []) {
      const property = propertyById.get(relationship.propertyId);
      // A relationship whose property has been deleted is not shown; it is not evidence of
      // anything, and rendering a blank row invites the operator to click into nothing.
      if (!property) continue;
      summaries.push({
        relationshipId: relationship.id,
        propertyId: property.id,
        address: property.address1 || '(no address)',
        locality: [property.city, property.state].filter(Boolean).join(', ')
          + (property.zip ? ` ${property.zip}` : ''),
        stage: property.pipelineStage,
        relationshipType: relationship.relationshipType,
        isPrimary: relationship.isPrimary,
        estimatedFeeCents: property.estimatedAssignmentFeeCents,
        contacted: contactedPairs.has(`${realtor.id}|${property.id}`),
        updatedAt: property.updatedAt,
      });
    }
    // Primary relationships first, then most recently touched — the order an operator
    // scanning "what am I working with this agent" would want.
    summaries.sort((a, b) => (
      Number(b.isPrimary) - Number(a.isPrimary) || b.updatedAt.localeCompare(a.updatedAt)
    ));
    relatedByRealtor.set(realtor.id, summaries);
  }

  const rows = realtors.map((realtor) => toRealtorListRow({
    realtor,
    relationships: relationshipsByRealtor.get(realtor.id) ?? [],
    related: relatedByRealtor.get(realtor.id) ?? [],
    activities: activitiesByRealtor.get(realtor.id) ?? [],
    tasks: tasksByRealtor.get(realtor.id) ?? [],
    nowMs,
  }));

  return { rows, relatedByRealtor };
}

export async function loadRealtorListRows(): Promise<RealtorListRow[]> {
  return (await loadRealtorListData()).rows;
}

export const localRealtorListSource: RealtorListSource = {
  loadRows: loadRealtorListRows,
};

/** Distinct values across the loaded rows, for filter menus that reflect real data. */
export function distinctRealtorValues(rows: RealtorListRow[]): {
  markets: string[]; brokerages: string[]; zips: string[]; tags: string[]; leadSources: string[];
} {
  const markets = new Set<string>();
  const brokerages = new Set<string>();
  const zips = new Set<string>();
  const tags = new Set<string>();
  const leadSources = new Set<string>();
  for (const r of rows) {
    for (const m of r.markets) if (m) markets.add(m);
    if (r.brokerageName) brokerages.add(r.brokerageName);
    for (const z of r.zipCodes) if (z) zips.add(z);
    for (const t of r.tags) if (t) tags.add(t);
    if (r.leadSource) leadSources.add(r.leadSource);
  }
  const sorted = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b));
  return {
    markets: sorted(markets), brokerages: sorted(brokerages), zips: sorted(zips),
    tags: sorted(tags), leadSources: sorted(leadSources),
  };
}
