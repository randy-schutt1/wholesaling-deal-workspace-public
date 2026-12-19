// The simulated phone of the practice workspace (owner request 2026-10-03: "mimic the actual phone app
// coming up and what the real process would be").
//
// The real process on the owner's Mac: WDW hands `tel:` to macOS → a "Call … using iPhone" prompt → the call
// window (ringing, then a timer once answered, an End button) → the owner hangs up and comes back to WDW,
// which asks "Call ended?". This store plays that sequence on screen without placing any call. It knows
// nothing about WDW's records: when the simulated call is over it announces the return to the page, exactly as
// a real return from the phone would be noticed (`useReturnFromDialer`).

export type PracticeCallPhase =
  | 'idle' | 'confirm' | 'calling' | 'ringing' | 'connected' | 'voicemail' | 'no-answer';

export interface PracticeCallState {
  phase: PracticeCallPhase;
  number: string;
  name: string;
  /** When the prompt appeared — the "left for the phone" moment. */
  openedAt: number;
  /** When the simulated person picked up; 0 until then. */
  connectedAt: number;
  muted: boolean;
  speaker: boolean;
}

/** The window event the page listens for: the operator is back from the (simulated) phone. */
export const PRACTICE_RETURN_EVENT = 'wdw-practice-phone-returned';

const IDLE: PracticeCallState = { phase: 'idle', number: '', name: '', openedAt: 0, connectedAt: 0, muted: false, speaker: false };

/** Seconds from "Calling…" to the first ring, and from ringing to voicemail when nobody answers. */
export const CALLING_MS = 1_800;
export const RING_TO_VOICEMAIL_MS = 22_000;

let state: PracticeCallState = IDLE;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function set(next: Partial<PracticeCallState>): void {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

function clearTimer(): void {
  if (timer !== null) { clearTimeout(timer); timer = null; }
}

export const practicePhone = {
  getSnapshot: (): PracticeCallState => state,
  subscribe: (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; },

  /** What `tel:` would do: bring up the "Call … using iPhone" prompt. */
  open(number: string, name = ''): void {
    clearTimer();
    set({ ...IDLE, phase: 'confirm', number, name, openedAt: Date.now() });
  },

  /** Pressed Call on the prompt: dialling, then ringing. */
  place(): void {
    if (state.phase !== 'confirm') return;
    set({ phase: 'calling' });
    clearTimer();
    timer = setTimeout(() => {
      set({ phase: 'ringing' });
      timer = setTimeout(() => { if (state.phase === 'ringing') set({ phase: 'voicemail' }); }, RING_TO_VOICEMAIL_MS);
    }, CALLING_MS);
  },

  /** Practice controls while it rings: how this pretend call goes. */
  answer(): void {
    if (state.phase !== 'ringing' && state.phase !== 'calling') return;
    clearTimer();
    set({ phase: 'connected', connectedAt: Date.now() });
  },
  toVoicemail(): void {
    if (state.phase !== 'ringing' && state.phase !== 'calling') return;
    clearTimer();
    set({ phase: 'voicemail' });
  },
  noAnswer(): void {
    if (state.phase !== 'ringing' && state.phase !== 'calling') return;
    clearTimer();
    set({ phase: 'no-answer' });
  },

  toggleMute(): void { set({ muted: !state.muted }); },
  toggleSpeaker(): void { set({ speaker: !state.speaker }); },

  /** Hang up (or cancel the prompt) and go back to WDW — which then asks how the call ended. */
  end(): void {
    if (state.phase === 'idle') return;
    clearTimer();
    const awayMs = Math.max(0, Date.now() - state.openedAt);
    set(IDLE);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(PRACTICE_RETURN_EVENT, { detail: { awayMs } }));
    }
  },

  /** For tests. */
  reset(): void { clearTimer(); state = IDLE; for (const l of listeners) l(); },
};
