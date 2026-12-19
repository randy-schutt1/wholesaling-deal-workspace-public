/**
 * Persistence for the property list's working state.
 *
 * Two lifetimes, deliberately kept apart:
 *
 *   - **Session state** (`sessionStorage`) — filters, sort, page and scroll offset. This is
 *     "where I was in my triage", and it must survive opening a property and coming back.
 *     It is per-tab and disappears when the tab closes, which is the right lifetime: a new
 *     session should not silently inherit yesterday's filters and hide records.
 *   - **Preferences** (`localStorage`) — visible columns, page size, table-vs-cards. These
 *     are how the operator likes the tool set up, and should persist across restarts.
 *
 * Every read is defensive: a corrupt or outdated blob returns the default rather than
 * throwing, and storage being unavailable (private mode, disabled cookies) degrades to
 * in-memory behaviour instead of breaking the page.
 */

import type {
  PageSize, PropertyColumnKey, PropertyFilters, PropertySort, SavedPropertyView,
} from '../../domain/propertyList';
import { COLUMN_DEFS, DEFAULT_COLUMNS, DEFAULT_SORT, emptyFilters } from '../../domain/propertyList';
import { normalizeColumns, normalizeFilters, normalizeSort } from '../../domain/propertyQuery';
import { repos } from '../../storage/repositories/repos';
import type { SavedView } from '../../domain/types';
import { audit } from '../../domain/factories';
import { uuid } from '../../utils/util';
import { isRealtorSavedView } from '../realtors/realtorListState';

const SESSION_KEY = 'wdw-properties-session';
const PREFS_KEY = 'wdw-properties-prefs';

/** Marks the shape of what is stored, so a future change can reject stale blobs outright. */
const STATE_VERSION = 1;

export interface PropertyListSessionState {
  filters: PropertyFilters;
  sort: PropertySort;
  page: number;
  scrollY: number;
  activeViewId: string;
}

export interface PropertyListPrefs {
  columns: PropertyColumnKey[];
  pageSize: PageSize;
  viewMode: 'table' | 'cards';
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

/**
 * Web Storage wherever the platform puts it. `window` in a browser; the bare global in a
 * non-DOM runtime, which is what the test environment is — reading it only off `window` meant
 * every preference silently no-opped there, so tests of this module were asserting against
 * defaults and could not have caught a persistence bug.
 */
function storage(kind: 'sessionStorage' | 'localStorage'): Storage | undefined {
  if (typeof window !== 'undefined') return window[kind];
  const bare = (globalThis as Partial<Record<typeof kind, Storage>>)[kind];
  return bare ?? undefined;
}
const session = storage('sessionStorage');
const local = storage('localStorage');

export function defaultSessionState(): PropertyListSessionState {
  return { filters: emptyFilters(), sort: DEFAULT_SORT, page: 1, scrollY: 0, activeViewId: 'view-default' };
}

export function loadSessionState(): PropertyListSessionState {
  const stored = readJson<Partial<PropertyListSessionState>>(session, SESSION_KEY);
  if (!stored) return defaultSessionState();
  return {
    filters: normalizeFilters(stored.filters),
    sort: normalizeSort(stored.sort),
    page: Number.isFinite(stored.page) && (stored.page ?? 0) > 0 ? Math.floor(stored.page!) : 1,
    scrollY: Number.isFinite(stored.scrollY) ? Math.max(0, stored.scrollY!) : 0,
    activeViewId: typeof stored.activeViewId === 'string' ? stored.activeViewId : 'view-default',
  };
}

export function saveSessionState(state: PropertyListSessionState): void {
  writeJson(session, SESSION_KEY, state);
}

export function defaultPrefs(): PropertyListPrefs {
  return { columns: [...DEFAULT_COLUMNS], pageSize: 25, viewMode: 'table' };
}

/**
 * Columns added to the default set AFTER a workspace has already saved its own.
 *
 * A stored preference wins over a new default, which is right — it is the operator's choice.
 * But it means a column added to `DEFAULT_COLUMNS` reaches only brand-new profiles, and
 * everyone who has ever opened the column menu never sees it. Each entry here is inserted
 * once, at its catalogue position, into an existing set that does not have it; the flag is
 * then stored, so an operator who removes it afterwards keeps it removed.
 */
const RETROFIT_COLUMNS: { flag: string; key: PropertyColumnKey }[] = [
  // D-042: which list a lead came from, on a workspace now fed by several.
  { flag: 'source-2026-09-03', key: 'source' },
  // D-134: the foreclosure countdown, on a workspace now carrying pre-foreclosure lists.
  { flag: 'auction-2026-09-14', key: 'auction' },
];

interface StoredPrefs extends Partial<PropertyListPrefs> { retrofits?: string[] }

export function loadPrefs(): PropertyListPrefs {
  const stored = readJson<StoredPrefs>(local, PREFS_KEY);
  if (!stored) return defaultPrefs();
  const pageSize = stored.pageSize === 50 || stored.pageSize === 100 ? stored.pageSize : 25;

  let columns = normalizeColumns(stored.columns);
  const applied = Array.isArray(stored.retrofits) ? stored.retrofits : [];
  const newlyApplied: string[] = [];
  for (const { flag, key } of RETROFIT_COLUMNS) {
    if (applied.includes(flag)) continue;
    newlyApplied.push(flag);
    if (columns.includes(key)) continue;
    // At its catalogue position, so the column order stays the one the catalogue defines.
    const order = COLUMN_DEFS.map((c) => c.key);
    columns = [...columns, key].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }
  if (newlyApplied.length > 0) {
    writeJson(local, PREFS_KEY, { ...stored, columns, retrofits: [...applied, ...newlyApplied] });
  }

  return { columns, pageSize, viewMode: stored.viewMode === 'cards' ? 'cards' : 'table' };
}

export function savePrefs(prefs: PropertyListPrefs): void {
  writeJson(local, PREFS_KEY, prefs);
}

// ---------------------------------------------------------------------------
// Saved views
// ---------------------------------------------------------------------------

/**
 * Saved views ride on the existing `savedViews` store, whose `filters` field is typed
 * `Record<string, string>`. Rather than migrate that store (and every backup file already
 * written against it), the structured view is JSON-encoded under a single `payload` key.
 * Views written by the old page — which stored flat string filters — are still readable and
 * simply come back with the defaults for anything they did not carry.
 */
const PAYLOAD_KEY = 'payload';

export function decodeSavedView(record: SavedView): SavedPropertyView {
  let parsed: Partial<SavedPropertyView> = {};
  try {
    const raw = record.filters?.[PAYLOAD_KEY];
    if (raw) parsed = JSON.parse(raw) as Partial<SavedPropertyView>;
  } catch {
    // Fall through to defaults — a view that cannot be read is better shown empty than lost.
  }
  return {
    id: record.id,
    name: record.name,
    filters: normalizeFilters(parsed.filters),
    sort: normalizeSort(parsed.sort),
    columns: normalizeColumns(parsed.columns),
    pageSize: parsed.pageSize === 50 || parsed.pageSize === 100 ? parsed.pageSize : 25,
  };
}

/**
 * The operator's own property views.
 *
 * The `savedViews` store is shared with the Realtors screen, whose views carry a different
 * payload key. Filtering them out here keeps a realtor view — which has no columns and
 * property filters that mean nothing — from appearing in this menu as a view that silently
 * does nothing when applied.
 */
export async function listSavedViews(): Promise<SavedPropertyView[]> {
  const records = await repos.savedViews.getAll();
  return records
    .filter((r) => !isRealtorSavedView(r))
    .map(decodeSavedView)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function createSavedView(
  view: Omit<SavedPropertyView, 'id' | 'builtIn'>,
  operatorId: string,
): Promise<SavedPropertyView> {
  const id = uuid();
  const payload: Omit<SavedPropertyView, 'id' | 'name' | 'builtIn'> = {
    filters: view.filters, sort: view.sort, columns: view.columns, pageSize: view.pageSize,
  };
  await repos.savedViews.put({
    id,
    name: view.name,
    filters: { [PAYLOAD_KEY]: JSON.stringify(payload) },
    ...audit(operatorId),
  });
  return { ...view, id };
}

export async function deleteSavedView(id: string): Promise<void> {
  await repos.savedViews.delete(id);
}
