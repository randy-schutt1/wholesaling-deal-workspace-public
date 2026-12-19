/**
 * The left panel's search + filter controls.
 *
 * Presentation only: it renders whatever `RealtorFilters` says and reports changes upward.
 * Nothing here decides what a filter *means* — that lives in `domain/realtorQuery.ts`, which
 * is why the same filter object could later be handed to a server unchanged.
 *
 * Four controls are on the panel because four is what fits beside a list without the filters
 * becoming the screen. The rest of the architected filter set (brokerage, ZIP, response time,
 * lead source, follow-up due, has-email/phone…) is live in the filter state and reachable
 * through saved views today; promoting any of them onto the panel is one line here.
 */

import type { RealtorFilters as Filters, RealtorSpecialty, RealtorStatus, TriState } from '../../../domain/realtor';
import {
  REALTOR_SPECIALTIES, REALTOR_SPECIALTY_LABELS, REALTOR_STATUSES, REALTOR_STATUS_LABELS,
  TRI_STATES, TRI_STATE_LABELS,
} from '../../../domain/realtor';
import { FilterSelect, SearchInput } from '../../properties/components/filterControls';

export function RealtorFiltersPanel({ filters, onChange, markets, canClear, onClear }: {
  filters: Filters;
  onChange: (next: Filters) => void;
  /** Markets offered in the menu — the workspace's own plus anything on a realtor record. */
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
        label="Search realtor, brokerage, market, ZIP, specialty, licence or notes"
        placeholder="Search realtor, brokerage, market..."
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
          label="Specialty" allLabel="All Specialties" value={filters.specialty}
          options={REALTOR_SPECIALTIES.map((s) => ({ value: s, label: REALTOR_SPECIALTY_LABELS[s] }))}
          onChange={(v) => set('specialty', v as RealtorSpecialty | '')}
        />
        <FilterSelect
          label="Status" allLabel="All" value={filters.status}
          options={REALTOR_STATUSES.map((s) => ({ value: s, label: REALTOR_STATUS_LABELS[s] }))}
          onChange={(v) => set('status', v as RealtorStatus | '')}
        />
      </div>

      <div className="rl-filter-foot">
        <div className="rl-filter-slot">
          <FilterSelect
            label="Investor-Friendly" allLabel="All" value={filters.investorFriendly}
            options={TRI_STATES.map((t) => ({ value: t, label: TRI_STATE_LABELS[t] }))}
            onChange={(v) => set('investorFriendly', v as TriState | '')}
          />
        </div>
        <button type="button" className="pp-link" disabled={!canClear} onClick={onClear}>
          Clear Filters
        </button>
      </div>
    </div>
  );
}
