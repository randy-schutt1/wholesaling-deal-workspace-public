// Typed repositories over IndexedDB. Enforces append-only/immutability guards at the
// storage boundary (spec §3.4, §11): historical records are never silently overwritten.

import {
  idbAtomic, idbDelete, idbGet, idbGetAll, queueCloudSyncMutation,
  type StoreName,
} from '../indexeddb/db';
import { notifyChanged } from '../notify';
import type {
  AnalysisRun, AppConfiguration, Brokerage, Buyer, BuyerActivity, BuyerCallSession, BuyerTransaction,
  BuyerContact, BuyerOrganization, BuyerPropertyRelationship, CallSession, CommunicationDraft,
  Comp, Contact, DayTask, DealWorkspaceState, DistressSignal, EmailTemplate,
  EmailTemplateVersion, FollowUpTask,
  ImportBatch, ListingRecord, OfferEvent, Property, PropertyContactRole,
  PropertyDocument, PropertyDocumentFile, PropertyLeadSource, PropertyPhoto,
  Realtor, RealtorActivity, RealtorCallSession, RealtorPropertyRelationship, RecommendedOffer,
  RepairEstimate, Resource, ResourceFile, SavedView, ScriptDefinition, ScriptVersion,
  StrategyClassification, TimelineEvent, Transaction, ValuationInput,
} from '../../domain/types';

export class ImmutableRecordError extends Error {}
export class NotFoundError extends Error {}

interface Guarded { id: string }

type Guard<T> = (existing: T | undefined, incoming: T) => void;

/**
 * Fields an ordinary write may not set on an existing record because something else derives
 * them. Returns the record as it may be written.
 */
type Preserve<T> = (existing: T | undefined, incoming: T) => T;

export interface PutOptions {
  /** The writer IS the derivation (e.g. the lead-source projection): derived fields pass through. */
  derived?: boolean;
}

class Repository<T extends Guarded> {
  readonly store: StoreName;
  private updateGuard?: Guard<T>;
  private deleteGuard?: (existing: T) => void;
  private preserve?: Preserve<T>;

  constructor(store: StoreName, updateGuard?: Guard<T>, deleteGuard?: (existing: T) => void, preserve?: Preserve<T>) {
    this.store = store;
    this.updateGuard = updateGuard;
    this.deleteGuard = deleteGuard;
    this.preserve = preserve;
  }

  async get(id: string): Promise<T | undefined> {
    return idbGet<T>(this.store, id);
  }

  async getOrThrow(id: string): Promise<T> {
    const v = await this.get(id);
    if (!v) throw new NotFoundError(`${this.store}/${id} not found`);
    return v;
  }

  async getAll(): Promise<T[]> {
    return idbGetAll<T>(this.store);
  }

  /**
   * Write one record. The read of what is there, the guard and the write are ONE transaction
   * (D-150 audit F1), so a guard is never judged against a record another tab has since replaced.
   * Returns the record as written.
   */
  async put(value: T, options: PutOptions = {}): Promise<T> {
    const written = await idbAtomic([this.store], (tx) => this.inTransaction(tx).put(value, options));
    notifyChanged(this.store);
    return written;
  }

  inTransaction(tx: IDBTransaction) {
    const request = <R>(req: IDBRequest<R>): Promise<R> => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const store = tx.objectStore(this.store);
    return {
      get: (id: string): Promise<T | undefined> => request(store.get(id)),
      getAll: (): Promise<T[]> => request(store.getAll()),
      put: async (value: T, options: PutOptions = {}): Promise<T> => {
        const existing = await request<T | undefined>(store.get(value.id));
        this.updateGuard?.(existing, value);
        const written = this.preserve && !options.derived ? this.preserve(existing, value) : value;
        const put = store.put(written);
        queueCloudSyncMutation(tx, this.store, 'PUT', written.id, written);
        await request(put);
        return written;
      },
      /**
       * Remove a record inside the transaction, WITHOUT the delete guard.
       *
       * The one sanctioned way past an append-only guard, and it exists for exactly one
       * caller: removing a record together with the thing it is history *of*. The guards stop
       * history being rewritten one record at a time — a completed call edited to say
       * something else, an offer quietly withdrawn from the record. Removing a property that
       * should never have existed, and the calls and offers that only exist because it did,
       * is not that: leaving them behind would not preserve history, it would leave a
       * conversation attached to no address.
       *
       * Transactional on purpose. A partial delete is the one outcome worse than no delete —
       * it is the orphan this is trying to avoid, made deliberately.
       */
      purge: async (id: string): Promise<void> => {
        const del = store.delete(id);
        queueCloudSyncMutation(tx, this.store, 'DELETE', id);
        await request(del);
      },
    };
  }

  async delete(id: string): Promise<void> {
    const existing = await this.get(id);
    if (existing) this.deleteGuard?.(existing);
    await idbDelete(this.store, id);
    notifyChanged(this.store);
  }
}

const appendOnly = (label: string) => (existing: unknown) => {
  if (existing !== undefined) {
    throw new ImmutableRecordError(`${label} records are append-only; corrections require a new record.`);
  }
};

const noDelete = (label: string) => () => {
  throw new ImmutableRecordError(`${label} records cannot be deleted.`);
};

const frozenAnalysisGuard: Guard<AnalysisRun> = (existing, incoming) => {
  if (!existing?.frozen) return;
  // The single permitted post-freeze annotation: linking the recommendation created from
  // this run (recommendedOfferId '' → id). Every analytical field must be unchanged.
  const a = JSON.stringify({ ...existing, recommendedOfferId: '' });
  const b = JSON.stringify({ ...incoming, recommendedOfferId: '' });
  if (a !== b || existing.recommendedOfferId !== '') {
    throw new ImmutableRecordError('AnalysisRun snapshots are immutable; changed inputs create a new run.');
  }
};

const completedCallGuard: Guard<CallSession> = (existing) => {
  if (existing?.status === 'COMPLETED') {
    throw new ImmutableRecordError('Completed call sessions are read-only.');
  }
};

function publishedVersionGuard(label: string) {
  return (existing: (ScriptVersion | EmailTemplateVersion) | undefined, incoming: ScriptVersion | EmailTemplateVersion) => {
    if (!existing) return;
    // Archived versions are historical wording referenced by past calls/drafts: frozen.
    if (existing.status === 'ARCHIVED') {
      throw new ImmutableRecordError(`Archived ${label} versions are historical records and cannot be modified.`);
    }
    if (existing.status !== 'PUBLISHED') return;
    // The only permitted change to a published version is archival (content untouched).
    const a = JSON.stringify({ ...existing, status: '', updatedAt: '', updatedBy: '' });
    const b = JSON.stringify({ ...incoming, status: '', updatedAt: '', updatedBy: '' });
    if (a !== b || (incoming.status !== 'ARCHIVED' && incoming.status !== 'PUBLISHED')) {
      throw new ImmutableRecordError(`Published ${label} versions cannot be edited in place; create a new draft version.`);
    }
  };
}

/** Once the operator confirms an external send, the record is history (spec §3.4). */
const sentDraftGuard: Guard<CommunicationDraft> = (existing) => {
  if (existing?.status === 'SENT_EXTERNALLY_CONFIRMED') {
    throw new ImmutableRecordError('A draft confirmed as sent externally is part of history and cannot be modified.');
  }
};

/** Listing price history is append-only: existing entries must be an unchanged prefix. */
const listingHistoryGuard: Guard<ListingRecord> = (existing, incoming) => {
  if (!existing) return;
  const prev = existing.priceHistory ?? [];
  const next = incoming.priceHistory ?? [];
  if (next.length < prev.length || JSON.stringify(next.slice(0, prev.length)) !== JSON.stringify(prev)) {
    throw new ImmutableRecordError('Listing price history is append-only; existing entries cannot be edited or removed.');
  }
};

/**
 * The lead-provenance projection on a Property (`source`, `channel`, the latest source and the
 * count) is DERIVED from the property's source records and written only by the projection
 * (`leadSourceService.projectLeadSourcesInTransaction`, which writes with `derived: true`).
 * Every other write of an existing, projected property keeps the stored values — so a form opened
 * before a PPL mark, an inline edit or a stage change can never revert the attribution it did not
 * make (D-150 audit F1). A legacy property with no projection yet is untouched by this rule;
 * `campaign` stays operator-editable.
 */
const PROJECTED_PROVENANCE = [
  'source', 'channel', 'originalSourceAt', 'latestLeadSource', 'latestChannel', 'latestSourceAt', 'leadSourceCount',
] as const;

const keepProvenanceProjection: Preserve<Property> = (existing, incoming) => {
  if (!existing || existing.leadSourceCount === undefined) return incoming;
  const next: Record<string, unknown> = { ...incoming };
  for (const k of PROJECTED_PROVENANCE) {
    if (existing[k] === undefined) delete next[k];
    else next[k] = existing[k];
  }
  return next as unknown as Property;
};

const completedRealtorCallGuard: Guard<RealtorCallSession> = (existing) => {
  if (existing?.status === 'COMPLETED') {
    throw new ImmutableRecordError('Completed realtor call sessions are read-only.');
  }
};

const completedBuyerCallGuard: Guard<BuyerCallSession> = (existing) => {
  if (existing?.status === 'COMPLETED') {
    throw new ImmutableRecordError('Completed buyer call sessions are read-only.');
  }
};

export const repos = {
  properties: new Repository<Property>('properties', undefined, undefined, keepProvenanceProjection),
  contacts: new Repository<Contact>('contacts'),
  propertyContactRoles: new Repository<PropertyContactRole>('propertyContactRoles'),
  listingRecords: new Repository<ListingRecord>('listingRecords', listingHistoryGuard),
  callSessions: new Repository<CallSession>('callSessions', completedCallGuard, noDelete('Call session')),
  scriptDefinitions: new Repository<ScriptDefinition>('scriptDefinitions'),
  scriptVersions: new Repository<ScriptVersion>('scriptVersions', publishedVersionGuard('script') as Guard<ScriptVersion>, noDelete('Script version')),
  comps: new Repository<Comp>('comps'),
  valuationInputs: new Repository<ValuationInput>('valuationInputs'),
  repairEstimates: new Repository<RepairEstimate>('repairEstimates'),
  analysisRuns: new Repository<AnalysisRun>('analysisRuns', frozenAnalysisGuard, noDelete('Analysis run')),
  recommendedOffers: new Repository<RecommendedOffer>('recommendedOffers', undefined, noDelete('Recommended offer')),
  offerEvents: new Repository<OfferEvent>('offerEvents', appendOnly('Offer event'), noDelete('Offer event')),
  strategyClassifications: new Repository<StrategyClassification>('strategyClassifications', appendOnly('Strategy classification'), noDelete('Strategy classification')),
  followUpTasks: new Repository<FollowUpTask>('followUpTasks'),
  emailTemplates: new Repository<EmailTemplate>('emailTemplates'),
  emailTemplateVersions: new Repository<EmailTemplateVersion>('emailTemplateVersions', publishedVersionGuard('template') as Guard<EmailTemplateVersion>, noDelete('Template version')),
  communicationDrafts: new Repository<CommunicationDraft>('communicationDrafts', sentDraftGuard, noDelete('Communication draft')),
  timelineEvents: new Repository<TimelineEvent>('timelineEvents', appendOnly('Timeline event'), noDelete('Timeline event')),
  importBatches: new Repository<ImportBatch>('importBatches'),
  // Lead provenance follows the timeline's rule: append-only, and a correction is a new
  // record. The whole point of the store is that a property surfacing on a second list does
  // not erase the first — allowing an update would reintroduce exactly that loss.
  propertyLeadSources: new Repository<PropertyLeadSource>(
    'propertyLeadSources', appendOnly('Lead source'), noDelete('Lead source')),
  appConfig: new Repository<AppConfiguration>('appConfig'),
  savedViews: new Repository<SavedView>('savedViews'),
  propertyPhotos: new Repository<PropertyPhoto>('propertyPhotos'),
  dealWorkspaceStates: new Repository<DealWorkspaceState>('dealWorkspaceStates'),
  realtors: new Repository<Realtor>('realtors'),
  brokerages: new Repository<Brokerage>('brokerages'),
  realtorPropertyRelationships: new Repository<RealtorPropertyRelationship>('realtorPropertyRelationships'),
  // Realtor history follows the property timeline's rule: append-only, and a correction is a
  // new event. What an agent told us in March must not be quietly rewritten in June.
  realtorActivities: new Repository<RealtorActivity>('realtorActivities', appendOnly('Realtor activity'), noDelete('Realtor activity')),
  // Same guard as property calls: a completed conversation is a record of what was said.
  realtorCallSessions: new Repository<RealtorCallSession>('realtorCallSessions', completedRealtorCallGuard, noDelete('Realtor call session')),
  buyers: new Repository<Buyer>('buyers'),
  buyerOrganizations: new Repository<BuyerOrganization>('buyerOrganizations'),
  buyerContacts: new Repository<BuyerContact>('buyerContacts'),
  // Deliberately NOT append-only: a buyer/property relationship is a LIVE record whose
  // status moves SENT -> INTERESTED -> COMMITTED as the disposition progresses. Its history
  // is preserved by the append-only `buyerActivities` events written alongside every
  // transition, which is where "when did they say yes" is answered.
  buyerPropertyRelationships: new Repository<BuyerPropertyRelationship>('buyerPropertyRelationships'),
  // Buyer history follows the property timeline's rule: append-only, and a correction is a
  // new event. What a buyer said in March must not be quietly rewritten in June.
  buyerActivities: new Repository<BuyerActivity>('buyerActivities', appendOnly('Buyer activity'), noDelete('Buyer activity')),
  buyerCallSessions: new Repository<BuyerCallSession>('buyerCallSessions', completedBuyerCallGuard, noDelete('Buyer call session')),
  // Deed-backed purchase records from the research pipeline. Editable so a re-enrichment
  // can correct a price or add a resale; deletable so a wrongly-attributed deed can go.
  buyerTransactions: new Repository<BuyerTransaction>('buyerTransactions'),
  transactions: new Repository<Transaction>('transactions'),
  distressSignals: new Repository<DistressSignal>('distressSignals'),
  propertyDocuments: new Repository<PropertyDocument>('propertyDocuments'),
  propertyDocumentFiles: new Repository<PropertyDocumentFile>('propertyDocumentFiles'),
  // Resource Library. Unlike the decision record, a saved reference is editable and
  // deletable: a mistyped link or a superseded PDF should be fixable in place. The file body
  // lives in its own store so the catalogue list never loads megabytes of document.
  resources: new Repository<Resource>('resources'),
  resourceFiles: new Repository<ResourceFile>('resourceFiles'),
  // The operator's personal day-task list. Freely editable and deletable — a to-do is not a
  // historical record.
  dayTasks: new Repository<DayTask>('dayTasks'),
};

export type Repos = typeof repos;

// Convenience per-property queries (small local dataset; filter in memory).
export async function byProperty<T extends { propertyId: string }>(
  repo: Repository<T & Guarded>,
  propertyId: string,
): Promise<(T & Guarded)[]> {
  const all = await repo.getAll();
  return all.filter((r) => r.propertyId === propertyId);
}

/** Atomic operations retain the same immutability guards as ordinary repository writes. */
export async function repositoryTransaction<T>(stores: StoreName[], work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const result = await idbAtomic(stores, work);
  for (const store of stores) notifyChanged(store);
  return result;
}
