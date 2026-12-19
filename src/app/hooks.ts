import { useCallback, useEffect, useRef, useState } from 'react';
import type { StoreName } from '../storage/indexeddb/db';
import { subscribe } from '../storage/notify';
import type { AppConfiguration } from '../domain/types';
import { getConfig } from '../services/configService';

/**
 * Run an async fetcher; re-run when deps change or any listed store is written.
 *
 * Two kinds of re-run, deliberately different on screen:
 *   - deps changed: the question changed, so the old answer is dropped and `loading` is
 *     true until the new one arrives.
 *   - a store was written (this tab or, over BroadcastChannel, another tab): the question is
 *     the same, so the current data stays on screen while the fresh read happens underneath.
 *     `loading` never flips back to true here. Before this, every write anywhere — a second
 *     tab starting up, an autosave, a buyer pack applying record by record — unmounted the
 *     property list into "Loading properties…", collapsed the page and jumped the scroll.
 *
 * Writes arrive in bursts, so notifications are coalesced into one refetch per frame-ish
 * window rather than one refetch per record.
 */
export function useQuery<T>(
  fetcher: () => Promise<T>,
  deps: unknown[],
  stores: (StoreName | '*')[],
): { data: T | undefined; loading: boolean; error: string; refresh: () => void } {
  const [data, setData] = useState<T | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const alive = useRef(true);
  const hasData = useRef(false);
  /**
   * The deps the value in `data` actually answers.
   *
   * Resetting this in an effect is too late: effects run after the render that already put
   * the stale value on screen, and on the property workspace that render is the *previous*
   * property, shown under the new URL and accepting edits. Comparing during render means a
   * question and its answer can never be a frame apart.
   */
  const answeredFor = useRef<unknown[]>(deps);
  const answersThisQuestion = answeredFor.current.length === deps.length
    && answeredFor.current.every((d, i) => Object.is(d, deps[i]));

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    hasData.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    let cancelled = false;
    if (!hasData.current) setLoading(true);
    fetcher()
      .then((d) => {
        if (!cancelled && alive.current) {
          answeredFor.current = deps;
          setData(d); setError(''); hasData.current = true;
        }
      })
      .catch((e) => { if (!cancelled && alive.current) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled && alive.current) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribe(stores, () => {
      if (timer !== null) return;
      timer = setTimeout(() => { timer = null; refresh(); }, QUERY_COALESCE_MS);
    });
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  // An answer to a superseded question is not an answer. Only the store-write path (same
  // deps, new `tick`) keeps data on screen while it refetches — which is the whole point of
  // the hook and is untouched here.
  return answersThisQuestion
    ? { data, loading, error, refresh }
    : { data: undefined, loading: true, error: '', refresh };
}

/** Window over which store-change notifications collapse into a single refetch. */
export const QUERY_COALESCE_MS = 40;

export function useConfig(): AppConfiguration | undefined {
  const { data } = useQuery(() => getConfig(), [], ['appConfig']);
  return data;
}

/**
 * Stable identity for a Blob, so a list of blobs can be expressed as a dependency string.
 * Blobs have no natural key and are compared by reference.
 */
const blobIds = new WeakMap<Blob, number>();
let nextBlobId = 1;
function blobId(blob: Blob): number {
  let id = blobIds.get(blob);
  if (id === undefined) {
    id = nextBlobId++;
    blobIds.set(blob, id);
  }
  return id;
}

/**
 * Object URLs for a changing set of Blobs, revoked when the set changes or the component
 * unmounts — without the revoke the browser retains every decoded image for the life of
 * the tab.
 *
 * URLs are created inside an effect, never during render: React (and StrictMode in
 * development) may run a mount/unmount/remount cycle, and a URL created during render
 * would be revoked by that cleanup with no re-render left to recreate it — leaving an
 * <img> pointing at a dead URL. Callers get empty strings for the first frame and should
 * skip rendering the image until a URL is available.
 */
export function useBlobUrls(blobs: (Blob | undefined)[]): string[] {
  // Identity key, not array identity: the number of photos changes as they are added.
  const key = blobs.map((b) => (b ? blobId(b) : 0)).join(',');
  const latest = useRef(blobs);
  latest.current = blobs;
  const [urls, setUrls] = useState<string[]>([]);

  useEffect(() => {
    const created = latest.current.map((b) => (b ? URL.createObjectURL(b) : ''));
    setUrls(created);
    return () => {
      for (const url of created) if (url) URL.revokeObjectURL(url);
    };
  }, [key]);

  // While the effect for a new set has not run yet, the previous URLs no longer correspond
  // to the requested blobs — report nothing rather than the wrong image.
  return urls.length === blobs.length ? urls : blobs.map(() => '');
}
