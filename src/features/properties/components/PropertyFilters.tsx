/**
 * The always-visible filter panel: two rows of primary filters plus the controls row.
 *
 * The panel is presentation only — it renders whatever `PropertyFilters` says and reports
 * changes upward. Nothing here decides what a filter *means*; that lives in
 * `domain/propertyQuery.ts`, which is why the same filter object can later be handed to a
 * server.
 */

import { LEAD_TYPE_FILTERS, LEAD_TYPE_FILTER_LABELS } from '../../../domain/leadIdentity';
import type { PropertyFilters as Filters } from '../../../domain/propertyList';
import {
  ASSIGNMENT_STATUSES, ASSIGNMENT_STATUS_LABELS, CHANNEL_LABELS, LEAD_CHANNELS,
  LISTING_KINDS, LISTING_KIND_LABELS,
  PROPERTY_TYPES, PROPERTY_TYPE_LABELS, sourceLabel,
} from '../../../domain/propertyList';
import { ALL_STAGES, STAGE_LABELS, V2_PLACEHOLDER_STAGES } from '../../../domain/stages';
import { FilterMultiSelect, FilterSelect, RangeFilter, SearchInput } from './filterControls';
import { Icon } from '../../../components/icons';

const BED_OPTIONS = [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n}+` }));
const BATH_OPTIONS = [1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n}+` }));

/**
 * V2 placeholder stages stay in the menu — an operator filtering for "Under Contract"
 * should find the option rather than conclude the filter is missing — but they are marked
 * so the label matches what the workflow actually supports today.
 */
const STAGE_OPTIONS = ALL_STAGES.map((s) => ({
  value: s,
  label: STAGE_LABELS[s],
  disabled: false,
  v2: V2_PLACEHOLDER_STAGES.includes(s),
}));

export function PropertyFiltersPanel({
  filters, onChange, advancedCount, onOpenAdvanced, controls, leadSources,
}: {
  filters: Filters;
  /** Lead sources present in the workspace (`distinctValues().leadSources`). */
  leadSources: { value: string; label: string; count: number }[];
  onChange: (next: Filters) => void;
  advancedCount: number;
  onOpenAdvanced: () => void;
  /** The saved-views / sort / view-mode row rendered inside the same panel. */
  controls: React.ReactNode;
}) {
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => onChange({ ...filters, [key]: value });

  return (
    <section className="pp-filters" aria-label="Property filters">
      <div className="pp-filter-row pp-filter-row-1">
        <SearchInput
          label="Search"
          placeholder="Search address, city, ZIP, owner..."
          value={filters.search}
          onChange={(v) => set('search', v)}
        />
        <FilterMultiSelect
          label="Pipeline Stage" allLabel="All Stages" values={filters.pipelineStage}
          options={STAGE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          onChange={(v) => set('pipelineStage', v)}
        />
        <FilterMultiSelect
          label="Property Type" allLabel="All Types" values={filters.propertyType}
          options={PROPERTY_TYPES.map((t) => ({ value: t, label: PROPERTY_TYPE_LABELS[t] }))}
          onChange={(v) => set('propertyType', v)}
        />
        {/* Beside Property Type, because "what is it" and "what was it offered as" are read
            together when picking who to call next (D-087). */}
        <FilterMultiSelect
          label="Sale or rent" allLabel="Both" values={filters.listingKind}
          options={LISTING_KINDS.map((k) => ({ value: k, label: LISTING_KIND_LABELS[k] }))}
          onChange={(v) => set('listingKind', v)}
        />
        <FilterMultiSelect
          label="Channel" allLabel="All Channels" values={filters.channel}
          options={LEAD_CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABELS[c] }))}
          onChange={(v) => set('channel', v)}
        />
        <FilterMultiSelect
          label="Lead Source" allLabel="All Sources" values={filters.source}
          options={leadSourceMenu(leadSources, filters.source)}
          onChange={(v) => set('source', v)}
        />
        <FilterMultiSelect
          label="Lead type" allLabel="All Leads" values={filters.leadType}
          options={LEAD_TYPE_FILTERS.map((t) => ({ value: t, label: LEAD_TYPE_FILTER_LABELS[t] }))}
          onChange={(v) => set('leadType', v)}
        />
        <FilterMultiSelect
          label="Assignment Status" allLabel="All Statuses" values={filters.assignmentStatus}
          options={ASSIGNMENT_STATUSES.map((s) => ({ value: s, label: ASSIGNMENT_STATUS_LABELS[s] }))}
          onChange={(v) => set('assignmentStatus', v)}
        />
      </div>

      <div className="pp-filter-row pp-filter-row-2">
        <RangeFilter label="Asking Price" value={filters.askingPrice}
          onChange={(v) => set('askingPrice', v)} />
        <FilterSelect
          label="Beds" allLabel="Any" value={filters.bedsMin === null ? '' : String(filters.bedsMin)}
          options={BED_OPTIONS} onChange={(v) => set('bedsMin', v ? Number(v) : null)}
        />
        <FilterSelect
          label="Baths" allLabel="Any" value={filters.bathsMin === null ? '' : String(filters.bathsMin)}
          options={BATH_OPTIONS} onChange={(v) => set('bathsMin', v ? Number(v) : null)}
        />
        <RangeFilter label="Sqft" value={filters.sqft} onChange={(v) => set('sqft', v)} />
        <RangeFilter label="Year Built" value={filters.yearBuilt} onChange={(v) => set('yearBuilt', v)} />
        <div className="pp-more-filters">
          {/* Out here rather than in the More Filters drawer: "just my top prospects" is asked
              several times a day, and a filter behind a dialog is one the operator re-ticks by
              hand instead. It is a toggle, not a tri-state — see `PropertyFilters.favoritesOnly`. */}
          <button
            type="button"
            className={`pp-btn pp-fav-filter${filters.favoritesOnly ? ' has-filters on' : ''}`}
            aria-pressed={filters.favoritesOnly}
            title={filters.favoritesOnly ? 'Showing starred properties only' : 'Show starred properties only'}
            onClick={() => set('favoritesOnly', !filters.favoritesOnly)}
          >
            <span aria-hidden="true">{filters.favoritesOnly ? '★' : '☆'}</span>
            Favorites
          </button>
          <button
            type="button"
            className={`pp-btn${advancedCount > 0 ? ' has-filters' : ''}`}
            onClick={onOpenAdvanced}
            aria-haspopup="dialog"
          >
            <Icon name="filter" size={15} />
            More Filters
            {advancedCount > 0 && (
              <span className="pp-badge">
                {advancedCount}
                <span className="sr-only"> advanced filters active</span>
              </span>
            )}
          </button>
        </div>
      </div>

      {controls}
    </section>
  );
}

/**
 * The sources this workspace actually holds, with how many properties each (D-139). A saved view
 * whose source is no longer in the data keeps its option, so a ticked value can always be unticked.
 */
function leadSourceMenu(options: { value: string; label: string; count: number }[], current: string[]) {
  const menu = options.map((o) => ({ value: o.value, label: `${o.label} (${o.count})` }));
  for (const value of current) {
    const held = menu.find((o) => o.value.toLowerCase() === value.toLowerCase());
    // A saved view keeps the casing it was saved with; the ticked box has to be that value.
    if (held) held.value = value;
    else menu.push({ value, label: `${sourceLabel(value)} (0)` });
  }
  return menu;
}
