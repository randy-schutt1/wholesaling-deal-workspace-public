/**
 * Sort field + direction + table/cards toggle.
 *
 * The sort menu and the sortable table headers write the same `PropertySort`, so clicking a
 * column header updates the dropdown and vice versa — there is one sort, shown two ways,
 * never two that can disagree.
 */

import type { PropertySort, PropertySortKey, SortDirection } from '../../../domain/propertyList';
import { SORT_OPTIONS } from '../../../domain/propertyList';
import { GridIcon, ListIcon } from './listIcons';

export function PropertySortControls({ sort, onChange, viewMode, onViewModeChange }: {
  sort: PropertySort;
  onChange: (next: PropertySort) => void;
  viewMode: 'table' | 'cards';
  onViewModeChange: (next: 'table' | 'cards') => void;
}) {
  return (
    <div className="pp-controls-right">
      <label className="pp-inline-label" htmlFor="pp-sort-key">Sort by</label>
      <select
        id="pp-sort-key" className="pp-select-inline" value={sort.key}
        onChange={(e) => onChange({ ...sort, key: e.target.value as PropertySortKey })}
      >
        {SORT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
      </select>
      <select
        className="pp-select-inline" aria-label="Sort direction" value={sort.direction}
        onChange={(e) => onChange({ ...sort, direction: e.target.value as SortDirection })}
      >
        <option value="asc">Asc</option>
        <option value="desc">Desc</option>
      </select>
      <div className="pp-viewmode" role="group" aria-label="Result layout">
        <button
          type="button" aria-pressed={viewMode === 'table'} aria-label="Table view"
          title="Table view" onClick={() => onViewModeChange('table')}
        >
          <ListIcon size={16} />
        </button>
        <button
          type="button" aria-pressed={viewMode === 'cards'} aria-label="Card view"
          title="Card view" onClick={() => onViewModeChange('cards')}
        >
          <GridIcon size={16} />
        </button>
      </div>
    </div>
  );
}
