/**
 * The left panel's search + filter controls.
 *
 * Presentation only: it renders whatever `BuyerFilters` says and reports changes upward.
 * Nothing here decides what a filter *means* — that lives in `domain/buyerQuery.ts`, which is
 * why the same filter object could later be handed to a server unchanged.
 *
 * Five controls are on the panel because five is what fits beside a list without the filters
 * becoming the screen. The rest of the architected filter set (ZIP, ARV band, rehab
 * tolerance, proof-of-funds state, close window, minimum fee, recency, tags…) is live in the
 * filter state and reachable through saved views today; promoting any of them onto the panel
 * is one line here.
 */

import type {
  BuyBoxFilter, BuyerFilters as Filters, BuyerStatus, PropertyType,
} from '../../../domain/buyer';
import {
  BUDGET_BANDS, BUYER_STATUSES, BUYER_STATUS_LABELS, BUY_BOX_FILTER_LABELS,
  propertyTypeShortLabel,
} from '../../../domain/buyer';
import { PROPERTY_TYPES } from '../../../domain/propertyList';
import { FilterSelect, SearchInput } from '../../properties/components/filterControls';

const BUY_BOX_OPTIONS = (Object.keys(BUY_BOX_FILTER_LABELS) as Exclude<BuyBoxFilter, ''>[])
  .map((v) => ({ value: v, label: BUY_BOX_FILTER_LABELS[v] }));

export function BuyerFiltersPanel({ filters, onChange, markets, canClear, onClear }: {
  filters: Filters;
  onChange: (next: Filters) => void;
  /** Markets offered in the menu — the workspace's own plus anything on a buyer's buy box. */
  markets: string[];
  canClear: boolean;
  onClear: () => void;
}) {
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    onChange({ ...filters, [key]: value });

  return (
    <div className="rl-panel-head">
      {/* The placeholder already names what this searches, so the visible label would be a
          second copy of the same sentence in a panel with no room to spare. `sr-only` keeps
          it for screen readers, where the placeholder alone is not a reliable name. */}
      <SearchInput
        className="rl-search"
        label="Search buyer, company, contact, market, ZIP, property type or notes"
        placeholder="Search buyer, company, market..."
        value={filters.search}
        onChange={(v) => set('search', v)}
      />

      <div className="rl-filter-grid">
        <FilterSelect
          label="Market" allLabel="All Markets" value={filters.market}
          options={markets.map((m) => ({ value: m, label: m }))}
          onChange={(v) => set('market', v)}
        />
        <FilterSelect
          label="Property Type" allLabel="All Types" value={filters.propertyType}
          options={PROPERTY_TYPES.map((t) => ({ value: t, label: propertyTypeShortLabel(t) }))}
          onChange={(v) => set('propertyType', v as PropertyType | '')}
        />
        <FilterSelect
          label="Budget" allLabel="Any Budget" value={filters.budget}
          options={BUDGET_BANDS.map((b) => ({ value: b.value, label: b.label }))}
          onChange={(v) => set('budget', v)}
        />
      </div>

      <div className="rl-filter-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        <FilterSelect
          label="Buy Box" allLabel="Any Buy Box" value={filters.buyBox}
          options={BUY_BOX_OPTIONS}
          onChange={(v) => set('buyBox', v as BuyBoxFilter)}
        />
        <FilterSelect
          label="Status" allLabel="All" value={filters.status}
          options={BUYER_STATUSES.map((s) => ({ value: s, label: BUYER_STATUS_LABELS[s] }))}
          onChange={(v) => set('status', v as BuyerStatus | '')}
        />
      </div>

      <div className="rl-filter-foot">
        <span className="small muted" style={{ fontSize: 11.5 }}>
          {/* Names what the Budget filter actually does, because "overlaps" and "is inside"
              give different answers and an operator should not have to guess which. */}
          Budget matches buyers whose price band overlaps it.
        </span>
        <button type="button" className="pp-link" disabled={!canClear} onClick={onClear}>
          Clear Filters
        </button>
      </div>
    </div>
  );
}
