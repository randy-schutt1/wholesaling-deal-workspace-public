/**
 * The property table: a sortable, selectable grid driven entirely by the column catalogue.
 *
 * Only the current page's rows are ever put in the DOM — twenty-five by default — so the
 * component's cost is bounded by the page size, not by how many properties exist. When the
 * dataset outgrows local filtering the only thing that changes is where `rows` comes from.
 */

import { useMemo } from 'react';
import type { ColumnDef, PropertyListRow, PropertySort } from '../../../domain/propertyList';
import { useBlobUrls } from '../../../app/hooks';
import { PropertyTableRow } from './PropertyTableRow';
import type { RowAction } from './RowActionsMenu';

export function PropertyTableHeader({ columns, sort, onSort, allSelected, someSelected, onToggleAll }: {
  columns: ColumnDef[];
  sort: PropertySort;
  onSort: (next: PropertySort) => void;
  allSelected: boolean;
  someSelected: boolean;
  onToggleAll: (checked: boolean) => void;
}) {
  return (
    <thead>
      <tr>
        <th className="pp-col-select">
          <input
            type="checkbox" className="pp-check"
            checked={allSelected}
            // Partial selection reads as indeterminate rather than as "none selected".
            ref={(el) => { if (el) el.indeterminate = !allSelected && someSelected; }}
            aria-label="Select all properties on this page"
            onChange={(e) => onToggleAll(e.target.checked)}
          />
        </th>
        {/* The star's own column, so the address cell keeps its width whether or not a row
            is starred. Headed by a star rather than a word: the glyph in the header is the
            glyph in the rows, and "Favorite" spelled out is wider than the column. */}
        <th className="pp-col-star" scope="col"><span className="sr-only">Favorite</span><span aria-hidden="true">★</span></th>
        {columns.map((c) => {
          const active = c.sortKey && sort.key === c.sortKey;
          const ariaSort = active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none';
          return (
            <th
              key={c.key}
              className={c.numeric ? 'num' : undefined}
              style={{ minWidth: c.minWidth }}
              aria-sort={c.sortKey ? ariaSort : undefined}
              scope="col"
            >
              {c.sortKey ? (
                <button
                  type="button" className="pp-sort-btn"
                  aria-label={`Sort by ${c.label}`}
                  onClick={() => onSort({
                    key: c.sortKey!,
                    // Re-clicking the active column flips direction; a new column starts
                    // ascending, which is what "sort by this" means before you've said which way.
                    direction: active ? (sort.direction === 'asc' ? 'desc' : 'asc') : 'asc',
                  })}
                >
                  {c.label}
                  <span className="pp-sort-arrow" aria-hidden="true">
                    {active ? (sort.direction === 'asc' ? '▲' : '▼') : '↕'}
                  </span>
                </button>
              ) : c.label}
            </th>
          );
        })}
        <th className="pp-col-actions"><span className="sr-only">Row actions</span></th>
      </tr>
    </thead>
  );
}

export function PropertyTable({
  rows, columns, sort, onSort, selected, onToggleSelect, onToggleAll, onOpen, actions,
}: {
  rows: PropertyListRow[];
  columns: ColumnDef[];
  sort: PropertySort;
  onSort: (next: PropertySort) => void;
  selected: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleAll: (checked: boolean) => void;
  onOpen: (id: string) => void;
  actions: RowAction[];
}) {
  // Object URLs are created once for the visible page and revoked when it changes; without
  // that the browser holds every decoded thumbnail for the life of the tab.
  const thumbs = useMemo(() => rows.map((r) => r.coverThumb), [rows]);
  const thumbUrls = useBlobUrls(thumbs);

  const selectedOnPage = rows.filter((r) => selected.has(r.id)).length;

  return (
    <div className="pp-table-scroll">
      <table className="pp-table">
        <PropertyTableHeader
          columns={columns} sort={sort} onSort={onSort}
          allSelected={rows.length > 0 && selectedOnPage === rows.length}
          someSelected={selectedOnPage > 0}
          onToggleAll={onToggleAll}
        />
        <tbody>
          {rows.map((row, i) => (
            <PropertyTableRow
              key={row.id}
              row={row}
              columns={columns}
              selected={selected.has(row.id)}
              onToggleSelect={onToggleSelect}
              onOpen={onOpen}
              actions={actions}
              thumbUrl={thumbUrls[i] ?? ''}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
