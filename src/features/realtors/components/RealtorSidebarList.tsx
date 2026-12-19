/**
 * The left panel: how many agents matched, how they are sorted, and the scrollable list.
 *
 * Selecting a row loads the profile beside it — no navigation, no page load, no losing your
 * place. The scroll offset is reported upward so it survives opening a connected property
 * and coming back, which is the round trip this screen is built around.
 */

import { useEffect, useRef } from 'react';
import type { RealtorListRow, RealtorSort, RealtorSortKey, SortDirection } from '../../../domain/realtor';
import { REALTOR_SORT_OPTIONS } from '../../../domain/realtor';
import { RealtorListItem } from './RealtorListItem';

export function RealtorSidebarList({
  rows, total, selectedId, sort, onSortChange, onSelect, onScroll, initialScrollY, hasFilters,
}: {
  rows: RealtorListRow[];
  /** Rows before paging — the list is unpaged, so this equals rows.length today. */
  total: number;
  selectedId: string;
  sort: RealtorSort;
  onSortChange: (next: RealtorSort) => void;
  onSelect: (id: string) => void;
  onScroll: (y: number) => void;
  initialScrollY: number;
  hasFilters: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  // Restore the remembered offset once, after the rows are in the DOM. Guarded by a ref so a
  // re-render (a filter change, a profile edit) never yanks the list back to where the
  // operator was ten minutes ago.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || rows.length === 0) return;
    restored.current = true;
    if (initialScrollY > 0 && listRef.current) listRef.current.scrollTop = initialScrollY;
  }, [rows.length, initialScrollY]);

  // Keep the selected row visible when the selection moves without a click — Previous/Next
  // at the foot of the profile, or a filter change that pushes the selection down the list.
  useEffect(() => {
    if (!selectedId || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-realtor-id="${CSS.escape(selectedId)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  return (
    <>
      <div className="rl-list-head">
        <span className="rl-count">
          {total} realtor{total === 1 ? '' : 's'}
          {hasFilters && <em> matched</em>}
        </span>
        <div className="rl-sort">
          <label htmlFor="rl-sort-key">Sort by:</label>
          <select
            id="rl-sort-key" value={sort.key}
            onChange={(e) => onSortChange({ ...sort, key: e.target.value as RealtorSortKey })}
          >
            {REALTOR_SORT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <select
            aria-label="Sort direction" value={sort.direction}
            onChange={(e) => onSortChange({ ...sort, direction: e.target.value as SortDirection })}
          >
            <option value="desc">Desc</option>
            <option value="asc">Asc</option>
          </select>
        </div>
      </div>

      <div
        className="rl-list" ref={listRef} role="listbox" aria-label="Realtors"
        onScroll={(e) => onScroll(e.currentTarget.scrollTop)}
      >
        {rows.length === 0 ? (
          <p className="rl-list-empty">
            {hasFilters
              ? 'No realtors match these filters.'
              : 'No realtors yet. Add one with + Add Realtor.'}
          </p>
        ) : rows.map((row) => (
          <RealtorListItem
            key={row.id}
            row={row}
            selected={row.id === selectedId}
            onSelect={() => onSelect(row.id)}
          />
        ))}
      </div>
    </>
  );
}
