// How the call ended — pinned under the calling workspace (D-127).
//
// Six common endings are one press each (keys 1–6). No Answer, Voicemail, Wrong Number and
// Disconnected save immediately; the rest open a short inline form — never a modal over the
// seller's details — with the follow-up presets already chosen. Nothing advances to the next
// seller until the save has landed, and a failed save keeps every field so Retry is one press.

import { useEffect, useRef, useState } from 'react';
import {
  DISPOSITIONS, FOLLOW_UP_PRESETS, PRIMARY_DISPOSITIONS, SECONDARY_DISPOSITIONS,
  type DispositionKind, type FollowUpPreset,
} from '../../domain/callDispositions';
import { canHoldQualityConversation } from '../../domain/callOutcomes';
import type { ContactRole } from '../../domain/types';
import { parseCurrencyToCents, formatCents } from '../../domain/money';
import { formatAway } from '../conversations/useReturnFromDialer';
import type { RecordDispositionInput } from '../../services/callWorkspaceService';

export type DispositionChoice = RecordDispositionInput['choice'];

export function DispositionBar({
  role, maoCents, awayMs, busy, error, onSubmit, onDismissReturn, stageMode = false, stagedKind = null, onCallEnded,
}: {
  role: ContactRole;
  maoCents: number | null;
  awayMs: number | null;
  busy: boolean;
  error: string;
  onSubmit: (choice: DispositionChoice) => void;
  onDismissReturn: () => void;
  /**
   * D-150: a dial sequence is running — a choice is STAGED (it saves when wrap-up ends or on
   * Save & next), so nothing leaves the screen the moment an ending is clicked.
   */
  stageMode?: boolean;
  /** The outcome currently staged, highlighted. */
  stagedKind?: DispositionKind | null;
  /** System phone: the return from the phone offers "Call ended" to start wrap-up. */
  onCallEnded?: () => void;
}) {
  const [open, setOpen] = useState<DispositionKind | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [preset, setPreset] = useState<FollowUpPreset>('DAYS_3');
  const [customDueAt, setCustomDueAt] = useState('');
  const [reason, setReason] = useState('');
  const [quality, setQuality] = useState(false);
  const [callback, setCallback] = useState(false);
  const [offerText, setOfferText] = useState('');
  const [notInterested, setNotInterested] = useState<'CLOSE' | 'NURTURE'>('CLOSE');
  const [localError, setLocalError] = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  const choose = (kind: DispositionKind) => {
    setMoreOpen(false);
    setLocalError('');
    const meta = DISPOSITIONS[kind];
    if (meta.form === 'INSTANT') {
      setOpen(null);
      onSubmit({ kind });
      return;
    }
    setOpen(kind);
    setPreset(meta.defaultPreset);
    setCustomDueAt('');
    setReason('');
    setQuality(meta.qualityDefault && canHoldQualityConversation(role));
    setCallback(kind === 'CALL_BACK_LATER');
    setOfferText('');
    setNotInterested('CLOSE');
  };

  // Keys 1–6 press the primary buttons — only when the operator is not typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      if (e.key === 'Escape') { setOpen(null); setMoreOpen(false); return; }
      const index = Number(e.key) - 1;
      if (open === null && index >= 0 && index < PRIMARY_DISPOSITIONS.length) {
        e.preventDefault();
        choose(PRIMARY_DISPOSITIONS[index]!);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (open) formRef.current?.querySelector<HTMLElement>('input:not([type=radio]):not([type=checkbox]), textarea')?.focus();
  }, [open]);

  const submitOpen = () => {
    if (!open) return;
    const meta = DISPOSITIONS[open];
    let offerCents: number | undefined;
    if (meta.form === 'OFFER') {
      const cents = parseCurrencyToCents(offerText);
      if (cents === null || cents <= 0) { setLocalError('Enter the offer amount you put to them.'); return; }
      offerCents = cents;
    }
    // A missing answer is not a failed save: it is caught here, so "Retry save" only ever means
    // a write that did not land.
    if (meta.form === 'REASON' && !reason.trim()) {
      setLocalError(open === 'DNC' ? 'Say why this contact is do-not-call.' : 'Describe what happened on the call.');
      return;
    }
    if (preset === 'CUSTOM' && showsSchedule(open, notInterested) && !customDueAt) {
      setLocalError('Choose the date and time for the next call.');
      return;
    }
    setLocalError('');
    onSubmit({
      kind: open, preset, customDueAt, reason, qualityConversation: quality,
      callbackRequested: callback, notInterestedAction: notInterested,
      ...(offerCents !== undefined ? { offerCents } : {}),
    });
    // Staged, not saved: the form closes and the choice shows on the sequence bar (D-150).
    if (stageMode) setOpen(null);
  };

  const meta = open ? DISPOSITIONS[open] : null;

  return (
    <div className="calls-dispositions" aria-label="Call outcome">
      {awayMs !== null && !open && (
        <div className="notice info calls-return" role="status">
          <span>Back from the phone — away {formatAway(awayMs)}. How did the call end? The app cannot see your phone, so if the call is still going, carry on.</span>
          {onCallEnded && <button type="button" className="btn small primary" onClick={onCallEnded}>Call ended — start wrap-up</button>}
          <button type="button" className="btn small" onClick={onDismissReturn}>Still on the call</button>
        </div>
      )}
      {meta && open && (
        <form ref={formRef} className="calls-dispo-form" onSubmit={(e) => { e.preventDefault(); submitOpen(); }}
          aria-label={`${meta.label} details`}>
          <div className="row between">
            <strong>{meta.label}</strong>
            <span className="small muted">{meta.hint}</span>
          </div>
          {meta.form === 'OFFER' && (
            <div className="calls-offer-row">
              <label className="calls-inline-field">Offer amount
                <input inputMode="decimal" placeholder="$" value={offerText} onChange={(e) => setOfferText(e.target.value)} aria-label="Offer amount" />
              </label>
              {maoCents !== null && (
                <button type="button" className="btn small" onClick={() => setOfferText(String(Math.round(maoCents / 100)))}>
                  Use MAO {formatCents(maoCents)}
                </button>
              )}
            </div>
          )}
          {meta.form === 'CLOSE_OR_NURTURE' && (
            <div className="calls-choice" role="radiogroup" aria-label="What happens to this lead">
              <label><input type="radio" checked={notInterested === 'CLOSE'} onChange={() => setNotInterested('CLOSE')} /> Close the lead (moves to Dead)</label>
              <label><input type="radio" checked={notInterested === 'NURTURE'} onChange={() => setNotInterested('NURTURE')} /> Check back later</label>
            </div>
          )}
          {showsSchedule(open, notInterested) && (
            <div className="calls-presets" role="radiogroup" aria-label="Next call">
              {FOLLOW_UP_PRESETS.map((p) => (
                <button key={p.preset} type="button" role="radio" aria-checked={preset === p.preset}
                  className={`btn small${preset === p.preset ? ' primary' : ''}`} onClick={() => setPreset(p.preset)}>
                  {p.label}
                </button>
              ))}
              {preset === 'CUSTOM' && (
                <input type="datetime-local" aria-label="Custom follow-up date and time" value={customDueAt}
                  onChange={(e) => setCustomDueAt(e.target.value)} className="calls-custom-date" />
              )}
            </div>
          )}
          <label className="calls-inline-field calls-reason">
            {meta.form === 'REASON' ? (open === 'DNC' ? 'Why (required)' : 'What happened (required)') : 'Reason / note (optional)'}
            <input value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder={open === 'FOLLOW_UP' ? 'Seller requested callback after speaking with spouse.' : ''} />
          </label>
          <div className="row calls-checks">
            {open === 'FOLLOW_UP' && (
              <label className="calls-check"><input type="checkbox" checked={callback} onChange={(e) => { setCallback(e.target.checked); if (e.target.checked) setQuality(false); }} /> They asked for this callback</label>
            )}
            {canHoldQualityConversation(role) && open !== 'DNC' && open !== 'CALL_BACK_LATER' && (
              <label className="calls-check"><input type="checkbox" checked={quality} disabled={callback} onChange={(e) => setQuality(e.target.checked)} /> Quality conversation — learned real motivation, property or deal information</label>
            )}
          </div>
          {open === 'CONTRACT' && <p className="small muted">Once it is signed, record the contract with its signing date on the property's Contract tab — that is what moves it Under Contract.</p>}
          {open === 'DNC' && <p className="small">This suppresses every outreach task on the property and removes it from future call queues.</p>}
          <div className="row calls-form-actions">
            <button type="submit" className={`btn ${open === 'DNC' ? 'danger' : 'primary'}`} disabled={busy}>
              {busy ? 'Saving…' : stageMode ? 'Use this outcome' : error ? 'Retry save' : 'Save & next'}
            </button>
            <button type="button" className="btn" onClick={() => { setOpen(null); setLocalError(''); }} disabled={busy}>Back</button>
          </div>
        </form>
      )}
      {localError && <p className="notice warn calls-dispo-error" role="alert">{localError}</p>}
      {!localError && error && <p className="notice error calls-dispo-error" role="alert">{error} Nothing has moved on — your notes are kept.</p>}
      <div className="calls-dispo-buttons">
        {PRIMARY_DISPOSITIONS.map((kind, i) => (
          <button key={kind} type="button" disabled={busy}
            className={`calls-dispo dispo-${kind.toLowerCase()}${open === kind || stagedKind === kind ? ' active' : ''}`}
            aria-pressed={stageMode ? stagedKind === kind : undefined}
            onClick={() => choose(kind)} aria-keyshortcuts={String(i + 1)}>
            <span className="calls-dispo-key" aria-hidden="true">{i + 1}</span>
            {DISPOSITIONS[kind].label}
          </button>
        ))}
        <div className="control-anchor">
          <button type="button" className="calls-dispo calls-dispo-more" aria-expanded={moreOpen} disabled={busy}
            onClick={() => setMoreOpen((o) => !o)}>More ▾</button>
          {moreOpen && (
            <div className="popover popover-end calls-more-menu" role="menu">
              {SECONDARY_DISPOSITIONS.map((kind) => (
                <button key={kind} type="button" role="menuitem" className="option" onClick={() => choose(kind)}>
                  <span><span className="option-label">{DISPOSITIONS[kind].label}</span><span className="option-hint">{DISPOSITIONS[kind].hint}</span></span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function showsSchedule(kind: DispositionKind, notInterested: 'CLOSE' | 'NURTURE'): boolean {
  const form = DISPOSITIONS[kind].form;
  if (form === 'CLOSE_OR_NURTURE') return notInterested === 'NURTURE';
  return form === 'SCHEDULE' || form === 'OFFER' || kind === 'OTHER';
}
