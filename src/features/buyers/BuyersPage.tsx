/**
 * Buyers — the cash-buyer demand database.
 *
 * Properties tell us what we have. This screen tells us who wants it. The split is on
 * purpose: the searchable list stays on the left while the selected buyer's profile fills the
 * right. An operator working dispositions moves through fifteen buyers in a sitting, and a
 * list → detail → back round trip on every one of them is the difference between working the
 * list and abandoning it halfway.
 *
 * This component owns the data and the working state; every card below it receives a slice
 * plus a callback. Filters, sort, the selected buyer and the list's scroll position live in
 * `buyerListState.ts` and survive opening a matched property and coming back — which is the
 * round trip the whole screen is built around.
 *
 * Previous/Next walk the *filtered* cohort, not the database. Filter to Palm Beach County,
 * verified funds, heavy-rehab buyers and Next stays inside those twelve; the narrowing is
 * spelled out beside the count so "1 of 12" is never mistaken for "1 of 128".
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import './buyers.css';
import '../realtors/realtors.css';
import '../properties/properties.css';
import type { Buyer } from '../../domain/types';
import type { BuyerFilters, BuyerPropertySummary, BuyerSort } from '../../domain/buyer';
import {
  DEFAULT_BUYER_MARKETS, buyerDisplayName, countActiveBuyerFilters, deriveBuyingCapacity,
  describeActiveBuyerFilters, emptyBuyerFilters,
} from '../../domain/buyer';
import { runBuyerQuery } from '../../domain/buyerQuery';
import { useConfig, useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import { loadBuyerListData } from '../../services/buyerListService';
import { activityForBuyer, contactsForBuyer, saveBuyerNotes, transactionsForBuyer } from '../../services/buyerService';
import { exportBuyersCsv } from '../../services/dataService';
import { PageHeader } from '../../components/PageHeader';
import { Icon } from '../../components/icons';
import { DownloadIcon, GridIcon, ListIcon } from '../properties/components/listIcons';
import { BuyerFiltersPanel } from './components/BuyerFilters';
import { BuyerSidebarList } from './components/BuyerSidebarList';
import { BuyerProfile } from './profile/BuyerProfile';
import { BuyerNavigation } from './profile/BuyerNavigation';
import { BuyerTableView } from './BuyerTableView';
import { BuyerFormDrawer } from './BuyerFormDrawer';
import { CallBuyerModal } from './actions/CallBuyerModal';
import { EmailBuyerModal, type BuyerEmailPrefill } from './actions/EmailBuyerModal';
import { SendDealModal } from './actions/SendDealModal';
import { RecordResponseModal } from './actions/RecordResponseModal';
import {
  AddBuyerNoteModal, AddMatchModal, ScheduleBuyerFollowUpModal,
} from './actions/QuickModals';
import {
  loadBuyerPrefs, loadBuyerSessionState, saveBuyerPrefs, saveBuyerSessionState,
  type BuyerViewMode,
} from './buyerListState';

type Dialog =
  | { kind: 'NONE' }
  | { kind: 'ADD' }
  | { kind: 'EDIT' }
  | { kind: 'CALL'; propertyId?: string }
  | { kind: 'EMAIL'; prefill?: BuyerEmailPrefill }
  | { kind: 'NOTE' }
  | { kind: 'FOLLOW_UP' }
  | { kind: 'LINK' }
  | { kind: 'SEND_DEAL'; item: BuyerPropertySummary }
  | { kind: 'RECORD'; item: BuyerPropertySummary };

export default function BuyersPage() {
  const cfg = useConfig();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  // Working state, restored from the session so returning from a property lands where the
  // operator left rather than at the top of an unfiltered list.
  const [session] = useState(loadBuyerSessionState);
  const [filters, setFilters] = useState<BuyerFilters>(session.filters);
  const [sort, setSort] = useState<BuyerSort>(session.sort);
  const [selectedId, setSelectedId] = useState(session.selectedBuyerId);
  const [viewMode, setViewMode] = useState<BuyerViewMode>(() => loadBuyerPrefs().viewMode);
  const [dialog, setDialog] = useState<Dialog>({ kind: 'NONE' });
  const [listPanelOpen, setListPanelOpen] = useState(false);
  const scrollY = useRef(session.scrollY);

  const operatorId = cfg?.currentOperatorId || 'op-owner';

  const { data, loading } = useQuery(
    () => loadBuyerListData(),
    [],
    ['buyers', 'buyerContacts', 'buyerPropertyRelationships', 'buyerActivities',
      'followUpTasks', 'properties', 'recommendedOffers', 'analysisRuns', 'repairEstimates',
      'valuationInputs', 'dealWorkspaceStates'],
  );
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const matchedByBuyer = data?.matchedByBuyer;
  const purchasesByBuyer = data?.purchasesByBuyer;
  const allProperties = useMemo(() => data?.properties ?? [], [data]);

  // `?add=1` lets any other screen open the Add drawer by link.
  useEffect(() => {
    if (params.get('add') === '1') {
      setDialog({ kind: 'ADD' });
      const next = new URLSearchParams(params);
      next.delete('add');
      setParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // `?buyer=<id>` deep-links a specific buyer — used by the Follow-Up queue and, later, the
  // property workspace's matched-buyers card.
  useEffect(() => {
    const id = params.get('buyer');
    if (!id) return;
    setSelectedId(id);
    const next = new URLSearchParams(params);
    next.delete('buyer');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // The list is unpaged: a buyer list is hundreds of rows, not thousands, and paging a
  // scrollable sidebar would add a control that only ever gets in the way.
  const result = useMemo(
    () => runBuyerQuery(rows, { filters, sort, page: 1, pageSize: Math.max(1, rows.length) }),
    [rows, filters, sort],
  );

  // Selection always resolves to something real: the remembered buyer when they still match,
  // otherwise the first row. An empty pane when the operator filters is not a state anyone
  // asked for.
  const effectiveId = useMemo(() => {
    if (selectedId && result.allIds.includes(selectedId)) return selectedId;
    return result.allIds[0] ?? '';
  }, [selectedId, result.allIds]);

  useEffect(() => {
    saveBuyerSessionState({
      filters, sort, selectedBuyerId: effectiveId, scrollY: scrollY.current,
      activeViewId: session.activeViewId,
    });
  }, [filters, sort, effectiveId, session.activeViewId]);

  const { data: buyer } = useQuery(
    async () => (effectiveId ? (await repos.buyers.get(effectiveId)) ?? null : null),
    [effectiveId],
    ['buyers'],
  );
  const { data: contacts } = useQuery(
    async () => (effectiveId ? contactsForBuyer(effectiveId) : []),
    [effectiveId],
    ['buyerContacts'],
  );
  const { data: activity } = useQuery(
    async () => (effectiveId ? activityForBuyer(effectiveId) : []),
    [effectiveId],
    ['buyerActivities'],
  );
  const { data: transactions } = useQuery(
    async () => (effectiveId ? transactionsForBuyer(effectiveId) : []),
    [effectiveId],
    ['buyerTransactions'],
  );

  const row = rows.find((r) => r.id === effectiveId);
  const matched = matchedByBuyer?.get(effectiveId) ?? [];
  const purchases = purchasesByBuyer?.get(effectiveId) ?? [];
  const position = effectiveId ? result.allIds.indexOf(effectiveId) : -1;
  const filterCount = countActiveBuyerFilters(filters);
  const filterSummary = useMemo(() => describeActiveBuyerFilters(filters), [filters]);

  // Markets offered in the filter: the workspace's configured ones, the shipped defaults, and
  // anything actually recorded on a buy box — so a market only one buyer covers is still
  // selectable.
  const markets = useMemo(() => {
    const set = new Set<string>([...(cfg?.markets ?? []), ...DEFAULT_BUYER_MARKETS]);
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

  const saveNotes = useCallback(async (notes: string) => {
    if (!effectiveId) return;
    await saveBuyerNotes(effectiveId, notes, operatorId);
  }, [effectiveId, operatorId]);

  const closeDialog = () => setDialog({ kind: 'NONE' });

  /**
   * Land on the record that was just saved.
   *
   * A newly added buyer very often falls outside the filters that were active while the
   * operator was browsing — add a Broward landlord while filtered to Palm Beach flippers and
   * the new record is real, selected, and invisible, so the whole action reads as having
   * silently failed. Creating clears the filters so the buyer you just typed in is the one on
   * screen. Editing does not: the record is already in view, and yanking the filters away
   * would lose the operator's place mid-run.
   */
  const afterMutation = (saved?: Buyer, opts: { wasCreate?: boolean } = {}) => {
    if (saved) {
      if (opts.wasCreate) setFilters(emptyBuyerFilters());
      setSelectedId(saved.id);
    }
    closeDialog();
  };

  const primaryContact = (contacts ?? []).find((c) => c.id === buyer?.primaryContactId)
    ?? (contacts ?? []).find((c) => c.isPrimary) ?? (contacts ?? [])[0];

  const emailAddresses = buyer
    ? [
      { label: 'primary contact', email: primaryContact?.email ?? '' },
      { label: 'acquisitions', email: buyer.acquisitionsEmail },
      { label: 'disposition', email: buyer.dispositionEmail },
      { label: 'secondary', email: primaryContact?.secondaryEmail ?? '' },
    ].filter((a) => !!a.email)
    : [];

  const reading = buyer
    ? deriveBuyingCapacity({
      proofOfFunds: buyer.proofOfFunds,
      funding: buyer.funding,
      dealsClosed: buyer.dealsClosed ?? (purchases.length || null),
      purchasesLast12Months: purchases.filter((p) => {
        if (!p.closedAt) return false;
        const days = (Date.now() - new Date(p.closedAt).getTime()) / 86_400_000;
        return Number.isFinite(days) && days <= 365;
      }).length,
      manual: buyer.buyingCapacity,
    })
    : null;

  return (
    <div className="buyers-page">
      <PageHeader
        title="Buyers"
        subtitle="Manage your cash buyers, criteria, and activity."
        actions={
          <>
            <button
              type="button" className="pp-btn"
              // Export what is on screen. A filtered list that exports the whole database is
              // a quiet way to hand someone the wrong file.
              onClick={() => void exportBuyersCsv(filterCount > 0 ? result.allIds : undefined)}
              title={filterCount > 0 ? `Export the ${result.total} matching buyers` : 'Export all buyers'}
            >
              <DownloadIcon size={15} />
              Export
            </button>
            <button type="button" className="pp-btn primary" onClick={() => setDialog({ kind: 'ADD' })}>
              <span aria-hidden="true">+</span>
              Add Buyer
            </button>
          </>
        }
      />

      <div className="rl-viewswitch-row">
        <div className="rl-viewswitch" role="group" aria-label="Result layout">
          <button
            type="button" aria-pressed={viewMode === 'list'}
            onClick={() => { setViewMode('list'); saveBuyerPrefs({ viewMode: 'list' }); }}
          >
            <ListIcon size={15} /> List
          </button>
          <button
            type="button" aria-pressed={viewMode === 'profile'}
            onClick={() => { setViewMode('profile'); saveBuyerPrefs({ viewMode: 'profile' }); }}
          >
            <GridIcon size={15} /> Profile
          </button>
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div className="rl-table-card"><p className="rl-loading">Loading buyers…</p></div>
      ) : rows.length === 0 ? (
        <div className="rl-table-card">
          <div className="rl-empty">
            <h3>No buyers yet</h3>
            <p>
              Buyers are the demand side of this business — properties tell you what you have,
              buyers tell you who wants it. Add the first one and every deal you send, every
              response, and every property matching their buy box is tracked here.
            </p>
            <div className="pp-empty-actions">
              <button type="button" className="pp-btn primary" onClick={() => setDialog({ kind: 'ADD' })}>
                + Add Buyer
              </button>
            </div>
            <p className="small muted" style={{ marginTop: 12 }}>
              A buyer needs only a name to start. Fill in the buy box when you know it — the
              matching engine skips any bound you have not set rather than guessing one.
            </p>
          </div>
        </div>
      ) : viewMode === 'list' ? (
        <>
          <div className="rl-panel" style={{ position: 'static', maxHeight: 'none', marginBottom: 14 }}>
            <BuyerFiltersPanel
              filters={filters} onChange={setFilters} markets={markets}
              canClear={filterCount > 0} onClear={() => setFilters(emptyBuyerFilters())}
            />
          </div>
          <BuyerTableView
            rows={result.rows} selectedId={effectiveId}
            onSelect={(id) => { select(id); setViewMode('profile'); saveBuyerPrefs({ viewMode: 'profile' }); }}
          />
        </>
      ) : (
        <div className={`rl-split${listPanelOpen ? '' : ' collapsed'}`}>
          {/* Narrow screens hide the list behind this toggle so the profile gets the full
              width instead of two unreadable columns. */}
          <div className="rl-mobile-bar">
            <button type="button" className="pp-btn small" onClick={() => setListPanelOpen((o) => !o)}>
              <Icon name="filter" size={14} />
              {listPanelOpen ? 'Hide buyer list' : `Buyers (${result.total})`}
            </button>
            {row && <strong className="small">{row.displayName}</strong>}
          </div>

          <aside className="rl-panel" aria-label="Buyer list">
            <BuyerFiltersPanel
              filters={filters} onChange={setFilters} markets={markets}
              canClear={filterCount > 0} onClear={() => setFilters(emptyBuyerFilters())}
            />
            <BuyerSidebarList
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
            {buyer && row && reading ? (
              <>
                <BuyerProfile
                  buyer={buyer}
                  row={row}
                  contacts={contacts ?? []}
                  reading={reading}
                  matched={matched}
                  purchases={purchases}
                  transactions={transactions ?? []}
                  activity={activity ?? []}
                  operators={cfg?.operators ?? []}
                  actions={{
                    onCall: () => setDialog({ kind: 'CALL' }),
                    onEmail: () => setDialog({ kind: 'EMAIL' }),
                    onAddNote: () => setDialog({ kind: 'NOTE' }),
                    onEdit: () => setDialog({ kind: 'EDIT' }),
                  }}
                  onOpenProperty={openProperty}
                  onSendDeal={(item) => setDialog({ kind: 'SEND_DEAL', item })}
                  onRecordResponse={(item) => setDialog({ kind: 'RECORD', item })}
                  onLinkProperty={() => setDialog({ kind: 'LINK' })}
                  onSaveNotes={saveNotes}
                />
                <div style={{ marginTop: 14 }}>
                  <BuyerNavigation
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
                  <h3>No buyer matches these filters</h3>
                  <p>Clear a filter to bring the list back.</p>
                  <button type="button" className="pp-btn"
                    onClick={() => setFilters(emptyBuyerFilters())}>Clear Filters</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------- dialogs ---------- */}
      {dialog.kind === 'ADD' && (
        <BuyerFormDrawer
          operatorId={operatorId} knownMarkets={markets}
          onClose={closeDialog}
          onSaved={(saved) => afterMutation(saved, { wasCreate: true })}
        />
      )}
      {dialog.kind === 'EDIT' && buyer && (
        <BuyerFormDrawer
          buyer={buyer} contact={primaryContact} operatorId={operatorId} knownMarkets={markets}
          onClose={closeDialog} onSaved={afterMutation}
        />
      )}
      {dialog.kind === 'CALL' && buyer && (
        <CallBuyerModal
          buyerId={buyer.id}
          buyerName={buyerDisplayName(buyer)}
          phone={primaryContact ? (primaryContact.mobilePhone || primaryContact.phone || primaryContact.officePhone) : ''}
          contactId={primaryContact?.id ?? ''}
          matched={matched}
          operators={cfg?.operators ?? []}
          operatorId={operatorId}
          initialPropertyId={dialog.propertyId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'EMAIL' && buyer && (
        <EmailBuyerModal
          buyerId={buyer.id}
          buyerName={buyerDisplayName(buyer)}
          addresses={emailAddresses}
          matched={matched}
          operatorId={operatorId}
          prefill={dialog.prefill}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'NOTE' && buyer && (
        <AddBuyerNoteModal
          buyerId={buyer.id}
          buyerName={buyerDisplayName(buyer)}
          matched={matched}
          operatorId={operatorId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'FOLLOW_UP' && buyer && (
        <ScheduleBuyerFollowUpModal
          buyerId={buyer.id}
          buyerName={buyerDisplayName(buyer)}
          matched={matched}
          operators={cfg?.operators ?? []}
          operatorId={operatorId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'LINK' && buyer && (
        <AddMatchModal
          buyerId={buyer.id}
          buyerName={buyerDisplayName(buyer)}
          properties={allProperties}
          alreadyLinked={new Set(matched.map((m) => m.propertyId))}
          operatorId={operatorId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'SEND_DEAL' && buyer && (
        <SendDealModal
          buyer={buyer}
          item={dialog.item}
          property={allProperties.find((p) => p.id === dialog.item.propertyId)}
          toEmail={emailAddresses[0]?.email ?? ''}
          operatorId={operatorId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
      {dialog.kind === 'RECORD' && buyer && (
        <RecordResponseModal
          buyerName={buyerDisplayName(buyer)}
          item={dialog.item}
          operatorId={operatorId}
          onClose={closeDialog}
          onDone={closeDialog}
        />
      )}
    </div>
  );
}
