// The one dial-sequence controller for this tab (D-150), wired to the real clock, the active
// telephony provider and the services. Tests build their own controller with fakes instead.

import { DialSequenceController } from './dialSequence';
import { activeProvider } from './telephony';
import {
  abandonUndialedAttempt, beginDial, checkDialEligibility, loadCallQueue, recordDialLifecycle, recordDisposition,
  recordLateCallNotes,
} from './callWorkspaceService';

let operatorId = 'op-owner';
let controller: DialSequenceController | null = null;

/** Who the dials are recorded against. Set by the Calls page from the configuration. */
export function setSequenceOperator(id: string): void {
  operatorId = id || 'op-owner';
}

const LOCK_NAME = 'wdw-dial-sequence';

function lockManager(): LockManager | undefined {
  return typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
}

/**
 * Exclusive dialing in THIS browser: a Web Lock held for as long as the sequence runs. A second
 * tab is refused rather than allowed to dial beside the first. It says nothing about another
 * device — that needs a server lease, which comes with a calling provider (see GATES.md).
 *
 * A browser without Web Locks gets an honest restricted fallback (audit F7): a handle marked
 * `exclusive: false`. The sequence then runs assisted only and says that it cannot stop a second
 * tab — it never claims a protection a no-op handle cannot give.
 */
async function acquireBrowserLock(): Promise<{ release: () => void; exclusive: boolean } | null> {
  const locks = lockManager();
  if (!locks?.request) return { release: () => {}, exclusive: false };
  return new Promise((resolve) => {
    void locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => {
      if (!lock) { resolve(null); return undefined; }
      return new Promise<void>((release) => { resolve({ release: () => release(), exclusive: true }); });
    }).catch(() => resolve(null));
  });
}

/**
 * Manual calling (no sequence) respects the same boundary (audit F7): while another tab in this
 * browser runs the dial sequence, a manual dial is refused. Returns the reason, or '' to go ahead.
 * Without Web Locks it cannot know, and says nothing.
 */
export async function manualDialBlockedByOtherTab(): Promise<string> {
  const locks = lockManager();
  if (!locks?.query) return '';
  try {
    const state = await locks.query();
    const held = (state.held ?? []).some((l) => l.name === LOCK_NAME);
    return held ? 'Another WDW tab in this browser is running the dial sequence — call from there, or stop it first.' : '';
  } catch {
    return '';
  }
}

const MARKER_KEY = 'wdw-dial-sequence-marker';

/** A per-device note that a sequence was running, so a reload can say so (and never dial). */
function writeMarker(c: DialSequenceController): void {
  try {
    const s = c.getSnapshot();
    if (c.active) {
      localStorage.setItem(MARKER_KEY, JSON.stringify({ sittingId: s.sittingId, propertyId: s.current?.item.propertyId ?? '', at: new Date().toISOString() }));
    } else {
      localStorage.removeItem(MARKER_KEY);
    }
  } catch { /* storage unavailable: the reload notice is a convenience */ }
}

/** Was a sequence running in this browser when the page last unloaded? Read once on load. */
export function readInterruptedSequence(): { sittingId: string; propertyId: string; at: string } | null {
  try {
    const raw = localStorage.getItem(MARKER_KEY);
    return raw ? JSON.parse(raw) as { sittingId: string; propertyId: string; at: string } : null;
  } catch {
    return null;
  }
}

export function clearInterruptedSequence(): void {
  try { localStorage.removeItem(MARKER_KEY); } catch { /* nothing to clear */ }
}

export function dialSequence(): DialSequenceController {
  if (controller) return controller;
  const c = new DialSequenceController({
    provider: activeProvider,
    now: () => Date.now(),
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (h) => window.clearTimeout(h as number),
    operatorId: () => operatorId,
    beginDial,
    recordDialLifecycle: (id, patch, op) => recordDialLifecycle(id, patch, op),
    recordDisposition,
    loadQueue: async () => (await loadCallQueue(new Date())).queue.items,
    checkEligibility: (item, contactId, number, auto) => checkDialEligibility({ propertyId: item.propertyId, contactId, number, auto }),
    acquireOwnership: acquireBrowserLock,
    isVisible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
    abandonAttempt: abandonUndialedAttempt,
    recordLateNotes: async (input) => { await recordLateCallNotes(input); },
  });
  if (typeof document !== 'undefined') {
    // A hidden tab never dials and its wrap-up clock does not run (ignored while on the phone).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') c.suspend('HIDDEN');
    });
  }
  c.subscribe(() => writeMarker(c));
  controller = c;
  return c;
}
