// Calls — the daily execution page (D-127).
//
// Open it, press Start Calling, and work the seller on screen until the queue reads zero. The
// queue is built from the records (`services/callWorkspaceService.loadCallQueue`); the operator
// decides who is in it — Add leads (today or tomorrow), Remove, the backlog (D-139), auto-fill on or off
// (D-144) — and WDW decides the order. The
// sitting lives on the stored configuration, so a refresh, a trip to a property page
// or a restarted browser comes back to the same place.

import { useEffect, useMemo, useState } from 'react';
import './calls.css';
import '../dashboard/dashboard.css';
import { useConfig, useQuery } from '../../app/hooks';
import { PageHeader } from '../../components/PageHeader';
import type { StoreName } from '../../storage/indexeddb/db';
import {
  DAILY_TARGET_RANGE, callMoreLeads, endCallingSession, fillCalls, loadCallQueue, moveToBacklog, pauseCallingSession, removeFromCalls,
  resumeCallingSession, setCurrentLead, setDailyTarget, startCallingSession, summarizeDay,
  type LoadedCallQueue, type RecordDispositionResult,
} from '../../services/callWorkspaceService';
import type { CallQueueItem } from '../../domain/callQueue';
import { formatRate, type CallSummary } from '../../domain/callSummary';
import { DISPOSITIONS } from '../../domain/callDispositions';
import { formatDateTime } from '../../utils/util';
import { CallWorkspace } from './CallWorkspace';
import { prefetchCallContext } from './contextCache';
import { AddLeadsModal, BacklogList, FillBar, PlannedList, SelectionBar, describePick } from './CallsPicks';
import { FavoriteStar } from '../../components/FavoriteStar';
import { LeadIdentityBadges } from '../../components/LeadIdentityBadges';
import { LeadSourceDialog } from '../../components/LeadSourceActions';
import { ReadinessPanel, SessionPreview, ViewBar } from './CallsPrepare';
import { SequenceBar } from './SequenceBar';
import { useSequence } from './useSequence';
import {
  clearInterruptedSequence, dialSequence, manualDialBlockedByOtherTab, readInterruptedSequence, setSequenceOperator,
} from '../../services/dialSequenceRuntime';
import { LIVE_HANDOFF_TEXT } from '../../services/dialSequence';
import { activeProvider } from '../../services/telephony';
import type { PropertyListRow } from '../../domain/propertyList';

const QUEUE_STORES: StoreName[] = [
  'properties', 'contacts', 'propertyContactRoles', 'followUpTasks', 'callSessions', 'offerEvents',
  'appConfig', 'distressSignals', 'propertyLeadSources', 'recommendedOffers', 'analysisRuns',
];

/** How often the queue re-reads itself with no write to prompt it: due times and local hours move. */
const CLOCK_REFRESH_MS = 60_000;

/** A Start is on its way (audit F7). Module-level: one Calls page per tab, and it must be synchronous. */
let startInFlight = false;

export default function CallsPage() {
  const cfg = useConfig();
  const operatorId = cfg?.currentOperatorId || 'op-owner';
  const { data, error, refresh } = useQuery(() => loadCallQueue(new Date()), [], QUEUE_STORES);
  // D-150: the dial sequence lives outside React, so a re-render or a queue refresh never loses
  // the lead or the notes. Leaving Calls suspends it; coming back needs Resume.
  const seq = dialSequence();
  const seqSnap = useSequence(seq);
  useEffect(() => { setSequenceOperator(operatorId); }, [operatorId]);
  useEffect(() => () => { if (seq.active) seq.suspend('NAVIGATED'); }, [seq]);
  const [interrupted, setInterrupted] = useState(() => (seq.active ? null : readInterruptedSequence()));
  // The marker is per browser, not per tab: while another tab's sequence holds the dialing lock it was
  // not "interrupted" — it is running there (audit F7: say so, rather than offer a Resume that is refused).
  const [runningElsewhere, setRunningElsewhere] = useState(false);
  useEffect(() => {
    if (!interrupted) return undefined;
    let live = true;
    void manualDialBlockedByOtherTab().then((why) => { if (live) setRunningElsewhere(!!why); });
    return () => { live = false; };
  }, [interrupted]);
  const [starting, setStarting] = useState(false);
  const seqRunning = seq.active;
  const seqPinned = seqSnap.current;
  useEffect(() => {
    const timer = window.setInterval(refresh, CLOCK_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  // Advance the moment a save lands, instead of waiting for the queue to re-read: the lead just
  // recorded is hidden until a fresh queue arrives, which then decides for itself.
  const [justRecorded, setJustRecorded] = useState<{ propertyId: string; data: LoadedCallQueue | undefined } | null>(null);
  const [toast, setToast] = useState<{ text: string; propertyId: string } | null>(null);
  const [actionError, setActionError] = useState('');
  const [addOpen, setAddOpen] = useState<false | 'today' | 'tomorrow'>(false);
  const [pickNotice, setPickNotice] = useState('');
  const act = (work: () => Promise<unknown>) => {
    setActionError('');
    void work().catch((e) => setActionError(e instanceof Error ? e.message : String(e)));
  };

  const hidden = justRecorded && justRecorded.data === data ? justRecorded.propertyId : '';
  const items = useMemo(() => (data?.queue.items ?? []).filter((i) => i.propertyId !== hidden), [data, hidden]);
  const session = data?.calling.session;
  const pinned = session?.currentPropertyId ? items.find((i) => i.propertyId === session.currentPropertyId) : undefined;
  const nextId = items.find((i) => !i.skipped && i.window.inWindow)?.propertyId ?? '';
  const current: CallQueueItem | undefined = pinned ?? items.find((i) => i.propertyId === nextId);

  // Pin whatever is on screen, so returning to the page shows the same seller. Under a running
  // sequence the sequence's pinned lead is what is on screen.
  const onScreenId = seqRunning ? (seqPinned?.item.propertyId ?? '') : (current?.propertyId ?? '');
  useEffect(() => {
    if (session?.status === 'ACTIVE' && onScreenId && session.currentPropertyId !== onScreenId) {
      void setCurrentLead(onScreenId);
    }
  }, [session?.status, session?.currentPropertyId, onScreenId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [classifyIds, setClassifyIds] = useState<string[] | null>(null);
  // The sequence's saves get the same confirmation a manual save does — derived from the
  // controller's last save, until dismissed.
  const lastSaved = seqSnap.lastSaved;
  const [dismissedSave, setDismissedSave] = useState(0);
  const seqToast = lastSaved && dismissedSave !== seqSnap.saved ? {
    text: `Saved: ${DISPOSITIONS[lastSaved.kind].label}${lastSaved.nextScheduled ? ' — next step scheduled'
      : lastSaved.terminalReason ? ` — ${lastSaved.terminalReason}` : ''}`,
    propertyId: lastSaved.propertyId,
  } : null;

  // Warm the seller after this one, so the next transition is a render rather than a load.
  const upcoming = items.find((i) => i !== current && !i.skipped && i.window.inWindow);
  useEffect(() => {
    if (session?.status === 'ACTIVE' && upcoming?.phone) {
      void prefetchCallContext(upcoming.propertyId, operatorId, session.id, upcoming.phone.role).catch(() => {});
    }
  }, [session?.status, session?.id, upcoming?.propertyId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!cfg || (!data && !error)) {
    return <div className="dashboard calls-page"><p className="muted">Loading today's calls…</p></div>;
  }
  if (!data) {
    return <div className="dashboard calls-page"><p className="notice error">Could not build today's calls: {error}</p></div>;
  }

  const { counts } = data.queue;
  const remaining = items.length;
  const completed = counts.completedToday + (hidden ? 1 : 0);
  const total = completed + remaining;
  const day = summarizeDay(data.todaysSessions, data.sittingToday?.id ?? '');

  const remove = (propertyIds: string[]) => act(async () => {
    setPickNotice(describePick('Back on the property list:', await removeFromCalls(propertyIds, operatorId)));
  });
  const toBacklog = (propertyIds: string[]) => act(async () => {
    setPickNotice(describePick('Moved to the backlog:', await moveToBacklog(propertyIds, operatorId)));
  });
  const autoFill = data.calling.autoFill ?? true;
  // "Call More Leads": past the goal with auto-fill on; with it off, ten more picks the operator can review.
  const moreLeads = () => act(async () => {
    if (autoFill) { await callMoreLeads(10, operatorId); return; }
    const res = await fillCalls(operatorId, new Date(), { count: 10 });
    setPickNotice(res.changed === 0 ? 'No more untouched leads with a phone number to add.' : describePick('WDW picked', res));
  });
  const backlogList = (
    <>
      <PlannedList data={data} operatorId={operatorId} onAdd={() => setAddOpen('tomorrow')} onDone={setPickNotice} onError={setActionError} />
      <BacklogList backlog={data.backlog} operatorId={operatorId} onDone={setPickNotice} />
    </>
  );
  const fillBar = <FillBar data={data} operatorId={operatorId} onDone={setPickNotice} onError={setActionError} />;
  const queueList = (onCall: (id: string) => void) => (
    <QueueList items={items} rowsById={data.rowsById} onCall={onCall} onRemove={remove} onBacklog={toBacklog}
      onClassify={(ids) => setClassifyIds(ids)} />
  );
  const provider = activeProvider();
  const autoDialNote = provider.capabilities.autoDial ? '' : provider.capabilities.autoDialBlockedReason;
  /**
   * Start (or pick up) the sitting and the dial sequence on the first ready lead. A second press
   * while the first is on its way does nothing (audit F7) — and the controller never lets a late
   * or refused startup touch a sequence that is already running.
   */
  const startSequence = (first: CallQueueItem | undefined) => {
    if (startInFlight || seq.active) return;
    startInFlight = true;
    setStarting(true);
    act(async () => {
      try {
        const sitting = await startCallingSession(operatorId);
        if (!first?.phone) return;
        await setCurrentLead(first.propertyId);
        setInterrupted(null);
        clearInterruptedSequence();
        if (seq.getSnapshot().state === 'STOPPED' || seq.getSnapshot().state === 'COMPLETE') seq.reset();
        await seq.start({
          sittingId: sitting.id, wrapUpSeconds: data.calling.wrapUpSeconds ?? 60, first,
          contactId: first.phone.contactId, role: first.phone.role, number: first.phone.number,
        });
      } finally {
        startInFlight = false;
        setStarting(false);
      }
    });
  };
  /** Manual calling respects the one-call-at-a-time boundary too (audit F7). */
  const manualDialGuard = async () => seq.dialBlockedReason() || manualDialBlockedByOtherTab();
  const endAll = () => act(async () => { seq.stop(); seq.reset(); await endCallingSession(); });
  const classifyDialog = classifyIds && (
    <LeadSourceDialog propertyIds={classifyIds} operatorId={operatorId} origin="CALLS"
      onClose={() => setClassifyIds(null)} onDone={setPickNotice} />
  );
  const prepare = (
    <>
      <ViewBar data={data} onError={setActionError} />
      <ReadinessPanel data={data} operatorId={operatorId} onNotice={setPickNotice} onError={setActionError} />
    </>
  );

  const onRecorded = (result: RecordDispositionResult, propertyId: string) => {
    seq.manualCallRecorded(propertyId);
    setJustRecorded({ propertyId, data });
    const next = result.nextTaskId ? ' — next step scheduled' : result.plan.terminalReason ? ` — ${result.plan.terminalReason}` : '';
    setToast({ text: `Saved: ${DISPOSITIONS[result.plan.kind].label}${next}`, propertyId });
  };

  const header = (
    <>
      <PageHeader title="Calls" subtitle="Daily Call Workspace"
        actions={(
          <div className="row" style={{ gap: 8 }}>
            {session?.status !== 'ACTIVE' && <a className="btn small" href="#/calls/acquisition-preview">Acquisitions preview</a>}
            <button type="button" className="btn primary" onClick={() => setAddOpen('today')}>Add leads</button>
            <GoalEditor key={data.calling.dailyTarget} target={data.calling.dailyTarget} onSave={(n) => setDailyTarget(n)} />
          </div>
        )} />
      <p className="calls-tagline">Focus. Make the calls. Create opportunities.</p>
      <CallMetrics counts={{ ...counts, completedToday: completed, remaining }} total={total} />
      {counts.dueWithoutNumber > 0 && (
        <p className="notice warn small">{counts.dueWithoutNumber} follow-up{counts.dueWithoutNumber === 1 ? ' is' : 's are'} due with no number that can be called — find a working number or reschedule {counts.dueWithoutNumber === 1 ? 'it' : 'them'} from Follow-Up.</p>
      )}
      {counts.addedWithoutNumber > 0 && (
        <p className="notice warn small">{counts.addedWithoutNumber} lead{counts.addedWithoutNumber === 1 ? ' you added has' : 's you added have'} no number that can be called — skip trace {counts.addedWithoutNumber === 1 ? 'it' : 'them'} first.</p>
      )}
      {actionError && <p className="notice error" role="alert">{actionError}</p>}
      {pickNotice && (
        <p className="notice ok calls-toast" role="status" data-testid="calls-pick-notice">
          {pickNotice}
          <button type="button" className="link-btn" onClick={() => setPickNotice('')} aria-label="Dismiss">✕</button>
        </p>
      )}
      {addOpen && (
        <AddLeadsModal rows={[...data.rowsById.values()]} inQueue={new Set(items.map((i) => i.propertyId))}
          planned={new Map(data.planned.map((p) => [p.propertyId, p.day]))}
          backlogIds={new Set(data.backlog.map((b) => b.propertyId))} today={data.queue.today}
          initialDay={addOpen} operatorId={operatorId}
          onClose={() => setAddOpen(false)} onDone={setPickNotice} />
      )}
      {classifyDialog}
      {seqSnap.state === 'IDLE' && seqSnap.error && (
        <p className="notice error" role="alert" data-testid="calls-sequence-refused">{seqSnap.error}</p>
      )}
      {seqSnap.liveHandoff && !(seqRunning || seqSnap.state === 'STOPPED')
        && !(seqSnap.liveHandoff.manual && seqSnap.liveHandoff.propertyId === current?.propertyId && session?.status === 'ACTIVE') && (
        <p className="notice warn calls-toast" role="status" data-testid="calls-live-handoff">
          {seqSnap.liveHandoff.address ? `${seqSnap.liveHandoff.address}: ` : ''}{LIVE_HANDOFF_TEXT}{' '}
          <button type="button" className="btn small primary" onClick={() => seq.callEnded()}>The call has ended</button>
        </p>
      )}
      {interrupted && runningElsewhere && !seqRunning && session?.status === 'ACTIVE' && (
        <p className="notice info calls-toast" role="status" data-testid="calls-running-elsewhere">
          The dial sequence is running in another WDW tab in this browser. Call from that tab, or stop it there first.
        </p>
      )}
      {interrupted && !runningElsewhere && !seqRunning && session?.status === 'ACTIVE' && (
        <p className="notice warn calls-toast" role="status" data-testid="calls-interrupted">
          The dial sequence stopped when this page reloaded or closed. Nothing was dialed. Press Resume sequence when you are ready.
          <button type="button" className="btn small primary" onClick={() => startSequence(current)}>Resume sequence</button>
          <button type="button" className="link-btn" onClick={() => { setInterrupted(null); clearInterruptedSequence(); }} aria-label="Dismiss">✕</button>
        </p>
      )}
      {(seqToast ?? toast) && (
        <p className="notice ok calls-toast" role="status">
          {(seqToast ?? toast)!.text}. <a href={`#/properties/${(seqToast ?? toast)!.propertyId}`} target="_blank" rel="noreferrer">View the record ↗</a>
          <button type="button" className="link-btn" onClick={() => { setToast(null); setDismissedSave(seqSnap.saved); }} aria-label="Dismiss">✕</button>
        </p>
      )}
    </>
  );

  // ---------- a dial sequence (D-150): the PINNED lead, whatever the queue does meanwhile ----------
  // Running, or stopped with a lead still on screen (finish it by hand). A finished sequence hands
  // the page back to the ordinary screens — today's summary, the queue, Call More Leads.
  const seqVisible = seqRunning || (seqSnap.state === 'STOPPED' && !!seqPinned);
  if (seqVisible && session?.status === 'ACTIVE') {
    const pinnedRow: PropertyListRow | undefined = seqPinned ? data.rowsById.get(seqPinned.item.propertyId) : undefined;
    return (
      <div className="dashboard calls-page calls-active">
        {header}
        <SequenceBar controller={seq} onClose={() => seq.reset()} />
        {seqPinned ? (
          <CallWorkspace key={`${session.id}:${seqPinned.item.propertyId}:${seqPinned.leadShownAt}`} item={seqPinned.item}
            row={pinnedRow} sittingId={session.id} operatorId={operatorId}
            position={completed + 1} total={Math.max(total, completed + 1)}
            leadShownAtOverride={seqPinned.leadShownAt}
            // Stopped: the lead stays for a manual close-out, without the sequence (the fallback).
            sequence={seqRunning ? seq : undefined}
            dialGuard={manualDialGuard}
            onManualHandoff={(h) => seq.noteManualHandoff(h)}
            onManualCallEnded={() => seq.callEnded()}
            liveManualAt={seqSnap.liveHandoff?.manual && seqSnap.liveHandoff.propertyId === seqPinned.item.propertyId ? seqSnap.liveHandoff.at : null}
            onRecorded={onRecorded}
            onPause={() => seq.pause()}
            onEnd={endAll} />
        ) : (
          <>
            {seqSnap.state === 'READY' && (
              <div className="row" style={{ margin: '0 0 12px' }}>
                <button type="button" className="btn primary" onClick={() => void seq.findNext()}>Look for the next lead again</button>
              </div>
            )}
            {queueList((id) => act(async () => { seq.stop(); seq.reset(); await setCurrentLead(id); }))}
          </>
        )}
      </div>
    );
  }

  // ---------- an active sitting ----------
  if (session?.status === 'ACTIVE') {
    if (current) {
      return (
        <div className="dashboard calls-page calls-active">
          {header}
          {(!interrupted || runningElsewhere) && (
            <p className="notice info small calls-manual-note">
              Manual calling — outcomes save the moment you choose them.{' '}
              <button type="button" className="link-btn" onClick={() => startSequence(current)}>Start the dial sequence (timed wrap-up)</button>
            </p>
          )}
          <CallWorkspace key={`${session.id}:${current.propertyId}`} item={current}
            row={data.rowsById.get(current.propertyId)} sittingId={session.id} operatorId={operatorId}
            position={completed + 1} total={total} onRecorded={onRecorded}
            dialGuard={manualDialGuard}
            onManualHandoff={(h) => seq.noteManualHandoff(h)}
            onManualCallEnded={() => seq.callEnded()}
            liveManualAt={seqSnap.liveHandoff?.manual && seqSnap.liveHandoff.propertyId === current.propertyId ? seqSnap.liveHandoff.at : null}
            onPause={() => act(() => pauseCallingSession())}
            onEnd={() => act(() => endCallingSession())} />
        </div>
      );
    }
    if (remaining > 0) {
      // Everything left is skipped or outside local calling hours.
      return (
        <div className="dashboard calls-page">
          {header}
          <section className="card calls-hero">
            <h3>Nothing to call right this minute</h3>
            <p className="muted">The {remaining} lead{remaining === 1 ? '' : 's'} left {remaining === 1 ? 'is' : 'are'} skipped or outside local calling hours. Pick one below to call anyway, or pause and come back.</p>
            <div className="row">
              <button type="button" className="btn" onClick={() => act(() => pauseCallingSession())}>Pause</button>
              <button type="button" className="btn" onClick={() => act(() => endCallingSession())}>End session</button>
            </div>
          </section>
          {fillBar}
          {queueList((id) => act(() => setCurrentLead(id)))}
          {backlogList}
        </div>
      );
    }
  }

  // ---------- nothing due, nothing called ----------
  if (remaining === 0 && completed === 0) {
    return (
      <div className="dashboard calls-page">
        {header}
        {prepare}
        <section className="card calls-hero">
          <h3>No calls due today</h3>
          <p className="muted">{autoFill
            ? 'No follow-up falls due today and there are no untouched leads with a number to call. Follow-ups you schedule come back here on their day; leads without a phone number need skip tracing first.'
            : 'Auto-fill is off, so today holds only the leads you add and the follow-ups that fall due — and there are none yet. Add your own, or let WDW fill the goal for you.'}</p>
          <div className="row">
            <button type="button" className="btn primary" onClick={moreLeads}>Call More Leads (+10)</button>
            <button type="button" className="btn" onClick={() => setAddOpen('today')}>Add leads</button>
            <a className="btn" href="#/follow-up?bucket=upcoming">See upcoming follow-ups</a>
          </div>
        </section>
        {fillBar}
        {backlogList}
      </div>
    );
  }

  // ---------- today's queue is empty ----------
  if (remaining === 0) {
    return (
      <div className="dashboard calls-page">
        {header}
        <section className="card calls-hero calls-complete">
          <h3>Today's Calls Complete</h3>
          <p className="calls-complete-count">{completed} / {Math.max(counts.dailyTarget, total)}</p>
          {completed < counts.dailyTarget && (
            <p className="muted">Every call due today is made. The workspace ran out of callable leads before the goal — leads with no phone number need skip tracing before they can be called.</p>
          )}
          <SummaryGrid title={data.sittingToday ? "Today's session" : 'Today'} summary={data.sittingToday ? day.sitting : day.today} />
          <div className="row">
            <button type="button" className="btn primary" onClick={moreLeads}>Call More Leads (+10)</button>
            {session && session.status !== 'ENDED' && (
              <button type="button" className="btn" onClick={() => act(() => endCallingSession())}>End session</button>
            )}
          </div>
          <p className="small muted">Call More Leads adds the next ten untouched leads beyond today's goal. Nothing is added unless you ask.</p>
        </section>
        {fillBar}
        {backlogList}
      </div>
    );
  }

  // ---------- paused, ended, or not started: prepare the list (D-150) ----------
  const paused = session?.status === 'PAUSED';
  const ended = data.sittingToday?.status === 'ENDED';
  const firstReady = items.find((i) => !i.skipped && i.window.inWindow);
  return (
    <div className="dashboard calls-page">
      {header}
      {prepare}
      {paused ? (
        <section className="card calls-hero">
          <h3>Session paused</h3>
          <p className="muted">Paused at {formatDateTime(session.pausedAt)}. Your place and every saved call are kept.</p>
          <div className="row">
            <button type="button" className="calls-start" onClick={() => act(() => resumeCallingSession())}>Resume Calling</button>
            <button type="button" className="btn" onClick={() => act(() => endCallingSession())}>End session</button>
          </div>
          {data.sittingToday && day.sitting.calls > 0 && <SummaryGrid title="This session so far" summary={day.sitting} />}
        </section>
      ) : (
        <>
          <SessionPreview data={data} first={firstReady} autoDialNote={autoDialNote} paused={false}
            startLabel={ended ? 'Start Calling Again' : 'Start Calling'} onStart={() => startSequence(firstReady)}
            starting={starting || seqSnap.state === 'STARTING'} />
          <p className="small muted calls-mix">{describeMix(data)}</p>
          {ended && data.sittingToday && day.sitting.calls > 0 && <SummaryGrid title="Last session" summary={day.sitting} />}
        </>
      )}
      {fillBar}
      {queueList((id) => startSequence(items.find((i) => i.propertyId === id)))}
      {backlogList}
    </div>
  );
}

function describeMix(data: LoadedCallQueue): string {
  const c = data.queue.counts;
  const parts = [
    c.overdue && `${c.overdue} overdue`,
    c.dueToday && `${c.dueToday} due today`,
    c.activeDeals && `${c.activeDeals} live deal${c.activeDeals === 1 ? '' : 's'}`,
    c.added && `${c.added} added by you`,
    c.newAttempts && `${c.newAttempts} new attempt${c.newAttempts === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return parts.length ? `${parts.join(' · ')}. WDW puts them in order — you make the calls.` : '';
}

/** Remounted by `key` when the stored goal changes, so it always starts from the saved value. */
function GoalEditor({ target, onSave }: { target: number; onSave: (n: number) => Promise<unknown> }) {
  const [text, setText] = useState(String(target));
  const [error, setError] = useState('');
  const dirty = text !== String(target);
  return (
    <form className="calls-goal" onSubmit={(e) => {
      e.preventDefault();
      setError('');
      onSave(Number(text)).catch((err) => setError(err instanceof Error ? err.message : String(err)));
    }}>
      <label htmlFor="calls-goal-input">Daily goal</label>
      <input id="calls-goal-input" type="number" inputMode="numeric" min={DAILY_TARGET_RANGE.min} max={DAILY_TARGET_RANGE.max}
        value={text} onChange={(e) => setText(e.target.value)} />
      {dirty && <button type="submit" className="btn small primary">Save</button>}
      {error && <span className="small calls-save-error" role="alert">{error}</span>}
    </form>
  );
}

function CallMetrics({ counts, total }: {
  counts: LoadedCallQueue['queue']['counts']; total: number;
}) {
  const goal = counts.dailyTarget;
  const pct = Math.min(100, Math.round((counts.completedToday / Math.max(goal, 1)) * 100));
  const tiles: [string, number, string][] = [
    ['Overdue Follow-Ups', counts.overdue, counts.overdue ? 'red' : 'slate'],
    ['Due Today', counts.dueToday, 'amber'],
    ['New Attempts', counts.newAttempts, 'blue'],
    ['Calls Remaining', counts.remaining, 'purple'],
    ['Calls Completed', counts.completedToday, 'green'],
    ['Daily Goal', goal, 'slate'],
  ];
  return (
    <section className="card calls-metrics" aria-label="Today's calls">
      <ul className="calls-tiles">
        {tiles.map(([label, value, tone]) => (
          <li key={label} className={`calls-tile accent-${tone}`}>
            <span className="calls-tile-value">{value}</span>
            <span className="calls-tile-label">{label}</span>
          </li>
        ))}
      </ul>
      <div className="calls-goal-progress">
        <span><strong>{counts.completedToday} / {goal}</strong> calls completed{total > goal ? ` · ${total} on today's list` : ''}</span>
        <div className="calls-bar" role="progressbar" aria-label="Progress toward the daily goal" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={counts.completedToday}>
          <span style={{ width: `${pct}%` }} />
        </div>
      </div>
    </section>
  );
}

function QueueList({ items, rowsById, onCall, onRemove, onBacklog, onClassify }: {
  items: CallQueueItem[];
  rowsById: Map<string, PropertyListRow>;
  /** Mark the ticked leads PPL, or add a source (D-150). */
  onClassify: (propertyIds: string[]) => void;
  onCall: (propertyId: string) => void;
  /** Back to the property list: out of today's Calls only (D-144). */
  onRemove: (propertyIds: string[]) => void;
  /** Out of Calls until added back (D-139). */
  onBacklog: (propertyIds: string[]) => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  if (items.length === 0) return null;
  const ids = items.map((i) => i.propertyId);
  const ticked = ids.filter((id) => picked.has(id));
  const all = ticked.length === ids.length;
  const toggle = (id: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const done = (work: (ids: string[]) => void) => { work(ticked); setPicked(new Set()); };
  return (
    <section className="card calls-queue" aria-label="Today's queue">
      <div className="card-head"><h3>Today's queue <span className="count-badge">{items.length}</span></h3>
        <span className="small muted">In the order WDW will put them in front of you</span></div>
      <SelectionBar count={ticked.length} total={ids.length} all={all} label="queue"
        onToggleAll={() => setPicked(all ? new Set() : new Set(ids))}>
        <button type="button" className="btn small" onClick={() => done(onRemove)}>Back to properties</button>
        <button type="button" className="btn small" onClick={() => done(onBacklog)}>Move to backlog</button>
        <button type="button" className="btn small" onClick={() => done(onClassify)}>Mark as PPL…</button>
      </SelectionBar>
      <ol className="calls-queue-list selectable">
        {items.map((item, i) => (
          <li key={item.propertyId} className={item.skipped ? 'skipped' : !item.window.inWindow ? 'waiting' : ''}>
            <input type="checkbox" className="calls-pick-box" checked={picked.has(item.propertyId)}
              onChange={() => toggle(item.propertyId)} aria-label={`Select ${item.address || 'lead'}`} />
            <span className="calls-queue-n">{i + 1}</span>
            <FavoriteStar propertyId={item.propertyId} favorite={item.favorite}
              label={item.address || 'this lead'} size={16} />
            <span className="calls-queue-main">
              <span className={`pill ${item.mandatory ? 'pill-amber' : 'pill-blue'}`}>{item.label}</span>
              <QueueAddress item={item} />
              <LeadIdentityBadges identity={rowsById.get(item.propertyId)?.identity} max={4} compact />
              <span className="small muted calls-queue-detail">
                {[item.phone?.contactName, item.detail, item.window.note, item.skipped && `Skipped — ${item.skipped.reason}`].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="row calls-queue-actions">
              <button type="button" className="btn small" onClick={() => onCall(item.propertyId)}>Call now</button>
              <button type="button" className="btn small" title="Out of today's calls and back on your property list"
                aria-label={`Remove ${item.address || 'lead'} back to properties`} onClick={() => onRemove([item.propertyId])}>Remove</button>
              <button type="button" className="btn small" title="Out of Calls on every day until you add it back"
                aria-label={`Move ${item.address || 'lead'} to the backlog`} onClick={() => onBacklog([item.propertyId])}>Backlog</button>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function QueueAddress({ item }: { item: CallQueueItem }) {
  return <a className="calls-queue-address" href={`#/properties/${item.propertyId}`} target="_blank" rel="noreferrer">{item.address || 'Property'}</a>;
}

function SummaryGrid({ title, summary }: { title: string; summary: CallSummary }) {
  const cells: [string, string][] = [
    ['Calls', String(summary.calls)], ['Contacts', String(summary.contacts)],
    ['Quality Conversations', String(summary.qualityConversations)], ['Offers', String(summary.offers)],
    ['Follow-Ups Scheduled', String(summary.followUpsScheduled)], ['Not Interested', String(summary.notInterested)],
    ['Contact Rate', formatRate(summary.contactRate)], ['Offer Rate from Contacts', formatRate(summary.offerRateFromContacts)],
  ];
  return (
    <section className="calls-summary" aria-label={title}>
      <h4>{title}</h4>
      <dl>{cells.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </section>
  );
}
