// Per-store change bus so UI queries refresh after repository writes.
//
// Writes are also broadcast to the workspace's other tabs. IndexedDB is shared by every tab
// of a browser profile, but nothing tells a tab that another one wrote: a second tab would
// sit on stale data indefinitely and silently disagree with the first. Each tab re-reads
// from IndexedDB when it hears a change, so the data itself never travels over the channel.
//
// Note this is same-profile only. A different browser, or a different profile, is a
// different dataset entirely — that is the local-first design, not something sync papers over.

import type { StoreName } from './indexeddb/db';

type Listener = () => void;

const listeners = new Map<StoreName | '*', Set<Listener>>();

const CHANNEL_NAME = 'wdw-store-changes';
/** null until first use; false once we know the environment has no BroadcastChannel. */
let channel: BroadcastChannel | null | false = null;

interface ChangeMessage { store: StoreName | '*' }

function getChannel(): BroadcastChannel | null {
  if (channel !== null) return channel === false ? null : channel;
  // No window (tests, SSR) or no BroadcastChannel: stay single-tab, never throw.
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    channel = false;
    return null;
  }
  try {
    const created = new BroadcastChannel(CHANNEL_NAME);
    created.onmessage = (event: MessageEvent<ChangeMessage>) => {
      const store = event.data?.store;
      if (store) receiveRemoteChange(store);
    };
    channel = created;
    return created;
  } catch {
    channel = false;
    return null;
  }
}

/** Fire local listeners only. Never re-broadcasts — that would echo between tabs forever. */
function fireLocal(store: StoreName | '*'): void {
  if (store === '*') {
    for (const set of listeners.values()) set.forEach((fn) => fn());
    return;
  }
  listeners.get(store)?.forEach((fn) => fn());
  listeners.get('*')?.forEach((fn) => fn());
}

/** Entry point for a change that happened in another tab. Exported for tests. */
export function receiveRemoteChange(store: StoreName | '*'): void {
  fireLocal(store);
}

function broadcast(store: StoreName | '*'): void {
  try {
    getChannel()?.postMessage({ store } satisfies ChangeMessage);
  } catch {
    // A closed or failed channel must never break the write that just succeeded.
  }
}

export function subscribe(stores: (StoreName | '*')[], fn: Listener): () => void {
  getChannel(); // open the channel on first subscribe so a passive tab still hears changes
  for (const s of stores) {
    if (!listeners.has(s)) listeners.set(s, new Set());
    listeners.get(s)!.add(fn);
  }
  return () => {
    for (const s of stores) listeners.get(s)?.delete(fn);
  };
}

export function notifyChanged(store: StoreName): void {
  fireLocal(store);
  broadcast(store);
}

export function notifyAll(): void {
  fireLocal('*');
  broadcast('*');
}

/** Test helper: drop the channel and every listener. */
export function __resetNotifyForTests(): void {
  if (typeof BroadcastChannel !== 'undefined' && channel instanceof BroadcastChannel) channel.close();
  channel = null;
  listeners.clear();
}
