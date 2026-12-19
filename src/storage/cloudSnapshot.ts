/**
 * Off-machine snapshots, in the operator's own Supabase project.
 *
 * The local snapshot folder (D-048) survives a browser eviction. It does not survive a dead
 * disk or a stolen laptop, because it is on the same machine as the workspace. This is the
 * copy that does.
 *
 * This module is deliberately the point-in-time recovery layer, not the live record transport.
 * `cloudSync.ts` owns the per-save outbox and Realtime convergence. Snapshots remain separate
 * so an operator can recover an earlier valid workspace even after an unwanted live change has
 * already synchronized to every browser.
 *
 * Authentication is required even though there is one user. A browser app's publishable key
 * (or legacy anon key) ships inside its JavaScript; it is public by design — Supabase's own
 * documentation calls it safe to share *because* row-level security is enabled and policies
 * are configured, which is a condition, not a given. Without a signed-in user, row-level security
 * has nothing to key on, and 1,200 properties of owner names and home addresses would be
 * protected only by nobody having read the bundle. So rows and files are scoped to
 * `auth.uid()`, and the exposure becomes a password instead of a string in a build artifact.
 */
import { createClient, type Session } from '@supabase/supabase-js';
import { createBackup, serializeBackup, validateBackup, restoreBackup, type BackupEnvelope } from './backup/backup';
import { DB_SCHEMA_VERSION } from './indexeddb/db';
import { subscribe } from './notify';

const BUCKET = 'wholesaling-snapshots';
const TABLE = 'workspace_snapshots';
const SCHEMA = 'wholesaling';
/**
 * Far longer than the live record mirror's debounce. A 24 MB whole-workspace upload after every
 * keystroke would burn the project's egress; the record mirror already protects each save. This
 * interval supplies recovery history rather than current-state synchronization.
 */
const PUSH_INTERVAL_MS = 5 * 60 * 1000;
/** Snapshots kept per account. Older ones are removed after a successful push. */
const KEEP = 10;

export interface CloudConfig { url: string; anonKey: string }

export function cloudConfig(): CloudConfig | null {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';
  return url && anonKey ? { url, anonKey } : null;
}

export function cloudConfigured(): boolean {
  return cloudConfig() !== null;
}

/**
 * The client is typed from `createClient` rather than annotated `SupabaseClient`, because the
 * generic carries the schema name: this one is bound to `wholesaling`, and the default type
 * hard-codes `public`.
 */
type Client = ReturnType<typeof makeClient>;

function makeClient(url: string, anonKey: string) {
  return createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
    db: { schema: SCHEMA },
  });
}

let client: Client | null = null;

/** Null when no project is configured — every caller treats that as "feature off". */
export function cloudClient(): Client | null {
  if (client) return client;
  const cfg = cloudConfig();
  if (!cfg) return null;
  client = makeClient(cfg.url, cfg.anonKey);
  return client;
}

export interface CloudStatus {
  configured: boolean;
  signedIn: boolean;
  email: string;
  lastPushedAt: string;
  lastError: string;
}

let lastPushedAt = '';
let lastError = '';
let timer: number | undefined;
let started = false;

export async function cloudStatus(): Promise<CloudStatus> {
  const sb = cloudClient();
  if (!sb) return { configured: false, signedIn: false, email: '', lastPushedAt: '', lastError: '' };
  const { data } = await sb.auth.getSession();
  return {
    configured: true,
    signedIn: !!data.session,
    email: data.session?.user.email ?? '',
    lastPushedAt,
    lastError,
  };
}

export async function cloudSignIn(email: string, password: string): Promise<Session> {
  const sb = cloudClient();
  if (!sb) throw new Error('No Supabase project is configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (your publishable key) to .env.');
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
  return data.session!;
}

export async function cloudSignOut(): Promise<void> {
  await cloudClient()?.auth.signOut();
  lastPushedAt = '';
}

export interface CloudSnapshotRow {
  id: string;
  taken_at: string;
  schema_version: number;
  counts: Record<string, number>;
  byte_size: number;
  device_label: string;
  storage_path: string;
}

export async function listCloudSnapshots(): Promise<CloudSnapshotRow[]> {
  const sb = cloudClient();
  if (!sb) return [];
  const { data, error } = await sb.from(TABLE)
    .select('id, taken_at, schema_version, counts, byte_size, device_label, storage_path')
    .order('taken_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as CloudSnapshotRow[];
}

/** A name for this machine, so two devices are distinguishable in the list. */
function deviceLabel(): string {
  if (typeof navigator === 'undefined') return 'unknown device';
  const ua = navigator.userAgent;
  const os = /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'browser';
  return `${browser} on ${os}`;
}

/**
 * Push one snapshot. Returns false for every non-error reason to skip — not configured, not
 * signed in — because those are states, not failures, and must not surface as alarms.
 */
export async function pushCloudSnapshot(): Promise<boolean> {
  const sb = cloudClient();
  if (!sb) return false;
  const { data: sess } = await sb.auth.getSession();
  const userId = sess.session?.user.id;
  if (!userId) return false;

  try {
    const envelope = await createBackup();
    const body = serializeBackup(envelope);
    const path = `${userId}/${envelope.exportedAt.replace(/[:.]/g, '-')}.json`;

    const up = await sb.storage.from(BUCKET)
      .upload(path, new Blob([body], { type: 'application/json' }), { upsert: true });
    if (up.error) throw new Error(up.error.message);

    const ins = await sb.from(TABLE).insert({
      owner_id: userId,
      taken_at: envelope.exportedAt,
      schema_version: envelope.schemaVersion,
      counts: envelope.counts,
      byte_size: body.length,
      device_label: deviceLabel(),
      storage_path: path,
    });
    if (ins.error) throw new Error(ins.error.message);

    await pruneCloudSnapshots();
    lastPushedAt = new Date().toISOString();
    lastError = '';
    return true;
  } catch (e) {
    // A failed push is a missing off-machine copy, never a failed save. The local workspace
    // and the local snapshot folder are untouched by anything that happens here.
    lastError = e instanceof Error ? e.message : String(e);
    return false;
  }
}

/** Keep the most recent `KEEP`; remove the file before the row so nothing is orphaned. */
async function pruneCloudSnapshots(): Promise<void> {
  const sb = cloudClient();
  if (!sb) return;
  const rows = await listCloudSnapshots();
  const excess = rows.slice(KEEP);
  if (excess.length === 0) return;
  await sb.storage.from(BUCKET).remove(excess.map((r) => r.storage_path));
  await sb.from(TABLE).delete().in('id', excess.map((r) => r.id));
}

/** Download and validate one snapshot without restoring it. */
export async function fetchCloudSnapshot(row: CloudSnapshotRow): Promise<BackupEnvelope> {
  const sb = cloudClient();
  if (!sb) throw new Error('No Supabase project is configured.');
  const { data, error } = await sb.storage.from(BUCKET).download(row.storage_path);
  if (error) throw new Error(error.message);
  return validateBackup(JSON.parse(await data.text()));
}

/**
 * Replace the local workspace with a cloud snapshot.
 *
 * Refuses a snapshot written by a NEWER app version: restoring one would put records this
 * build does not understand into its stores, and the failure would surface later as missing
 * or malformed data rather than here, where it can be explained.
 */
export async function restoreCloudSnapshot(row: CloudSnapshotRow): Promise<void> {
  if (row.schema_version > DB_SCHEMA_VERSION) {
    throw new Error(
      `That snapshot was taken by a newer version of the app (schema ${row.schema_version}, this build understands ${DB_SCHEMA_VERSION}). Update before restoring it.`,
    );
  }
  await restoreBackup(await fetchCloudSnapshot(row));
}

/**
 * Push on an interval while the app is open, and once on the way out.
 *
 * Interval rather than debounce-per-change: the local folder already records every change,
 * and this copy exists to bound how much is lost if the machine itself is.
 */
export function startCloudSnapshotWatcher(): void {
  if (started || !cloudConfigured() || typeof window === 'undefined') return;
  started = true;
  let dirty = false;
  subscribe(['*'], () => { dirty = true; });
  timer = window.setInterval(() => {
    if (!dirty) return;
    dirty = false;
    void pushCloudSnapshot();
  }, PUSH_INTERVAL_MS);
  window.addEventListener('pagehide', () => { if (dirty) void pushCloudSnapshot(); });
}

/** Test seam, mirroring `__resetSnapshotCacheForTests`. */
export function __resetCloudForTests(): void {
  client = null;
  started = false;
  lastPushedAt = '';
  lastError = '';
  if (timer !== undefined && typeof window !== 'undefined') window.clearInterval(timer);
  timer = undefined;
}
