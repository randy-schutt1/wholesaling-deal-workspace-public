/**
 * Ask the browser to keep this origin's storage.
 *
 * By default IndexedDB is "best-effort": the browser may evict it without warning when the
 * device is short on space, and the operator finds an empty workspace with no explanation.
 * `navigator.storage.persist()` upgrades the origin to "persistent", which survives
 * eviction and is only removed when the user clears site data deliberately.
 *
 * This is a request, not a guarantee. Chrome grants it silently based on engagement
 * heuristics (bookmarked, installed, frequently visited) and can decline; Safari and
 * Firefox behave differently again. So the result is reported rather than relied on — the
 * app's real durability story is still the exported JSON backup, and the backup-overdue
 * banner stays exactly as it was.
 *
 * Never throws. A browser without the API, or one that rejects the call, leaves the app
 * working exactly as before.
 */

export type PersistenceState = 'PERSISTED' | 'BEST_EFFORT' | 'UNSUPPORTED';

/** Current state without asking for an upgrade. */
export async function storagePersistenceState(): Promise<PersistenceState> {
  try {
    if (!navigator.storage?.persisted) return 'UNSUPPORTED';
    return (await navigator.storage.persisted()) ? 'PERSISTED' : 'BEST_EFFORT';
  } catch {
    return 'UNSUPPORTED';
  }
}

/**
 * Request persistent storage if it is not already granted. Safe to call on every startup:
 * once granted, `persisted()` short-circuits and no prompt or request is made again.
 */
export async function requestPersistentStorage(): Promise<PersistenceState> {
  try {
    if (!navigator.storage?.persist || !navigator.storage?.persisted) return 'UNSUPPORTED';
    if (await navigator.storage.persisted()) return 'PERSISTED';
    return (await navigator.storage.persist()) ? 'PERSISTED' : 'BEST_EFFORT';
  } catch {
    return 'UNSUPPORTED';
  }
}

/** Bytes used and available, when the browser reports them. */
export async function storageEstimate(): Promise<{ usage: number | null; quota: number | null }> {
  try {
    if (!navigator.storage?.estimate) return { usage: null, quota: null };
    const { usage, quota } = await navigator.storage.estimate();
    return { usage: usage ?? null, quota: quota ?? null };
  } catch {
    return { usage: null, quota: null };
  }
}
