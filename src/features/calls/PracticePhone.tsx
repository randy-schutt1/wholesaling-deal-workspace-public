// The practice workspace's simulated phone (owner request 2026-10-03). On a computer it looks like what
// macOS shows when WDW hands a number to the iPhone: a "Call … using iPhone" prompt, then the small call
// window — ringing, a timer once answered, Mute and End. At phone width it is a full-screen call, like the
// iPhone's own. Nothing is dialled: the window only plays the steps, and hanging up returns to WDW the way a
// real hang-up does.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { practicePhone, type PracticeCallState } from '../../services/practicePhone';
import { isPracticeBuild } from '../../services/practiceMode';

function pretty(number: string): string {
  const d = number.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : number;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts.slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') : '#';
}

function useElapsed(since: number): string {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!since) return undefined;
    const update = () => setNow(Date.now());
    const first = window.setTimeout(update, 0);
    const t = window.setInterval(update, 500);
    return () => { window.clearTimeout(first); window.clearInterval(t); };
  }, [since]);
  if (!since) return '';
  const s = now ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function statusLine(c: PracticeCallState, elapsed: string): string {
  switch (c.phase) {
    case 'calling': return 'Calling…';
    case 'ringing': return 'Ringing…';
    case 'connected': return elapsed;
    case 'voicemail': return 'Voicemail — leave your message after the tone';
    case 'no-answer': return 'No answer';
    default: return '';
  }
}

export function PracticePhone() {
  const call = useSyncExternalStore(practicePhone.subscribe, practicePhone.getSnapshot, practicePhone.getSnapshot);
  const elapsed = useElapsed(call.connectedAt);
  // Escape cancels the prompt, as it does on the Mac; it never hangs up a call by accident.
  useEffect(() => {
    if (call.phase !== 'confirm') return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') practicePhone.end(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [call.phase]);
  if (!isPracticeBuild() || call.phase === 'idle') return null;
  const who = call.name || pretty(call.number);
  const ringingish = call.phase === 'calling' || call.phase === 'ringing';

  if (call.phase === 'confirm') {
    return (
      <div className="pphone-layer" data-testid="practice-phone">
        <div className="pphone-prompt" role="dialog" aria-label="Call using iPhone">
          <div className="pphone-app"><span className="pphone-app-icon" aria-hidden="true">✆</span> FaceTime</div>
          <p className="pphone-prompt-title">Call {pretty(call.number)}</p>
          <p className="pphone-prompt-sub">{call.name ? `${call.name} · ` : ''}using iPhone</p>
          <div className="pphone-prompt-actions">
            <button type="button" className="pphone-btn" onClick={() => practicePhone.end()}>Cancel</button>
            <button type="button" className="pphone-btn primary" onClick={() => practicePhone.place()} autoFocus>Call</button>
          </div>
          <p className="pphone-practice-note">Practice call — nobody is actually called.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="pphone-layer" data-testid="practice-phone">
      <div className={`pphone-call phase-${call.phase}`} role="dialog" aria-label={`Practice call with ${who}`}>
        <div className="pphone-head">
          <span className="pphone-avatar" aria-hidden="true">{initials(call.name)}</span>
          <span className="pphone-who">
            <strong>{who}</strong>
            <span className="pphone-sub">{call.name ? `${pretty(call.number)} · ` : ''}iPhone</span>
          </span>
        </div>
        <p className="pphone-status" role="status" aria-live="polite">{statusLine(call, elapsed)}</p>
        {ringingish && (
          <div className="pphone-scenario" role="group" aria-label="How this practice call goes">
            <span>Practice: what happens?</span>
            <button type="button" className="pphone-chip" onClick={() => practicePhone.answer()}>They answer</button>
            <button type="button" className="pphone-chip" onClick={() => practicePhone.toVoicemail()}>Voicemail</button>
            <button type="button" className="pphone-chip" onClick={() => practicePhone.noAnswer()}>No answer</button>
          </div>
        )}
        <div className="pphone-controls">
          <button type="button" className={`pphone-round${call.muted ? ' on' : ''}`} aria-pressed={call.muted}
            onClick={() => practicePhone.toggleMute()}><span aria-hidden="true">🎙</span><small>{call.muted ? 'Muted' : 'Mute'}</small></button>
          <button type="button" className={`pphone-round${call.speaker ? ' on' : ''}`} aria-pressed={call.speaker}
            onClick={() => practicePhone.toggleSpeaker()}><span aria-hidden="true">🔊</span><small>Speaker</small></button>
          <button type="button" className="pphone-round end" onClick={() => practicePhone.end()} aria-label="End call">
            <span aria-hidden="true">✆</span><small>End</small>
          </button>
        </div>
        <p className="pphone-practice-note">Practice call — nobody is actually called.</p>
      </div>
    </div>
  );
}
