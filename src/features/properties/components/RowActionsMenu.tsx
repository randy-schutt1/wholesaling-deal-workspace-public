/**
 * Per-row overflow menu.
 *
 * Destructive items (Archive, Delete) sit last, behind a divider, and stay in the neutral
 * text colour until hovered. A menu that paints "Delete" red is a menu whose most dangerous
 * item is also its most eye-catching one.
 */

import type { PropertyListRow } from '../../../domain/propertyList';
import { MenuAnchor, useMenu } from './menu';

export interface RowAction {
  key: string;
  label: string;
  danger?: boolean;
  /** Offered only for rows this applies to — Restore belongs to archived rows alone (D-089). */
  show?: (row: PropertyListRow) => boolean;
  run: (row: PropertyListRow) => void;
}

export function RowActionsMenu({ row, actions }: { row: PropertyListRow; actions: RowAction[] }) {
  const { open, toggle, close, anchorRef, triggerRef, menuId } = useMenu();
  const applicable = actions.filter((a) => !a.show || a.show(row));
  const safe = applicable.filter((a) => !a.danger);
  const dangerous = applicable.filter((a) => a.danger);

  return (
    <MenuAnchor anchorRef={anchorRef} className="pp-row-actions">
      <button
        type="button" className="pp-kebab" ref={triggerRef}
        onClick={(e) => { e.stopPropagation(); toggle(); }}
        aria-expanded={open} aria-haspopup="menu" aria-controls={open ? menuId : undefined}
        aria-label={`Actions for ${row.fullAddress}`}
      >
        ⋮
      </button>
      {open && (
        <div className="pp-row-menu" role="menu" aria-label={`Actions for ${row.fullAddress}`} id={menuId}
          onClick={(e) => e.stopPropagation()}>
          {safe.map((a) => (
            <button key={a.key} type="button" role="menuitem"
              onClick={() => { close(); a.run(row); }}>{a.label}</button>
          ))}
          {dangerous.map((a) => (
            <button key={a.key} type="button" role="menuitem" className="pp-row-menu-danger"
              onClick={() => { close(); a.run(row); }}>{a.label}</button>
          ))}
        </div>
      )}
    </MenuAnchor>
  );
}
