// The walk order carried from the property list into the Deal Workspace.
//
// Previous/Next inside the workspace must step through the *operator's* result set — the
// filtered, sorted list they were looking at — not every property in the database. Filter to
// ZIP 33461 and "Ready to Call", sort by potential fee, open the first row, and Next should
// go to the second row of that result, across page boundaries.
//
// Filters, sort, page and scroll are already remembered by `propertyListState.ts`, which is
// what makes "Back to Properties" land where the operator left. This module stores only the
// one thing that state does not: the ordered ids, plus a human description of the narrowing
// so the workspace can say *why* the list is 12 long instead of 400.
//
// sessionStorage, not the URL: the id list runs to hundreds of entries and is per-tab working
// state. It never enters IndexedDB, a backup, or an export.

export interface PropertyWalkContext {
  /** Property ids in the exact order the operator was seeing them, all pages. */
  ids: string[];
  /** Human-readable active filters, e.g. ["ZIP: 33461", "Stage: Ready to Call"]. */
  filterSummary: string[];
  savedAt: string;
}

const KEY = 'wdw-property-walk-context';
/** Older than this and the remembered list is stale enough that restoring it would mislead. */
const MAX_AGE_MS = 6 * 60 * 60 * 1000;

export function saveWalkContext(ids: string[], filterSummary: string[]): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({
      ids, filterSummary, savedAt: new Date().toISOString(),
    } satisfies PropertyWalkContext));
  } catch {
    // Private mode or a full quota: navigation degrades to "no previous/next", never breaks.
  }
}

export function loadWalkContext(): PropertyWalkContext | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PropertyWalkContext;
    if (!parsed || !Array.isArray(parsed.ids) || typeof parsed.savedAt !== 'string') return null;
    if (Date.now() - new Date(parsed.savedAt).getTime() > MAX_AGE_MS) {
      sessionStorage.removeItem(KEY);
      return null;
    }
    return { ...parsed, filterSummary: parsed.filterSummary ?? [] };
  } catch {
    return null;
  }
}

export function clearWalkContext(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

export interface ListNeighbours {
  previousId: string | null;
  nextId: string | null;
  /** 1-based position; 0 when this property is not in the remembered list. */
  position: number;
  total: number;
  filterSummary: string[];
  /**
   * Where the order came from.
   *
   *   REMEMBERED — the result set the operator was actually looking at.
   *   REBUILT    — no remembered list (a bookmark, a dashboard link, a new tab, a list older
   *                than six hours), so it was rebuilt from their saved filters and sort.
   *   NONE       — no properties to walk at all.
   *
   * The workspace says which, because "3 of 12 in your filtered list" and "3 of 12 across your
   * properties" are different claims and the operator acts on them differently.
   */
  source: 'REMEMBERED' | 'REBUILT' | 'NONE';
}

export function neighboursFor(
  context: PropertyWalkContext | null,
  propertyId: string,
): ListNeighbours {
  const filterSummary = context?.filterSummary ?? [];
  if (!context || context.ids.length === 0) {
    return { previousId: null, nextId: null, position: 0, total: 0, filterSummary, source: 'NONE' };
  }
  const index = context.ids.indexOf(propertyId);
  if (index === -1) {
    return {
      previousId: null, nextId: null, position: 0, total: context.ids.length, filterSummary,
      source: 'NONE',
    };
  }
  return {
    previousId: index > 0 ? context.ids[index - 1]! : null,
    nextId: index < context.ids.length - 1 ? context.ids[index + 1]! : null,
    position: index + 1,
    total: context.ids.length,
    filterSummary,
    source: 'REMEMBERED',
  };
}

/**
 * Previous/Next for a property, remembered list or not.
 *
 * The remembered list wins: it is the exact result set the operator was looking at, in the
 * order they were seeing it. But it only exists after a visit to the property list in this
 * tab, within six hours — so a bookmark, a dashboard link, a fresh tab or a long lunch used to
 * leave both buttons dead, which is most of the ways an operator actually arrives here.
 *
 * The fallback rebuilds the same query from their saved filters and sort (defaults if they
 * have none), which is the list they would see if they opened Properties right now. It is not
 * "the whole database in arbitrary order" — and where the order came from is reported, never
 * passed off as the remembered one.
 */
/** What the workspace shows while the walk is still being resolved. */
export const NO_NEIGHBOURS: ListNeighbours = {
  previousId: null, nextId: null, position: 0, total: 0, filterSummary: [], source: 'NONE',
};

export async function resolveNeighbours(propertyId: string): Promise<ListNeighbours> {
  const remembered = neighboursFor(loadWalkContext(), propertyId);
  if (remembered.source === 'REMEMBERED') return remembered;

  const [{ loadPropertyListRows }, { runPropertyQuery }, { describeActiveFilters }, listState] =
    await Promise.all([
      import('../../services/propertyListService'),
      import('../../domain/propertyQuery'),
      import('../../domain/propertyList'),
      import('./propertyListState'),
    ]);
  const { filters, sort } = listState.loadSessionState();
  const rows = await loadPropertyListRows();
  // One page holding everything: stepping through a result must not stop at row 25.
  const { allIds } = runPropertyQuery(rows, {
    filters, sort, page: 1, pageSize: Math.max(1, rows.length),
  });
  const index = allIds.indexOf(propertyId);
  if (index === -1) {
    return {
      previousId: null, nextId: null, position: 0, total: allIds.length,
      filterSummary: describeActiveFilters(filters), source: 'NONE',
    };
  }
  return {
    previousId: index > 0 ? allIds[index - 1]! : null,
    nextId: index < allIds.length - 1 ? allIds[index + 1]! : null,
    position: index + 1,
    total: allIds.length,
    filterSummary: describeActiveFilters(filters),
    source: 'REBUILT',
  };
}
