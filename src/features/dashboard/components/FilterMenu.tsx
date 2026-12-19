/**
 * Dashboard filter menu. Filters are applied to the whole snapshot (metrics, pipeline,
 * opportunities, queue, activity) rather than to one card — the point of a command centre
 * is that every number on it describes the same slice of the business.
 */

import { useState } from 'react';
import type { DashboardFilters } from '../../../domain/dashboard';
import { DEFAULT_FILTERS } from '../../../domain/dashboard';
import { STAGE_GROUPS } from '../../../services/dashboardService';
import { Icon } from '../../../components/icons';
import { Popover } from '../../../components/Popover';

export function activeFilterCount(filters: DashboardFilters): number {
  let n = 0;
  if (filters.market) n++;
  if (filters.stageKey) n++;
  if (filters.operatorId) n++;
  if (!filters.activeOnly) n++;
  return n;
}

export function FilterMenu({ filters, onChange, markets, operators }: {
  filters: DashboardFilters;
  onChange: (next: DashboardFilters) => void;
  markets: string[];
  operators: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const count = activeFilterCount(filters);
  const set = (patch: Partial<DashboardFilters>) => onChange({ ...filters, ...patch });

  return (
    <div className="control-anchor">
      <button
        type="button" className={`control-btn${count ? ' has-filters' : ''}`}
        aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}
      >
        <Icon name="filter" size={16} />
        <span className="control-btn-label">Filters</span>
        {count > 0 && <span className="control-count">{count}</span>}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} label="Filter the dashboard">
        <div className="popover-title">Filters</div>

        <label className="popover-field" htmlFor="filter-market">Market</label>
        <select id="filter-market" value={filters.market} onChange={(e) => set({ market: e.target.value })}>
          <option value="">All markets</option>
          {markets.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>

        <label className="popover-field" htmlFor="filter-stage">Pipeline stage</label>
        <select id="filter-stage" value={filters.stageKey} onChange={(e) => set({ stageKey: e.target.value })}>
          <option value="">All stages</option>
          {STAGE_GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
        </select>

        <label className="popover-field" htmlFor="filter-operator">Assigned to</label>
        <select id="filter-operator" value={filters.operatorId} onChange={(e) => set({ operatorId: e.target.value })}>
          <option value="">Anyone</option>
          {operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>

        <label className="popover-check">
          <input
            type="checkbox" checked={filters.activeOnly}
            onChange={(e) => set({ activeOnly: e.target.checked })}
          />
          <span>Active leads only (hide closed, dead and do-not-contact)</span>
        </label>

        <div className="popover-actions">
          <button type="button" className="btn small" onClick={() => onChange(DEFAULT_FILTERS)}>
            Reset
          </button>
          <button type="button" className="btn small primary" onClick={() => setOpen(false)}>Done</button>
        </div>
      </Popover>
    </div>
  );
}
