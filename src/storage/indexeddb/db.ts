// Thin typed promise wrapper over IndexedDB with schema versioning and forward
// migrations. All persistent business data goes through this module via repositories —
// never directly from UI code (NFR-006).

import { toSafeExternalUrl } from '../../utils/url';
import { channelFromSourceString } from '../../domain/propertyList';
// Runtime edge is one-way: notify.ts imports only a type from this module.
import { notifyAll } from '../notify';

export const DB_NAME = 'wholesaling-deal-workspace';
export const DB_SCHEMA_VERSION = 15;

/**
 * Internal durable queue for Supabase mirroring. It is intentionally not part of
 * `STORE_NAMES`: sync bookkeeping is device-local implementation state, not business data,
 * and must never travel in a backup or count as a workspace record.
 */
export const CLOUD_SYNC_OUTBOX_STORE = 'cloudSyncOutbox';

export type CloudSyncOperation = 'PUT' | 'DELETE';

export interface CloudSyncOutboxMutation {
  /** One pending final state per record; a newer offline edit safely replaces an older one. */
  id: string;
  store: StoreName;
  recordId: string;
  operation: CloudSyncOperation;
  record?: { id: string };
  changedAt: string;
  revision: string;
}

export const STORE_NAMES = [
  'properties', 'contacts', 'propertyContactRoles', 'listingRecords', 'callSessions',
  'scriptDefinitions', 'scriptVersions', 'comps', 'valuationInputs', 'repairEstimates',
  'analysisRuns', 'recommendedOffers', 'offerEvents', 'strategyClassifications',
  'followUpTasks', 'emailTemplates', 'emailTemplateVersions', 'communicationDrafts',
  'timelineEvents', 'importBatches', 'appConfig', 'savedViews', 'propertyPhotos',
  'dealWorkspaceStates',
  'realtors', 'brokerages', 'realtorPropertyRelationships', 'realtorActivities',
  'realtorCallSessions',
  'buyers', 'buyerOrganizations', 'buyerContacts', 'buyerPropertyRelationships',
  'buyerActivities', 'buyerCallSessions',
  'propertyLeadSources',
  'resources', 'resourceFiles',
  'dayTasks',
  'buyerTransactions',
  'transactions',
  'propertyDocuments', 'propertyDocumentFiles',
  'distressSignals',
] as const;

export type StoreName = (typeof STORE_NAMES)[number];

/**
 * v2 backfill helper: find a listing URL already stored on a record without inventing one.
 * Only surfaces values the operator or an import already recorded — provenance source URLs
 * first, then any URL-valued raw import column (a `url`/`link` column wins over the rest).
 */
function existingListingUrl(record: Record<string, unknown>): string {
  const provenanceHolders = ['askingPriceCents', 'sqft', 'beds', 'baths', 'yearBuilt', 'lotSize', 'occupancyStatus'];
  for (const key of provenanceHolders) {
    const holder = record[key] as { sourceUrlOrReference?: unknown } | undefined;
    const url = toSafeExternalUrl(typeof holder?.sourceUrlOrReference === 'string' ? holder.sourceUrlOrReference : '');
    if (url) return url;
  }
  const raw = record.rawSourceData as Record<string, string> | null | undefined;
  if (raw && typeof raw === 'object') {
    const entries = Object.entries(raw);
    const preferred = entries.filter(([k]) => /url|link/i.test(k));
    for (const [, value] of [...preferred, ...entries]) {
      const url = toSafeExternalUrl(value);
      if (url) return url;
    }
  }
  return '';
}

/**
 * v8 backfill helper: read a channel off what the record already says, never off a guess.
 *
 * Delegates to the domain vocabulary rather than restating it — a second copy of the mapping
 * here drifted from `sourceKey`'s aliases the moment one of them gained an entry, and filed
 * "Code Violation List" as Unknown. `domain/propertyList` is pure and does no I/O, so this
 * costs the storage layer nothing but the import.
 */
function channelFromRecordedSource(record: Record<string, unknown>): string {
  return channelFromSourceString(typeof record.source === 'string' ? record.source : '');
}

/**
 * A field backfill requested by a migration. Requests are collected across every migration
 * in one upgrade and applied in a SINGLE cursor pass per store: two concurrent cursors over
 * the same store interleave, and the second one writes back the record it read before the
 * first one's update landed, silently reverting it.
 */
interface BackfillJob { field: string; derive: (record: Record<string, unknown>) => string }
type BackfillPlan = Map<StoreName, BackfillJob[]>;

function backfillField(
  plan: BackfillPlan, store: StoreName, field: string,
  derive: (record: Record<string, unknown>) => string,
): void {
  const jobs = plan.get(store) ?? [];
  jobs.push({ field, derive });
  plan.set(store, jobs);
}

/** One cursor per store, applying every collected field default to each record. */
function applyBackfills(tx: IDBTransaction | null, plan: BackfillPlan): void {
  if (!tx) return;
  for (const [store, jobs] of plan) {
    if (!tx.db.objectStoreNames.contains(store)) continue;
    tx.objectStore(store).openCursor().onsuccess = (event) => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (!cursor) return;
      const value = cursor.value as Record<string, unknown>;
      let next = value;
      for (const job of jobs) {
        if (typeof next[job.field] !== 'string') {
          next = { ...next, [job.field]: job.derive(next) };
        }
      }
      if (next !== value) cursor.update(next);
      cursor.continue();
    };
  }
}

/** Forward migrations, keyed by target version. v1 creates all stores. */
const MIGRATIONS: Record<number, (db: IDBDatabase, plan: BackfillPlan) => void> = {
  1: (db) => {
    for (const name of STORE_NAMES) {
      if (!db.objectStoreNames.contains(name)) {
        db.createObjectStore(name, { keyPath: 'id' });
      }
    }
  },
  // v2 adds first-class `listingUrl` to properties and comps so the operator can open the
  // source listing in one click. Existing records keep whatever URL was already recorded
  // (import column or provenance source); nothing is fabricated — no URL stays ''.
  2: (_db, plan) => {
    backfillField(plan, 'properties', 'listingUrl', existingListingUrl);
    backfillField(plan, 'comps', 'listingUrl', (comp) =>
      toSafeExternalUrl(typeof comp.sourceUrlOrReference === 'string' ? comp.sourceUrlOrReference : '') ?? '');
  },
  // v3 adds property photos (image Blobs stored locally). Purely additive — no existing
  // record is read or rewritten.
  3: (db) => {
    if (!db.objectStoreNames.contains('propertyPhotos')) {
      db.createObjectStore('propertyPhotos', { keyPath: 'id' });
    }
  },
  // v4 tags each comp with what it evidences. Existing comps become UNKNOWN: the condition
  // at sale was never recorded, and guessing would silently mix renovated and distressed
  // sales into one average.
  4: (_db, plan) => {
    backfillField(plan, 'comps', 'compBasis', () => 'UNKNOWN');
  },
  // v5 adds the live call-workspace state (working ARV, slider positions, assignment fee,
  // upgrade needs). Purely additive: one record per property, created on first edit. No
  // existing record is read or rewritten, and a property without one simply starts from the
  // configured defaults.
  5: (db) => {
    if (!db.objectStoreNames.contains('dealWorkspaceStates')) {
      db.createObjectStore('dealWorkspaceStates', { keyPath: 'id' });
    }
  },
  // v6 adds the realtor relationship graph: the canonical agent records, their brokerages,
  // the many-to-many realtor↔property relationships, the activity history and agent call
  // sessions. Purely additive — five new stores, no existing record read or rewritten, so a
  // workspace that never opens the Realtors tab is byte-for-byte unchanged.
  6: (db) => {
    for (const name of ['realtors', 'brokerages', 'realtorPropertyRelationships',
      'realtorActivities', 'realtorCallSessions'] as const) {
      if (!db.objectStoreNames.contains(name)) {
        db.createObjectStore(name, { keyPath: 'id' });
      }
    }
  },
  // v7 adds the buyer demand graph: the canonical buyer records, the organisations behind
  // them, their contacts, the many-to-many buyer<->property relationships that carry the
  // per-buyer deal status, the activity history and buyer call sessions. Purely additive —
  // six new stores, no existing record read or rewritten, so a workspace that never opens the
  // Buyers tab is byte-for-byte unchanged.
  7: (db) => {
    for (const name of ['buyers', 'buyerOrganizations', 'buyerContacts',
      'buyerPropertyRelationships', 'buyerActivities', 'buyerCallSessions'] as const) {
      if (!db.objectStoreNames.contains(name)) {
        db.createObjectStore(name, { keyPath: 'id' });
      }
    }
  },
  // v8 adds lead provenance: the `propertyLeadSources` store, which records every separate
  // appearance of a property in a list, portal or campaign, and the `channel` projection on
  // the property itself. The store is new and empty; the projection is derived from the
  // source string the record ALREADY carries, and resolves to UNKNOWN wherever that string
  // does not imply a channel on its own. No existing field is read destructively or
  // overwritten, so a workspace that never imports again is unchanged apart from one added
  // string per property.
  8: (db, plan) => {
    if (!db.objectStoreNames.contains('propertyLeadSources')) {
      db.createObjectStore('propertyLeadSources', { keyPath: 'id' });
    }
    backfillField(plan, 'properties', 'channel', channelFromRecordedSource);
  },
  // v9 adds a device-local outbox. Every business write records its final state in the same
  // IndexedDB transaction, so a closed tab or lost connection cannot create an untracked save.
  9: (db) => {
    if (!db.objectStoreNames.contains(CLOUD_SYNC_OUTBOX_STORE)) {
      db.createObjectStore(CLOUD_SYNC_OUTBOX_STORE, { keyPath: 'id' });
    }
  },
  // v10 adds the Resource Library: `resources` holds the light catalogue (title, category,
  // tags, URL or file metadata) and `resourceFiles` holds the file bodies as local Blobs,
  // keyed by the owning resource id. Purely additive — two new empty stores, no existing
  // record read or rewritten, so a workspace that never opens Resources is unchanged.
  10: (db) => {
    for (const name of ['resources', 'resourceFiles'] as const) {
      if (!db.objectStoreNames.contains(name)) {
        db.createObjectStore(name, { keyPath: 'id' });
      }
    }
  },
  // v11 adds the operator's personal day-task list (Today's Priorities manual additions).
  // Purely additive — one new empty store, no existing record read or rewritten.
  11: (db) => {
    if (!db.objectStoreNames.contains('dayTasks')) {
      db.createObjectStore('dayTasks', { keyPath: 'id' });
    }
  },
  // v12 adds `buyerTransactions`: deed-backed purchases by a buyer, recorded by the research
  // pipeline. Purely additive — one new empty store, no existing record read or rewritten.
  // The optional `intel` block on a buyer needs no migration: a buyer without it is simply
  // one that was never enriched.
  12: (db) => {
    if (!db.objectStoreNames.contains('buyerTransactions')) {
      db.createObjectStore('buyerTransactions', { keyPath: 'id' });
    }
  },
  // v13 adds `transactions`: the executed contract from signature through funding — earnest
  // money, the deadlines that cost money when missed, the closing team, and what the
  // assignment actually paid. Purely additive: one new empty store, no existing record read
  // or rewritten. The milestone timeline events that drive the progress score are untouched
  // and still the record of what happened; a workspace with no contract is unchanged.
  13: (db) => {
    if (!db.objectStoreNames.contains('transactions')) {
      db.createObjectStore('transactions', { keyPath: 'id' });
    }
  },
  // v14 adds property documents: the signed contract, the assignment, a title commitment —
  // the paperwork a deal produces, attached to the property it belongs to. Two stores for the
  // same reason the Resource Library uses two: the catalogue stays light so listing documents
  // never deserialises a stack of PDFs, and the bodies are read only on open. Purely
  // additive; no existing record is read or rewritten.
  14: (db) => {
    for (const name of ['propertyDocuments', 'propertyDocumentFiles'] as const) {
      if (!db.objectStoreNames.contains(name)) {
        db.createObjectStore(name, { keyPath: 'id' });
      }
    }
  },
  // v15 adds `distressSignals`: why an owner might sell, as records rather than a single band
  // and five scattered fields. Purely additive — one new EMPTY store. Existing properties gain
  // signals only when the operator runs the derivation deliberately, which previews what it
  // will write before writing anything; nothing is backfilled by this migration.
  15: (db) => {
    if (!db.objectStoreNames.contains('distressSignals')) {
      db.createObjectStore('distressSignals', { keyPath: 'id' });
    }
  },
};

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_SCHEMA_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      const oldVersion = ev.oldVersion;
      const plan: BackfillPlan = new Map();
      for (let v = oldVersion + 1; v <= DB_SCHEMA_VERSION; v++) {
        MIGRATIONS[v]?.(db, plan);
      }
      applyBackfills(req.transaction, plan);
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab is upgrading the schema. Release this connection so its upgrade can
      // run instead of blocking indefinitely; the next read reopens at the new version.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
        notifyAll();
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    req.onblocked = () => reject(new Error(
      'Another tab is holding an older version of this workspace open. Close the app\'s other '
      + 'tabs and reload this one.',
    ));
  });
  return dbPromise;
}

/** Test helper: close and forget the cached connection. */
export function __resetDbForTests(): void {
  dbPromise?.then((db) => db.close()).catch(() => {});
  dbPromise = null;
}

function reqAsPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function mutationKey(store: StoreName, recordId: string): string {
  return `${store}\u001f${recordId}`;
}

function mutationRevision(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Test/legacy fallback that still satisfies PostgreSQL's uuid type.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (token) => {
    const value = Math.floor(Math.random() * 16);
    return (token === 'x' ? value : (value & 0x3) | 0x8).toString(16);
  });
}

/** Queue the final state of a record inside the caller's existing business transaction. */
export function queueCloudSyncMutation(
  tx: IDBTransaction,
  store: StoreName,
  operation: CloudSyncOperation,
  recordId: string,
  record?: { id: string },
): CloudSyncOutboxMutation {
  const mutation: CloudSyncOutboxMutation = {
    id: mutationKey(store, recordId),
    store,
    recordId,
    operation,
    ...(record ? { record } : {}),
    changedAt: new Date().toISOString(),
    revision: mutationRevision(),
  };
  tx.objectStore(CLOUD_SYNC_OUTBOX_STORE).put(mutation);
  return mutation;
}

export async function idbGet<T>(store: StoreName, id: string): Promise<T | undefined> {
  const db = await openDb();
  return reqAsPromise(db.transaction(store, 'readonly').objectStore(store).get(id));
}

export async function idbGetAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDb();
  return reqAsPromise(db.transaction(store, 'readonly').objectStore(store).getAll());
}

export async function idbPut<T extends { id: string }>(
  store: StoreName,
  value: T,
  options: { queueSync?: boolean } = {},
): Promise<void> {
  const db = await openDb();
  const queueSync = options.queueSync !== false;
  const tx = db.transaction(queueSync ? [store, CLOUD_SYNC_OUTBOX_STORE] : [store], 'readwrite');
  tx.objectStore(store).put(value);
  if (queueSync) queueCloudSyncMutation(tx, store, 'PUT', value.id, value);
  await txDone(tx);
}

export async function idbDelete(
  store: StoreName,
  id: string,
  options: { queueSync?: boolean } = {},
): Promise<void> {
  const db = await openDb();
  const queueSync = options.queueSync !== false;
  const tx = db.transaction(queueSync ? [store, CLOUD_SYNC_OUTBOX_STORE] : [store], 'readwrite');
  tx.objectStore(store).delete(id);
  if (queueSync) queueCloudSyncMutation(tx, store, 'DELETE', id);
  await txDone(tx);
}

export async function idbCount(store: StoreName): Promise<number> {
  const db = await openDb();
  return reqAsPromise(db.transaction(store, 'readonly').objectStore(store).count());
}

/** Atomically replace the contents of every store (used by restore). All-or-nothing. */
export async function idbReplaceAll(
  data: Partial<Record<StoreName, { id: string }[]>>,
  options: { queueSync?: boolean } = {},
): Promise<void> {
  const db = await openDb();
  const queueSync = options.queueSync !== false;
  const tx = db.transaction(
    queueSync ? [...STORE_NAMES, CLOUD_SYNC_OUTBOX_STORE] : [...STORE_NAMES],
    'readwrite',
  );
  const existingKeys = queueSync
    ? await Promise.all(STORE_NAMES.map((name) =>
      reqAsPromise<IDBValidKey[]>(tx.objectStore(name).getAllKeys())))
    : STORE_NAMES.map(() => [] as IDBValidKey[]);
  for (const [index, name] of STORE_NAMES.entries()) {
    const store = tx.objectStore(name);
    store.clear();
    const records = data[name] ?? [];
    const incomingIds = new Set(records.map((record) => record.id));
    for (const key of existingKeys[index] ?? []) {
      const id = String(key);
      if (!incomingIds.has(id)) queueCloudSyncMutation(tx, name, 'DELETE', id);
    }
    for (const record of records) {
      store.put(record);
      if (queueSync) queueCloudSyncMutation(tx, name, 'PUT', record.id, record);
    }
  }
  await txDone(tx);
}

export async function idbClearAll(): Promise<void> {
  await idbReplaceAll({});
}

/** A multi-store unit of work. Only IndexedDB requests may be awaited inside the callback. */
export async function idbAtomic<T>(stores: StoreName[], work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await openDb();
  const tx = db.transaction([...new Set([...stores, CLOUD_SYNC_OUTBOX_STORE])], 'readwrite');
  const done = txDone(tx);
  try {
    const result = await work(tx);
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* already aborted */ }
    await done.catch(() => {});
    throw error;
  }
}

export async function idbGetCloudSyncOutbox(): Promise<CloudSyncOutboxMutation[]> {
  const db = await openDb();
  return reqAsPromise(
    db.transaction(CLOUD_SYNC_OUTBOX_STORE, 'readonly')
      .objectStore(CLOUD_SYNC_OUTBOX_STORE).getAll(),
  );
}

/** Remove only the revision that was uploaded; a newer edit with the same key is retained. */
export async function idbAcknowledgeCloudSyncMutation(id: string, revision: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(CLOUD_SYNC_OUTBOX_STORE, 'readwrite');
  const store = tx.objectStore(CLOUD_SYNC_OUTBOX_STORE);
  const current = await reqAsPromise<CloudSyncOutboxMutation | undefined>(store.get(id));
  if (current?.revision === revision) store.delete(id);
  await txDone(tx);
}

export async function idbClearCloudSyncOutbox(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(CLOUD_SYNC_OUTBOX_STORE, 'readwrite');
  tx.objectStore(CLOUD_SYNC_OUTBOX_STORE).clear();
  await txDone(tx);
}

/** Requeue all current records, used once when this browser creates the cloud workspace. */
export async function idbQueueFullCloudSync(
  remoteKeys: ReadonlySet<string> = new Set(),
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([...STORE_NAMES, CLOUD_SYNC_OUTBOX_STORE], 'readwrite');
  const localKeys = new Set<string>();
  const rows = await Promise.all(STORE_NAMES.map((name) =>
    reqAsPromise<{ id: string }[]>(tx.objectStore(name).getAll())));
  for (const [index, name] of STORE_NAMES.entries()) {
    for (const record of rows[index] ?? []) {
      localKeys.add(mutationKey(name, record.id));
      queueCloudSyncMutation(tx, name, 'PUT', record.id, record);
    }
  }
  for (const key of remoteKeys) {
    if (localKeys.has(key)) continue;
    const split = key.indexOf('\u001f');
    if (split <= 0) continue;
    const store = key.slice(0, split) as StoreName;
    const recordId = key.slice(split + 1);
    if (STORE_NAMES.includes(store)) queueCloudSyncMutation(tx, store, 'DELETE', recordId);
  }
  await txDone(tx);
}

export function cloudSyncRecordKey(store: StoreName, recordId: string): string {
  return mutationKey(store, recordId);
}
