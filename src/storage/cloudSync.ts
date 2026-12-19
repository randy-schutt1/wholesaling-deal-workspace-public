/**
 * Authenticated cross-browser record mirroring.
 *
 * IndexedDB remains the fast/offline working copy. Every local write also lands in the
 * transactionally durable outbox added in schema v9. This worker drains that outbox to one
 * owner-scoped row per record in Supabase, listens for Postgres Changes, and applies remote
 * changes back to IndexedDB without echoing them into the outbox.
 *
 * This is intentionally a single-owner last-arrival model, not collaborative text editing.
 * Two devices can be open and will converge, but editing the same record at the same moment
 * resolves to the write Supabase receives last. Immutable business history remains separate
 * records, so ordinary calls/offers/timeline activity is not collapsed by that rule.
 */
import type { RealtimeChannel, Session } from '@supabase/supabase-js';
import { BACKUP_FILE_TYPE, checksumOf, decodeRecordFromTransport, encodeRecordForTransport,
  restoreBackup, validateBackup, type BackupEnvelope } from './backup/backup';
import { cloudClient, cloudConfigured } from './cloudSnapshot';
import {
  DB_SCHEMA_VERSION, STORE_NAMES, cloudSyncRecordKey, idbAcknowledgeCloudSyncMutation,
  idbClearCloudSyncOutbox, idbDelete, idbGet, idbGetAll, idbGetCloudSyncOutbox,
  idbPut, idbQueueFullCloudSync, type CloudSyncOutboxMutation, type StoreName,
} from './indexeddb/db';
import { receiveRemoteChange, subscribe } from './notify';

const TABLE = 'workspace_records';
const SCHEMA = 'wholesaling';
const BUCKET = 'wholesaling-sync';
const PAGE_SIZE = 500;
const FLUSH_DEBOUNCE_MS = 350;
const RETRY_INTERVAL_MS = 10_000;
/**
 * Egress budget (D-145). Supabase bills every byte it sends back, and a full pull of this
 * workspace is tens of MB (mostly photos). The pull used to run on EVERY auth event — and
 * supabase-js re-emits SIGNED_IN each time the tab becomes visible, plus TOKEN_REFRESHED
 * hourly — so switching back to the tab re-downloaded the whole workspace twice. Now a full
 * pull happens once per browser; after that only rows changed since a server-clock cursor
 * travel. The overlap re-reads a few minutes behind the cursor because `updated_at` is taken
 * at statement start, so a row can commit after a later-stamped one has been read.
 */
const CURSOR_OVERLAP_MS = 5 * 60_000;
const CATCH_UP_MIN_INTERVAL_MS = 60_000;
const SELECT_COLUMNS =
  'owner_id, store_name, record_id, payload, payload_path, deleted, revision, source_device, schema_version, updated_at';

export type CloudSyncPhase =
  | 'OFF'
  | 'SIGNED_OUT'
  | 'STARTING'
  | 'SYNCING'
  | 'SYNCED'
  | 'PENDING'
  | 'CHOICE_REQUIRED'
  | 'ERROR';

export interface CloudRecordSyncStatus {
  configured: boolean;
  signedIn: boolean;
  email: string;
  phase: CloudSyncPhase;
  pending: number;
  realtimeConnected: boolean;
  lastSyncedAt: string;
  lastError: string;
}

export interface CloudRecordRow {
  owner_id: string;
  store_name: string;
  record_id: string;
  payload: unknown | null;
  payload_path: string | null;
  deleted: boolean;
  revision: string;
  source_device: string;
  schema_version: number;
  updated_at: string;
}

const listeners = new Set<(status: CloudRecordSyncStatus) => void>();
let status: CloudRecordSyncStatus = {
  configured: cloudConfigured(), signedIn: false, email: '',
  phase: cloudConfigured() ? 'STARTING' : 'OFF', pending: 0,
  realtimeConnected: false, lastSyncedAt: '', lastError: '',
};
let started = false;
let channel: RealtimeChannel | null = null;
let flushTimer: number | undefined;
let retryTimer: number | undefined;
let flushPromise: Promise<void> | null = null;
let activeSession: Session | null = null;
let deferredRemoteRows: CloudRecordRow[] = [];
let generation = 0;
/** The user a connection is running (or ran) for; repeat auth events for them are not a sign-in. */
let connectedUserId = '';
let initialising = false;
let lastCatchUpAt = 0;
let catchUpPromise: Promise<void> | null = null;

function updateStatus(patch: Partial<CloudRecordSyncStatus>): void {
  status = { ...status, ...patch };
  for (const listener of listeners) listener({ ...status });
}

export function cloudRecordSyncStatus(): CloudRecordSyncStatus {
  return { ...status };
}

export function subscribeCloudRecordSync(
  listener: (next: CloudRecordSyncStatus) => void,
): () => void {
  listeners.add(listener);
  listener({ ...status });
  return () => listeners.delete(listener);
}

function localValue(key: string): string {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}

function setLocalValue(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* sync still works for this session */ }
}

function deviceId(): string {
  const key = 'wdw-cloud-sync-device';
  const saved = localValue(key);
  if (saved) return saved;
  const created = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (token) => {
      const value = Math.floor(Math.random() * 16);
      return (token === 'x' ? value : (value & 0x3) | 0x8).toString(16);
    });
  setLocalValue(key, created);
  return created;
}

function linkedUserKey(userId: string): string {
  return `wdw-cloud-sync-linked:${userId}`;
}

function cursorKey(userId: string): string {
  return `wdw-cloud-sync-cursor:${userId}`;
}

/** The later of two server timestamps; empty strings lose. Exported for tests. */
export function laterTimestamp(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/** Where an incremental pull starts: the cursor, minus the commit-order overlap. Exported for tests. */
export function pullStart(cursor: string): string {
  return new Date(Date.parse(cursor) - CURSOR_OVERLAP_MS).toISOString();
}

function advanceCursor(userId: string, updatedAt: string): void {
  const next = laterTimestamp(localValue(cursorKey(userId)), updatedAt);
  if (next) setLocalValue(cursorKey(userId), next);
}

function rowKey(row: Pick<CloudRecordRow, 'store_name' | 'record_id'>): string {
  return cloudSyncRecordKey(row.store_name as StoreName, row.record_id);
}

function isStoreName(value: string): value is StoreName {
  return (STORE_NAMES as readonly string[]).includes(value);
}

async function listAllCloudRecords(): Promise<CloudRecordRow[]> {
  const sb = cloudClient();
  if (!sb) return [];
  const rows: CloudRecordRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await sb.from(TABLE)
      .select(SELECT_COLUMNS)
      .order('store_name', { ascending: true })
      .order('record_id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as CloudRecordRow[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

/** Rows another device changed since `since` — this device's own writes are already here. */
async function listChangedCloudRecords(since: string): Promise<CloudRecordRow[]> {
  const sb = cloudClient();
  if (!sb) return [];
  const rows: CloudRecordRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await sb.from(TABLE)
      .select(SELECT_COLUMNS)
      .gt('updated_at', since)
      .neq('source_device', deviceId())
      .order('updated_at', { ascending: true })
      .order('store_name', { ascending: true })
      .order('record_id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as CloudRecordRow[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

/** The newest server timestamp in the cloud, fetched as one tiny row. */
async function latestCloudUpdate(): Promise<string> {
  const sb = cloudClient();
  if (!sb) return '';
  const { data, error } = await sb.from(TABLE)
    .select('updated_at')
    .order('updated_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { updated_at: string }[])[0]?.updated_at ?? '';
}

/** Every record key this browser holds, across all synced stores. */
async function localRecordKeys(): Promise<Set<string>> {
  const keys = new Set<string>();
  for (const store of STORE_NAMES) {
    for (const record of await idbGetAll<{ id: string }>(store)) keys.add(rowKey({ store_name: store, record_id: record.id }));
  }
  return keys;
}

async function hasSubstantiveLocalData(): Promise<boolean> {
  const stores: StoreName[] = [
    'properties', 'contacts', 'importBatches', 'offerEvents', 'realtors', 'buyers',
    'realtorActivities', 'buyerActivities',
  ];
  const counts = await Promise.all(stores.map(async (store) => (await idbGetAll(store)).length));
  return counts.some((count) => count > 0);
}

function portablePath(userId: string, mutation: CloudSyncOutboxMutation): string {
  return `${userId}/records/${mutation.store}/${encodeURIComponent(mutation.recordId)}.json`;
}

/**
 * Stores whose records carry a Blob. Their transport form is uploaded to object storage and
 * referenced by `payload_path`, rather than embedded as base64 in the row payload.
 */
const BLOB_STORAGE_STORES = new Set<StoreName>([
  'propertyPhotos', 'resourceFiles', 'propertyDocumentFiles',
]);

async function rowForMutation(
  session: Session,
  mutation: CloudSyncOutboxMutation,
): Promise<Omit<CloudRecordRow, 'updated_at'>> {
  const common = {
    owner_id: session.user.id,
    store_name: mutation.store,
    record_id: mutation.recordId,
    revision: mutation.revision,
    source_device: deviceId(),
    schema_version: DB_SCHEMA_VERSION,
  };
  if (mutation.operation === 'DELETE') {
    return { ...common, payload: null, payload_path: null, deleted: true };
  }
  if (!mutation.record || mutation.record.id !== mutation.recordId) {
    throw new Error(`Cloud queue record mismatch for ${mutation.store}/${mutation.recordId}.`);
  }
  const portable = await encodeRecordForTransport(mutation.store, mutation.record);
  // Blob-bearing stores go to object storage via payload_path instead of the inline row
  // payload, so a base64 PDF or photo never bloats the record table. The read side
  // (downloadPortableRecord) already handles any row with a payload_path generically.
  if (!BLOB_STORAGE_STORES.has(mutation.store)) {
    return { ...common, payload: portable, payload_path: null, deleted: false };
  }
  const sb = cloudClient();
  if (!sb) throw new Error('Supabase is not configured.');
  const path = portablePath(session.user.id, mutation);
  const upload = await sb.storage.from(BUCKET).upload(
    path,
    new Blob([JSON.stringify(portable)], { type: 'application/json' }),
    { upsert: true, contentType: 'application/json' },
  );
  if (upload.error) throw new Error(upload.error.message);
  return { ...common, payload: null, payload_path: path, deleted: false };
}

async function refreshPending(): Promise<number> {
  const pending = (await idbGetCloudSyncOutbox()).length;
  updateStatus({ pending });
  return pending;
}

export async function flushCloudSyncOutbox(): Promise<void> {
  if (flushPromise) return flushPromise;
  flushPromise = (async () => {
    const sb = cloudClient();
    const session = activeSession;
    if (!sb || !session || status.phase === 'CHOICE_REQUIRED') return;
    const mutations = await idbGetCloudSyncOutbox();
    if (mutations.length === 0) {
      updateStatus({ pending: 0, phase: 'SYNCED', lastError: '' });
      return;
    }
    updateStatus({ pending: mutations.length, phase: 'PENDING', lastError: '' });
    for (let index = 0; index < mutations.length; index += 50) {
      const batch = mutations.slice(index, index + 50);
      const rows: Omit<CloudRecordRow, 'updated_at'>[] = [];
      for (const mutation of batch) rows.push(await rowForMutation(session, mutation));
      const { error } = await sb.from(TABLE).upsert(rows, {
        onConflict: 'owner_id,store_name,record_id',
      });
      if (error) throw new Error(error.message);
      for (const mutation of batch) {
        await idbAcknowledgeCloudSyncMutation(mutation.id, mutation.revision);
      }
    }
    const pending = await refreshPending();
    updateStatus({
      phase: pending ? 'PENDING' : 'SYNCED',
      lastSyncedAt: new Date().toISOString(),
      lastError: '',
    });
  })().catch((error) => {
    updateStatus({
      phase: 'ERROR',
      lastError: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }).finally(() => { flushPromise = null; });
  return flushPromise;
}

function scheduleFlush(): void {
  if (!activeSession || status.phase === 'CHOICE_REQUIRED') return;
  if (flushTimer) window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => { void flushCloudSyncOutbox().catch(() => {}); }, FLUSH_DEBOUNCE_MS);
  void refreshPending();
}

async function downloadPortableRecord(row: CloudRecordRow): Promise<{ id: string }> {
  if (row.deleted) throw new Error('Deleted cloud records have no payload.');
  let raw = row.payload;
  if (row.payload_path) {
    const sb = cloudClient();
    if (!sb) throw new Error('Supabase is not configured.');
    const { data, error } = await sb.storage.from(BUCKET).download(row.payload_path);
    if (error) throw new Error(error.message);
    raw = JSON.parse(await data.text());
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Cloud record ${row.store_name}/${row.record_id} has no valid payload.`);
  }
  const record = raw as { id?: unknown };
  if (record.id !== row.record_id) {
    throw new Error(`Cloud record identity mismatch for ${row.store_name}/${row.record_id}.`);
  }
  return raw as { id: string };
}

async function restoreCloudRows(rows: CloudRecordRow[]): Promise<void> {
  const data: Partial<Record<StoreName, { id: string }[]>> = {};
  for (const store of STORE_NAMES) data[store] = [];
  for (const row of rows) {
    if (!isStoreName(row.store_name)) throw new Error(`Cloud contains unknown store "${row.store_name}".`);
    if (row.schema_version > DB_SCHEMA_VERSION) {
      throw new Error(
        `Cloud data uses newer app schema ${row.schema_version}; this build supports ${DB_SCHEMA_VERSION}.`,
      );
    }
    if (row.deleted) continue;
    // Photos and files are write-once blobs; a copy already in this browser is the same
    // bytes, so re-encode it locally instead of downloading it again.
    if (row.payload_path && BLOB_STORAGE_STORES.has(row.store_name)) {
      const local = await idbGet<{ id: string }>(row.store_name, row.record_id);
      if (local) {
        data[row.store_name]!.push(await encodeRecordForTransport(row.store_name, local));
        continue;
      }
    }
    data[row.store_name]!.push(await downloadPortableRecord(row));
  }
  const counts = Object.fromEntries(STORE_NAMES.map((store) => [store, data[store]!.length]));
  const envelope: BackupEnvelope = {
    fileType: BACKUP_FILE_TYPE,
    schemaVersion: DB_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    counts,
    checksum: checksumOf(data),
    data,
  };
  await restoreBackup(validateBackup(envelope), { queueSync: false });
}

async function applyRemoteRow(row: CloudRecordRow): Promise<void> {
  if (!isStoreName(row.store_name)) throw new Error(`Cloud contains unknown store "${row.store_name}".`);
  if (row.schema_version > DB_SCHEMA_VERSION) {
    throw new Error(`Update requires a newer app build (schema ${row.schema_version}).`);
  }
  const pending = await idbGetCloudSyncOutbox();
  if (pending.some((mutation) => mutation.id === rowKey(row))) {
    scheduleFlush();
    return;
  }
  if (row.deleted) {
    await idbDelete(row.store_name, row.record_id, { queueSync: false });
  } else {
    const portable = await downloadPortableRecord(row);
    const record = decodeRecordFromTransport(row.store_name, portable);
    await idbPut(row.store_name, record, { queueSync: false });
  }
  receiveRemoteChange(row.store_name);
  if (activeSession) advanceCursor(activeSession.user.id, row.updated_at);
  updateStatus({ phase: 'SYNCED', lastSyncedAt: row.updated_at, lastError: '' });
}

/** Apply a catch-up batch: one outbox read and one change notification per store. */
async function applyRemoteRows(userId: string, rows: CloudRecordRow[]): Promise<void> {
  const pendingKeys = new Set((await idbGetCloudSyncOutbox()).map((mutation) => mutation.id));
  const touched = new Set<StoreName>();
  let newest = '';
  for (const row of rows) {
    newest = laterTimestamp(newest, row.updated_at);
    if (!isStoreName(row.store_name)) throw new Error(`Cloud contains unknown store "${row.store_name}".`);
    if (row.schema_version > DB_SCHEMA_VERSION) {
      throw new Error(`Update requires a newer app build (schema ${row.schema_version}).`);
    }
    // A local edit still waiting to upload wins; it reaches the server next.
    if (pendingKeys.has(rowKey(row))) continue;
    if (row.deleted) {
      await idbDelete(row.store_name, row.record_id, { queueSync: false });
    } else {
      const record = decodeRecordFromTransport(row.store_name, await downloadPortableRecord(row));
      await idbPut(row.store_name, record, { queueSync: false });
    }
    touched.add(row.store_name);
  }
  for (const store of touched) receiveRemoteChange(store);
  advanceCursor(userId, newest);
}

/** Upload what is queued, then pull only what other devices changed since the cursor. */
async function catchUp(session: Session): Promise<void> {
  if (catchUpPromise) return catchUpPromise;
  catchUpPromise = (async () => {
    lastCatchUpAt = Date.now();
    await flushCloudSyncOutbox();
    const cursor = localValue(cursorKey(session.user.id));
    if (!cursor) return;
    await applyRemoteRows(session.user.id, await listChangedCloudRecords(pullStart(cursor)));
    await refreshPending();
    updateStatus({ phase: 'SYNCED', lastSyncedAt: new Date().toISOString(), lastError: '' });
  })().finally(() => { catchUpPromise = null; });
  return catchUpPromise;
}



function stopRealtime(): void {
  if (channel) void cloudClient()?.removeChannel(channel);
  channel = null;
  updateStatus({ realtimeConnected: false });
}

function startRealtime(session: Session, expectedGeneration: number): void {
  const sb = cloudClient();
  if (!sb || generation !== expectedGeneration) return;
  stopRealtime();
  channel = sb.channel(`wdw-records-${session.user.id}`)
    .on('postgres_changes', {
      // RLS already limits the feed to this owner's rows, so the one filter Realtime allows
      // is spent on not sending this device its own writes back — a 1,500-lead import used
      // to echo every row straight back down.
      event: '*', schema: SCHEMA, table: TABLE, filter: `source_device=neq.${deviceId()}`,
    }, (payload) => {
      const row = payload.new as CloudRecordRow | undefined;
      if (!row || row.source_device === deviceId()) return;
      void applyRemoteRow(row).catch((error) => updateStatus({
        phase: 'ERROR', lastError: error instanceof Error ? error.message : String(error),
      }));
    })
    .subscribe((realtimeStatus) => {
      if (generation !== expectedGeneration) return;
      if (realtimeStatus === 'SUBSCRIBED') updateStatus({ realtimeConnected: true });
      if (realtimeStatus === 'CHANNEL_ERROR' || realtimeStatus === 'TIMED_OUT') {
        updateStatus({ realtimeConnected: false, phase: 'ERROR', lastError: 'Live cloud connection was interrupted; queued saves will keep retrying.' });
      }
    });
}

async function initialiseSession(session: Session, expectedGeneration: number): Promise<void> {
  updateStatus({ signedIn: true, email: session.user.email ?? '', phase: 'SYNCING', lastError: '' });
  const userId = session.user.id;
  const localHasData = await hasSubstantiveLocalData();
  const linked = localValue(linkedUserKey(userId)) === '1';

  if (linked && localHasData && localValue(cursorKey(userId))) {
    // The normal page load: offline work uploads first, then only other devices' changes
    // come down. No full pull.
    await catchUp(session);
    if (generation !== expectedGeneration) return;
    await refreshPending();
    updateStatus({ phase: 'SYNCED', lastSyncedAt: new Date().toISOString(), lastError: '' });
    startRealtime(session, expectedGeneration);
    return;
  }
  if (linked && localHasData) {
    // Linked before cursors existed: one last full pull, after offline work has uploaded.
    await flushCloudSyncOutbox();
    const head = await latestCloudUpdate();
    await restoreCloudRows(await listAllCloudRecords());
    // The cursor is saved only once the full pull has landed, so a failed one is retried.
    advanceCursor(userId, head);
    if (generation !== expectedGeneration) return;
    await refreshPending();
    updateStatus({ phase: 'SYNCED', lastSyncedAt: new Date().toISOString(), lastError: '' });
    startRealtime(session, expectedGeneration);
    return;
  }

  const head = await latestCloudUpdate();
  const rows = await listAllCloudRecords();
  if (generation !== expectedGeneration) return;
  const liveRows = rows.filter((row) => !row.deleted);

  if (liveRows.length === 0) {
    await idbQueueFullCloudSync(new Set(rows.map(rowKey)));
    await flushCloudSyncOutbox();
    setLocalValue(linkedUserKey(userId), '1');
    advanceCursor(userId, head);
  } else if (!localHasData) {
    // Fresh browser defaults must not overwrite an established cloud workspace.
    await idbClearCloudSyncOutbox();
    await restoreCloudRows(rows);
    setLocalValue(linkedUserKey(userId), '1');
    advanceCursor(userId, head);
  } else {
    deferredRemoteRows = rows;
    updateStatus({ phase: 'CHOICE_REQUIRED', pending: (await idbGetCloudSyncOutbox()).length });
    return;
  }

  if (generation !== expectedGeneration) return;
  await refreshPending();
  updateStatus({ phase: 'SYNCED', lastSyncedAt: new Date().toISOString(), lastError: '' });
  startRealtime(session, expectedGeneration);
}

async function connectSession(session: Session): Promise<void> {
  const currentGeneration = ++generation;
  activeSession = session;
  connectedUserId = session.user.id;
  initialising = true;
  try {
    await initialiseSession(session, currentGeneration);
  } catch (error) {
    updateStatus({
      phase: 'ERROR',
      lastError: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (generation === currentGeneration) initialising = false;
  }
}

/**
 * Route an auth event. supabase-js re-emits SIGNED_IN whenever the tab becomes visible and
 * TOKEN_REFRESHED about hourly; for the already-connected user those only refresh the token
 * and trigger a cheap catch-up. Only a new user (or a never-completed first sync) connects.
 */
function handleAuthSession(session: Session | null): void {
  if (!session) {
    if (activeSession || connectedUserId) disconnectSession();
    else updateStatus({ signedIn: false, email: '', phase: cloudConfigured() ? 'SIGNED_OUT' : 'OFF' });
    return;
  }
  if (connectedUserId !== session.user.id) {
    void connectSession(session);
    return;
  }
  activeSession = session;
  if (initialising || status.phase === 'CHOICE_REQUIRED') return;
  if (!localValue(cursorKey(session.user.id))) {
    // The first sync never finished (e.g. offline at load); retrying it is the only way in.
    void connectSession(session);
    return;
  }
  if (Date.now() - lastCatchUpAt < CATCH_UP_MIN_INTERVAL_MS) return;
  const expected = generation;
  void catchUp(session).then(() => {
    if (!status.realtimeConnected) startRealtime(session, expected);
  }).catch((error) => updateStatus({
    phase: 'ERROR', lastError: error instanceof Error ? error.message : String(error),
  }));
}

function disconnectSession(): void {
  generation += 1;
  activeSession = null;
  connectedUserId = '';
  deferredRemoteRows = [];
  stopRealtime();
  updateStatus({ signedIn: false, email: '', phase: cloudConfigured() ? 'SIGNED_OUT' : 'OFF' });
}

/** Resolve the one-time case where both this browser and Supabase already contain records. */
export async function resolveInitialCloudSync(choice: 'LOCAL' | 'CLOUD'): Promise<void> {
  const session = activeSession;
  if (!session || status.phase !== 'CHOICE_REQUIRED') return;
  updateStatus({ phase: 'SYNCING', lastError: '' });
  if (choice === 'CLOUD') {
    await idbClearCloudSyncOutbox();
    await restoreCloudRows(deferredRemoteRows);
  } else {
    // "Keep this browser" uploads everything here and then pulls in whatever the cloud has
    // that this browser does not. It used to send delete tombstones for those cloud-only
    // records (D-054), which on a second signed-in browser deleted records the first browser
    // had just created — a property saved on the live site vanished within seconds of being
    // created (owner, 2026-09-07). Nothing is deleted by this choice any more; a deletion is
    // only ever the operator deleting a record.
    await idbQueueFullCloudSync();
    await flushCloudSyncOutbox();
    const localKeys = await localRecordKeys();
    const cloudOnly = deferredRemoteRows.filter((row) => !row.deleted && !localKeys.has(rowKey(row)));
    for (const row of cloudOnly) await applyRemoteRow(row);
  }
  const head = await latestCloudUpdate();
  deferredRemoteRows = [];
  advanceCursor(session.user.id, head);
  setLocalValue(linkedUserKey(session.user.id), '1');
  updateStatus({ phase: 'SYNCED', lastSyncedAt: new Date().toISOString(), lastError: '' });
  startRealtime(session, generation);
}

/** Start once at app launch. No configuration or no session means zero network writes. */
export function startCloudRecordSync(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (!cloudConfigured()) {
    updateStatus({ configured: false, phase: 'OFF' });
    return;
  }
  updateStatus({ configured: true, phase: 'STARTING' });
  subscribe(['*'], scheduleFlush);
  window.addEventListener('online', scheduleFlush);
  retryTimer = window.setInterval(scheduleFlush, RETRY_INTERVAL_MS);
  const sb = cloudClient();
  if (!sb) return;
  void sb.auth.getSession().then(({ data }) => handleAuthSession(data.session));
  sb.auth.onAuthStateChange((_event, session) => {
    // Keep async database work outside the auth callback's internal lock.
    window.setTimeout(() => handleAuthSession(session), 0);
  });
}

/** Test seam. */
export function __resetCloudSyncForTests(): void {
  started = false;
  generation += 1;
  activeSession = null;
  connectedUserId = '';
  initialising = false;
  lastCatchUpAt = 0;
  catchUpPromise = null;
  deferredRemoteRows = [];
  stopRealtime();
  if (flushTimer && typeof window !== 'undefined') window.clearTimeout(flushTimer);
  if (retryTimer && typeof window !== 'undefined') window.clearInterval(retryTimer);
  flushTimer = undefined;
  retryTimer = undefined;
  flushPromise = null;
  status = {
    configured: cloudConfigured(), signedIn: false, email: '',
    phase: cloudConfigured() ? 'STARTING' : 'OFF', pending: 0,
    realtimeConnected: false, lastSyncedAt: '', lastError: '',
  };
  listeners.clear();
}
