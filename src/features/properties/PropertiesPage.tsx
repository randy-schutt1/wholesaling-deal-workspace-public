/**
 * Properties — the master property database.
 *
 * This screen answers one question: *what deserves my attention?* Everything on it is in
 * service of that — filter the weak opportunities out, sort by the criterion that matters
 * today, and open the one property worth an hour into its Deal Workspace.
 *
 * Composition, deliberately:
 *   - `domain/propertyList.ts`  — the vocabulary (filters, sort, columns, row shape)
 *   - `domain/propertyQuery.ts` — filter → sort → page, as pure functions
 *   - `services/propertyListService.ts` — the only module that reads storage
 *   - `components/*`            — presentation, each piece reusable on its own
 *
 * This file holds the state machine and nothing else: what is filtered, what is selected,
 * what page we are on, and how that survives a trip into a property and back.
 */

import { DeadReasonField } from '../../components/DeadReasonField';
import { resolveDeadReason } from '../../domain/deadReason';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import './properties.css';

import { useConfig, useQuery } from '../../app/hooks';
import type {
  AdvancedPropertyFilters, LeadChannel, PageSize, PropertyColumnKey, PropertyFilters,
  PropertyListRow, PropertySort, PropertySource, SavedPropertyView,
} from '../../domain/propertyList';
import {
  LEAD_CHANNELS, PROPERTY_SOURCES, PROPERTY_TYPES,
  countActiveFilters, countAdvancedFilters, describeActiveFilters, emptyFilters,
  orderedVisibleColumns,
} from '../../domain/propertyList';
import { builtInViews, normalizeFilters, runPropertyQuery } from '../../domain/propertyQuery';
import { ALL_STAGES } from '../../domain/stages';
import type { ListingKind, Property, PropertyType, Stage } from '../../domain/types';
import { LISTING_KIND_LABELS } from '../../domain/propertyList';
import { distinctValues, loadPropertyListRows } from '../../services/propertyListService';
import { changeStage, setListingKind, setPropertiesFavorite, setPropertyArchived } from '../../services/propertyService';
import { exportPropertiesCsv } from '../../services/dataService';
import { createBackup, serializeBackup } from '../../storage/backup/backup';
import { repos } from '../../storage/repositories/repos';
import { newProperty } from '../../domain/factories';
import { downloadTextFile, nowIso } from '../../utils/util';
import { ConfirmDialog, Field, Modal } from '../../components/ui';

import { PropertiesHeader } from './components/PropertiesHeader';
import { PropertyFiltersPanel } from './components/PropertyFilters';
import { AdvancedFiltersDrawer } from './components/AdvancedFiltersDrawer';
import { SavedViewsControl } from './components/SavedViewsControl';
import { DeletePropertyDialog } from './components/DeletePropertyDialog';
import { PropertySortControls } from './components/PropertySortControls';
import { PropertyResultsHeader } from './components/PropertyResultsHeader';
import { PropertyTable } from './components/PropertyTable';
import { PropertyCardGrid } from './components/PropertyCardGrid';
import { BulkActionsToolbar } from './components/BulkActionsToolbar';
import { LeadSourceDialog } from '../../components/LeadSourceActions';
import { addToCalls, moveToBacklog, removeFromCalls } from '../../services/callWorkspaceService';
import { dayKey, shiftDay } from '../../domain/progress';
import { keepLeads } from '../../services/leadVerdictService';
import { describePick } from '../calls/CallsPicks';
import { ListCleanupBanner } from './components/ListCleanupBanner';
import { PaginationControls } from './components/PaginationControls';
import { EmptyState, NoResultsState } from './components/EmptyStates';
import type { RowAction } from './components/RowActionsMenu';
import PropertyForm from './PropertyForm';
import ScheduleFollowUpModal from '../follow-up/ScheduleFollowUpModal';
import {
  createSavedView, deleteSavedView, listSavedViews, loadPrefs, loadSessionState, savePrefs,
  saveSessionState, type PropertyListPrefs, type PropertyListSessionState,
} from './propertyListState';
import { saveWalkContext } from './listContext';

/**
 * True while the viewport is too narrow for the desktop table. Subscribed rather than
 * measured once, so rotating a tablet or dragging a window across the breakpoint switches
 * layout immediately instead of on the next navigation.
 */
function useNarrowViewport(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 640px)').matches === true,
  );
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 640px)');
    if (!mq) return;
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    // Also on resize: the media-query event is the precise signal, but it is not delivered
    // in every embedded/emulated context, and a layout stuck in the wrong mode is worse
    // than one extra comparison per resize frame.
    window.addEventListener('resize', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
      window.removeEventListener('resize', onChange);
    };
  }, []);
  return narrow;
}

export default function PropertiesPage() {
  const cfg = useConfig();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const operatorId = cfg?.currentOperatorId ?? 'op-owner';

  // ---- working state -------------------------------------------------------
  // Restored from sessionStorage so opening a property and coming back lands on the same
  // filtered, sorted page — the single most common navigation on this screen.
  const [state, setState] = useState<PropertyListSessionState>(() => loadSessionState());
  const [prefs, setPrefs] = useState<PropertyListPrefs>(() => loadPrefs());
  const { filters, sort, page } = state;

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(params.get('add') === '1');
  const [editing, setEditing] = useState<Property | undefined>();
  const [followUpFor, setFollowUpFor] = useState<string>('');
  const [deleting, setDeleting] = useState<{ id: string; address: string } | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [notice, setNotice] = useState('');
  /** The leads open in the Mark as PPL / Add source dialog (D-150). */
  const [classifyIds, setClassifyIds] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const patch = useCallback((next: Partial<PropertyListSessionState>) => {
    setState((prev) => {
      const merged = { ...prev, ...next };
      saveSessionState(merged);
      return merged;
    });
  }, []);

  const updatePrefs = useCallback((next: Partial<PropertyListPrefs>) => {
    setPrefs((prev) => {
      const merged = { ...prev, ...next };
      savePrefs(merged);
      return merged;
    });
  }, []);

  // ---- deep links ----------------------------------------------------------
  // The dashboard links here with a pre-set filter (`?stage=CLOSED`, `?next=MISSING`) and
  // the top bar with a search term. Only values this page can actually show and clear are
  // honoured, so a stale or hand-edited URL can never leave the list filtered by something
  // invisible.
  const qParam = params.get('q') ?? '';
  const stageParam = ALL_STAGES.includes(params.get('stage') as Stage) ? (params.get('stage') as Stage) : '';
  const nextParam = ['MISSING', 'OVERDUE', 'HAS'].includes(params.get('next') ?? '')
    ? (params.get('next') as 'MISSING' | 'OVERDUE' | 'HAS') : '';
  const addParam = params.get('add') === '1';
  // Analytics hands over the exact set behind a row it is describing (D-116). Each of these
  // is a filter this page can show AND clear, so a link from a comparison table lands on the
  // same records the table counted, with the filter visible in the bar.
  const channelParam = LEAD_CHANNELS.includes(params.get('channel') as LeadChannel)
    ? (params.get('channel') as LeadChannel) : '';
  const sourceParam = PROPERTY_SOURCES.includes(params.get('source') as PropertySource)
    ? (params.get('source') as PropertySource) : '';
  const typeParam = PROPERTY_TYPES.includes(params.get('type') as PropertyType)
    ? (params.get('type') as PropertyType) : '';
  const geoParams = {
    market: params.get('market') ?? '', state: params.get('state') ?? '',
    county: params.get('county') ?? '', city: params.get('city') ?? '', zip: params.get('zip') ?? '',
  };
  const geoKey = Object.values(geoParams).join('|');
  // A metric that names a set of leads should be able to hand over that exact set. Before this
  // the Ready-to-Call tile linked to a stage filter, which is not the same question it counted.
  const viewParam = params.get('view') ?? '';

  // `?add=1` is a one-shot instruction to open the form, not durable page state, so it is
  // consumed the moment it is honoured. Leaving it in the URL meant every reload — and every
  // shared link — reopened the dialog over whatever the operator came back to do.
  useEffect(() => {
    if (!addParam) return;
    setAddOpen(true);
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('add');
      return next;
    }, { replace: true });
  }, [addParam, setParams]);

  // Applied once and then dropped from the URL: the view seeds the page, and anything the
  // operator changes afterwards is theirs, not something a reload undoes.
  useEffect(() => {
    if (!viewParam) return;
    const view = builtInViews().find((v) => v.id === viewParam);
    if (view) {
      setState((prev) => {
        const merged = {
          ...prev, filters: normalizeFilters(view.filters), sort: view.sort, page: 1,
          activeViewId: view.id,
        };
        saveSessionState(merged);
        return merged;
      });
    }
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('view');
      return next;
    }, { replace: true });
  }, [viewParam, setParams]);

  useEffect(() => {
    const hasGeo = Object.values(geoParams).some(Boolean);
    if (!qParam && !stageParam && !nextParam && !channelParam && !sourceParam && !typeParam && !hasGeo) return;
    setState((prev) => {
      // A deep link from Analytics states the whole question, so it replaces whatever was in
      // the bar rather than intersecting with it: landing on "Off-Market" still narrowed by
      // last week's ZIP filter would show a different count from the row that was clicked.
      const base = (channelParam || sourceParam || typeParam || hasGeo)
        ? emptyFilters() : prev.filters;
      const nextFilters: PropertyFilters = { ...base, advanced: { ...base.advanced } };
      if (qParam) nextFilters.search = qParam;
      if (stageParam) nextFilters.pipelineStage = [stageParam];
      if (channelParam) nextFilters.channel = [channelParam];
      if (sourceParam) nextFilters.source = [sourceParam];
      if (typeParam) nextFilters.propertyType = [typeParam];
      for (const [key, value] of Object.entries(geoParams)) {
        if (value) nextFilters.advanced[key as 'market' | 'state' | 'county' | 'city' | 'zip'] = value;
      }
      if (nextParam === 'MISSING') nextFilters.advanced.hasNextAction = 'NO';
      if (nextParam === 'HAS') nextFilters.advanced.hasNextAction = 'YES';
      if (nextParam === 'OVERDUE') nextFilters.advanced.followUpDue = 'YES';
      const merged = { ...prev, filters: nextFilters, page: 1, activeViewId: '' };
      saveSessionState(merged);
      return merged;
    });
  }, [qParam, stageParam, nextParam, channelParam, sourceParam, typeParam, geoKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- data ----------------------------------------------------------------
  // Asking for archived rows is what makes them reachable at all; the predicate still decides
  // whether they are shown, so the two stay in step (D-089).
  const wantsArchived = filters.advanced.includeArchived;
  const { data: allRows, loading } = useQuery(
    () => loadPropertyListRows({ includeArchived: wantsArchived }),
    [wantsArchived],
    ['*'],
  );
  const { data: storedViews } = useQuery(listSavedViews, [], ['savedViews']);

  const views: SavedPropertyView[] = useMemo(
    () => [...builtInViews(), ...(storedViews ?? [])],
    [storedViews],
  );

  const options = useMemo(() => distinctValues(allRows ?? []), [allRows]);

  const result = useMemo(
    () => runPropertyQuery(allRows ?? [], { filters, sort, page, pageSize: prefs.pageSize }),
    [allRows, filters, sort, page, prefs.pageSize],
  );

  const columns = useMemo(() => orderedVisibleColumns(prefs.columns), [prefs.columns]);
  const activeFilterCount = useMemo(() => countActiveFilters(filters), [filters]);

  // Below phone width the desktop grid is unusable however far it scrolls sideways, so the
  // same rows render as cards. The operator's stored choice is left alone — widen the window
  // and the table comes back — because this is the viewport speaking, not a preference.
  const narrow = useNarrowViewport();
  const viewMode = narrow ? 'cards' : prefs.viewMode;

  // Publish the walk order for the Deal Workspace's Previous/Next buttons. It is the full
  // matched set in sort order, not just this page — stepping through a result should not
  // stop at row 25 — and it is rewritten whenever the filters or the sort change.
  useEffect(() => {
    saveWalkContext(result.allIds, describeActiveFilters(filters));
  }, [result.allIds, filters]);
  const advancedCount = useMemo(() => countAdvancedFilters(filters.advanced), [filters.advanced]);

  // A page that is out of range after a filter change (25 results, you were on page 4)
  // snaps back rather than showing an empty table.
  useEffect(() => {
    if (result.page !== page) patch({ page: result.page });
  }, [result.page, page, patch]);

  // ---- scroll restoration --------------------------------------------------
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || loading || !allRows) return;
    restored.current = true;
    if (state.scrollY > 0) window.scrollTo({ top: state.scrollY });
  }, [loading, allRows, state.scrollY]);

  useEffect(() => {
    const onScroll = () => saveSessionState({ ...loadSessionState(), scrollY: window.scrollY });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // ---- filter / view handlers ---------------------------------------------
  const setFilters = (next: PropertyFilters) => patch({ filters: next, page: 1, activeViewId: '' });
  const setAdvanced = (next: AdvancedPropertyFilters) =>
    patch({ filters: { ...filters, advanced: next }, page: 1, activeViewId: '' });
  const setSort = (next: PropertySort) => patch({ sort: next, page: 1 });

  const clearAll = () => patch({ filters: emptyFilters(), page: 1, activeViewId: 'view-default' });

  const applyView = (view: SavedPropertyView) => {
    patch({ filters: normalizeFilters(view.filters), sort: view.sort, page: 1, activeViewId: view.id });
    updatePrefs({ columns: view.columns, pageSize: view.pageSize });
  };

  const saveCurrentView = async () => {
    const name = viewName.trim();
    if (!name) return;
    const view = await createSavedView(
      { name, filters, sort, columns: prefs.columns, pageSize: prefs.pageSize },
      operatorId,
    );
    patch({ activeViewId: view.id });
    setSaveViewOpen(false);
    setViewName('');
  };

  // "Dirty" means the working state no longer matches the view whose name is displayed.
  const activeView = views.find((v) => v.id === state.activeViewId);
  const viewDirty = !!activeView
    && JSON.stringify({ f: activeView.filters, s: activeView.sort })
      !== JSON.stringify({ f: filters, s: sort });

  // ---- selection -----------------------------------------------------------
  const toggleSelect = useCallback((id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);

  const toggleAllOnPage = useCallback((checked: boolean) => setSelected((prev) => {
    const next = new Set(prev);
    for (const row of result.rows) {
      if (checked) next.add(row.id); else next.delete(row.id);
    }
    return next;
  }), [result.rows]);

  // ---- record actions ------------------------------------------------------
  const openProperty = useCallback((id: string) => {
    // Snapshot where we were before leaving, so the back trip lands in the same place.
    saveSessionState({ ...loadSessionState(), scrollY: window.scrollY });
    navigate(`/properties/${id}`);
  }, [navigate]);

  const runBulk = async (label: string, fn: (id: string) => Promise<void>) => {
    setBusy(true);
    const ids = [...selected];
    let failures = 0;
    for (const id of ids) {
      try { await fn(id); } catch { failures++; }
    }
    setBusy(false);
    setSelected(new Set());
    setNotice(failures === 0
      ? `${label} applied to ${ids.length} propert${ids.length === 1 ? 'y' : 'ies'}.`
      : `${label}: ${ids.length - failures} succeeded, ${failures} could not be changed.`);
  };

  const [bulkDead, setBulkDead] = useState<{ reason: string; comment: string } | null>(null);
  const bulkMoveStage = (stage: Stage) => {
    if (stage === 'DEAD') { setBulkDead({ reason: cfg?.deadReasons[0] ?? '', comment: '' }); return; }
    void runBulk('Stage change', async (id) => { await changeStage(id, stage, operatorId); });
  };
  const bulkMarkDead = async (reason: string) => {
    setBulkDead(null);
    await runBulk('Marked dead', async (id) => { await changeStage(id, 'DEAD', operatorId, reason); });
  };

  // The operator's hand on Calls and on list verdicts (D-139). One service call for the whole
  // selection, so the result can say exactly which leads were refused and why.
  const bulkPick = async (work: (ids: string[]) => Promise<string>) => {
    setBusy(true);
    try {
      setNotice(await work([...selected]));
      setSelected(new Set());
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  // Today, or tomorrow's list built ahead (D-144).
  const bulkAddToCalls = (when: 'today' | 'tomorrow') => void bulkPick(async (ids) => {
    if (when === 'today') return describePick('Added to Calls:', await addToCalls(ids, operatorId));
    const now = new Date();
    const day = shiftDay(dayKey(now, cfg?.timezone || 'America/New_York'), 1);
    return describePick("Planned for tomorrow's Calls:", await addToCalls(ids, operatorId, now, { day }));
  });
  const bulkRemoveFromCalls = () => void bulkPick(async (ids) => describePick('Taken out of Calls:', await removeFromCalls(ids, operatorId)));
  const bulkMoveToBacklog = () => void bulkPick(async (ids) => describePick('Moved to the Calls backlog:', await moveToBacklog(ids, operatorId)));
  // Starring a shortlist in one pass: a filtered list IS the shortlist more often than not
  // — twelve leads off one street, every pre-foreclosure inside 30 days — and clicking
  // twelve stars is how the operator stops starring anything (D-148).
  const bulkFavorite = (favorite: boolean) => void bulkPick(async (ids) => {
    const changed = await setPropertiesFavorite(ids, favorite);
    return `${favorite ? 'Starred' : 'Unstarred'} ${changed} propert${changed === 1 ? 'y' : 'ies'}`
      + (changed < ids.length ? `; ${ids.length - changed} already ${favorite ? 'starred' : 'unstarred'}` : '') + '.';
  });

  const bulkKeep = () => void bulkPick(async (ids) => {
    const res = await keepLeads(ids, operatorId);
    return `Kept ${res.kept} lead${res.kept === 1 ? '' : 's'}`
      + (res.skipped ? `; ${res.skipped} skipped (their lists do not reject them, or they are dead)` : '')
      + (res.failed ? `; ${res.failed} could not be changed` : '') + '.';
  });

  const bulkSetListingKind = (kind: ListingKind) => {
    void runBulk(`Marked ${LISTING_KIND_LABELS[kind].toLowerCase()}`, async (id) => {
      await setListingKind(id, kind, operatorId);
    });
  };

  const bulkArchive = async () => {
    // Recoverable by construction: a full backup downloads before anything is archived.
    const env = await createBackup();
    downloadTextFile(`wdw-pre-bulk-archive-${nowIso().replace(/[:.]/g, '-')}.json`, serializeBackup(env));
    // Through the service, so each one lands on its own timeline and each is restorable from
    // the list rather than only from the backup above (D-089).
    await runBulk('Archive', async (id) => { await setPropertyArchived(id, true, operatorId); });
    setArchiveOpen(false);
  };

  const duplicateProperty = useCallback(async (row: PropertyListRow) => {
    const source = await repos.properties.get(row.id);
    if (!source) return;
    // A duplicate copies the description of the property, never its history: no analysis,
    // offers, calls or contacts come with it, and it starts back at RESEARCH.
    const { id: _ignored, ...fields } = source;
    const copy = newProperty(operatorId, {
      ...fields,
      address1: `${source.address1} (copy)`,
      stage: 'RESEARCH',
      currentStrategyClassificationId: '',
      currentRecommendedOfferId: '',
      importBatchId: '',
      archived: false,
    });
    await repos.properties.put(copy);
    setNotice(`Duplicated as “${copy.address1}”.`);
  }, [operatorId]);

  /** Set once an archive happens, so the notice can offer the way back immediately (D-089). */
  const [undoArchive, setUndoArchive] = useState<{ id: string; address: string } | null>(null);

  const archiveOne = useCallback(async (row: PropertyListRow) => {
    await setPropertyArchived(row.id, true, operatorId);
    setUndoArchive({ id: row.id, address: row.fullAddress });
    setNotice(`Archived ${row.fullAddress}.`);
  }, [operatorId]);

  const restoreOne = useCallback(async (row: PropertyListRow) => {
    await setPropertyArchived(row.id, false, operatorId);
    setUndoArchive(null);
    setNotice(`Restored ${row.fullAddress}.`);
  }, [operatorId]);

  const rowActions: RowAction[] = useMemo(() => [
    { key: 'open', label: 'Open Property', run: (r) => openProperty(r.id) },
    {
      key: 'edit',
      label: 'Edit',
      run: (r) => { void repos.properties.get(r.id).then((p) => p && setEditing(p)); },
    },
    { key: 'follow-up', label: 'Add Follow-Up', run: (r) => setFollowUpFor(r.id) },
    // Stage changes are recorded with a timeline event and, for DEAD, a required reason —
    // so the move happens on the record, not from a menu that could skip the rules.
    { key: 'stage', label: 'Move Stage', run: (r) => openProperty(r.id) },
    { key: 'duplicate', label: 'Duplicate', run: (r) => void duplicateProperty(r) },
    // One or the other, never both: the action offered is the one that applies to this row.
    { key: 'restore', label: 'Restore from archive', show: (r) => r.archived, run: (r) => void restoreOne(r) },
    { key: 'archive', label: 'Archive', danger: true, show: (r) => !r.archived, run: (r) => void archiveOne(r) },
    // Last, below Archive, because for almost every reason an operator opens this menu Archive
    // is the right answer — this is for the record that should not exist at all (D-121).
    { key: 'delete', label: 'Delete permanently…', danger: true, run: (r) => setDeleting({ id: r.id, address: r.fullAddress }) },
  ], [openProperty, duplicateProperty, archiveOne, restoreOne]);

  // ---- render --------------------------------------------------------------
  const hasAnyData = (allRows?.length ?? 0) > 0;
  const showEmpty = !loading && !hasAnyData;
  const showNoResults = !loading && hasAnyData && result.total === 0;

  return (
    <div className="content properties-page">
      <PropertiesHeader
        onExport={() => void exportPropertiesCsv()}
        onImport={() => navigate('/imports')}
        onAdd={() => setAddOpen(true)}
      />

      {notice && (
        <div className="notice info" role="status">
          {notice}
          {/* The way back offered where the mistake was made, rather than behind a filter the
              operator would have to know exists (D-089). */}
          {undoArchive && (
            <button
              className="pp-link" style={{ marginLeft: 10 }}
              onClick={() => {
                const target = undoArchive;
                setUndoArchive(null);
                void setPropertyArchived(target.id, false, operatorId)
                  .then(() => setNotice(`Restored ${target.address}.`))
                  .catch((e: unknown) => setNotice(
                    `Could not restore ${target.address}: ${e instanceof Error ? e.message : String(e)}`,
                  ));
              }}
            >
              Undo
            </button>
          )}
          <button className="pp-link" style={{ marginLeft: 10 }}
            onClick={() => { setNotice(''); setUndoArchive(null); }}>Dismiss</button>
        </div>
      )}

      {allRows && <ListCleanupBanner rows={allRows} operatorId={operatorId} onDone={setNotice} />}

      <PropertyFiltersPanel
        filters={filters}
        leadSources={options.leadSources}
        onChange={setFilters}
        advancedCount={advancedCount}
        onOpenAdvanced={() => setAdvancedOpen(true)}
        controls={
          <div className="pp-controls">
            <SavedViewsControl
              views={views}
              activeViewId={state.activeViewId}
              dirty={viewDirty}
              onApply={applyView}
              onSave={() => setSaveViewOpen(true)}
              onDelete={(v) => void deleteSavedView(v.id)}
            />
            <button
              type="button" className="pp-link" onClick={clearAll} disabled={activeFilterCount === 0}
            >
              Clear all
            </button>
            <PropertySortControls
              sort={sort}
              onChange={setSort}
              viewMode={viewMode}
              onViewModeChange={(v) => updatePrefs({ viewMode: v })}
            />
          </div>
        }
      />

      <PropertyResultsHeader
        total={result.total}
        totalUnfiltered={result.totalUnfiltered}
        columns={prefs.columns}
        onColumnsChange={(next) => updatePrefs({ columns: next })}
      />

      {selected.size > 0 && (
        <BulkActionsToolbar
          count={selected.size}
          busy={busy}
          onClear={() => setSelected(new Set())}
          onMoveStage={(s) => void bulkMoveStage(s)}
          onExport={() => void exportPropertiesCsv([...selected])}
          onArchive={() => setArchiveOpen(true)}
          onSetListingKind={bulkSetListingKind}
          onAddToCalls={bulkAddToCalls}
          onMoveToBacklog={bulkMoveToBacklog}
          onRemoveFromCalls={bulkRemoveFromCalls}
          onKeep={bulkKeep}
          onFavorite={bulkFavorite}
          onClassify={() => setClassifyIds([...selected])}
          onUnavailable={(label) => setNotice(
            `${label} is not connected yet — this build has no campaign, tag or ownership service. Nothing was changed.`,
          )}
        />
      )}
      {classifyIds && (
        <LeadSourceDialog propertyIds={classifyIds} operatorId={operatorId} origin="PROPERTIES"
          onClose={() => setClassifyIds(null)} onDone={setNotice} />
      )}
      {bulkDead && (
        <Modal title={`Mark ${selected.size} propert${selected.size === 1 ? 'y' : 'ies'} dead`} onClose={() => setBulkDead(null)}>
          <p className="small muted">Every dead record carries a reason. This one is applied to all selected properties.</p>
          <DeadReasonField label="Dead reason" reasons={cfg?.deadReasons ?? []} placeholder={null}
            value={bulkDead.reason} onChange={(reason) => setBulkDead({ ...bulkDead, reason })}
            comment={bulkDead.comment} onCommentChange={(comment) => setBulkDead({ ...bulkDead, comment })} />
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn danger" disabled={!resolveDeadReason(bulkDead.reason, bulkDead.comment)}
              onClick={() => void bulkMarkDead(resolveDeadReason(bulkDead.reason, bulkDead.comment))}>Mark dead</button>
            <button className="btn" onClick={() => setBulkDead(null)}>Cancel</button>
          </div>
        </Modal>
      )}

      <div className="pp-table-card">
        {loading ? (
          <p className="pp-loading">Loading properties…</p>
        ) : showEmpty ? (
          <EmptyState onAdd={() => setAddOpen(true)} onImport={() => navigate('/imports')} />
        ) : showNoResults ? (
          <NoResultsState onClear={clearAll} activeFilterCount={activeFilterCount} />
        ) : viewMode === 'cards' ? (
          <div style={{ padding: 14 }}>
            <PropertyCardGrid
              rows={result.rows}
              selected={selected}
              onToggleSelect={toggleSelect}
              onOpen={openProperty}
              actions={rowActions}
            />
          </div>
        ) : (
          <PropertyTable
            rows={result.rows}
            columns={columns}
            sort={sort}
            onSort={setSort}
            selected={selected}
            onToggleSelect={toggleSelect}
            onToggleAll={toggleAllOnPage}
            onOpen={openProperty}
            actions={rowActions}
          />
        )}

        {!loading && result.total > 0 && (
          <PaginationControls
            page={result.page}
            pageCount={result.pageCount}
            pageSize={prefs.pageSize}
            total={result.total}
            onPage={(p) => { patch({ page: p }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
            onPageSize={(size: PageSize) => { updatePrefs({ pageSize: size }); patch({ page: 1 }); }}
          />
        )}
      </div>

      {advancedOpen && (
        <AdvancedFiltersDrawer
          value={filters.advanced}
          onApply={setAdvanced}
          onClose={() => setAdvancedOpen(false)}
          markets={options.markets}
          counties={options.counties}
          states={options.states}
          sourceFiles={options.sourceFiles}
        />
      )}

      {addOpen && (
        <PropertyForm
          onClose={() => setAddOpen(false)}
          onSaved={(p) => navigate(`/properties/${p.id}`)}
        />
      )}

      {editing && (
        <PropertyForm existing={editing} onClose={() => setEditing(undefined)} />
      )}

      {followUpFor && (
        <ScheduleFollowUpModal
          propertyId={followUpFor}
          operatorId={operatorId}
          onClose={() => setFollowUpFor('')}
        />
      )}

      {deleting && (
        <DeletePropertyDialog
          propertyId={deleting.id}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            const address = deleting.address;
            setDeleting(null);
            setSelected((prev) => {
              const next = new Set(prev);
              next.delete(deleting.id);
              return next;
            });
            setNotice(`Deleted ${address}.`);
          }}
          onArchive={() => {
            const row = result.rows.find((r) => r.id === deleting.id);
            setDeleting(null);
            if (row) void archiveOne(row);
          }}
        />
      )}

      {archiveOpen && (
        <ConfirmDialog
          title="Archive selected properties"
          confirmWord="ARCHIVE"
          scope={`This archives exactly ${selected.size} property record(s) and removes them from every view. A full JSON backup downloads automatically first, so the action is recoverable by restoring that file.`}
          onConfirm={() => void bulkArchive()}
          onClose={() => setArchiveOpen(false)}
        />
      )}

      {saveViewOpen && (
        <Modal title="Save current view" onClose={() => setSaveViewOpen(false)}>
          <p className="small muted">
            Saves the current filters, sort order, visible columns and page size under a name
            you can return to.
          </p>
          <Field label="View name">
            <input value={viewName} onChange={(e) => setViewName(e.target.value)}
              placeholder="e.g. 33461 price drops" />
          </Field>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="pp-btn primary" onClick={() => void saveCurrentView()} disabled={!viewName.trim()}>
              Save view
            </button>
            <button className="pp-btn" onClick={() => setSaveViewOpen(false)}>Cancel</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export type { PropertyColumnKey };
