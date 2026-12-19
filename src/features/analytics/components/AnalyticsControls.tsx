/**
 * Period selector, comparison toggle and market filter — the three controls that change what
 * every number on the page means.
 *
 * The range picker is analytics-specific rather than the dashboard's: this screen offers
 * Today, a 90-day window, year-to-date and a custom range, none of which the dashboard needs,
 * and quietly widening the shared picker would have put four new presets on Today as a side
 * effect of building a different screen.
 */

import { useState } from 'react';
import type { DateRange, DateRangeKey } from '../../../domain/dashboard';
import {
  ANALYTICS_RANGE_KEYS, DATE_RANGE_NAMES, buildDateRange, customDateRange, previousRange,
} from '../../../domain/dateRange';
import { Icon } from '../../../components/icons';
import { localDateOnly } from '../../../utils/util';
import { Popover } from '../../../components/Popover';

export function AnalyticsControls({ range, onRange, compare, onCompare, market, markets, onMarket }: {
  range: DateRange;
  onRange: (range: DateRange) => void;
  compare: boolean;
  onCompare: (on: boolean) => void;
  market: string;
  markets: string[];
  onMarket: (market: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [marketOpen, setMarketOpen] = useState(false);
  // The range's endpoints are local midnight, so the date inputs have to be seeded from the
  // local date — slicing the ISO string reads the UTC date and pre-fills the day before.
  const [from, setFrom] = useState(() => localDateOnly(range.startIso));
  const [to, setTo] = useState(() => localDateOnly(range.endIso));
  const prev = previousRange(range);

  const pick = (key: DateRangeKey) => { onRange(buildDateRange(key)); setOpen(false); };

  return (
    <>
      <div className="control-anchor">
        <button type="button" className="control-btn" aria-expanded={open} aria-haspopup="dialog"
          onClick={() => setOpen((o) => !o)}>
          <Icon name="calendar" size={16} />
          <span className="control-btn-label">
            {range.key === 'CUSTOM' ? range.label : DATE_RANGE_NAMES[range.key]}
          </span>
          <Icon name="chevron-down" size={15} className="control-btn-caret" />
        </button>
        <Popover open={open} onClose={() => setOpen(false)} label="Select a period">
          <div className="popover-title">Period</div>
          <ul className="option-list">
            {ANALYTICS_RANGE_KEYS.map((key) => {
              const preset = buildDateRange(key);
              return (
                <li key={key}>
                  <button type="button" className={`option${key === range.key ? ' selected' : ''}`}
                    onClick={() => pick(key)}>
                    <span>
                      <span className="option-label">{DATE_RANGE_NAMES[key]}</span>
                      <span className="option-hint">{preset.label}</span>
                    </span>
                    {key === range.key && <Icon name="check" size={15} />}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="popover-title">Custom range</div>
          <form className="analytics-custom-range" onSubmit={(e) => {
            e.preventDefault();
            onRange(customDateRange(from, to));
            setOpen(false);
          }}>
            <label>From<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>To<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
            <button className="btn small primary" type="submit">Apply</button>
          </form>
        </Popover>
      </div>

      {/* The comparison is a toggle rather than a second picker: "the period before this one"
          is the comparison that answers "am I getting better", and letting it be set
          independently invites the flattering baseline. */}
      <button type="button" className={`control-btn${compare ? ' has-filters' : ''}`}
        aria-pressed={compare} onClick={() => onCompare(!compare)}
        title={compare ? `Comparing against ${prev.label}` : 'Show change against the previous equivalent period'}>
        <Icon name={compare ? 'check' : 'minus'} size={16} />
        <span className="control-btn-label">vs previous</span>
      </button>

      {markets.length > 1 && (
        <div className="control-anchor">
          <button type="button" className={`control-btn${market ? ' has-filters' : ''}`}
            aria-expanded={marketOpen} aria-haspopup="dialog"
            onClick={() => setMarketOpen((o) => !o)}>
            <Icon name="tag" size={16} />
            <span className="control-btn-label">{market || 'All markets'}</span>
            <Icon name="chevron-down" size={15} className="control-btn-caret" />
          </button>
          <Popover open={marketOpen} onClose={() => setMarketOpen(false)} label="Filter by market">
            <div className="popover-title">Market</div>
            <ul className="option-list">
              {['', ...markets].map((m) => (
                <li key={m || 'all'}>
                  <button type="button" className={`option${m === market ? ' selected' : ''}`}
                    onClick={() => { onMarket(m); setMarketOpen(false); }}>
                    <span className="option-label">{m || 'All markets'}</span>
                    {m === market && <Icon name="check" size={15} />}
                  </button>
                </li>
              ))}
            </ul>
          </Popover>
        </div>
      )}
    </>
  );
}
