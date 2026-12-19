// One seller at a time (D-127). Mounted with `key={propertyId}`, so moving to the next lead
// starts from clean state and nothing typed about one seller can be saved against another.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '../../app/hooks';
import type { CallQueueItem } from '../../domain/callQueue';
import type { PropertyListRow } from '../../domain/propertyList';
import type { StoreName } from '../../storage/indexeddb/db';
import {
  SKIP_REASONS, beginDial, loadCallContext, moveToBacklog, recordDialLifecycle, recordDisposition, saveLiveNotes, skipLead,
  type RecordDispositionResult,
} from '../../services/callWorkspaceService';
import { prefetchCallContext } from './contextCache';
import { activeProvider } from '../../services/telephony';
import { readFormDraft, writeFormDraft, clearFormDraft } from '../../app/formDraft';
import { useReturnFromDialer } from '../conversations/useReturnFromDialer';
import { ContactPanel, HistoryPanel, KeyNotes, LiveNotes, PropertyPanel, TalkingPoints, type SelectedPhone } from './LeadPanels';
import { DispositionBar, type DispositionChoice } from './DispositionBar';
import type { DialSequenceController } from '../../services/dialSequence';
import { LeadSourceDialog } from '../../components/LeadSourceActions';
import { useOptionalSequence } from './useSequence';

const CONTEXT_STORES: StoreName[] = [
  'properties', 'contacts', 'propertyContactRoles', 'callSessions', 'offerEvents', 'followUpTasks',
  'timelineEvents', 'distressSignals', 'dealWorkspaceStates', 'comps', 'analysisRuns', 'valuationInputs',
];

const NOTES_SAVE_MS = 700;

/**
 * Keyboard focus across a lead change (audit F14). The outgoing call screen notes that it held
 * focus (or lost it to nothing while saving); the incoming one takes it — onto its "Call N of M"
 * heading — only if focus is now nowhere: it never takes focus from a dialog, the header, or
 * anything else the operator moved to.
 */
let focusFollowsNextLeadAt = 0;
/** A hand-off older than this is not a lead change (the operator left Calls): it is dropped. */
const FOCUS_HANDOFF_MS = 5_000;

function focusIsNowhere(): boolean {
  const a = document.activeElement;
  return !a || a === document.body || a === document.documentElement;
}

function modalOpen(): boolean {
  return !!document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]');
}

export function CallWorkspace({
  item, row, sittingId, operatorId, position, total, onRecorded, onPause, onEnd, sequence, leadShownAtOverride,
  dialGuard, onManualHandoff, onManualCallEnded, liveManualAt = null,
}: {
  item: CallQueueItem;
  row: PropertyListRow | undefined;
  sittingId: string;
  operatorId: string;
  position: number;
  total: number;
  onRecorded: (result: RecordDispositionResult, propertyId: string) => void;
  onPause: () => void;
  onEnd: () => void;
  /** D-150: when a dial sequence drives this lead, outcomes are staged and it saves on wrap-up. */
  sequence?: DialSequenceController;
  /** The sequence's own "lead shown at", so its retry anchor and this screen's agree. */
  leadShownAtOverride?: string;
  /** Manual calling: why a dial may not happen now (a live call elsewhere, another tab dialing). */
  dialGuard?: () => Promise<string>;
  /** Manual calling: the phone has the number — nothing else may dial until it is said to have ended. */
  onManualHandoff?: (h: { propertyId: string; address: string; callSessionId: string }) => void;
  /** Manual calling: the operator said that call ended. */
  onManualCallEnded?: () => void;
  /** A manual call to THIS lead still on the phone (it survives this screen remounting). */
  liveManualAt?: number | null;
}) {
  const ownShownAt = useMemo(() => new Date().toISOString(), []);
  const leadShownAt = leadShownAtOverride || ownShownAt;
  const snap = useOptionalSequence(sequence);
  const [selected, setSelected] = useState<SelectedPhone>({
    contactId: item.phone?.contactId ?? '', role: item.phone?.role ?? 'SELLER', number: item.phone?.number ?? '',
  });
  // Manual calling: the call placed from this screen, until it is closed out or said to have ended.
  const [manualAttempt, setManualAttempt] = useState<(SelectedPhone & { at: number; callSessionId: string }) | null>(null);
  // The person this screen is ABOUT (audit F8): before a call, whoever is selected; once a call is
  // placed — by the sequence or by hand — the person dialled, whatever is selected afterwards.
  const seqLead = snap?.current && snap.current.item.propertyId === item.propertyId ? snap.current : null;
  const seqPinned = !!seqLead && !!snap && (seqLead.handedOffAt !== null
    || ['DIALING', 'ON_CALL', 'WRAP_UP', 'SAVING'].includes(snap.state)
    || (snap.state === 'PAUSED' && snap.pausedFrom !== 'READY' && snap.pausedFrom !== ''));
  const attempt: SelectedPhone = seqPinned && seqLead
    ? { contactId: seqLead.contactId, role: seqLead.role, number: seqLead.number }
    : manualAttempt ?? selected;
  // A manual call placed from an earlier mount of this screen is still on the phone.
  const manualLive = !!manualAttempt || liveManualAt !== null;
  const selectionLocked = seqPinned
    ? `Locked to the call placed to ${attempt.number} until it is saved.`
    : manualAttempt ? `Locked to the call placed to ${manualAttempt.number}. Say it ended to call again or choose another number.`
      : liveManualAt !== null ? `A call placed at ${new Date(liveManualAt).toLocaleTimeString()} has not been said to have ended.` : '';
  // The script follows the person on the call — selected, then dialled (D-150): switching from
  // the agent's number to the owner's brings up the seller script and the seller outcomes.
  const role = attempt.role;
  const firstLoad = useRef(true);
  const { data: context, error: loadError } = useQuery(() => {
    // The first read may already be in flight from the prefetch; later reads are store changes
    // and must see the fresh records.
    if (firstLoad.current) { firstLoad.current = false; return prefetchCallContext(item.propertyId, operatorId, sittingId, role); }
    return loadCallContext(item.propertyId, operatorId, sittingId, role);
  }, [item.propertyId, sittingId, role], CONTEXT_STORES);

  // ---- live notes: this device first (instantly), then the open call record ----
  const draftKey = `wdw-calls-notes:${sittingId}:${item.propertyId}`;
  const [notes, setNotes] = useState(() => readFormDraft<string>(draftKey) ?? '');
  const [notesSavedAt, setNotesSavedAt] = useState('');
  const [notesError, setNotesError] = useState('');
  const openCallId = context?.openCall?.id ?? '';
  // A refresh mid-call brings back what was saved on the call when this device has nothing.
  // Adjusted during render, once, the first time the context arrives.
  const [restored, setRestored] = useState(false);
  if (!restored && context) {
    setRestored(true);
    if (!notes && context.openCall?.rawNotes) setNotes(context.openCall.rawNotes);
  }
  // The latest text, the last keystroke and an open IME composition — what the sequence asks
  // before it seals notes on a timer (D-150), read from refs so they are current, not last render's.
  const notesRef = useRef(notes);
  useEffect(() => { notesRef.current = notes; }, [notes]);
  const lastInputRef = useRef(0);
  const composingRef = useRef(false);
  const changeNotes = (value: string) => {
    lastInputRef.current = Date.now();
    notesRef.current = value;
    setNotes(value);
    if (value) writeFormDraft(draftKey, value); else clearFormDraft(draftKey);
  };
  useEffect(() => {
    if (!openCallId) return;
    const timer = window.setTimeout(() => {
      saveLiveNotes(openCallId, notes, operatorId)
        .then((s) => { setNotesSavedAt(s.updatedAt); setNotesError(''); })
        .catch((e) => setNotesError(e instanceof Error ? e.message : String(e)));
    }, NOTES_SAVE_MS);
    return () => window.clearTimeout(timer);
  }, [notes, openCallId, operatorId]);

  // Lend the sequence what it needs from this screen, for as long as this lead is on it.
  const selectedRef = useRef(selected);
  const contextRef = useRef(context);
  useEffect(() => { selectedRef.current = selected; contextRef.current = context; }, [selected, context]);
  useEffect(() => {
    if (!sequence) return undefined;
    return sequence.attachWorkspace({
      propertyId: item.propertyId,
      flushNotes: async () => {
        const text = notesRef.current;
        writeFormDraft(draftKey, text);
        // The open record may still be a keystroke behind its 700ms autosave: save it now.
        const fresh = contextRef.current?.openCall?.id;
        if (fresh) await saveLiveNotes(fresh, text, operatorId).catch(() => {});
        return text;
      },
      isComposing: () => composingRef.current,
      lastInputAt: () => lastInputRef.current,
      selection: () => {
        const sel = selectedRef.current;
        const usable = (contextRef.current?.contacts ?? []).flatMap((c) => (c.contact.doNotContact ? [] : c.phones.filter((p) => !p.bad)));
        return { ...sel, hasOtherNumber: usable.some((p) => p.number !== sel.number) };
      },
      // Only the revision that was saved is cleared (audit F4): a newer draft — this screen's or a
      // later screen's for the same lead — stays.
      clearDraft: (savedText?: string) => {
        const onDevice = readFormDraft<string>(draftKey) ?? '';
        if (savedText === undefined || !onDevice || onDevice.trim() === savedText.trim()) clearFormDraft(draftKey);
      },
    });
  }, [sequence, item.propertyId, draftKey, operatorId]);

  // ---- dialling ----
  const [dialing, setDialing] = useState(false);
  const dialingRef = useRef(false);
  const [callError, setCallError] = useState('');
  const [dialedAt, setDialedAt] = useState<number | null>(null);
  const [awayMs, setAwayMs] = useState<number | null>(null);
  const [confirmRedial, setConfirmRedial] = useState(false);
  // One key per deliberate press (audit F11), kept only to retry a press that never reached the phone.
  const pressKeyRef = useRef('');
  const call = async () => {
    if (!selected.number) return;
    if (sequence) { void sequence.callCurrent(); return; }
    if (dialingRef.current || manualLive) return; // a double click, or a call already placed
    dialingRef.current = true;
    setDialing(true); setCallError('');
    try {
      const blocked = dialGuard ? await dialGuard() : '';
      if (blocked) { setCallError(blocked); return; }
      if (!pressKeyRef.current) pressKeyRef.current = `manual:${sittingId}:${item.propertyId}:${Date.now()}`;
      const provider = activeProvider();
      const session = await beginDial({
        item, contactId: selected.contactId, role: selected.role, phoneNumber: selected.number,
        sittingId, operatorId, providerId: provider.id, attemptKey: pressKeyRef.current,
      });
      if (session.handedOffAt) { setManualAttempt({ ...selected, at: Date.now(), callSessionId: session.id }); return; }
      if (notes) await saveLiveNotes(session.id, notes, operatorId);
      const who = context?.contacts.find((c) => c.contact.id === selected.contactId)?.contact;
      const result = await provider.dial({
        number: selected.number, attemptId: session.id,
        displayName: who ? `${who.firstName} ${who.lastName}`.trim() || who.company : '',
      });
      if (!result.handedOff) { setCallError(result.error || 'That number cannot be dialled. Check it on the property.'); return; }
      // The phone has it: pinned to this person and number, and stamped — every dialing flow (F11).
      pressKeyRef.current = '';
      const at = Date.now();
      setManualAttempt({ ...selected, at, callSessionId: session.id });
      setDialedAt(at); setAwayMs(null);
      onManualHandoff?.({ propertyId: item.propertyId, address: item.address, callSessionId: session.id });
      await recordDialLifecycle(session.id, { providerId: provider.id, handedOffAt: new Date(at).toISOString() }, operatorId)
        .catch((e) => setCallError(`The call went through, but WDW could not record it (${e instanceof Error ? e.message : String(e)}). Save the outcome as usual.`));
    } catch (e) {
      setCallError(e instanceof Error ? e.message : String(e));
    } finally {
      dialingRef.current = false;
      setDialing(false);
    }
  };
  /** Manual calling: the operator confirms the last call is over, to dial again or choose another number. */
  const endManualCall = () => {
    setManualAttempt(null); setConfirmRedial(false); setDialedAt(null); setAwayMs(null);
    onManualCallEnded?.();
  };

  // ---- disposition ----
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  // Under the sequence the hand-off time is the sequence's; the return is only a cue (D-150).
  const seqDialedAt = snap?.state === 'ON_CALL' && snap.mode === 'ASSISTED' ? (snap.current?.handedOffAt ?? null) : null;
  useReturnFromDialer({ dialedAt: dialedAt ?? seqDialedAt, enabled: !saving, onReturn: setAwayMs });
  const submit = async (choice: DispositionChoice) => {
    // Under a sequence an outcome is STAGED: it saves when wrap-up ends or on Save & next (D-150).
    if (sequence) { sequence.stage(choice); return; }
    if (saving || !context) return;
    setSaving(true); setSaveError('');
    const usable = context.contacts.flatMap((c) => (c.contact.doNotContact ? [] : c.phones.filter((p) => !p.bad)));
    const sealedText = notesRef.current;
    try {
      // The outcome is about the person dialled (audit F8); the service pins it to the open attempt too.
      const result = await recordDisposition({
        item, contactId: attempt.contactId, role: attempt.role, phoneNumber: attempt.number,
        hasOtherNumber: usable.some((p) => p.number !== attempt.number), sittingId, operatorId,
        liveNotes: sealedText, leadShownAt, choice,
      });
      // The notes were read-only while saving; clear only the revision that was saved.
      if ((readFormDraft<string>(draftKey) ?? '').trim() === sealedText.trim()) clearFormDraft(draftKey);
      setNotes('');
      setSaving(false);
      setManualAttempt(null);
      onRecorded(result, item.propertyId);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  // ---- skip ----
  const [skipOpen, setSkipOpen] = useState(false);
  const [skipReason, setSkipReason] = useState<string>(SKIP_REASONS[0]);
  const [skipOther, setSkipOther] = useState('');
  const [skipError, setSkipError] = useState('');
  const skip = async () => {
    const reason = skipReason === 'Other' ? skipOther.trim() : skipReason;
    try {
      await skipLead({ propertyId: item.propertyId, reason, operatorId });
      setSkipOpen(false);
    } catch (e) {
      setSkipError(e instanceof Error ? e.message : String(e));
    }
  };

  const pct = total > 0 ? Math.round(((position - 1) / total) * 100) : 0;
  const [classify, setClassify] = useState(false);
  const [classifyNotice, setClassifyNotice] = useState('');
  const seqBusy = !!snap && (snap.state === 'SAVING');
  const notesLocked = seqBusy || saving;
  const seqDialing = !!snap && snap.state === 'DIALING';

  // ---- keyboard focus across the lead change (audit F14) ----
  const rootRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const hadFocusRef = useRef(false);
  useLayoutEffect(() => {
    if (focusFollowsNextLeadAt) {
      const fresh = Date.now() - focusFollowsNextLeadAt < FOCUS_HANDOFF_MS;
      focusFollowsNextLeadAt = 0;
      if (fresh && focusIsNowhere() && !modalOpen()) headingRef.current?.focus();
    }
    const root = rootRef.current;
    const onIn = () => { hadFocusRef.current = true; };
    // Focus moving to another element outside leaves the screen; focus lost to nothing (a control
    // disabled while saving) does not.
    const onOut = (e: FocusEvent) => {
      const to = e.relatedTarget as Node | null;
      if (to && root && !root.contains(to)) hadFocusRef.current = false;
    };
    root?.addEventListener('focusin', onIn);
    root?.addEventListener('focusout', onOut);
    return () => {
      root?.removeEventListener('focusin', onIn);
      root?.removeEventListener('focusout', onOut);
      const inside = !!root && root.contains(document.activeElement);
      if (inside || (hadFocusRef.current && focusIsNowhere())) focusFollowsNextLeadAt = Date.now();
    };
  }, []);

  return (
    <section className="calls-session" aria-label="Calling session" ref={rootRef}>
      <div className="card calls-session-bar">
        <div className="calls-session-progress">
          <h2 className="calls-position" tabIndex={-1} ref={headingRef}>Call {position} of {total}<span className="sr-only">: {item.address}</span></h2>
          <span className="pill pill-amber calls-reason-pill">{item.label}</span>
          {item.detail && <span className="small muted calls-reason-detail">{item.detail}</span>}
          <div className="calls-bar" role="progressbar" aria-label="Today's calls" aria-valuemin={0} aria-valuemax={total} aria-valuenow={position - 1}>
            <span style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="row calls-session-actions">
          <div className="control-anchor">
            <button type="button" className="btn small" aria-expanded={skipOpen} onClick={() => setSkipOpen((o) => !o)} disabled={saving}>Skip</button>
            {skipOpen && (
              <div className="popover popover-end calls-skip" role="dialog" aria-label="Skip this lead">
                <div className="popover-title">Why skip?</div>
                <select aria-label="Skip reason" value={skipReason} onChange={(e) => setSkipReason(e.target.value)}>
                  {SKIP_REASONS.map((r) => <option key={r}>{r}</option>)}
                </select>
                {skipReason === 'Other' && <input aria-label="Other skip reason" value={skipOther} onChange={(e) => setSkipOther(e.target.value)} placeholder="Reason" />}
                {skipError && <p className="small calls-save-error">{skipError}</p>}
                <p className="small muted">It stays in today's list, last, with this reason.</p>
                <div className="popover-actions">
                  <button type="button" className="btn small" onClick={() => setSkipOpen(false)}>Cancel</button>
                  <button type="button" className="btn small primary" onClick={() => void skip()}>Skip lead</button>
                </div>
              </div>
            )}
          </div>
          <button type="button" className="btn small" disabled={saving}
            title="Take this lead out of Calls until you add it back"
            onClick={() => void moveToBacklog([item.propertyId], operatorId).catch((e) => setSkipError(e instanceof Error ? e.message : String(e)))}>
            Move to backlog
          </button>
          <button type="button" className="btn small" onClick={() => setClassify(true)} title="Mark this lead as PPL, or add a source">Mark as PPL…</button>
          {!sequence && <button type="button" className="btn small" onClick={onPause} disabled={saving}>Pause</button>}
          <button type="button" className="btn small" onClick={onEnd} disabled={saving || seqBusy}>End session</button>
        </div>
      </div>
      {classifyNotice && <p className="notice ok small" role="status">{classifyNotice}</p>}
      {classify && (
        <LeadSourceDialog propertyIds={[item.propertyId]} operatorId={operatorId} origin="CALLS"
          onClose={() => setClassify(false)} onDone={setClassifyNotice} />
      )}

      {!item.window.inWindow && (
        <p className="notice warn calls-window">{item.window.note} — outside your calling hours. You chose this lead; call only if that is right.</p>
      )}
      {loadError && <p className="notice error">Could not load this lead: {loadError}</p>}
      {!context ? (
        <div className="card calls-loading"><p className="muted">Loading seller…</p></div>
      ) : (
        <div className="calls-grid">
          <PropertyPanel context={context} row={row} />
          <div className="calls-center">
            <ContactPanel context={context} item={item} selected={seqPinned || manualAttempt ? attempt : selected} onSelect={setSelected}
              onCall={() => void call()} calling={dialing || seqDialing}
              callError={callError || (snap?.error ?? '')}
              dialedAt={dialedAt ?? (snap && snap.phone !== 'idle' ? (snap.current?.handedOffAt ?? null) : null)}
              callDisabled={(!!snap && (snap.state !== 'READY' || !!snap.liveHandoff)) || manualLive}
              selectionLocked={selectionLocked}
              callLabel={manualLive ? 'Call placed' : undefined}>
              {manualLive && !confirmRedial && (
                <button type="button" className="link-btn small calls-redial" onClick={() => setConfirmRedial(true)}>
                  Call again or choose another number…
                </button>
              )}
              {manualLive && confirmRedial && (
                <div className="notice warn small calls-redial-confirm" role="group" aria-label="Confirm the last call ended">
                  Has the call{manualAttempt ? ` to ${manualAttempt.number}` : ''} ended? A new call is a new attempt on the record.
                  <div className="row" style={{ marginTop: 6 }}>
                    <button type="button" className="btn small primary" onClick={endManualCall}>Yes — it ended</button>
                    <button type="button" className="btn small" onClick={() => setConfirmRedial(false)}>Not yet</button>
                  </div>
                </div>
              )}
            </ContactPanel>
            <LiveNotes value={notes} onChange={changeNotes} savedAt={notesSavedAt} saveError={notesError} locked={notesLocked}
              onCompositionChange={(on) => { composingRef.current = on; lastInputRef.current = Date.now(); }} />
            <KeyNotes context={context} />
            <TalkingPoints context={context} item={item} person={attempt.contactId ? { contactId: attempt.contactId, role: attempt.role } : null} />
          </div>
          <HistoryPanel context={context} row={row} />
        </div>
      )}

      <DispositionBar role={attempt.role} maoCents={context?.dealNumbers?.mao.maoCents ?? null}
        awayMs={awayMs} busy={saving || seqBusy || !context} error={saveError}
        onSubmit={(choice) => void submit(choice)} onDismissReturn={() => setAwayMs(null)}
        stageMode={!!sequence} stagedKind={snap?.staged?.kind ?? null}
        onCallEnded={snap && snap.state === 'ON_CALL' && snap.mode === 'ASSISTED' ? () => { sequence!.callEnded(); setAwayMs(null); } : undefined} />
    </section>
  );
}
