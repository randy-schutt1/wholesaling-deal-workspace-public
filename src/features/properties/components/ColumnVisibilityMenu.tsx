/**
 * Column chooser.
 *
 * The ten default columns are a starting point, not the schema. Every field the row model
 * carries is offered here, grouped the way an operator thinks about them, so the table can
 * become a deal-economics view, a listing-signals view or a follow-up view without any code
 * change. The address column is locked: it is how a row is identified.
 */

import type { PropertyColumnKey } from '../../../domain/propertyList';
import { COLUMN_DEFS, DEFAULT_COLUMNS } from '../../../domain/propertyList';
import { ColumnsIcon } from './listIcons';
import { MenuAnchor, MenuPanel, useMenu } from './menu';

const GROUP_ORDER = ['Property', 'Deal', 'Listing', 'Lead', 'Record'] as const;

export function ColumnVisibilityMenu({ visible, onChange }: {
  visible: PropertyColumnKey[];
  onChange: (next: PropertyColumnKey[]) => void;
}) {
  const { open, toggle, anchorRef, triggerRef, menuId } = useMenu();
  const set = new Set(visible);

  const toggleColumn = (key: PropertyColumnKey) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key); else next.add(key);
    onChange(COLUMN_DEFS.filter((c) => next.has(c.key) || c.locked).map((c) => c.key));
  };

  return (
    <MenuAnchor anchorRef={anchorRef}>
      <button
        type="button" className="pp-btn small subtle" ref={triggerRef} onClick={toggle}
        aria-expanded={open} aria-haspopup="menu" aria-controls={open ? menuId : undefined}
        title="Choose columns"
      >
        <ColumnsIcon size={14} />
        Columns
        <span className="sr-only">, {visible.length} shown</span>
      </button>

      {open && (
        <MenuPanel id={menuId} label="Visible columns" align="end">
          {GROUP_ORDER.map((group) => {
            const columns = COLUMN_DEFS.filter((c) => c.group === group);
            if (columns.length === 0) return null;
            return (
              <div className="pp-menu-section" key={group}>
                <div className="pp-menu-title">{group}</div>
                {columns.map((c) => (
                  <label key={c.key} className={`pp-menu-check${c.locked ? ' locked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={set.has(c.key) || !!c.locked}
                      disabled={c.locked}
                      onChange={() => toggleColumn(c.key)}
                    />
                    {c.label}{c.locked && <span className="pp-muted"> (always shown)</span>}
                  </label>
                ))}
              </div>
            );
          })}
          <div className="pp-menu-actions">
            <button type="button" className="pp-btn small subtle" onClick={() => onChange([...DEFAULT_COLUMNS])}>
              Reset to default
            </button>
          </div>
        </MenuPanel>
      )}
    </MenuAnchor>
  );
}
