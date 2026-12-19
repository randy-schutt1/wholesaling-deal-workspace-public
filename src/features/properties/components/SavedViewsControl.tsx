/**
 * Saved views: named combinations of filters, sort and visible columns.
 *
 * Built-in views ship with the app and answer the triage questions this page exists for
 * ("what's ready to call?", "where is analysis missing?"); the operator's own views are the
 * same shape and sit beneath them. Applying a view replaces the whole working state, which
 * is why the current view name is shown next to the control — an operator must always be
 * able to see why the list looks the way it does.
 */

import type { SavedPropertyView } from '../../../domain/propertyList';
import { Icon } from '../../../components/icons';
import { MenuAnchor, MenuPanel, useMenu } from './menu';

export function SavedViewsControl({
  views, activeViewId, dirty, onApply, onSave, onDelete,
}: {
  views: SavedPropertyView[];
  activeViewId: string;
  /** True when the current filters/sort no longer match the applied view. */
  dirty: boolean;
  onApply: (view: SavedPropertyView) => void;
  onSave: () => void;
  onDelete: (view: SavedPropertyView) => void;
}) {
  const { open, toggle, close, anchorRef, triggerRef, menuId } = useMenu();
  const active = views.find((v) => v.id === activeViewId);
  const builtIn = views.filter((v) => v.builtIn);
  const custom = views.filter((v) => !v.builtIn);

  return (
    <MenuAnchor anchorRef={anchorRef}>
      <div className="pp-controls-left">
        <button
          type="button" className="pp-btn small subtle" ref={triggerRef}
          onClick={toggle} aria-expanded={open} aria-haspopup="menu" aria-controls={open ? menuId : undefined}
        >
          <Icon name="tag" size={14} />
          Saved Views
        </button>
        <span className="pp-inline-label">
          {active?.name ?? 'Custom view'}{dirty ? ' •' : ''}
          {dirty && <span className="sr-only"> (modified)</span>}
        </span>
      </div>

      {open && (
        <MenuPanel id={menuId} label="Saved views">
          <div className="pp-menu-section">
            <div className="pp-menu-title">Built-in views</div>
            {builtIn.map((v) => (
              <div className="pp-menu-row" key={v.id}>
                <button
                  type="button" role="menuitem"
                  className={`pp-menu-item${v.id === activeViewId ? ' selected' : ''}`}
                  onClick={() => { onApply(v); close(); }}
                >
                  <strong>{v.name}</strong>
                  {v.description && <small>{v.description}</small>}
                </button>
              </div>
            ))}
          </div>

          {custom.length > 0 && (
            <div className="pp-menu-section">
              <div className="pp-menu-title">My views</div>
              {custom.map((v) => (
                <div className="pp-menu-row" key={v.id}>
                  <button
                    type="button" role="menuitem"
                    className={`pp-menu-item${v.id === activeViewId ? ' selected' : ''}`}
                    onClick={() => { onApply(v); close(); }}
                  >
                    <strong>{v.name}</strong>
                    <small>Saved filters, sort and columns</small>
                  </button>
                  <button
                    type="button" className="pp-menu-delete"
                    aria-label={`Delete view ${v.name}`}
                    onClick={() => onDelete(v)}
                  >✕</button>
                </div>
              ))}
            </div>
          )}

          <div className="pp-menu-actions">
            <button type="button" className="pp-btn small subtle" onClick={() => { onSave(); close(); }}>
              Save current as view…
            </button>
          </div>
        </MenuPanel>
      )}
    </MenuAnchor>
  );
}
