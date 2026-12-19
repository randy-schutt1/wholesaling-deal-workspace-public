/**
 * Persistence for the Realtors screen's working state.
 *
 * The same two lifetimes the property list uses, for the same reasons:
 *
 *   - **Session state** (`sessionStorage`) — filters, sort, the selected realtor and the
 *     list's scroll offset. This is "where I was in my agent triage", and it has to survive
 *     opening a connected property and coming back. Per-tab, gone when the tab closes: a new
 *     session should not silently inherit yesterday's filters and hide half the database.
 *   - **Preferences** (`localStorage`) — list-vs-profile layout. That is how the operator
 *     likes the tool set up, and should persist across restarts.
 *
 * Every read is defensive: a corrupt or outdated blob returns the default rather than
 * throwing, and storage being unavailable (private mode, disabled cookies) degrades to
 * in-memory behaviour instead of breaking the page.
 */

import type { RealtorFilters, RealtorSavedView, RealtorSort } from '../../domain/realtor';
import { DEFAULT_REALTOR_SORT, emptyRealtorFilters } from '../../domain/realtor';
import { normalizeRealtorFilters, normalizeRealtorSort } from '../../domain/realtorQuery';
import { repos } from '../../storage/repositories/repos';
import type { SavedView } from '../../domain/types';
import { audit } from '../../domain/factories';
import { uuid } from '../../utils/util';

const SESSION_KEY = 'wdw-realtors-session';
const PREFS_KEY = 'wdw-realtors-prefs';

/** Marks the shape of what is stored, so a future change can reject stale blobs outright. */
const STATE_VERSION = 1;

export type RealtorViewMode = 'profile' | 'list';

export interface RealtorListSessionState {
  filters: RealtorFilters;
  sort: RealtorSort;
  selectedRealtorId: string;
  scrollY: number;
  activeViewId: string;
}

export interface RealtorListPrefs {
  viewMode: RealtorViewMode;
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

export function defaultRealtorSessionState(): RealtorListSessionState {
  return {
    filters: emptyRealtorFilters(),
    sort: DEFAULT_REALTOR_SORT,
    selectedRealtorId: '',
    scrollY: 0,
    activeViewId: 'rview-all',
  };
}

export function loadRealtorSessionState(): RealtorListSessionState {
  const stored = readJson<Partial<RealtorListSessionState>>(session, SESSION_KEY);
  if (!stored) return defaultRealtorSessionState();
  return {
    filters: normalizeRealtorFilters(stored.filters),
    sort: normalizeRealtorSort(stored.sort),
    selectedRealtorId: typeof stored.selectedRealtorId === 'string' ? stored.selectedRealtorId : '',
    scrollY: Number.isFinite(stored.scrollY) ? Math.max(0, stored.scrollY!) : 0,
    activeViewId: typeof stored.activeViewId === 'string' ? stored.activeViewId : 'rview-all',
  };
}

export function saveRealtorSessionState(state: RealtorListSessionState): void {
  writeJson(session, SESSION_KEY, state);
}

export function defaultRealtorPrefs(): RealtorListPrefs {
  return { viewMode: 'profile' };
}

export function loadRealtorPrefs(): RealtorListPrefs {
  const stored = readJson<Partial<RealtorListPrefs>>(local, PREFS_KEY);
  return { viewMode: stored?.viewMode === 'list' ? 'list' : 'profile' };
}

export function saveRealtorPrefs(prefs: RealtorListPrefs): void {
  writeJson(local, PREFS_KEY, prefs);
}

// ---------------------------------------------------------------------------
// Saved views
// ---------------------------------------------------------------------------

/**
 * Realtor saved views ride on the existing `savedViews` store, whose `filters` field is
 * typed `Record<string, string>`. Rather than migrate that store (and every backup file
 * already written against it), the structured view is JSON-encoded under a single key —
 * exactly what the property list does. `kind` keeps realtor views out of the property views
 * menu and vice versa.
 */
const PAYLOAD_KEY = 'realtorPayload';

export function decodeRealtorSavedView(record: SavedView): RealtorSavedView {
  let parsed: Partial<RealtorSavedView> = {};
  try {
    const raw = record.filters?.[PAYLOAD_KEY];
    if (raw) parsed = JSON.parse(raw) as Partial<RealtorSavedView>;
  } catch {
    // A view that cannot be read is better shown empty than lost.
  }
  return {
    id: record.id,
    name: record.name,
    filters: normalizeRealtorFilters(parsed.filters),
    sort: normalizeRealtorSort(parsed.sort),
  };
}

export function isRealtorSavedView(record: SavedView): boolean {
  return typeof record.filters?.[PAYLOAD_KEY] === 'string';
}

export async function listRealtorSavedViews(): Promise<RealtorSavedView[]> {
  const records = await repos.savedViews.getAll();
  return records
    .filter(isRealtorSavedView)
    .map(decodeRealtorSavedView)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function createRealtorSavedView(
  view: Omit<RealtorSavedView, 'id' | 'builtIn'>,
  operatorId: string,
): Promise<RealtorSavedView> {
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

export async function deleteRealtorSavedView(id: string): Promise<void> {
  await repos.savedViews.delete(id);
}
