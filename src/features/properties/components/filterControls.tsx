/**
 * Reusable filter inputs.
 *
 * Every control here is uncontrolled-value-in/controlled-value-out and label-associated,
 * so the same three components build both the always-visible filter panel and the advanced
 * drawer. Adding a filter is a matter of listing it, not of writing markup.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { NumericRange, Presence } from '../../../domain/propertyList';
import { Icon } from '../../../components/icons';
import { MenuAnchor, MenuPanel, useMenu } from './menu';

export function FilterField({ label, children, htmlFor, className = '' }: {
  label: string; children: ReactNode; htmlFor?: string; className?: string;
}) {
  return (
    <div className={`pp-field ${className}`.trim()}>
      {htmlFor
        ? <label htmlFor={htmlFor}>{label}</label>
        : <span className="pp-field-label">{label}</span>}
      {children}
    </div>
  );
}

export function SearchInput({ value, onChange, label, placeholder, className = '' }: {
  value: string;
  onChange: (next: string) => void;
  label: string;
  placeholder: string;
  className?: string;
}) {
  const id = useId();
  // Local text with a debounce: typing must not re-filter (and re-render) the whole grid on
  // every keystroke once the dataset is large.
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const push = (next: string) => {
    setText(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onChange(next), 180);
  };

  return (
    <FilterField label={label} htmlFor={id} className={`pp-search ${className}`.trim()}>
      <input
        id={id}
        type="search"
        value={text}
        placeholder={placeholder}
        onChange={(e) => push(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { clearTimeout(timer.current); onChange(text); }
          if (e.key === 'Escape' && text) { clearTimeout(timer.current); setText(''); onChange(''); }
        }}
      />
      {text
        ? (
          <button type="button" className="pp-search-clear" aria-label="Clear search"
            onClick={() => { clearTimeout(timer.current); setText(''); onChange(''); }}>✕</button>
        )
        : <span className="pp-search-icon" aria-hidden="true"><Icon name="search" size={15} /></span>}
    </FilterField>
  );
}

export interface SelectOption { value: string; label: string }

export function FilterSelect({ label, value, options, allLabel, onChange, className = '' }: {
  label: string;
  value: string;
  options: SelectOption[];
  /** Text for the "no filter" option, e.g. "All Stages". */
  allLabel: string;
  onChange: (next: string) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <FilterField label={label} htmlFor={id} className={className}>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </FilterField>
  );
}

/**
 * A pick-list you tick rather than choose from (D-143). Nothing ticked is "all", so the control
 * at rest filters nothing, the same as every other filter here. The panel stays open while
 * values are ticked; picking three stages should not take three trips to the menu.
 */
export function FilterMultiSelect<T extends string>({ label, values, options, allLabel, onChange, className = '' }: {
  label: string;
  values: T[];
  options: { value: T; label: string }[];
  /** Shown when nothing is ticked, e.g. "All Stages". */
  allLabel: string;
  onChange: (next: T[]) => void;
  className?: string;
}) {
  const { open, toggle, anchorRef, triggerRef, menuId } = useMenu();
  const labelId = useId();
  const chosen = new Set(values);
  const labelFor = (v: T) => options.find((o) => o.value === v)?.label ?? v;
  const summary = values.length === 0
    ? allLabel
    : values.length === 1 ? labelFor(values[0]) : `${labelFor(values[0])} +${values.length - 1}`;

  const flip = (value: T) => {
    const next = new Set(chosen);
    if (next.has(value)) next.delete(value); else next.add(value);
    // In menu order, so the summary and a saved view read the same way every time.
    onChange(options.map((o) => o.value).filter((v) => next.has(v)));
  };

  return (
    <div className={`pp-field ${className}`.trim()}>
      <span className="pp-field-label" id={labelId}>{label}</span>
      <MenuAnchor anchorRef={anchorRef}>
        <button
          type="button" ref={triggerRef} onClick={toggle}
          className={`pp-multi-trigger${values.length > 0 ? ' has-values' : ''}`}
          aria-label={`${label}: ${values.length === 0 ? allLabel : values.map(labelFor).join(', ')}`}
          aria-expanded={open} aria-haspopup="true" aria-controls={open ? menuId : undefined}
        >
          <span className="pp-multi-summary">{summary}</span>
        </button>
        {open && (
          <MenuPanel id={menuId} label={label}>
            <div className="pp-menu-section pp-multi-options" role="group" aria-labelledby={labelId}>
              {options.map((o) => (
                <label key={o.value} className="pp-menu-check">
                  <input type="checkbox" checked={chosen.has(o.value)} onChange={() => flip(o.value)} />
                  {o.label}
                </label>
              ))}
            </div>
            <div className="pp-menu-actions">
              <button type="button" className="pp-btn small subtle" disabled={values.length === 0}
                onClick={() => onChange([])}>
                Clear
              </button>
            </div>
          </MenuPanel>
        )}
      </MenuAnchor>
    </div>
  );
}

/** Parses a typed number, treating blank and nonsense alike as "no bound". */
function toNumber(raw: string): number | null {
  const cleaned = raw.replace(/[,$\s]/g, '').trim();
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function RangeFilter({ label, value, onChange, placeholderMin = 'Min', placeholderMax = 'Max', className = '', step }: {
  label: string;
  value: NumericRange;
  onChange: (next: NumericRange) => void;
  placeholderMin?: string;
  placeholderMax?: string;
  className?: string;
  step?: number;
}) {
  const minId = useId();
  const maxId = useId();
  return (
    <div className={`pp-field ${className}`.trim()}>
      <span className="pp-field-label" id={`${minId}-label`}>{label}</span>
      <div className="pp-range">
        <input
          id={minId}
          inputMode="decimal"
          step={step}
          aria-label={`${label} minimum`}
          placeholder={placeholderMin}
          value={value.min ?? ''}
          onChange={(e) => onChange({ ...value, min: toNumber(e.target.value) })}
        />
        <span className="pp-range-dash" aria-hidden="true">–</span>
        <input
          id={maxId}
          inputMode="decimal"
          step={step}
          aria-label={`${label} maximum`}
          placeholder={placeholderMax}
          value={value.max ?? ''}
          onChange={(e) => onChange({ ...value, max: toNumber(e.target.value) })}
        />
      </div>
    </div>
  );
}

/** "Any / Yes / No" — the shape almost every advanced boolean filter takes. */
export function PresenceSelect({ label, value, onChange, yesLabel = 'Yes', noLabel = 'No', className = '' }: {
  label: string;
  value: Presence;
  onChange: (next: Presence) => void;
  yesLabel?: string;
  noLabel?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <FilterField label={label} htmlFor={id} className={className}>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as Presence)}>
        <option value="ANY">Any</option>
        <option value="YES">{yesLabel}</option>
        <option value="NO">{noLabel}</option>
      </select>
    </FilterField>
  );
}

export function TextFilter({ label, value, onChange, placeholder, className = '' }: {
  label: string; value: string; onChange: (next: string) => void; placeholder?: string; className?: string;
}) {
  const id = useId();
  return (
    <FilterField label={label} htmlFor={id} className={className}>
      <input id={id} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </FilterField>
  );
}

export function NumberFilter({ label, value, onChange, placeholder, className = '' }: {
  label: string; value: number | null; onChange: (next: number | null) => void;
  placeholder?: string; className?: string;
}) {
  const id = useId();
  return (
    <FilterField label={label} htmlFor={id} className={className}>
      <input id={id} inputMode="numeric" value={value ?? ''} placeholder={placeholder}
        onChange={(e) => onChange(toNumber(e.target.value))} />
    </FilterField>
  );
}
