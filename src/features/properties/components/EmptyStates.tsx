/**
 * The two empty states, which mean different things.
 *
 * "No properties yet" is a database with nothing in it and offers the two ways to put
 * something there. "No properties match these filters" is a database with plenty in it that
 * the operator has narrowed to nothing — so it offers one button that undoes the narrowing,
 * rather than making them reverse eight controls by hand.
 */

import { Icon } from '../../../components/icons';

export function EmptyState({ onAdd, onImport }: { onAdd: () => void; onImport: () => void }) {
  return (
    <div className="pp-empty">
      <div className="pp-empty-icon" aria-hidden="true"><Icon name="home" size={22} /></div>
      <h3>No properties yet</h3>
      <p>
        This is your master property database. Add a lead by hand, or import a list from
        Zillow, a skip-trace export, or a county file to fill it in one pass.
      </p>
      <div className="pp-empty-actions">
        <button type="button" className="pp-btn primary" onClick={onAdd}>
          <span aria-hidden="true">+</span> Add Property
        </button>
        <button type="button" className="pp-btn" onClick={onImport}>Import Properties</button>
      </div>
    </div>
  );
}

export function NoResultsState({ onClear, activeFilterCount }: {
  onClear: () => void; activeFilterCount: number;
}) {
  return (
    <div className="pp-empty">
      <div className="pp-empty-icon" aria-hidden="true"><Icon name="filter" size={22} /></div>
      <h3>No properties match these filters.</h3>
      <p>
        {activeFilterCount === 1
          ? 'One filter is narrowing the list.'
          : `${activeFilterCount} filters are narrowing the list.`}{' '}
        Widen a range, or clear everything and start again.
      </p>
      <div className="pp-empty-actions">
        <button type="button" className="pp-btn primary" onClick={onClear}>Clear filters</button>
      </div>
    </div>
  );
}
