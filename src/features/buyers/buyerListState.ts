/**
 * Persistence for the Buyers screen's working state.
 *
 * The same two lifetimes the property and realtor lists use, for the same reasons:
 *
 *   - **Session state** (`sessionStorage`) — filters, sort, the selected buyer and the list's
 *     scroll offset. This is "where I was in my disposition run", and it has to survive
 *     opening a matched property and coming back. Per-tab, gone when the tab closes: a new
 *     session should not silently inherit yesterday's filters and hide half the database.
 *   - **Preferences** (`localStorage`) — list-vs-profile layout. That is how the operator
 *     likes the tool set up, and should persist across restarts.
 *
 * Every read is defensive: a corrupt or outdated blob returns the default rather than
 * throwing, and storage being unavailable (private mode, disabled cookies) degrades to
 * in-memory behaviour instead of breaking the page.
 */

import type { BuyerFilters, BuyerSavedView, BuyerSort } from '../../domain/buyer';
import { DEFAULT_BUYER_SORT, emptyBuyerFilters } from '../../domain/buyer';
import { normalizeBuyerFilters, normalizeBuyerSort } from '../../domain/buyerQuery';
import { repos } from '../../storage/repositories/repos';
import type { SavedView } from '../../domain/types';
import { audit } from '../../domain/factories';
import { uuid } from '../../utils/util';

const SESSION_KEY = 'wdw-buyers-session';
const PREFS_KEY = 'wdw-buyers-prefs';

/** Marks the shape of what is stored, so a future change can reject stale blobs outright. */
const STATE_VERSION = 1;

export type BuyerViewMode = 'profile' | 'list';

export interface BuyerListSessionState {
  filters: BuyerFilters;
  sort: BuyerSort;
  selectedBuyerId: string;
  scrollY: number;
  activeViewId: string;
}

export interface BuyerListPrefs {
  viewMode: BuyerViewMode;
}

function readJson<T>(storage: Storage | undefined, key: string): T | undefined {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { version?: number; data?: T };
    if (parsed?.version !== STATE_VERSION) return undefined;
    return parsed.data;
  } catch {
    return undefined;
  }
}

function writeJson(storage: Storage | undefined, key: string, data: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify({ version: STATE_VERSION, data }));
  } catch {
    // Quota or private-mode failure: the page still works, it just forgets.
  }
}

const session = typeof window !== 'undefined' ? window.sessionStorage : undefined;
const local = typeof window !== 'undefined' ? window.localStorage : undefined;

export function defaultBuyerSessionState(): BuyerListSessionState {
  return {
    filters: emptyBuyerFilters(),
    sort: DEFAULT_BUYER_SORT,
    selectedBuyerId: '',
    scrollY: 0,
    activeViewId: 'bview-all',
  };
}

export function loadBuyerSessionState(): BuyerListSessionState {
  const stored = readJson<Partial<BuyerListSessionState>>(session, SESSION_KEY);
  if (!stored) return defaultBuyerSessionState();
  return {
    filters: normalizeBuyerFilters(stored.filters),
    sort: normalizeBuyerSort(stored.sort),
    selectedBuyerId: typeof stored.selectedBuyerId === 'string' ? stored.selectedBuyerId : '',
    scrollY: Number.isFinite(stored.scrollY) ? Math.max(0, stored.scrollY!) : 0,
    activeViewId: typeof stored.activeViewId === 'string' ? stored.activeViewId : 'bview-all',
  };
}

export function saveBuyerSessionState(state: BuyerListSessionState): void {
  writeJson(session, SESSION_KEY, state);
}

export function defaultBuyerPrefs(): BuyerListPrefs {
  return { viewMode: 'profile' };
}

export function loadBuyerPrefs(): BuyerListPrefs {
  const stored = readJson<Partial<BuyerListPrefs>>(local, PREFS_KEY);
  return { viewMode: stored?.viewMode === 'list' ? 'list' : 'profile' };
}

export function saveBuyerPrefs(prefs: BuyerListPrefs): void {
  writeJson(local, PREFS_KEY, prefs);
}

// ---------------------------------------------------------------------------
// Saved views
// ---------------------------------------------------------------------------

/**
 * Buyer saved views ride on the existing `savedViews` store, whose `filters` field is typed
 * `Record<string, string>`. Rather than migrate that store (and every backup file already
 * written against it), the structured view is JSON-encoded under a single key — exactly what
 * the property and realtor lists do. The key keeps buyer views out of the other menus and
 * vice versa.
 */
const PAYLOAD_KEY = 'buyerPayload';

export function decodeBuyerSavedView(record: SavedView): BuyerSavedView {
  let parsed: Partial<BuyerSavedView> = {};
  try {
    const raw = record.filters?.[PAYLOAD_KEY];
    if (raw) parsed = JSON.parse(raw) as Partial<BuyerSavedView>;
  } catch {
    // A view that cannot be read is better shown empty than lost.
  }
  return {
    id: record.id,
    name: record.name,
    filters: normalizeBuyerFilters(parsed.filters),
    sort: normalizeBuyerSort(parsed.sort),
  };
}

export function isBuyerSavedView(record: SavedView): boolean {
  return typeof record.filters?.[PAYLOAD_KEY] === 'string';
}

export async function listBuyerSavedViews(): Promise<BuyerSavedView[]> {
  const records = await repos.savedViews.getAll();
  return records
    .filter(isBuyerSavedView)
    .map(decodeBuyerSavedView)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function createBuyerSavedView(
  view: Omit<BuyerSavedView, 'id' | 'builtIn'>,
  operatorId: string,
): Promise<BuyerSavedView> {
  const id = uuid();
  const payload = { filters: view.filters, sort: view.sort };
  await repos.savedViews.put({
    id,
    name: view.name,
    filters: { [PAYLOAD_KEY]: JSON.stringify(payload) },
    ...audit(operatorId),
  });
  return { ...view, id };
}

export async function deleteBuyerSavedView(id: string): Promise<void> {
  await repos.savedViews.delete(id);
}
