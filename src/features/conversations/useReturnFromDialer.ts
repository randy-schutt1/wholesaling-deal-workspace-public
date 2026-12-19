/**
 * "The call ended" — inferred, because it cannot be observed (D-109).
 *
 * No browser on any platform exposes telephony state to a web page. `tel:` hands off to the
 * system dialer and never reports back, on iOS, on Android, and on a Mac placing the call
 * through Calls on Other Devices. There is no event for the hang-up, and asking for one is
 * asking for an API that does not exist.
 *
 * What CAN be observed is the operator leaving for the dialer and coming back. That is a
 * different fact, and this module is careful not to pretend otherwise — it reports how long
 * the window was away, and the caller decides what to do with it. In practice the moment you
 * come back to the workspace IS the moment the call ended, which is the moment the close-out
 * should already be open.
 *
 * Two deliberate guards:
 *   - A focus event only counts if a blur came first. Otherwise closing the Start Call dialog
 *     would itself look like a return from a call.
 *   - Under `MIN_AWAY_MS` nothing fires. A mis-tap, a permission prompt, or a glance at another
 *     window is not a phone call, and a close-out popping up over a live conversation is worse
 *     than one that waits to be asked for.
 *
 * It fires at most once per handoff. If the inference is wrong the operator closes the dialog
 * and carries on talking — nothing has been recorded, and the session is untouched.
 */

import { useEffect, useRef } from 'react';
import { PRACTICE_RETURN_EVENT } from '../../services/practicePhone';

/** Below this, the operator did not make a phone call — they glanced at something. */
export const MIN_AWAY_MS = 5_000;

export function useReturnFromDialer(input: {
  /** When the `tel:` handoff fired, or null when no call has been dialled from here. */
  dialedAt: number | null;
  /** Whether a return should be acted on at all (no active session, close-out already open). */
  enabled: boolean;
  /** Called once, with how long the window was away. */
  onReturn: (awayMs: number) => void;
}): void {
  const { dialedAt, enabled, onReturn } = input;
  const leftAt = useRef<number | null>(null);
  const fired = useRef(false);
  // Held in a ref so a caller passing an inline arrow does not re-register the listeners on
  // every render — which would drop the blur that a pending return depends on.
  const handler = useRef(onReturn);
  handler.current = onReturn;

  useEffect(() => {
    leftAt.current = null;
    fired.current = false;
  }, [dialedAt]);

  useEffect(() => {
    if (dialedAt === null || !enabled) return;

    const left = () => { if (leftAt.current === null) leftAt.current = Date.now(); };
    const returned = () => {
      const away = leftAt.current;
      if (away === null || fired.current) return;
      leftAt.current = null;
      const awayMs = Date.now() - away;
      if (awayMs < MIN_AWAY_MS) return;
      fired.current = true;
      handler.current(awayMs);
    };
    const onVisibility = () => { if (document.hidden) left(); else returned(); };

    // The practice workspace's simulated phone announces its hang-up directly (no window ever loses
    // focus), so the same "back from the phone" prompt appears as after a real call.
    const practiceReturned = (e: Event) => {
      if (fired.current) return;
      fired.current = true;
      leftAt.current = null;
      handler.current((e as CustomEvent<{ awayMs?: number }>).detail?.awayMs ?? 0);
    };

    window.addEventListener('blur', left);
    window.addEventListener('focus', returned);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(PRACTICE_RETURN_EVENT, practiceReturned);
    return () => {
      window.removeEventListener('blur', left);
      window.removeEventListener('focus', returned);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(PRACTICE_RETURN_EVENT, practiceReturned);
    };
  }, [dialedAt, enabled]);
}

/** "1m 42s" — the away time, shown so the operator can sanity-check the inference. */
export function formatAway(ms: number): string {
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}
