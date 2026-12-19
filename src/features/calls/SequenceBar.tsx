// The dial sequence on screen (D-150). Reads the controller's snapshot; every button is one
// controller command. The countdown re-renders from the clock, never from a counter that could
// drift from the controller's own deadline.

import { useEffect, useState } from 'react';
import type { DialSequenceController, SequenceSnapshot } from '../../services/dialSequence';
import { PAUSE_REASON_TEXT } from '../../services/dialSequence';
import { DISPOSITIONS } from '../../domain/callDispositions';
import { useSequence } from './useSequence';

function useCountdown(controller: DialSequenceController, snap: SequenceSnapshot): number {
  const [, tick] = useState(0);
  const running = !!snap.wrapUp && snap.wrapUp.endsAt !== null;
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => tick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [running]);
  return Math.ceil(controller.remainingMs() / 1000);
}

const STATE_LABELS: Record<SequenceSnapshot['state'], string> = {
  IDLE: 'Not running', STARTING: 'Starting…', READY: 'Ready', DIALING: 'Dialing…', ON_CALL: 'On the call', WRAP_UP: 'Wrap-up',
  SAVING: 'Saving…', PAUSED: 'Paused', STOPPED: 'Stopped', COMPLETE: 'Done', UNCERTAIN: 'Call state unknown',
};

const PHONE_LABELS: Record<SequenceSnapshot['phone'], string> = {
  idle: '', dialing: 'dialing', ringing: 'ringing', connected: 'connected', reconnecting: 'reconnecting…',
  ended: 'call ended', unknown: 'on your phone',
};

export function SequenceBar({ controller, onClose }: { controller: DialSequenceController; onClose: () => void }) {
  const snap = useSequence(controller);
  const seconds = useCountdown(controller, snap);
  const w = snap.wrapUp;
  const inWrap = snap.state === 'WRAP_UP' || (snap.state === 'PAUSED' && (snap.pausedFrom === 'WRAP_UP' || snap.pausedFrom === 'SAVING'));
  const canSave = snap.state === 'WRAP_UP' || (snap.state === 'ON_CALL' && snap.mode === 'ASSISTED');
  const assisted = snap.mode === 'ASSISTED';
  const done = snap.state === 'STOPPED' || snap.state === 'COMPLETE';
  // The operator can always say a call ended when WDW cannot see it: the system phone, a provider
  // call whose state is unknown, or a call still live after Stop (audit F2/F13).
  const canSayEnded = (snap.state === 'ON_CALL' && (assisted || snap.phone === 'unknown' || snap.phone === 'ended'))
    || (!!snap.liveHandoff && (done || snap.state === 'IDLE'));
  const pct = w && w.totalMs > 0 ? Math.max(0, Math.min(100, (controller.remainingMs() / w.totalMs) * 100)) : 0;

  return (
    <section className={`card calls-sequence state-${snap.state.toLowerCase()}`} aria-label="Dial sequence" data-testid="calls-sequence">
      <div className="calls-seq-row">
        <span className={`calls-seq-state pill ${snap.state === 'WRAP_UP' ? 'pill-amber' : snap.state === 'ON_CALL' ? 'pill-green' : snap.state === 'PAUSED' ? 'pill-slate' : 'pill-blue'}`}>
          {STATE_LABELS[snap.state]}{snap.phone !== 'idle' && PHONE_LABELS[snap.phone] ? ` · ${PHONE_LABELS[snap.phone]}` : ''}
        </span>
        {inWrap && w && (
          <span className="calls-seq-clock" aria-label={`${seconds} seconds of wrap-up left`}>
            <strong className={seconds <= 10 ? 'soon' : ''}>{w.held ? 'Held' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</strong>
            <span className="calls-seq-meter" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
          </span>
        )}
        {snap.staged && (
          <span className="pill pill-purple calls-seq-staged">Outcome: {DISPOSITIONS[snap.staged.kind].label}
            <button type="button" className="link-btn small" onClick={() => controller.clearStaged()} aria-label="Clear the staged outcome">change</button>
          </span>
        )}
        <span className="calls-seq-spacer" />
        <div className="row calls-seq-actions">
          {canSayEnded && (
            <button type="button" className="btn small primary" onClick={() => controller.callEnded()}>Call ended</button>
          )}
          {snap.state === 'ON_CALL' && !assisted && snap.phone !== 'unknown' && (
            <button type="button" className="btn small danger" onClick={() => void controller.hangUp()}>Hang up</button>
          )}
          {inWrap && <button type="button" className="btn small" onClick={() => controller.extend()}>+30 s</button>}
          {snap.state === 'WRAP_UP' && w && !w.held && <button type="button" className="btn small" onClick={() => controller.hold()}>Hold for notes</button>}
          {snap.state === 'WRAP_UP' && w?.held && snap.blocked === '' && <button type="button" className="btn small" onClick={() => controller.releaseHold()}>Restart timer</button>}
          {canSave && (
            <button type="button" className="btn small primary" disabled={!snap.staged}
              title={snap.staged ? '' : 'Choose an outcome below first'}
              onClick={() => void (snap.blocked === 'SAVE_FAILED' ? controller.retrySave() : controller.saveAndNext())}>
              {snap.blocked === 'SAVE_FAILED' ? 'Retry save' : assisted ? 'Save & next lead' : 'Save & dial next'}
            </button>
          )}
          {snap.state === 'PAUSED'
            ? <button type="button" className="btn small primary" onClick={() => void controller.resume()}>Resume</button>
            : !done && <button type="button" className="btn small" onClick={() => controller.pause()}>Pause</button>}
          {!done && <button type="button" className="btn small" onClick={() => controller.stop()}>Stop</button>}
          {done && !snap.liveHandoff && <button type="button" className="btn small" onClick={onClose}>Close sequence</button>}
        </div>
      </div>
      {/* One live region: what just happened, or what is needed. Announced, never stealing focus. */}
      <p className={`small calls-seq-message${snap.blocked ? ' warn' : ''}`} role="status" aria-live="polite">
        {snap.state === 'PAUSED' && snap.pausedReason && snap.message !== PAUSE_REASON_TEXT[snap.pausedReason]
          ? `${PAUSE_REASON_TEXT[snap.pausedReason]} ` : ''}
        {snap.message}
      </p>
      {snap.error && <p className="small notice error" role="alert" style={{ margin: '4px 0 0' }}>{snap.error}</p>}
      {!snap.exclusive && snap.state !== 'IDLE' && (
        <p className="small notice warn" style={{ margin: '4px 0 0' }}>This browser cannot stop a second WDW tab from dialing. Keep Calls open in one tab only.</p>
      )}
      {snap.next && (snap.state === 'WRAP_UP' || snap.state === 'ON_CALL' || snap.state === 'SAVING') && (
        <p className="small muted calls-seq-next">Next: {snap.next.address} · {snap.next.contactName} · {snap.next.label}</p>
      )}
      {assisted && snap.autoDialBlockedReason && snap.state === 'READY' && (
        <p className="small muted calls-seq-next">Auto-dial is off with your phone: press Call when you are ready.</p>
      )}
      {snap.skipped.length > 0 && (
        <details className="small calls-seq-skipped">
          <summary>Skipped before dialing ({snap.skipped.length})</summary>
          <ul>{snap.skipped.map((s) => <li key={`${s.propertyId}-${s.reason}`}>{s.address}: {s.reason}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
