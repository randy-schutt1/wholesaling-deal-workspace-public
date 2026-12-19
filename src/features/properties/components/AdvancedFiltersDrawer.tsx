/**
 * Advanced filters — a right-side drawer, not a modal.
 *
 * There are six groups and roughly forty controls; a centred dialog would either crop them
 * or become a second page. A drawer keeps the result count and the table visible behind it,
 * which is the point: the operator is narrowing a list and wants to see it narrow.
 *
 * Edits are staged locally and applied on "Apply filters", so half-typed ranges never
 * thrash the grid. Cancel discards; Clear resets only the advanced half, leaving the
 * primary filters (which are visible on the page behind) alone.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AdvancedPropertyFilters, ForeclosureTimelineFilter, InvestorKeyword, NumericRange, Presence,
} from '../../../domain/propertyList';
import {
  countAdvancedFilters, emptyAdvancedFilters, FORECLOSURE_TIMELINE_FILTER_LABELS, INVESTOR_KEYWORDS,
  LEAD_TEMPERATURES,
  LEAD_TEMPERATURE_LABELS, SELLER_MOTIVATIONS,
} from '../../../domain/propertyList';
import type { DistressSignalKind, EvidenceStatus, OccupancyStatus, Priority } from '../../../domain/types';
import { DISTRESS_KINDS, DISTRESS_LABELS } from '../../../domain/distress';
import {
  FilterSelect, NumberFilter, PresenceSelect, RangeFilter, TextFilter,
} from './filterControls';

const FORECLOSURE_TIMELINE_OPTIONS = (Object.entries(FORECLOSURE_TIMELINE_FILTER_LABELS) as [ForeclosureTimelineFilter, string][])
  .map(([value, label]) => ({ value, label }));

const OCCUPANCY_OPTIONS: { value: OccupancyStatus; label: string }[] = [
  { value: 'OWNER_OCCUPIED', label: 'Owner occupied' },
  { value: 'TENANT_OCCUPIED', label: 'Tenant occupied' },
  { value: 'VACANT', label: 'Vacant' },
  { value: 'UNKNOWN', label: 'Unknown' },
];

const EVIDENCE_OPTIONS: { value: EvidenceStatus; label: string }[] = [
  { value: 'VERIFIED', label: 'Verified' },
  { value: 'REPORTED', label: 'Reported' },
  { value: 'ESTIMATED', label: 'Estimated' },
  { value: 'UNKNOWN', label: 'Unknown' },
];

const PRIORITY_OPTIONS: { value: Priority; label: string }[] = [
  { value: 'URGENT', label: 'Urgent' }, { value: 'HIGH', label: 'High' },
  { value: 'NORMAL', label: 'Normal' }, { value: 'LOW', label: 'Low' },
];

/** Counts only the fields belonging to one group, for the per-group badge. */
function countGroup(a: AdvancedPropertyFilters, keys: (keyof AdvancedPropertyFilters)[]): number {
  const base = emptyAdvancedFilters();
  let n = 0;
  for (const key of keys) {
    const value = a[key];
    const initial = base[key];
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) { if (value.length > 0) n++; continue; }
    if (typeof value === 'object') {
      const r = value as NumericRange;
      if (r.min !== null || r.max !== null) n++;
      continue;
    }
    if (value !== initial) n++;
  }
  return n;
}

function Group({ title, count, children, defaultOpen }: {
  title: string; count: number; children: React.ReactNode; defaultOpen?: boolean;
}) {
  return (
    <details className="pp-group" open={defaultOpen || count > 0}>
      <summary>
        {title}
        {count > 0 && (
          <span className="pp-group-count">{count}<span className="sr-only"> filters active</span></span>
        )}
      </summary>
      <div className="pp-group-body">{children}</div>
    </details>
  );
}

export function AdvancedFiltersDrawer({
  value, onApply, onClose, markets, counties, states, sourceFiles,
}: {
  value: AdvancedPropertyFilters;
  onApply: (next: AdvancedPropertyFilters) => void;
  onClose: () => void;
  markets: string[];
  counties: string[];
  states: string[];
  /** Every list present in the workspace, so "which spreadsheet" is a pick, not a guess. */
  sourceFiles: string[];
}) {
  const [draft, setDraft] = useState<AdvancedPropertyFilters>(value);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setDraft(value); }, [value]);

  // Mount-only, like Modal: depending on an inline `onClose` re-ran this on every keystroke
  // and pulled focus out of whatever field was being typed in.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', onKey);
    panelRef.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const set = <K extends keyof AdvancedPropertyFilters>(key: K, v: AdvancedPropertyFilters[K]) =>
    setDraft((d) => ({ ...d, [key]: v }));

  const total = useMemo(() => countAdvancedFilters(draft), [draft]);

  const toggleKeyword = (k: InvestorKeyword) => setDraft((d) => ({
    ...d,
    investorKeywords: d.investorKeywords.includes(k)
      ? d.investorKeywords.filter((x) => x !== k)
      : [...d.investorKeywords, k],
  }));

  const toggleDistressKind = (k: DistressSignalKind) => setDraft((d) => ({
    ...d,
    distressKinds: d.distressKinds.includes(k)
      ? d.distressKinds.filter((x) => x !== k)
      : [...d.distressKinds, k],
  }));

  const range = (key: keyof AdvancedPropertyFilters) => draft[key] as NumericRange;
  const setRange = (key: keyof AdvancedPropertyFilters) => (v: NumericRange) =>
    setDraft((d) => ({ ...d, [key]: v }));
  const presence = (key: keyof AdvancedPropertyFilters) => draft[key] as Presence;
  const setPresence = (key: keyof AdvancedPropertyFilters) => (v: Presence) =>
    setDraft((d) => ({ ...d, [key]: v }));

  return (
    <div className="pp-drawer-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="pp-drawer" role="dialog" aria-modal="true" aria-label="Advanced filters" ref={panelRef}>
        <header className="pp-drawer-head">
          <div>
            <h2>More Filters</h2>
            <p>Narrow the database by deal economics, listing signals, seller state, or analysis gaps.</p>
          </div>
          <button type="button" className="pp-btn small subtle" onClick={onClose} aria-label="Close advanced filters">✕</button>
        </header>

        <div className="pp-drawer-body">
          <Group title="Deal / Financial" defaultOpen count={countGroup(draft, [
            'arv', 'estimatedOffer', 'assignmentFee', 'askingToArvPct', 'estimatedEquity',
            'repairEstimate', 'repairPerSqft', 'dealScore',
          ])}>
            <RangeFilter label="ARV ($)" value={range('arv')} onChange={setRange('arv')} />
            <RangeFilter label="Estimated Offer ($)" value={range('estimatedOffer')} onChange={setRange('estimatedOffer')} />
            <RangeFilter label="Assignment Fee ($)" value={range('assignmentFee')} onChange={setRange('assignmentFee')} />
            <RangeFilter label="Asking / ARV (%)" value={range('askingToArvPct')} onChange={setRange('askingToArvPct')} />
            <RangeFilter label="Estimated Equity ($)" value={range('estimatedEquity')} onChange={setRange('estimatedEquity')} />
            <RangeFilter label="Repair Estimate ($)" value={range('repairEstimate')} onChange={setRange('repairEstimate')} />
            <RangeFilter label="Repair $/sqft" value={range('repairPerSqft')} onChange={setRange('repairPerSqft')} />
            <RangeFilter label="Deal Score (0–100)" value={range('dealScore')} onChange={setRange('dealScore')} />
          </Group>

          <Group title="Listing" count={countGroup(draft, [
            'daysOnMarket', 'hasPriceDrop', 'priceDropPercent', 'listedWithinDays',
            'listingStatus', 'onMarket', 'hasListingAgent', 'investorKeywords',
          ])}>
            <RangeFilter label="Days on Market" value={range('daysOnMarket')} onChange={setRange('daysOnMarket')} />
            <PresenceSelect label="Price Drop" value={presence('hasPriceDrop')} onChange={setPresence('hasPriceDrop')}
              yesLabel="Has dropped" noLabel="No drop" />
            <RangeFilter label="Price Drop (%)" value={range('priceDropPercent')} onChange={setRange('priceDropPercent')} />
            <NumberFilter label="Listed within last (days)" value={draft.listedWithinDays}
              placeholder="e.g. 30" onChange={(v) => set('listedWithinDays', v)} />
            <TextFilter label="Listing status" value={draft.listingStatus} placeholder="e.g. Active"
              onChange={(v) => set('listingStatus', v)} />
            <PresenceSelect label="Market status" value={presence('onMarket')} onChange={setPresence('onMarket')}
              yesLabel="On-market" noLabel="Off-market" />
            <PresenceSelect label="Listing agent" value={presence('hasListingAgent')} onChange={setPresence('hasListingAgent')}
              yesLabel="Agent on file" noLabel="No agent" />
            <div className="pp-field pp-span-2">
              <span className="pp-field-label" id="investor-keyword-label">Investor keywords detected</span>
              <div className="pp-keyword-grid" role="group" aria-labelledby="investor-keyword-label">
                {INVESTOR_KEYWORDS.map((k) => (
                  <label key={k} className={`pp-keyword${draft.investorKeywords.includes(k) ? ' on' : ''}`}>
                    <input type="checkbox" checked={draft.investorKeywords.includes(k)}
                      onChange={() => toggleKeyword(k)} />
                    {k}
                  </label>
                ))}
              </div>
            </div>
          </Group>

          <Group title="Property" count={countGroup(draft, [
            'occupancy', 'lotSize', 'hasPool', 'hasGarage', 'hasHoa',
          ])}>
            <FilterSelect label="Occupancy" allLabel="Any" value={draft.occupancy}
              options={OCCUPANCY_OPTIONS} onChange={(v) => set('occupancy', v as OccupancyStatus | '')} />
            <RangeFilter label="Lot size (sqft)" value={range('lotSize')} onChange={setRange('lotSize')} />
            <PresenceSelect label="Pool" value={presence('hasPool')} onChange={setPresence('hasPool')} />
            <PresenceSelect label="Garage" value={presence('hasGarage')} onChange={setPresence('hasGarage')} />
            <PresenceSelect label="HOA" value={presence('hasHoa')} onChange={setPresence('hasHoa')} />
          </Group>

          <Group title="Seller / Lead" count={countGroup(draft, [
            'motivation', 'leadTemperature', 'hasReachableContact',
            'doNotContact', 'contacted', 'sellerResponded', 'followUpDue',
            'hasNextAction', 'ownerOccupied', 'absenteeOwner', 'vacant', 'priority', 'includeArchived',
          ])}>
            <FilterSelect label="Seller motivation" allLabel="Any" value={draft.motivation}
              options={SELLER_MOTIVATIONS.filter((m) => m !== 'UNKNOWN')
                .map((m) => ({ value: m, label: m.charAt(0) + m.slice(1).toLowerCase() }))}
              onChange={(v) => set('motivation', v as AdvancedPropertyFilters['motivation'])} />
            <FilterSelect label="Lead temperature" allLabel="Any" value={draft.leadTemperature}
              options={LEAD_TEMPERATURES.map((t) => ({ value: t, label: LEAD_TEMPERATURE_LABELS[t] }))}
              onChange={(v) => set('leadTemperature', v as AdvancedPropertyFilters['leadTemperature'])} />
            <PresenceSelect label="Reachable" value={presence('hasReachableContact')}
              onChange={setPresence('hasReachableContact')}
              yesLabel="Has phone or email" noLabel="Nobody to call" />
            <PresenceSelect label="Do not contact" value={presence('doNotContact')}
              onChange={setPresence('doNotContact')}
              yesLabel="Suppressed" noLabel="Contactable" />
            <PresenceSelect label="Contacted" value={presence('contacted')} onChange={setPresence('contacted')}
              yesLabel="Contacted" noLabel="Not contacted" />
            <PresenceSelect label="Seller response" value={presence('sellerResponded')} onChange={setPresence('sellerResponded')}
              yesLabel="Responded" noLabel="No response" />
            <PresenceSelect label="Follow-up due" value={presence('followUpDue')} onChange={setPresence('followUpDue')}
              yesLabel="Overdue" noLabel="Not overdue" />
            <PresenceSelect label="Next action" value={presence('hasNextAction')} onChange={setPresence('hasNextAction')}
              yesLabel="Has next action" noLabel="No next action" />
            <PresenceSelect label="Owner occupied" value={presence('ownerOccupied')} onChange={setPresence('ownerOccupied')} />
            <PresenceSelect label="Absentee owner" value={presence('absenteeOwner')} onChange={setPresence('absenteeOwner')} />
            <PresenceSelect label="Vacant" value={presence('vacant')} onChange={setPresence('vacant')} />
            <FilterSelect label="Priority" allLabel="Any" value={draft.priority}
              options={PRIORITY_OPTIONS} onChange={(v) => set('priority', v as Priority | '')} />
            {/* The way back from an archive (D-089). Without this the flag is a one-way door:
                the loader drops archived rows and nothing else can ask for them. */}
            <FilterSelect
              label="Archived" allLabel="Hidden"
              value={draft.includeArchived ? 'INCLUDE' : ''}
              options={[{ value: 'INCLUDE', label: 'Shown alongside active' }]}
              onChange={(v) => set('includeArchived', v === 'INCLUDE')}
            />
          </Group>

          {/* The Distress Stack, as its own group rather than three controls lost among
              fourteen. This is what the operator sorts a cold list by before anyone has
              picked up a phone, so it gets a heading and opens on its own when set. */}
          <Group title="Distress Stack" count={countGroup(draft, [
            'hasDistressSignal', 'distressKinds', 'distressCountMin', 'foreclosureTimeline',
          ])}>
            <PresenceSelect label="Reason to sell" value={presence('hasDistressSignal')}
              onChange={setPresence('hasDistressSignal')}
              yesLabel="Has a signal" noLabel="No signal recorded" />
            {/* Distinct reasons, matching the number the row shows. 2+ is the question worth
                asking: one list saying something is a lead, two agreeing is a call. */}
            <NumberFilter label="Stack size (distinct signals)" value={draft.distressCountMin}
              placeholder="e.g. 2" onChange={(v) => set('distressCountMin', v)} />
            {/* The foreclosure clock (D-128). Bands match the colour on the Auction column. */}
            <FilterSelect label="Foreclosure timeline" allLabel="Any" value={draft.foreclosureTimeline}
              options={FORECLOSURE_TIMELINE_OPTIONS}
              onChange={(v) => set('foreclosureTimeline', v as ForeclosureTimelineFilter)} />
            <div className="pp-field pp-span-2">
              <span className="pp-field-label" id="distress-kind-label">
                Signal types — any of the selected, not all
              </span>
              <div className="pp-keyword-grid" role="group" aria-labelledby="distress-kind-label">
                {DISTRESS_KINDS.map((k) => (
                  <label key={k} className={`pp-keyword${draft.distressKinds.includes(k) ? ' on' : ''}`}>
                    <input type="checkbox" checked={draft.distressKinds.includes(k)}
                      onChange={() => toggleDistressKind(k)} />
                    {DISTRESS_LABELS[k]}
                  </label>
                ))}
              </div>
            </div>
          </Group>

          {/* Which list a lead came from, and whether more than one found it. */}
          <Group title="Lead provenance" count={countGroup(draft, [
            'multipleLeadSources', 'sourceFile', 'importBatchId',
          ])}>
            <PresenceSelect label="On multiple lists" value={presence('multipleLeadSources')}
              onChange={setPresence('multipleLeadSources')}
              yesLabel="Found by 2+ lists" noLabel="One list only" />
            {/* Matches ANY list the property has appeared in, not only the one that created
                it — a lead found twice must be findable under either file. */}
            <FilterSelect label="Source list / file" allLabel="Any" value={draft.sourceFile}
              options={sourceFiles.map((f) => ({ value: f, label: f }))}
              onChange={(v) => set('sourceFile', v)} />
          </Group>

          <Group title="Analysis" count={countGroup(draft, [
            'hasComps', 'hasRepairEstimate', 'hasArv', 'offerCalculated', 'evidenceConfidence',
          ])}>
            <PresenceSelect label="Comps" value={presence('hasComps')} onChange={setPresence('hasComps')}
              yesLabel="Has comps" noLabel="Missing comps" />
            <PresenceSelect label="Repair estimate" value={presence('hasRepairEstimate')} onChange={setPresence('hasRepairEstimate')}
              yesLabel="Has estimate" noLabel="Missing estimate" />
            <PresenceSelect label="ARV" value={presence('hasArv')} onChange={setPresence('hasArv')}
              yesLabel="Has ARV" noLabel="Missing ARV" />
            <PresenceSelect label="Offer" value={presence('offerCalculated')} onChange={setPresence('offerCalculated')}
              yesLabel="Offer calculated" noLabel="Not calculated" />
            <FilterSelect label="Evidence confidence" allLabel="Any" value={draft.evidenceConfidence}
              options={EVIDENCE_OPTIONS} onChange={(v) => set('evidenceConfidence', v as EvidenceStatus | '')} />
          </Group>

          <Group title="Geographic" count={countGroup(draft, ['state', 'county', 'city', 'zip', 'market'])}>
            <FilterSelect label="State" allLabel="Any" value={draft.state}
              options={states.map((s) => ({ value: s, label: s }))} onChange={(v) => set('state', v)} />
            <FilterSelect label="County" allLabel="Any" value={draft.county}
              options={counties.map((c) => ({ value: c, label: c }))} onChange={(v) => set('county', v)} />
            <TextFilter label="City" value={draft.city} placeholder="e.g. Lake Worth"
              onChange={(v) => set('city', v)} />
            <TextFilter label="ZIP code" value={draft.zip} placeholder="e.g. 33461"
              onChange={(v) => set('zip', v)} />
            <FilterSelect label="Custom market" allLabel="Any" value={draft.market}
              options={markets.map((m) => ({ value: m, label: m }))} onChange={(v) => set('market', v)} />
          </Group>
        </div>

        <footer className="pp-drawer-foot">
          <button type="button" className="pp-btn subtle" onClick={() => setDraft(emptyAdvancedFilters())}>
            Clear advanced
          </button>
          <button type="button" className="pp-btn subtle" onClick={onClose}>Cancel</button>
          <button type="button" className="pp-btn primary" onClick={() => { onApply(draft); onClose(); }}>
            Apply filters{total > 0 ? ` (${total})` : ''}
          </button>
        </footer>
      </aside>
    </div>
  );
}
