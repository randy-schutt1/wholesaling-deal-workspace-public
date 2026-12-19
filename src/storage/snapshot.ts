/**
 * Automatic snapshots to a folder the operator picks once.
 *
 * The workspace is local-first, which has always meant one thing the operator had to remember:
 * export a backup. They did not, reliably, and nobody does — so a browser eviction on
 * 2026-09-05 took three days of work with it, and the recovery was a hand-picked file from
 * Downloads.
 *
 * This closes that. Choose a folder once; every change writes a snapshot to it a few seconds
 * later. The file is an ordinary backup envelope — the same format Settings exports and
 * restores — so nothing new has to be trusted, and the file is readable, diffable and
 * copyable without this app.
 *
 * Honest about what it is NOT:
 *
 *   - Not a sync engine. One machine, one folder. Point it at a Drive/Dropbox folder and you
 *     get off-machine copies, but two machines writing the same file will clobber each other.
 *   - Not proof against losing the handle. The directory handle lives in IndexedDB, so the
 *     same eviction that clears the workspace clears the handle too. What survives is the
 *     DATA, in a file the browser cannot touch. Recovery then costs one click to re-pick the
 *     folder instead of everything.
 *   - Chromium only, today. `showDirectoryPicker` does not exist in Firefox or Safari, and
 *     there the app behaves exactly as it did before: manual export, unchanged.
 */
import { createBackup, serializeBackup, validateBackup, restoreBackup } from './backup/backup';
import { idbCount } from './indexeddb/db';
import { subscribe } from './notify';

/**
 * The handle lives in its own tiny database, not in the workspace's.
 *
 * Two reasons. It must never travel in a backup — a directory handle is meaningless on
 * another machine and would be restored as junk. And keeping it out of `wholesaling-deal-
 * workspace` means this feature needs no schema version of its own, so it cannot collide with
 * migrations being written elsewhere.
 */
const HANDLE_DB = 'wholesaling-snapshot-handle';
const HANDLE_STORE = 'handles';
const HANDLE_ID = 'snapshot-directory';
const SNAPSHOT_FILE = 'wholesaling-workspace.json';
/** Long enough that a slider drag writes once, short enough to lose only seconds. */
const DEBOUNCE_MS = 4000;

/** Minimal shape of what we store; the handle itself is opaque and structured-cloneable. */
interface StoredHandle { id: string; handle: FileSystemDirectoryHandle; chosenAt: string }

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(HANDLE_STORE)) {
        req.result.createObjectStore(HANDLE_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function handleTx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openHandleDb().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(HANDLE_STORE, mode);
    const request = run(tx.objectStore(HANDLE_STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  }));
}

export interface SnapshotStatus {
  supported: boolean;
  /** A folder has been chosen and its handle is still readable. */
  connected: boolean;
  folderName: string;
  /** 'granted' | 'prompt' | 'denied' — 'prompt' needs one click to re-authorise. */
  permission: PermissionState | 'unknown';
  lastWrittenAt: string;
  lastError: string;
}

let lastWrittenAt = '';
let lastError = '';
let timer: number | undefined;
let started = false;

export function snapshotsSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

/**
 * The handle for this page's lifetime.
 *
 * Not only a speed-up. Every snapshot write would otherwise open the handle database, read,
 * and close it, on a debounce that fires after every change — and the identity of the handle
 * would differ each time, which matters because permission grants are per-handle in some
 * Chromium versions.
 */
let cachedHandle: FileSystemDirectoryHandle | null | undefined;

async function storedHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (cachedHandle !== undefined) return cachedHandle;
  try {
    const row = await handleTx<StoredHandle | undefined>('readonly', (s) => s.get(HANDLE_ID));
    cachedHandle = row?.handle ?? null;
  } catch {
    cachedHandle = null;
  }
  return cachedHandle;
}

/** Drop the cached handle so the next read comes from storage. Tests only. */
export function __resetSnapshotCacheForTests(): void {
  cachedHandle = undefined;
  lastWrittenAt = '';
  lastError = '';
  started = false;
}

/** Permission without prompting. A prompt needs a user gesture and must not fire on startup. */
async function permissionOf(
  handle: FileSystemDirectoryHandle, request: boolean,
): Promise<PermissionState | 'unknown'> {
  const opts = { mode: 'readwrite' as const };
  try {
    const current = await handle.queryPermission?.(opts);
    if (current === 'granted' || !request) return current ?? 'unknown';
    return (await handle.requestPermission?.(opts)) ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function snapshotStatus(): Promise<SnapshotStatus> {
  const supported = snapshotsSupported();
  const handle = supported ? await storedHandle() : null;
  return {
    supported,
    connected: !!handle,
    folderName: handle?.name ?? '',
    permission: handle ? await permissionOf(handle, false) : 'unknown',
    lastWrittenAt,
    lastError,
  };
}

/**
 * Ask for a folder. Must be called from a user gesture — the picker is gated on one, and so
 * is re-authorising a folder chosen in an earlier session.
 */
export async function chooseSnapshotFolder(): Promise<SnapshotStatus> {
  const picker = window.showDirectoryPicker;
  if (!picker) throw new Error('This browser cannot pick a folder. Use Export backup instead.');
  const handle = await picker.call(window, { id: 'wdw-snapshots', mode: 'readwrite' });
  if ((await permissionOf(handle, true)) !== 'granted') {
    throw new Error('Write permission for that folder was not granted.');
  }
  cachedHandle = handle;
  await handleTx('readwrite', (s) => s.put({
    id: HANDLE_ID, handle, chosenAt: new Date().toISOString(),
  } satisfies StoredHandle));
  await writeSnapshotNow();
  return snapshotStatus();
}

export async function forgetSnapshotFolder(): Promise<void> {
  cachedHandle = null;
  await handleTx('readwrite', (s) => s.delete(HANDLE_ID));
  lastWrittenAt = '';
  lastError = '';
}

/** Re-authorise a folder chosen in an earlier session. User gesture required. */
export async function reconnectSnapshotFolder(): Promise<SnapshotStatus> {
  const handle = await storedHandle();
  if (!handle) throw new Error('No snapshot folder has been chosen yet.');
  if ((await permissionOf(handle, true)) !== 'granted') {
    throw new Error('Permission for that folder was not granted.');
  }
  await writeSnapshotNow();
  return snapshotStatus();
}

/** Write immediately. Returns false when there is no folder or no permission — not an error. */
export async function writeSnapshotNow(): Promise<boolean> {
  const handle = await storedHandle();
  if (!handle) return false;
  if ((await permissionOf(handle, false)) !== 'granted') return false;
  try {
    const envelope = await createBackup();
    const file = await handle.getFileHandle(SNAPSHOT_FILE, { create: true });
    const writable = await file.createWritable();
    await writable.write(serializeBackup(envelope));
    await writable.close();
    lastWrittenAt = new Date().toISOString();
    lastError = '';
    return true;
  } catch (e) {
    // A snapshot failure must never break the app or the write that triggered it.
    lastError = e instanceof Error ? e.message : String(e);
    return false;
  }
}

/**
 * Start writing a snapshot a few seconds after any change, for as long as the app is open.
 *
 * Debounced rather than per-write: dragging the ARV slider fires dozens of writes and would
 * otherwise produce dozens of 15 MB files' worth of churn.
 */
export function startSnapshotWatcher(): void {
  if (started || !snapshotsSupported() || typeof window === 'undefined') return;
  started = true;
  subscribe(['*'], () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void writeSnapshotNow(); }, DEBOUNCE_MS);
  });
  // A tab closing mid-debounce would otherwise drop the last few seconds of work.
  window.addEventListener('pagehide', () => { void writeSnapshotNow(); });
}

export interface SnapshotRecovery {
  /** A snapshot exists and the workspace is empty, so it can be restored. */
  available: boolean;
  folderName: string;
  /** When the snapshot was taken, from its own envelope. */
  exportedAt: string;
  counts: Record<string, number>;
  /** True when the folder needs re-authorising with a click before it can be read. */
  needsPermission: boolean;
}

/**
 * Is there a snapshot to restore into an empty workspace?
 *
 * Only offered when the workspace really is empty. Restoring over live data is a destructive
 * act and stays behind the deliberate Settings flow with its typed confirmation.
 */
export async function checkSnapshotRecovery(): Promise<SnapshotRecovery> {
  const none: SnapshotRecovery = {
    available: false, folderName: '', exportedAt: '', counts: {}, needsPermission: false,
  };
  if (!snapshotsSupported()) return none;
  const handle = await storedHandle();
  if (!handle) return none;
  if ((await idbCount('properties')) > 0) return none;

  const permission = await permissionOf(handle, false);
  if (permission !== 'granted') {
    return { ...none, folderName: handle.name, needsPermission: true };
  }
  try {
    const file = await (await handle.getFileHandle(SNAPSHOT_FILE)).getFile();
    const envelope = validateBackup(JSON.parse(await file.text()));
    return {
      available: true,
      folderName: handle.name,
      exportedAt: envelope.exportedAt,
      counts: envelope.counts as Record<string, number>,
      needsPermission: false,
    };
  } catch {
    return none;
  }
}

/** Restore the snapshot. Only meaningful after `checkSnapshotRecovery` reports it available. */
export async function restoreFromSnapshot(): Promise<void> {
  const handle = await storedHandle();
  if (!handle) throw new Error('No snapshot folder has been chosen.');
  if ((await permissionOf(handle, true)) !== 'granted') {
    throw new Error('Permission for that folder was not granted.');
  }
  const file = await (await handle.getFileHandle(SNAPSHOT_FILE)).getFile();
  await restoreBackup(validateBackup(JSON.parse(await file.text())));
}
