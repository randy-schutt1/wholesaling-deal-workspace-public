/**
 * Date-range selector. Presets only — a custom picker would be the first thing to build on
 * top of this, but every dashboard metric is currently period-relative in ways the presets
 * already express, and a half-working custom range is worse than none.
 */

import { useState } from 'react';
import type { DateRange, DateRangeKey } from '../../../domain/dashboard';
import { DATE_RANGE_KEYS, DATE_RANGE_NAMES, buildDateRange } from '../../../domain/dateRange';
import { Icon } from '../../../components/icons';
import { Popover } from '../../../components/Popover';

export function DateRangePicker({ value, onChange }: {
  value: DateRange; onChange: (range: DateRange) => void;
}) {
  const [open, setOpen] = useState(false);

  const pick = (key: DateRangeKey) => {
    onChange(buildDateRange(key));
    setOpen(false);
  };

  return (
    <div className="control-anchor">
      <button
        type="button" className="control-btn" aria-expanded={open} aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="calendar" size={16} />
        <span className="control-btn-label">{value.label}</span>
        <Icon name="chevron-down" size={15} className="control-btn-caret" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} label="Select a date range">
        <div className="popover-title">Date range</div>
        <ul className="option-list">
          {DATE_RANGE_KEYS.map((key) => {
            const range = buildDateRange(key);
            return (
              <li key={key}>
                <button
                  type="button"
                  className={`option${key === value.key ? ' selected' : ''}`}
                  onClick={() => pick(key)}
                >
                  <span>
                    <span className="option-label">{DATE_RANGE_NAMES[key]}</span>
                    <span className="option-hint">{range.label}</span>
                  </span>
                  {key === value.key && <Icon name="check" size={15} />}
                </button>
              </li>
            );
          })}
        </ul>
      </Popover>
    </div>
  );
}
