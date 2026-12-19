/**
 * Realtors — the agent relationship database.
 *
 * The screen is a split on purpose: the searchable list stays on the left while the selected
 * agent's profile fills the right. An operator working a call block moves through fifteen
 * agents in a sitting, and a list → detail → back round trip on every one of them is the
 * difference between working the list and abandoning it halfway.
 *
 * This component owns the data and the working state; every card below it receives a slice
 * plus a callback. Filters, sort, the selected agent and the list's scroll position live in
 * `realtorListState.ts` and survive opening a connected property and coming back — which is
 * the round trip the whole screen is built around.
 *
 * Previous/Next walk the *filtered* cohort, not the database. Filter to Palm Beach County,
 * investor-friendly listing agents and Next stays inside those twelve; the narrowing is
 * spelled out beside the count so "1 of 12" is never mistaken for "1 of 96".
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import './realtors.css';
import '../properties/properties.css';
import type { Realtor } from '../../domain/types';
import type { RealtorFilters, RealtorSort, RelatedPropertySummary } from '../../domain/realtor';
import {
  DEFAULT_REALTOR_MARKETS, countActiveRealtorFilters, deriveInvestorFriendlyScore,
  describeActiveRealtorFilters, emptyRealtorFilters, realtorDisplayName,
} from '../../domain/realtor';
import { runRealtorQuery } from '../../domain/realtorQuery';
import { useConfig, useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import { loadRealtorListData } from '../../services/realtorListService';
import { loadPropertyListRows } from '../../services/propertyListService';
import { activityForRealtor, saveRealtorNotes } from '../../services/realtorService';
import { exportRealtorsCsv } from '../../services/dataService';
import { DEMO_REALTOR_COUNT, seedDemoRealtors } from '../../seed/realtorsDemo';
import { ImportFromPropertiesModal } from './actions/ImportFromPropertiesModal';
import { PageHeader } from '../../components/PageHeader';
import { Icon } from '../../components/icons';
import { DownloadIcon, GridIcon, ListIcon } from '../properties/components/listIcons';
import { RealtorFiltersPanel } from './components/RealtorFilters';
import { RealtorSidebarList } from './components/RealtorSidebarList';
import { RealtorProfile } from './profile/RealtorProfile';
import { RealtorNavigation } from './profile/RealtorNavigation';
import { RealtorTableView } from './RealtorTableView';
import { RealtorFormDrawer } from './RealtorFormDrawer';
import { CallRealtorModal } from './actions/CallRealtorModal';
import { EmailRealtorModal, type EmailPrefill } from './actions/EmailRealtorModal';
import {
  AddRealtorNoteModal, LinkPropertyModal, ScheduleRealtorFollowUpModal,
} from './actions/QuickModals';
import {
  loadRealtorPrefs, loadRealtorSessionState, saveRealtorPrefs, saveRealtorSessionState,
  type RealtorViewMode,
} from './realtorListState';

type Dialog =
  | { kind: 'NONE' }
  | { kind: 'ADD' }
  | { kind: 'EDIT' }
  | { kind: 'CALL'; propertyId?: string }
  | { kind: 'EMAIL'; prefill?: EmailPrefill }
  | { kind: 'NOTE' }
  | { kind: 'FOLLOW_UP' }
  | { kind: 'LINK' }
  | { kind: 'IMPORT' };

export default function RealtorsPage() {
  const cfg = useConfig();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  // Working state, restored from the session so returning from a property lands where the
  // operator left rather than at the top of an unfiltered list.
  const [session] = useState(loadRealtorSessionState);
  const [filters, setFilters] = useState<RealtorFilters>(session.filters);
  const [sort, setSort] = useState<RealtorSort>(session.sort);
  const [selectedId, setSelectedId] = useState(session.selectedRealtorId);
  const [viewMode, setViewMode] = useState<RealtorViewMode>(() => loadRealtorPrefs().viewMode);
  const [dialog, setDialog] = useState<Dialog>({ kind: 'NONE' });
  const [listPanelOpen, setListPanelOpen] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [importNotice, setImportNotice] = useState('');
  const scrollY = useRef(session.scrollY);

  const operatorId = cfg?.currentOperatorId || 'op-owner';

  const { data, loading } = useQuery(
    () => loadRealtorListData(),
    [],
    ['realtors', 'realtorPropertyRelationships', 'realtorActivities', 'followUpTasks',
      'properties', 'recommendedOffers', 'analysisRuns'],
  );
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const relatedByRealtor = data?.relatedByRealtor;

  // `?add=1` lets the top bar and any other screen open the Add drawer by link.
  useEffect(() => {
    if (params.get('add') === '1') {
      setDialog({ kind: 'ADD' });
      const next = new URLSearchParams(params);
      next.delete('add');
      setParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // `?realtor=<id>` deep-links a specific agent — used by the property workspace's card.
  useEffect(() => {
    const id = params.get('realtor');
    if (!id) return;
    setSelectedId(id);
    const next = new URLSearchParams(params);
    next.delete('realtor');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // The list is unpaged: an agent list is hundreds of rows, not thousands, and paging a
  // scrollable sidebar would add a control that only ever gets in the way.
  const result = useMemo(
    () => runRealtorQuery(rows, { filters, sort, page: 1, pageSize: Math.max(1, rows.length) }),
    [rows, filters, sort],
  );

  // Selection always resolves to something real: the remembered agent when they still match,
  // otherwise the first row. An empty pane when the operator filters is not a state anyone
  // asked for.
  const effectiveId = useMemo(() => {
    if (selectedId && result.allIds.includes(selectedId)) return selectedId;
    return result.allIds[0] ?? '';
  }, [selectedId, result.allIds]);

  useEffect(() => {
    saveRealtorSessionState({
      filters, sort, selectedRealtorId: effectiveId, scrollY: scrollY.current,
      activeViewId: session.activeViewId,
    });
  }, [filters, sort, effectiveId, session.activeViewId]);

  const { data: realtor } = useQuery(
    async () => (effectiveId ? (await repos.realtors.get(effectiveId)) ?? null : null),
    [effectiveId],
    ['realtors'],
  );
  const { data: activity } = useQuery(
    async () => (effectiveId ? activityForRealtor(effectiveId) : []),
    [effectiveId],
    ['realtorActivities'],
  );
  // Only loaded when the Link dialog opens — the property list is the biggest read in the
  // app and this screen does not otherwise need it.
  const { data: allProperties } = useQuery(
    async () => (dialog.kind === 'LINK' ? loadPropertyListRows() : []),
    [dialog.kind],
    ['properties'],
  );

  const row = rows.find((r) => r.id === effectiveId);
  const related = relatedByRealtor?.get(effectiveId) ?? [];
  const position = effectiveId ? result.allIds.indexOf(effectiveId) : -1;
  const filterCount = countActiveRealtorFilters(filters);
  const filterSummary = useMemo(() => describeActiveRealtorFilters(filters), [filters]);

  // Markets offered in the filter: the workspace's configured ones, the shipped defaults, and
  // anything actually recorded on a realtor — so a market only one agent covers is still
  // selectable.
  const markets = useMemo(() => {
    const set = new Set<string>([...(cfg?.markets ?? []), ...DEFAULT_REALTOR_MARKETS]);
    for (const r of rows) for (const m of r.markets) if (m) set.add(m);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [cfg?.markets, rows]);

  const select = useCallback((id: string) => {
    setSelectedId(id);
    setListPanelOpen(false);
  }, []);

  const goRelative = (delta: number) => {
    const next = result.allIds[position + delta];
    if (next) select(next);
  };

  const openProperty = (propertyId: string) => navigate(`/properties/${propertyId}`);

  /**
   * The Related Properties action button. It opens an email about that specific property,
   * pre-filled — the next step is almost always "tell the agent something about this house",
   * and making the operator retype the address is how that step gets skipped.
   */
  const relatedAction = (item: RelatedPropertySummary) => {
    setDialog({
      kind: 'EMAIL',
      prefill: {
        propertyId: item.propertyId,
        subject: item.contacted
          ? `Update — ${item.address}`
          : `${item.address} — cash offer / quick close`,
        body: '',
      },
    });
  };

  const saveNotes = useCallback(async (notes: string) => {
    if (!effectiveId) return;
    await saveRealtorNotes(effectiveId, notes, operatorId);
  }, [effectiveId, operatorId]);

  const closeDialog = () => setDialog({ kind: 'NONE' });

  /**
   * Land on the record that was just saved.
   *
   * A newly added agent very often falls outside the filters that were active while the
   * operator was browsing — add a Broward buyer agent while filtered to Palm Beach listings
   * and the new record is real, selected, and invisible, so the whole action reads as having
   * silently failed. Creating clears the filters so the agent you just typed in is the one on
   * screen. Editing does not: the record is already in view, and yanking the filters away
   * would lose the operator's place mid-triage.
   */
  const afterMutation = (saved?: Realtor, opts: { wasCreate?: boolean } = {}) => {
    if (saved) {
      if (opts.wasCreate) setFilters(emptyRealtorFilters());
      setSelectedId(saved.id);
    }
    closeDialog();
  };

  const emailAddresses = realtor
    ? [
      { label: 'primary', email: realtor.email },
      { label: 'office', email: realtor.officeEmail },
      { label: 'secondary', email: realtor.secondaryEmail },
    ].filter((a) => !!a.email)
    : [];

  const reading = realtor
    ? deriveInvestorFriendlyScore(realtor.preferences, realtor.investorFriendlyScore)
    : null;

  return (
    <div className="realtors-page">
      <PageHeader
        title="Agents"
        subtitle="Manage listing agents, relationships, and deal activity."
        actions={
          <>
            <button
              type="button" className="pp-btn"
              // Export what is on screen. A filtered list that exports the whole database is
              // a quiet way to hand someone the wrong file.
              onClick={() => void exportRealtorsCsv(filterCount > 0 ? result.allIds : undefined)}
              title={filterCount > 0 ? `Export the ${result.total} matching realtors` : 'Export all realtors'}
            >
              <DownloadIcon size={15} />
              Export
            </button>
            <button
              type="button" className="pp-btn" onClick={() => setDialog({ kind: 'IMPORT' })}
              title="Create realtor records from the listing agents on your properties"
            >
              <Icon name="upload" size={15} />
              Import from Properties
            </button>
            <button type="button" className="pp-btn primary" onClick={() => setDialog({ kind: 'ADD' })}>
              <span aria-hidden="true">+</span>
              Add Realtor
            </button>
          </>
        }
      />

      {importNotice && (
        <div className="notice ok small" role="status" style={{ marginBottom: 12 }}>
          {importNotice}
          <button type="button" className="pp-link" style={{ marginLeft: 10 }}
            onClick={() => setImportNotice('')}>Dismiss</button>
        </div>
      )}

      <div className="rl-viewswitch-row">
        <div className="rl-viewswitch" role="group" aria-label="Result layout">
          <button
            type="button" aria-pressed={viewMode === 'list'}
            onClick={() => { setViewMode('list'); saveRealtorPrefs({ viewMode: 'list' }); }}
          >
            <ListIcon size={15} /> List
          </button>
          <button
            type="button" aria-pressed={viewMode === 'profile'}
            onClick={() => { setViewMode('profile'); saveRealtorPrefs({ viewMode: 'profile' }); }}
          >
            <GridIcon size={15} /> Profile
          </button>
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div className="rl-table-card"><p className="rl-loading">Loading realtors…</p></div>
      ) : rows.length === 0 ? (
        <div className="rl-table-card">
          <div className="rl-empty">
            <h3>No realtors yet</h3>
            <p>
              Agents are how on-market and off-market opportunities reach you. Add the first
              one and every call, email and property you discuss with them is tracked here.
            </p>
            <div className="pp-empty-actions">
              {/* Your own agents come first: this workspace's properties already carry their
                  listing agents, so the fastest route to a useful screen is importing what is
                  there rather than typing anyone in or loading fictional records. */}
              <button type="button" className="pp-btn primary" onClick={() => setDialog({ kind: 'IMPORT' })}>
                Import from my properties
              </button>
              <button type="button" className="pp-btn" onClick={() => setDialog({ kind: 'ADD' })}>
                + Add Realtor
              </button>
              {/* The same seeder as Settings → Testing utilities, offered where an operator
                  meeting this screen for the first time actually is. An empty database is the
                  worst possible introduction to a relationship module — you cannot tell a
                  feature that has no data from one that does not work. */}
              <button
                type="button" className="pp-btn" disabled={seeding}
                onClick={async () => {
                  setSeeding(true);
                  try { await seedDemoRealtors(operatorId); } finally { setSeeding(false); }
                }}
              >
                {seeding ? 'Adding…' : `Load ${DEMO_REALTOR_COUNT} demo realtors`}
              </button>
            </div>
            <p className="small muted" style={{ marginTop: 12 }}>
              Demo agents are fictional — 555 phone numbers and <code>.invalid</code> domains,
              so none of them can reach a real person. Delete them like any other record.
            </p>
          </div>
        </div>
      ) : viewMode === 'list' ? (
        <>
          <div className="rl-panel" style={{ position: 'static', maxHeight: 'none', marginBottom: 14 }}>
            <RealtorFiltersPanel
              filters={filters} onChange={setFilters} markets={markets}
              canClear={filterCount > 0} onClear={() => setFilters(emptyRealtorFilters())}
            />
          </div>
          <RealtorTableView
            rows={result.rows} selectedId={effectiveId}
            onSelect={(id) => { select(id); setViewMode('profile'); saveRealtorPrefs({ viewMode: 'profile' }); }}
          />
        </>
      ) : (
        <div className={`rl-split${listPanelOpen ? '' : ' collapsed'}`}>
          {/* Narrow screens hide the list behind this toggle so the profile gets the full
              width instead of two unreadable columns. */}
          <div className="rl-mobile-bar">
            <button type="button" className="pp-btn small" onClick={() => setListPanelOpen((o) => !o)}>
              <Icon name="filter" size={14} />
              {listPanelOpen ? 'Hide realtor list' : `Realtors (${result.total})`}
            </button>
            {row && <strong className="small">{row.displayName}</strong>}
          </div>

          <aside className="rl-panel" aria-label="Realtor list">
            <RealtorFiltersPanel
              filters={filters} onChange={setFilters} markets={markets}
              canClear={filterCount > 0} onClear={() => setFilters(emptyRealtorFilters())}
            />
            <RealtorSidebarList
              rows={result.rows}
              total={result.total}
              selectedId={effectiveId}
              sort={sort}
              onSortChange={setSort}
              onSelect={select}
              onScroll={(y) => { scrollY.current = y; }}
              initialScrollY={session.scrollY}
              hasFilters={filterCount > 0}
            />
          </aside>

          <div>
            {realtor && row && reading ? (
              <>
                <RealtorProfile
                  realtor={realtor}
                  row={row}
                  reading={reading}
                  related={related}
                  activity={activity ?? []}
                  operators={cfg?.operators ?? []}
                  actions={{
                    onCall: () => setDialog({ kind: 'CALL' }),
                    onEmail: () => setDialog({ kind: 'EMAIL' }),
                    onAddNote: () => setDialog({ kind: 'NOTE' }),
                    onEdit: () => setDialog({ kind: 'EDIT' }),
                  }}
                  onOpenProperty={openProperty}
                  onRelatedAction={relatedAction}
                  onLinkProperty={() => setDialog({ kind: 'LINK' })}
                  onSaveNotes={saveNotes}
                />
                <div style={{ marginTop: 14 }}>
                  <RealtorNavigation
                    position={position + 1}
                    total={result.total}
                    filterSummary={filterSummary}
                    canPrevious={position > 0}
                    canNext={position >= 0 && position < result.allIds.length - 1}
                    onPrevious={() => goRelative(-1)}
                    onNext={() => goRelative(1)}
                  />
                </div>
                <div className="row" style={{ marginTop: 10 }}>
                  <button type="button" className="pp-btn small"
                    onClick={() => setDialog({ kind: 'FOLLOW_UP' })}>
                    <Icon name="calendar" size={14} />
                    Schedule follow-up
                  </button>
                  {row.nextFollowUpAt && (
                    <span className={`small ${row.followUpOverdue ? 'pp-overdue' : 'muted'}`}>
                      {row.followUpOverdue ? 'Overdue: ' : 'Next: '}
                      {new Date(row.nextFollowUpAt).toLocaleString()}
                      {row.followUpReason ? ` — ${row.followUpReason}` : ''}
                    </span>
                  )}
                </div>
              </>
            ) : (
              <div className="rl-card">
                <div className="rl-empty">
                  <h3>No realtor matches these filters</h3>
                  <p>Clear a filter to bring the list back.</p>
                  <button type="button" className="pp-btn"
                    onClick={() => setFilters(emptyRealtorFilters())}>Clear Filters</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------- dialogs ---------- */}
      {dialog.kind === 'ADD' && (
        <RealtorFormDrawer
          operatorId={operatorId} knownMarkets={markets}
          onClose={closeDialog}
          onSaved={(saved) => afterMutation(saved, { wasCreate: true })}
        />
      )}
      {dialog.kind === 'EDIT' && realtor && (
        <RealtorFormDrawer
          realtor={realtor} operatorId={operatorId} knownMarkets={markets}
          onClose={closeDialog} onSaved={afterMutation}
        />
      )}
      {dialog.kind === 'CALL' && realtor && (
        <CallRealtorModal
          realtorId={realtor.id}
          realtorName={realtorDisplayName(realtor)}
          phone={realtor.mobilePhone || realtor.phone || realtor.officePhone}
          related={related}
          operators={cfg?.operators ?? []}
          operatorId={operatorId}
          initialPropertyId={dialog.propertyId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'EMAIL' && realtor && (
        <EmailRealtorModal
          realtorId={realtor.id}
          realtorName={realtorDisplayName(realtor)}
          addresses={emailAddresses}
          related={related}
          operatorId={operatorId}
          prefill={dialog.prefill}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'NOTE' && realtor && (
        <AddRealtorNoteModal
          realtorId={realtor.id}
          realtorName={realtorDisplayName(realtor)}
          related={related}
          operatorId={operatorId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'FOLLOW_UP' && realtor && (
        <ScheduleRealtorFollowUpModal
          realtorId={realtor.id}
          realtorName={realtorDisplayName(realtor)}
          related={related}
          operators={cfg?.operators ?? []}
          operatorId={operatorId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'IMPORT' && (
        <ImportFromPropertiesModal
          operatorId={operatorId}
          onClose={closeDialog}
          onDone={(report) => {
            // Land on the imported cohort: clear the filters and select the first new agent,
            // so a bulk import ends somewhere legible instead of on whatever was selected.
            setFilters(emptyRealtorFilters());
            setImportNotice(
              `Imported ${report.created} realtor${report.created === 1 ? '' : 's'} and `
              + `${report.linked} property link${report.linked === 1 ? '' : 's'}`
              + `${report.merged > 0 ? `, updated ${report.merged} already on file` : ''}`
              + `${report.contactsLinked > 0 ? `, joined to ${report.contactsLinked} property contact${report.contactsLinked === 1 ? '' : 's'}` : ''}.`,
            );
            closeDialog();
          }}
        />
      )}
      {dialog.kind === 'LINK' && realtor && (
        <LinkPropertyModal
          realtorId={realtor.id}
          realtorName={realtorDisplayName(realtor)}
          properties={allProperties ?? []}
          alreadyLinked={new Set(related.map((r) => r.propertyId))}
          operatorId={operatorId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
    </div>
  );
}
