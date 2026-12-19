/**
 * Result count and the column control.
 *
 * The count is a live region: when a filter changes, a screen-reader user hears how many
 * properties survived without having to go looking for the number.
 */

import type { PropertyColumnKey } from '../../../domain/propertyList';
import { Icon } from '../../../components/icons';
import { ColumnVisibilityMenu } from './ColumnVisibilityMenu';

export function PropertyResultsHeader({ total, totalUnfiltered, columns, onColumnsChange }: {
  total: number;
  totalUnfiltered: number;
  columns: PropertyColumnKey[];
  onColumnsChange: (next: PropertyColumnKey[]) => void;
}) {
  const filtered = total !== totalUnfiltered;
  return (
    <div className="pp-results-head">
      <p className="pp-result-count" aria-live="polite">
        <span className="pp-count-icon" aria-hidden="true"><Icon name="home" size={16} /></span>
        {total.toLocaleString('en-US')} {total === 1 ? 'property' : 'properties'} found
        {filtered && <em>&nbsp;of {totalUnfiltered.toLocaleString('en-US')}</em>}
      </p>
      <ColumnVisibilityMenu visible={columns} onChange={onColumnsChange} />
    </div>
  );
}
