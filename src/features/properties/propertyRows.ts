// Shared property-list row assembly (list, pipeline, dashboard).

import type { Contact, FollowUpTask, Property, PropertyContactRole, RecommendedOffer } from '../../domain/types';
import { repos } from '../../storage/repositories/repos';
import { ALL_STAGES } from '../../domain/stages';

export interface PropertyRow {
  property: Property;
  allContacts: Contact[];
  primaryContact: Contact | undefined;
  primaryRole: PropertyContactRole | undefined;
  recommended: RecommendedOffer | undefined;
  nextTask: FollowUpTask | undefined;
  lastContactAt: string;
  attempts: number;
  selectedArvCents: number | null;
  /** Cover-photo thumbnail, so a list row can be recognised at a glance. */
  coverThumb: Blob | undefined;
  /** Active reasons this owner might sell (D-102). Zero is "none recorded", not "none exist". */
  distressSignalCount: number;
  /** Most recent ARV opinion, used when no analysis run has fixed an ARV yet. */
  latestArvOpinionCents: number | null;
  latestArvOpinionId: string;
}

export async function loadPropertyRows(): Promise<PropertyRow[]> {
  const [properties, roles, contacts, tasks, sessions, recs, runs, signals] = await Promise.all([
    repos.properties.getAll(), repos.propertyContactRoles.getAll(), repos.contacts.getAll(),
    repos.followUpTasks.getAll(), repos.callSessions.getAll(), repos.recommendedOffers.getAll(),
    repos.analysisRuns.getAll(), repos.distressSignals.getAll(),
  ]);
  const valuations = await repos.valuationInputs.getAll();
  // Loaded once for the whole list rather than per row — 28 rows would otherwise open
  // 28 separate reads of the same store.
  const photos = await repos.propertyPhotos.getAll();
  const coverByProperty = new Map<string, Blob>();
  for (const photo of [...photos].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const existing = coverByProperty.get(photo.propertyId);
    if (photo.isCover || !existing) coverByProperty.set(photo.propertyId, photo.thumbnail);
  }
  const contactById = new Map(contacts.map((c) => [c.id, c]));
  return properties
    .filter((p) => !p.archived)
    .map((property) => {
      const propertyRoles = roles.filter((r) => r.propertyId === property.id);
      const primaryRole = propertyRoles.find((r) => r.isPrimary) ?? propertyRoles[0];
      const allContacts = propertyRoles.map((r) => contactById.get(r.contactId)).filter((c): c is Contact => !!c);
      const openTasks = tasks
        .filter((t) => t.propertyId === property.id && t.status === 'OPEN')
        .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
      const completedCalls = sessions.filter((s) => s.propertyId === property.id && s.status === 'COMPLETED');
      const lastContactAt = completedCalls.reduce((m, s) => (s.endedAt > m ? s.endedAt : m), '');
      const latestRun = runs.filter((r) => r.propertyId === property.id).sort((a, b) => b.runNumber - a.runNumber)[0];
      const activeSignals = signals.filter((x) => x.propertyId === property.id && x.status === 'ACTIVE');
      const latestOpinion = valuations
        .filter((v) => v.propertyId === property.id && v.arvLikelyCents !== null)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      return {
        property,
        allContacts,
        primaryContact: primaryRole ? contactById.get(primaryRole.contactId) : undefined,
        primaryRole,
        recommended: property.currentRecommendedOfferId
          ? recs.find((r) => r.id === property.currentRecommendedOfferId) : undefined,
        nextTask: openTasks[0],
        lastContactAt,
        attempts: completedCalls.filter((s) => s.direction === 'OUTBOUND').length,
        distressSignalCount: activeSignals.length,
        selectedArvCents: latestRun ? latestRun.selectedArvCents : null,
        coverThumb: coverByProperty.get(property.id),
        latestArvOpinionCents: latestOpinion?.arvLikelyCents ?? null,
        latestArvOpinionId: latestOpinion?.id ?? '',
      };
    });
}

export function rowMatchesSearch(row: PropertyRow, q: string): boolean {
  if (!q.trim()) return true;
  const needle = q.trim().toLowerCase();
  const p = row.property;
  const hay = [
    p.address1, p.unit, p.city, p.zip, p.county, p.apn, p.id, p.market, p.campaign, p.source,
    ...row.allContacts.flatMap((c) => [
      c.firstName, c.lastName, c.company,
      ...c.phones.map((x) => x.number), ...c.emails.map((x) => x.email),
    ]),
  ].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(needle);
}

export type SortKey =
  | 'address' | 'area' | 'asking' | 'arv' | 'recommended' | 'strategy' | 'stage'
  | 'contact' | 'lastContact' | 'nextAction' | 'attempts' | 'priority';

const STAGE_ORDER = new Map(ALL_STAGES.map((s, i) => [s, i]));
const PRIORITY_ORDER: Record<string, number> = { LOW: 0, NORMAL: 1, HIGH: 2, URGENT: 3 };

/** The ARV shown in the list: a frozen analysis run wins over a standalone opinion. */
export function displayArvCents(r: PropertyRow): number | null {
  return r.selectedArvCents ?? r.latestArvOpinionCents;
}

/**
 * Sort value for a column. Nulls are returned as null and always sort last regardless of
 * direction — an empty cell is missing information, not the smallest value.
 */
function sortValue(r: PropertyRow, key: SortKey): string | number | null {
  const p = r.property;
  switch (key) {
    case 'address': return `${p.address1} ${p.unit}`.trim().toLowerCase();
    case 'area': return `${p.city} ${p.zip}`.trim().toLowerCase();
    case 'asking': return p.askingPriceCents.value;
    case 'arv': return displayArvCents(r);
    case 'recommended': return r.recommended?.recommendedAmountCents ?? null;
    case 'strategy': return r.property.currentStrategyClassificationId ? 1 : null;
    case 'stage': return STAGE_ORDER.get(p.stage) ?? 0;
    case 'contact': return r.primaryContact
      ? `${r.primaryContact.lastName} ${r.primaryContact.firstName}`.trim().toLowerCase() : null;
    case 'lastContact': return r.lastContactAt || null;
    case 'nextAction': return r.nextTask?.dueAt ?? null;
    case 'attempts': return r.attempts;
    case 'priority': return PRIORITY_ORDER[p.priority] ?? 0;
  }
}

export function sortRows(rows: PropertyRow[], key: SortKey, dir: 1 | -1): PropertyRow[] {
  return [...rows].sort((a, b) => {
    const av = sortValue(a, key);
    const bv = sortValue(b, key);
    if (av === null && bv === null) return 0;
    if (av === null) return 1;   // blanks last, both directions
    if (bv === null) return -1;
    if (av === bv) return a.property.address1.localeCompare(b.property.address1);
    return (av < bv ? -1 : 1) * dir;
  });
}
