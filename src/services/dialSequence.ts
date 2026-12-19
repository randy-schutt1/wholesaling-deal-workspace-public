/**
 * The dial sequence (D-150): start, call one lead, see the call end, give the operator a timed
 * wrap-up for notes and the outcome, save through the existing disposition path, then the next
 * lead — at most one call ringing or live at any moment, with a person at the screen.
 *
 * A plain-TypeScript controller, not a component. It outlives every re-render and remount of the
 * Calls page (a queue refresh or a sync landing used to unmount the notes form mid-sentence), and
 * it is driven entirely through injected dependencies — the clock, the provider, the services —
 * so the whole state machine is proved with fake timers and a fake provider.
 *
 * Three states are kept apart on purpose:
 *   - the SEQUENCE (READY, DIALING, ON_CALL, WRAP_UP, SAVING, PAUSED, STOPPED, COMPLETE, UNCERTAIN),
 *   - the PHONE as the provider last reported it (ringing, connected, ended — or unknown),
 *   - the RECORD (draft, outcome staged, saving, saved, save failed).
 * A provider saying "completed" does not mean a seller conversation happened, and a saved record
 * does not mean the phone is free: each is read from its own source.
 *
 * Rules that make it safe:
 *   1. Wrap-up starts on a CORRELATED terminal event — the current call's id, not a duplicate, not
 *      out of order, not "reconnecting" — or, for the system phone, when the operator says the call
 *      ended. It starts once per call.
 *   2. The just-called lead stays pinned through wrap-up and saving, whatever the queue does.
 *   3. The timer never invents anything: at zero it saves only an outcome the operator STAGED, with
 *      any detail that outcome requires; otherwise it waits on this lead and says what is missing.
 *      The next dial happens only after `recordDisposition` has succeeded.
 *   4. Pause stops future dials at once and freezes the clock; it never hangs up. Stop ends the
 *      sequence and keeps unfinished work; hanging up is its own button.
 *   5. Leaving Calls, a hidden tab, a provider/auth/microphone failure, a competing tab or an
 *      uncertain call state suspend the sequence. Coming back needs Resume. Nothing dials on load.
 *   6. Immediately before every automatic dial the lead is re-read and re-checked (DNC, stage,
 *      number, calling hours, view, ownership). Ineligible leads are skipped, with the reason shown.
 *   7. Commands are serialized behind a generation token: a timeout racing Save & dial next, Pause,
 *      Stop or a late provider event produces at most one next call.
 *   8. A hand-off is a physical fact (audit F2/F13). Once the phone has the number, the attempt is
 *      pinned and NO further dial — in this sequence, a restarted one, or manual calling — is
 *      possible until a correlated end event, a reconcile, or the operator says the call ended.
 *      Failing to RECORD the hand-off never makes the phone look idle; Stop or Pause never erase
 *      it; a hand-off that resolves after Stop is still accounted for.
 *   9. Provider events are buffered per in-flight attempt, whatever the screen shows, and replayed
 *      once the call id is known; an event is only marked handled when it was applied.
 *  10. Startups race for ownership and exactly one claims it (audit F7); a refused or cancelled
 *      startup never resets a sequence that is running, and releases only its own handle.
 *  11. A timed save is a promise the clock made: Hold, +30 s, Pause, Stop and Save invalidate
 *      every timed commit already scheduled or queued (audit F3).
 *
 * The system phone (`tel:`) cannot see a call, so it runs ASSISTED: "Call ended" starts wrap-up,
 * the timer runs, the outcome saves, and the next lead is shown with its Call button — the operator
 * places every call. AUTO mode is reserved for a provider whose capabilities say it can.
 */

import type { CallQueueItem } from '../domain/callQueue';
import type { ContactRole } from '../domain/types';
import { DispositionError, planDisposition } from '../domain/callDispositions';
import type { RecordDispositionInput, RecordDispositionResult } from './callWorkspaceService';
import type { DialResult, TelephonyEvent, TelephonyProvider } from './telephony';

export type SequenceState =
  | 'IDLE' | 'STARTING' | 'READY' | 'DIALING' | 'ON_CALL' | 'WRAP_UP' | 'SAVING' | 'PAUSED' | 'STOPPED' | 'COMPLETE' | 'UNCERTAIN';
export type PhoneState = 'idle' | 'dialing' | 'ringing' | 'connected' | 'reconnecting' | 'ended' | 'unknown';
export type RecordState = 'draft' | 'staged' | 'saving' | 'saved' | 'failed';
export type PauseReason =
  | 'OPERATOR' | 'HIDDEN' | 'NAVIGATED' | 'PROVIDER' | 'AUTH' | 'MIC' | 'COMPETING' | 'UNCERTAIN';
export type Blocked = '' | 'NEEDS_OUTCOME' | 'NEEDS_DETAIL' | 'SAVE_FAILED' | 'TYPING' | 'EXPIRED_WHILE_PAUSED' | 'LIVE_CALL';

export type DispositionChoice = RecordDispositionInput['choice'];

export interface PinnedLead {
  item: CallQueueItem;
  contactId: string;
  role: ContactRole;
  number: string;
  /** The attempt record, once dialled. */
  callSessionId: string;
  providerCallId: string;
  /** When this lead was put on screen — `recordDisposition`'s retry anchor. */
  leadShownAt: string;
  /** Wall-clock ms the call was handed to the phone; null before. */
  handedOffAt: number | null;
  /**
   * The logical dial (one Call press) — reused only to retry that press before anything rang
   * (audit F11). '' until Call is pressed.
   */
  attemptKey: string;
  /** Whether the hand-off is recorded on the attempt record ('' before a hand-off). */
  handoffRecorded: '' | 'saved' | 'pending' | 'failed';
}

/** A call handed to the phone whose end is not yet established (audit F2). */
export interface LiveHandoff {
  propertyId: string;
  address: string;
  callSessionId: string;
  providerCallId: string;
  /** Wall-clock ms of the hand-off. */
  at: number;
  /** Placed by manual calling rather than the sequence. */
  manual: boolean;
}

export interface WrapUpClock {
  totalMs: number;
  /** Remaining at `frozenAt` (when frozen) or at the last change. */
  remainingMs: number;
  /** Wall-clock ms when it reaches zero, while running; null while frozen. */
  endsAt: number | null;
  held: boolean;
  expired: boolean;
}

export interface SequenceSnapshot {
  state: SequenceState;
  phone: PhoneState;
  record: RecordState;
  mode: 'AUTO' | 'ASSISTED';
  autoDialBlockedReason: string;
  sequenceId: string;
  sittingId: string;
  current: PinnedLead | null;
  /** The lead that would come next, for the preview. Recomputed when the queue is read. */
  next: { propertyId: string; address: string; label: string; contactName: string; number: string } | null;
  wrapUp: WrapUpClock | null;
  staged: DispositionChoice | null;
  blocked: Blocked;
  pausedReason: PauseReason | '';
  /** The state Resume returns to. */
  pausedFrom: SequenceState | '';
  /** One line for the live region — what just happened. */
  message: string;
  error: string;
  /** Leads passed over before a dial, most recent first, with why. */
  skipped: { propertyId: string; address: string; reason: string }[];
  dialsPlaced: number;
  saved: number;
  /** The last close-out the sequence saved, for the page's confirmation. */
  lastSaved: { propertyId: string; address: string; kind: DispositionChoice['kind']; nextScheduled: boolean; terminalReason: string } | null;
  /** A call handed to the phone that nobody has seen end yet. Blocks every further dial. */
  liveHandoff: LiveHandoff | null;
  /**
   * Whether this browser can guarantee one dialing tab (Web Locks). false = assisted only, and
   * the screen says so; automatic dialing refuses to start without it.
   */
  exclusive: boolean;
}

/** What the active call screen lends the controller: the latest notes and who is selected. */
export interface WorkspaceHooks {
  propertyId: string;
  /** Persist and return the latest notes — including a keystroke still waiting on autosave. */
  flushNotes(): Promise<string>;
  /** An IME composition is open, or a key was pressed in the last moment. */
  isComposing(): boolean;
  lastInputAt(): number;
  /** The phone selected on screen right now. */
  selection(): { contactId: string; role: ContactRole; number: string; hasOtherNumber: boolean };
  /**
   * Clear this lead's device draft — only after the save is durable, and only while the draft
   * still says `savedText` (a newer revision is kept).
   */
  clearDraft(savedText?: string): void;
}

export type Eligibility = { ok: true } | { ok: false; reason: string };

export interface SequenceDeps {
  provider: () => TelephonyProvider;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  operatorId: () => string;
  beginDial: (input: {
    item: Pick<CallQueueItem, 'propertyId' | 'attemptNumber' | 'reason'>;
    contactId: string; role: ContactRole; phoneNumber: string; sittingId: string; operatorId: string; providerId?: string;
    /** The logical dial (one Call press): reused only to retry that press before anything rang. */
    attemptKey?: string;
  }) => Promise<{ id: string }>;
  recordDialLifecycle: (callSessionId: string, patch: Record<string, string>, operatorId: string) => Promise<unknown>;
  recordDisposition: (input: RecordDispositionInput) => Promise<RecordDispositionResult>;
  /** Today's queue, freshly built, in order — the candidates for the next lead. */
  loadQueue: () => Promise<CallQueueItem[]>;
  /** Re-read the records for this lead right before dialling. `auto` also enforces calling hours. */
  checkEligibility: (item: CallQueueItem, contactId: string, number: string, auto: boolean) => Promise<Eligibility>;
  /**
   * Exclusive ownership of dialling in this browser. null = another tab holds it. `exclusive:
   * false` = the browser cannot lock at all (no Web Locks): a restricted, honest fallback.
   */
  acquireOwnership: () => Promise<{ release: () => void; exclusive?: boolean } | null>;
  /** Whether the page is visible right now. */
  isVisible: () => boolean;
  /** Save an opened-but-never-dialled attempt as incomplete (an automatic dial skipped at the last check). */
  abandonAttempt?: (callSessionId: string, reason: string, operatorId: string) => Promise<unknown>;
  /** Keep words typed after the save started on the lead they were written about (audit F4). */
  recordLateNotes?: (input: {
    callSessionId: string; propertyId: string; sealedNotes: string; latestNotes: string; operatorId: string;
  }) => Promise<unknown>;
}

const IDLE_SNAPSHOT: SequenceSnapshot = {
  state: 'IDLE', phone: 'idle', record: 'draft', mode: 'ASSISTED', autoDialBlockedReason: '',
  sequenceId: '', sittingId: '', current: null, next: null, wrapUp: null, staged: null, blocked: '',
  pausedReason: '', pausedFrom: '', message: '', error: '', skipped: [], dialsPlaced: 0, saved: 0, lastSaved: null,
  liveHandoff: null, exclusive: true,
};

/** Retry the hand-off stamp this long after a failed write (and again before the save). */
const HANDOFF_RETRY_MS = 3_000;

export const LIVE_HANDOFF_TEXT = 'The last call was handed to your phone and WDW has not seen it end. '
  + 'Nothing else will dial until you say it has ended.';

/** Seconds of quiet after the last keystroke before the timer may seal the notes. */
export const TYPING_SETTLE_MS = 900;
/** Leads passed over in a row before the sequence stops looking and asks the operator. */
const MAX_SKIPS_PER_ADVANCE = 8;
export const EXTEND_MS = 30_000;

export const PAUSE_REASON_TEXT: Record<PauseReason, string> = {
  OPERATOR: 'Paused.',
  HIDDEN: 'Paused because WDW went to the background. Nothing dials until you resume.',
  NAVIGATED: 'Paused because you left Calls. Nothing dials until you resume.',
  PROVIDER: 'Paused: the calling provider lost its connection. Check the phone, then resume.',
  AUTH: 'Paused: the calling provider needs you to sign in again.',
  MIC: 'Paused: the microphone is unavailable.',
  COMPETING: 'Paused: another WDW tab took over dialing.',
  UNCERTAIN: 'Paused: WDW cannot tell whether the last call is still live. Check the phone before resuming.',
};

/** A dial whose provider call is being placed or has been placed — tracked apart from the screen. */
interface Attempt {
  propertyId: string;
  address: string;
  callSessionId: string;
  /** '' until the provider's dial returns it. */
  providerCallId: string;
  /** provider.dial is still pending. */
  inFlight: boolean;
  /** Call events that arrived before the call id was known (audit F13). */
  buffered: TelephonyEvent[];
}

export class DialSequenceController {
  private snap: SequenceSnapshot = IDLE_SNAPSHOT;
  private listeners = new Set<() => void>();
  private gen = 0;
  private chain: Promise<void> = Promise.resolve();
  private timer: unknown = null;
  private retryTimer: unknown = null;
  private handoffTimer: unknown = null;
  private unsubscribe: (() => void) | null = null;
  private ownership: { release: () => void } | null = null;
  private seenEvents = new Set<string>();
  private lastSequence = new Map<string, number>();
  private terminalSeen = new Set<string>();
  private workspace: WorkspaceHooks | null = null;
  private wrapUpMs = 60_000;
  private dialInFlight = false;
  /** The attempt the phone has (or is being given), until its end is established. */
  private attempt: Attempt | null = null;
  /** Bumped by anything that cancels a startup in progress (audit F7). */
  private startEpoch = 0;
  private pendingStarts = 0;
  /** Bumped by anything that must invalidate a TIMED commit already scheduled (audit F3). */
  private commitToken = 0;
  private attemptSeq = 0;

  private deps: SequenceDeps;

  constructor(deps: SequenceDeps) {
    this.deps = deps;
  }

  /** The state as it is NOW — re-read after every await, which TypeScript's narrowing cannot see. */
  private now(): SequenceState {
    return this.snap.state;
  }

  // ---------------------------------------------------------------------- subscription

  getSnapshot = (): SequenceSnapshot => this.snap;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private set(patch: Partial<SequenceSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  get active(): boolean {
    return !['IDLE', 'STOPPED', 'COMPLETE'].includes(this.snap.state);
  }

  /** Why no call may be placed from anywhere in this tab right now; '' when one may. */
  dialBlockedReason(): string {
    if (this.snap.liveHandoff) return LIVE_HANDOFF_TEXT;
    if (this.attempt?.inFlight) return 'A call is being handed to the phone.';
    return '';
  }

  /** The call screen for the pinned lead registers itself; returns the detach. */
  attachWorkspace(hooks: WorkspaceHooks): () => void {
    this.workspace = hooks;
    return () => { if (this.workspace === hooks) this.workspace = null; };
  }

  // ---------------------------------------------------------------------- start / stop

  /**
   * Start an attended, single-line sequence on `first`. ASSISTED (system phone): the lead is pinned
   * and the operator presses Call. AUTO (a provider that observes calls): Start dials it.
   *
   * STARTING is reserved before anything is awaited. Concurrent Starts race for ownership and the
   * first to get it claims the startup; every other one releases what it got and changes nothing.
   * Stop, reset or leaving Calls while ownership is pending cancels the startup.
   */
  async start(input: {
    sittingId: string; wrapUpSeconds: number; first: CallQueueItem; contactId: string; role: ContactRole; number: string;
  }): Promise<void> {
    if (this.active && this.snap.state !== 'STARTING') return;
    const blocked = this.dialBlockedReason();
    if (blocked) { this.set({ error: blocked }); return; }
    const epoch = this.startEpoch;
    if (this.snap.state !== 'STARTING') {
      this.set({ ...IDLE_SNAPSHOT, liveHandoff: this.snap.liveHandoff, state: 'STARTING', message: 'Starting the dial sequence…' });
    }
    this.pendingStarts++;
    let ownership: { release: () => void; exclusive?: boolean } | null = null;
    try {
      ownership = await this.deps.acquireOwnership();
    } catch {
      ownership = null;
    } finally {
      this.pendingStarts--;
    }
    if (epoch !== this.startEpoch || this.snap.state !== 'STARTING') {
      // Cancelled, or another Start already claimed it: give back only what THIS call acquired.
      ownership?.release();
      return;
    }
    if (!ownership) {
      if (this.pendingStarts === 0) {
        this.set({ ...IDLE_SNAPSHOT, error: 'Another WDW tab in this browser is already running the dial sequence. Stop it there first.' });
      }
      return;
    }
    const provider = this.deps.provider();
    const auto = provider.capabilities.autoDial && provider.capabilities.observesCallState;
    const exclusive = ownership.exclusive !== false;
    if (auto && !exclusive) {
      ownership.release();
      this.set({ ...IDLE_SNAPSHOT, error: 'This browser cannot make sure only one tab dials, so automatic dialing will not start. Use a current browser.' });
      return;
    }
    this.ownership = ownership;
    const gen = ++this.gen;
    this.commitToken++;
    this.wrapUpMs = Math.max(10, input.wrapUpSeconds) * 1000;
    this.seenEvents.clear(); this.lastSequence.clear(); this.terminalSeen.clear();
    this.unsubscribe?.();
    this.unsubscribe = provider.subscribe((e) => this.onProviderEvent(e));
    const warn = exclusive ? '' : ' This browser cannot stop a second WDW tab from dialing — keep Calls open in one tab only.';
    this.set({
      ...IDLE_SNAPSHOT,
      state: 'READY', mode: auto ? 'AUTO' : 'ASSISTED', exclusive,
      autoDialBlockedReason: auto ? '' : provider.capabilities.autoDialBlockedReason,
      sequenceId: `seq-${this.deps.now()}`, sittingId: input.sittingId,
      current: this.pin(input.first, input.contactId, input.role, input.number),
      message: (auto ? 'Sequence started. Dialing the first lead.' : 'Sequence started. Press Call when you are ready.') + warn,
    });
    if (auto) {
      // Never an automatic dial into a hidden page (audit F12): it waits, paused, for Resume.
      if (!this.deps.isVisible()) { this.suspend('HIDDEN'); return; }
      void this.enqueue(() => this.dial(gen, true));
    }
  }

  /** End the sequence. A live call is NOT hung up — that is a separate, visible action. */
  stop(): void {
    if (this.snap.state === 'STARTING') { this.cancelStart('Start cancelled.'); return; }
    if (!this.active && this.snap.state !== 'COMPLETE') return;
    this.gen++;
    this.commitToken++;
    this.clearTimers();
    const live = !!this.snap.liveHandoff || !!this.attempt?.inFlight
      || ['connected', 'ringing', 'dialing', 'reconnecting'].includes(this.snap.phone);
    this.teardown();
    this.set({
      state: 'STOPPED', wrapUp: this.snap.wrapUp ? { ...this.freeze(this.snap.wrapUp), held: true } : null,
      blocked: live ? 'LIVE_CALL' : this.snap.blocked,
      message: live
        ? 'Sequence stopped. The call is still live — hang up on the phone, then press Call ended. Your notes are kept.'
        : 'Sequence stopped. Nothing else will be dialed; unsaved notes stay on this lead.',
    });
  }

  /**
   * Forget the sequence (the page closed it after Stop/Complete). A call still on the phone is not
   * forgotten: the screen keeps showing it until its end is established.
   */
  reset(): void {
    if (this.snap.state === 'STARTING') this.startEpoch++;
    this.gen++;
    this.commitToken++;
    this.clearTimers();
    this.teardown();
    const live = this.snap.liveHandoff;
    this.snap = live ? { ...IDLE_SNAPSHOT, liveHandoff: live, message: LIVE_HANDOFF_TEXT } : IDLE_SNAPSHOT;
    for (const l of this.listeners) l();
  }

  private cancelStart(message: string): void {
    this.startEpoch++;
    this.set({ ...IDLE_SNAPSHOT, liveHandoff: this.snap.liveHandoff, message });
  }

  /**
   * Release the provider subscription and the dialing lock — but only once nothing needs them:
   * no sequence running, no dial being placed, and no call on the phone whose end is unknown.
   * Exclusivity is never given up as though a live call had not happened (audit F2).
   */
  private teardown(): void {
    if (this.attempt || this.snap.liveHandoff) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.ownership?.release();
    this.ownership = null;
  }

  private releaseIfIdle(): void {
    if (!this.active) this.teardown();
  }

  // ---------------------------------------------------------------------- dialing

  /** The operator pressed Call (ASSISTED, or to place the current lead in AUTO). */
  callCurrent(): Promise<void> {
    const gen = this.gen;
    if (this.snap.state !== 'READY' || !this.snap.current) return Promise.resolve();
    return this.enqueue(() => this.dial(gen, false));
  }

  /** Look for the next callable lead again (after every candidate was skipped). */
  findNext(): Promise<void> {
    const gen = this.gen;
    if (this.snap.state !== 'READY' || this.snap.current) return Promise.resolve();
    return this.enqueue(() => this.advance(gen));
  }

  private pin(item: CallQueueItem, contactId: string, role: ContactRole, number: string): PinnedLead {
    return {
      item, contactId, role, number, callSessionId: '', providerCallId: '',
      leadShownAt: new Date(this.deps.now()).toISOString(), handedOffAt: null, attemptKey: '', handoffRecorded: '',
    };
  }

  private newAttemptKey(): string {
    return `${this.snap.sequenceId || 'seq'}:${this.deps.now()}:${++this.attemptSeq}`;
  }

  /**
   * Everything that must still be true at the instant the number is handed over (audit F12).
   * Synchronous: nothing is awaited between this and `provider.dial`.
   */
  private boundaryProblem(gen: number, auto: boolean, provider: TelephonyProvider): string {
    if (gen !== this.gen) return 'stopped';
    if (this.snap.state !== 'DIALING') return 'paused';
    if (!this.ownership) return 'this tab no longer owns dialing';
    if (this.snap.liveHandoff) return LIVE_HANDOFF_TEXT;
    if (this.deps.provider() !== provider) return 'the calling provider changed';
    if (auto) {
      if (!this.deps.isVisible()) return 'hidden';
      if (!provider.capabilities.autoDial || !provider.capabilities.observesCallState) return 'this phone cannot dial by itself';
    }
    return '';
  }

  private async dial(gen: number, auto: boolean): Promise<void> {
    if (gen !== this.gen || this.snap.state !== 'READY' || this.dialInFlight) return;
    const cur = this.snap.current;
    if (!cur) return;
    const blocked = this.dialBlockedReason();
    if (blocked) { this.set({ error: blocked }); return; }
    // The screen's selection wins over the pinned default: the operator may have chosen another
    // number. From here on it IS the attempt — pinned, whatever is selected later (audit F8).
    const sel = this.workspace?.propertyId === cur.item.propertyId ? this.workspace.selection() : null;
    const contactId = sel?.contactId || cur.contactId;
    const role = sel?.role || cur.role;
    const number = sel?.number || cur.number;
    // A retry of a press that never reached the phone keeps its key; anything else is a new dial.
    const attemptKey = cur.attemptKey && cur.handedOffAt === null ? cur.attemptKey : this.newAttemptKey();
    this.dialInFlight = true;
    try {
      const eligible = await this.deps.checkEligibility(cur.item, contactId, number, auto);
      if (gen !== this.gen) return;
      if (!eligible.ok) {
        if (auto) {
          this.pushSkip(cur.item, eligible.reason);
          this.set({ current: null, message: `Skipped ${cur.item.address}: ${eligible.reason}` });
          this.dialInFlight = false;
          await this.advance(gen, cur.item.propertyId);
          return;
        }
        this.set({ error: eligible.reason });
        return;
      }
      if (this.snap.state !== 'READY') return; // paused or stopped while checking
      const pinnedBefore: PinnedLead = { ...cur, contactId, role, number, attemptKey };
      this.set({ state: 'DIALING', phone: 'dialing', current: pinnedBefore, error: '', message: `Dialing ${cur.item.address}…` });
      const provider = this.deps.provider();
      const session = await this.deps.beginDial({
        item: cur.item, contactId, role, phoneNumber: number, sittingId: this.snap.sittingId,
        operatorId: this.deps.operatorId(), providerId: provider.id, attemptKey,
      });
      if (gen !== this.gen) return;
      const pinned: PinnedLead = { ...pinnedBefore, callSessionId: session.id };
      if (this.now() === 'PAUSED') {
        // Paused before anything rang: the attempt record stays open and un-handed-off (the next
        // Call retries the same press), and nothing is dialed.
        this.set({ current: pinned, phone: 'idle', pausedFrom: 'READY' });
        return;
      }
      if (auto) {
        // The last word before an automatic dial: the lead, re-read now, under today's view.
        const again = await this.deps.checkEligibility(cur.item, contactId, number, true);
        if (gen !== this.gen) return;
        if (this.now() === 'PAUSED') { this.set({ current: pinned, phone: 'idle', pausedFrom: 'READY' }); return; }
        if (!again.ok) {
          if (this.deps.abandonAttempt) await this.deps.abandonAttempt(session.id, again.reason, this.deps.operatorId()).catch(() => {});
          if (gen !== this.gen) return;
          this.pushSkip(cur.item, again.reason);
          this.set({ state: 'READY', phone: 'idle', current: null, message: `Skipped ${cur.item.address}: ${again.reason}` });
          this.dialInFlight = false;
          await this.advance(gen, cur.item.propertyId);
          return;
        }
      }
      const problem = this.boundaryProblem(gen, auto, provider);
      if (problem) {
        if (gen !== this.gen) return;
        if (this.now() === 'PAUSED') { this.set({ current: pinned, phone: 'idle', pausedFrom: 'READY' }); return; }
        this.set({ state: 'READY', phone: 'idle', current: pinned, error: problem === 'hidden' ? '' : problem });
        if (problem === 'hidden') this.suspend('HIDDEN');
        return;
      }
      // From here the phone may ring. The attempt is tracked on its own, whatever the screen does.
      const attempt: Attempt = {
        propertyId: cur.item.propertyId, address: cur.item.address, callSessionId: session.id,
        providerCallId: '', inFlight: true, buffered: [],
      };
      this.attempt = attempt;
      let result: DialResult;
      try {
        result = await provider.dial({
          number, attemptId: session.id,
          displayName: cur.item.phone && cur.item.phone.number === number ? cur.item.phone.contactName : '',
        });
      } catch (e) {
        // The provider failed mid-request: it may or may not have rung. Treat it as live.
        result = { handedOff: true, error: e instanceof Error ? e.message : String(e) };
        attempt.providerCallId = '';
        this.onHandedOff(gen, attempt, pinned, provider, result, true);
        return;
      }
      if (!result.handedOff) {
        // Nothing rang. Never move on by ourselves: say so and wait. The same press may be retried.
        this.attempt = null;
        if (gen !== this.gen) { this.releaseIfIdle(); return; }
        this.set({
          current: pinned, state: this.now() === 'PAUSED' ? 'PAUSED' : 'READY', phone: 'idle',
          error: result.error || 'That number could not be dialed.',
          message: 'The call did not go through. Check the number, then press Call — or skip this lead.',
          ...(this.now() === 'PAUSED' ? { pausedFrom: 'READY' as SequenceState } : {}),
        });
        return;
      }
      this.onHandedOff(gen, attempt, pinned, provider, result, false);
      await this.recordHandoff(pinned.callSessionId, provider.id, result.providerCallId ?? '');
    } catch (e) {
      // Only reached before a hand-off (the eligibility read, or opening the attempt record).
      if (gen !== this.gen) return;
      this.set({ state: this.now() === 'PAUSED' ? 'PAUSED' : 'READY', phone: 'idle', error: e instanceof Error ? e.message : String(e) });
    } finally {
      this.dialInFlight = false;
    }
  }

  /**
   * The phone has the number. Pinned for good — even if the sequence was stopped or paused while
   * the provider was answering — and nothing else dials until its end is established.
   */
  private onHandedOff(gen: number, attempt: Attempt, pinnedBefore: PinnedLead, provider: TelephonyProvider, result: DialResult, uncertain: boolean): void {
    attempt.inFlight = false;
    attempt.providerCallId = result.providerCallId ?? '';
    const at = this.deps.now();
    const observing = provider.capabilities.observesCallState && !!attempt.providerCallId && !uncertain;
    const pinned: PinnedLead = {
      ...pinnedBefore, providerCallId: attempt.providerCallId, handedOffAt: at, handoffRecorded: 'pending',
    };
    const live: LiveHandoff = {
      propertyId: attempt.propertyId, address: attempt.address, callSessionId: attempt.callSessionId,
      providerCallId: attempt.providerCallId, at, manual: false,
    };
    const buffered = attempt.buffered.splice(0);
    if (gen !== this.gen) {
      // Stopped while the provider was answering: the call went through anyway. Account for it.
      this.set({
        current: pinned, liveHandoff: live, phone: observing ? 'dialing' : 'unknown', blocked: 'LIVE_CALL',
        dialsPlaced: this.snap.dialsPlaced + 1,
        message: 'Sequence stopped — but that call went through to the phone. Finish it there, then press Call ended.',
      });
    } else {
      const pausedMeanwhile = this.now() === 'PAUSED';
      this.set({
        current: pinned, liveHandoff: live,
        dialsPlaced: this.snap.dialsPlaced + 1,
        phone: observing ? 'dialing' : 'unknown',
        record: 'draft', staged: null, blocked: '', wrapUp: null,
        ...(uncertain ? { error: `${result.error ?? 'The phone did not answer clearly.'} WDW cannot tell whether it rang — treat it as live.` } : {}),
        ...(pausedMeanwhile
          // Paused while the call was being placed: it IS ringing now. Pause never hangs up.
          ? { pausedFrom: 'ON_CALL' as SequenceState }
          : { state: 'ON_CALL' as SequenceState }),
        message: observing ? `Calling ${attempt.address}.` : 'Call handed to your phone. Press “Call ended” when you hang up.',
      });
    }
    // Events that arrived before the id was known, replayed in order now that it is (audit F13).
    if (attempt.providerCallId) {
      for (const e of buffered) if (e.providerCallId === attempt.providerCallId) this.onProviderEvent(e);
    }
    if (uncertain) void this.recordHandoff(pinned.callSessionId, provider.id, '');
  }

  /**
   * Stamp the hand-off on the attempt record. A failure here is a failure to WRITE, not a failed
   * call: the call stays live on screen and the stamp is retried — on a timer, and again before
   * the save (audit F2).
   */
  private async recordHandoff(callSessionId: string, providerId: string, providerCallId: string): Promise<void> {
    const cur = this.snap.current;
    if (!cur || cur.callSessionId !== callSessionId || cur.handoffRecorded === 'saved') return;
    try {
      await this.deps.recordDialLifecycle(callSessionId, {
        providerId, handedOffAt: new Date(cur.handedOffAt ?? this.deps.now()).toISOString(),
        ...(providerCallId ? { providerCallId } : {}),
      }, this.deps.operatorId());
      if (this.snap.current?.callSessionId === callSessionId) {
        this.set({ current: { ...this.snap.current, handoffRecorded: 'saved' }, ...(this.snap.error.startsWith('The call went through') ? { error: '' } : {}) });
      }
    } catch (e) {
      if (this.snap.current?.callSessionId !== callSessionId) return;
      this.set({
        current: { ...this.snap.current, handoffRecorded: 'failed' },
        error: `The call went through, but WDW could not record the hand-off (${e instanceof Error ? e.message : String(e)}). `
          + 'It is still treated as live and WDW will keep trying to record it.',
      });
      if (this.handoffTimer === null) {
        this.handoffTimer = this.deps.setTimer(() => {
          this.handoffTimer = null;
          void this.enqueue(() => this.recordHandoff(callSessionId, providerId, providerCallId));
        }, HANDOFF_RETRY_MS);
      }
    }
  }

  /** End the live call from the screen — only when the provider can. Separate from Stop and Pause. */
  async hangUp(): Promise<void> {
    const provider = this.deps.provider();
    const id = this.snap.liveHandoff?.providerCallId || this.snap.current?.providerCallId;
    if (!provider.capabilities.canHangUp || !provider.hangUp || !id) {
      this.set({ error: 'WDW cannot hang up this call — end it on your phone.' });
      return;
    }
    try { await provider.hangUp(id); } catch (e) { this.set({ error: e instanceof Error ? e.message : String(e) }); }
  }

  /**
   * A call placed by manual calling (no sequence) went to the phone. Until it is said to have
   * ended, no sequence may dial — in this tab — on top of it (audit F7, manual path).
   */
  noteManualHandoff(h: { propertyId: string; address: string; callSessionId: string }): void {
    this.set({ liveHandoff: { ...h, providerCallId: '', at: this.deps.now(), manual: true } });
  }

  /** A manual call's outcome was recorded: that call is over. */
  manualCallRecorded(propertyId: string): void {
    const live = this.snap.liveHandoff;
    if (live?.manual && live.propertyId === propertyId) this.set({ liveHandoff: null });
  }

  // ---------------------------------------------------------------------- provider events

  private onProviderEvent(e: TelephonyEvent): void {
    if (this.seenEvents.has(e.eventId)) return; // a duplicate delivery, already applied
    const attempt = this.attempt;
    // The call id is not known yet: hold call events for THIS attempt, whatever the screen shows.
    if (attempt?.inFlight && e.providerCallId) {
      if (attempt.buffered.length < 50 && !attempt.buffered.some((p) => p.eventId === e.eventId)) attempt.buffered.push(e);
      return;
    }
    // Provider-level trouble suspends whatever is happening; a live call becomes uncertain.
    if (e.kind === 'CONNECTION_LOST' || e.kind === 'AUTH_EXPIRED' || e.kind === 'MIC_FAILED' || e.kind === 'ERROR') {
      this.seenEvents.add(e.eventId);
      const reason: PauseReason = e.kind === 'AUTH_EXPIRED' ? 'AUTH' : e.kind === 'MIC_FAILED' ? 'MIC' : 'PROVIDER';
      const onCall = this.snap.state === 'ON_CALL' || this.snap.state === 'DIALING' || !!this.snap.liveHandoff;
      this.suspend(onCall ? 'UNCERTAIN' : reason);
      return;
    }
    const liveId = this.snap.liveHandoff?.providerCallId || this.snap.current?.providerCallId || '';
    if (!e.providerCallId || e.providerCallId !== liveId) return; // not this call
    if (this.terminalSeen.has(e.providerCallId)) return; // the call is over; late news changes nothing
    if (e.sequence !== undefined) {
      const last = this.lastSequence.get(e.providerCallId) ?? -1;
      if (e.sequence <= last) return; // out of order
      this.lastSequence.set(e.providerCallId, e.sequence);
    }
    this.seenEvents.add(e.eventId);
    const callSessionId = this.snap.liveHandoff?.callSessionId || this.snap.current?.callSessionId || '';
    const op = this.deps.operatorId();
    switch (e.kind) {
      case 'RINGING': this.set({ phone: 'ringing' }); break;
      case 'CONNECTED':
      case 'RECONNECTED':
        this.set({ phone: 'connected', message: 'Connected.' });
        // Through the command queue, so it can never interleave with (and be overwritten by) a save.
        if (e.kind === 'CONNECTED' && callSessionId) void this.enqueue(async () => { await this.deps.recordDialLifecycle(callSessionId, { providerConnectedAt: e.at }, op); });
        break;
      case 'RECONNECTING':
        // A media blip is not the end of a call. Never start wrap-up — let alone the next call — on it.
        this.set({ phone: 'reconnecting', message: 'Reconnecting…' });
        break;
      case 'ENDED':
        this.terminalSeen.add(e.providerCallId);
        // Queued ahead of any commit the wrap-up will enqueue: the save then re-reads a record that
        // already carries the provider's end time.
        if (callSessionId) {
          void this.enqueue(async () => {
            await this.deps.recordDialLifecycle(callSessionId, { providerEndedAt: e.at, providerEndReason: e.terminal ?? 'COMPLETED' }, op);
          });
        }
        this.endHandoff('ended');
        if (this.snap.state === 'ON_CALL') this.enterWrapUp(`Call ended (${(e.terminal ?? 'COMPLETED').toLowerCase().replace('_', ' ')}).`);
        else if (this.snap.state === 'PAUSED' && (this.snap.pausedFrom === 'ON_CALL' || this.snap.pausedFrom === 'DIALING')) {
          // Paused during the call: the wrap-up waits, frozen at full length, for Resume.
          this.set({ pausedFrom: 'WRAP_UP', wrapUp: { totalMs: this.wrapUpMs, remainingMs: this.wrapUpMs, endsAt: null, held: false, expired: false } });
        } else if (this.snap.state === 'STOPPED' || this.snap.state === 'IDLE') {
          this.set({ blocked: this.snap.blocked === 'LIVE_CALL' ? '' : this.snap.blocked, message: 'The call ended. Unsaved notes stay on this lead.' });
          this.releaseIfIdle();
        }
        break;
      default: break;
    }
  }

  /** The end of the live call is established: dials may happen again. */
  private endHandoff(phone: PhoneState): void {
    this.attempt = null;
    this.set({ liveHandoff: null, phone });
  }

  /**
   * The operator says the call ended. On a call (the system phone, or a provider call whose state
   * is unknown) it starts wrap-up once. After Stop — or for a manual call — it releases the block
   * on further dials. It never ends a call the provider says is still connected.
   */
  callEnded(): void {
    const s = this.snap.state;
    if (s === 'ON_CALL') {
      if (this.snap.mode === 'AUTO' && this.snap.phone !== 'unknown' && this.snap.phone !== 'ended') return;
      const cur = this.snap.current;
      if (cur?.providerCallId) this.terminalSeen.add(cur.providerCallId);
      this.endHandoff(this.snap.mode === 'ASSISTED' ? 'unknown' : this.snap.phone);
      this.enterWrapUp('Call ended — wrap up your notes.');
      return;
    }
    if (!this.snap.liveHandoff || s === 'DIALING') return;
    if (s === 'PAUSED' && (this.snap.pausedFrom === 'ON_CALL' || this.snap.pausedFrom === 'DIALING')) {
      // Hung up while paused: the wrap-up waits, frozen at full length, for Resume.
      this.endHandoff(this.snap.mode === 'ASSISTED' ? 'unknown' : 'ended');
      this.set({ pausedFrom: 'WRAP_UP', wrapUp: { totalMs: this.wrapUpMs, remainingMs: this.wrapUpMs, endsAt: null, held: false, expired: false } });
      return;
    }
    this.endHandoff('idle');
    this.set({ blocked: this.snap.blocked === 'LIVE_CALL' ? '' : this.snap.blocked, message: 'Call ended. Unsaved notes stay on this lead.' });
    this.releaseIfIdle();
  }

  // ---------------------------------------------------------------------- wrap-up clock

  /** Read the queue for the "next" preview. A read only — it never pins or dials anything. */
  private refreshPreview(gen: number): void {
    const current = this.snap.current?.item.propertyId ?? '';
    void this.deps.loadQueue().then((items) => {
      if (gen !== this.gen) return;
      const auto = this.snap.mode === 'AUTO';
      const after = items.find((c) => c.propertyId !== current && !c.skipped && c.phone && (!auto || c.window.inWindow));
      this.set({ next: after ? { propertyId: after.propertyId, address: after.address, label: after.label, contactName: after.phone!.contactName, number: after.phone!.number } : null });
    }).catch(() => {});
  }

  private enterWrapUp(message: string): void {
    const clock: WrapUpClock = { totalMs: this.wrapUpMs, remainingMs: this.wrapUpMs, endsAt: null, held: false, expired: false };
    this.set({ state: 'WRAP_UP', wrapUp: clock, blocked: '', message });
    this.refreshPreview(this.gen);
    if (!this.deps.isVisible()) { this.suspend('HIDDEN'); return; }
    this.runClock();
  }

  private runClock(): void {
    const w = this.snap.wrapUp;
    if (!w || w.held || w.expired) return;
    this.clearTimer();
    const endsAt = this.deps.now() + w.remainingMs;
    this.set({ wrapUp: { ...w, endsAt } });
    const gen = this.gen;
    const token = this.commitToken;
    this.timer = this.deps.setTimer(() => { this.timer = null; this.onExpire(gen, token); }, w.remainingMs);
  }

  private freeze(w: WrapUpClock): WrapUpClock {
    if (w.endsAt === null) return w;
    return { ...w, remainingMs: Math.max(0, w.endsAt - this.deps.now()), endsAt: null };
  }

  /** Remaining wrap-up right now, in ms. */
  remainingMs(): number {
    const w = this.snap.wrapUp;
    if (!w) return 0;
    return w.endsAt === null ? w.remainingMs : Math.max(0, w.endsAt - this.deps.now());
  }

  /** Every timed commit already scheduled or queued stops counting (audit F3). */
  private invalidateTimedCommits(): void {
    this.commitToken++;
    this.clearTimers();
  }

  /** +30 seconds. Works while running, held or expired-and-waiting. */
  extend(ms = EXTEND_MS): void {
    const w = this.snap.wrapUp;
    if (!w || !['WRAP_UP', 'PAUSED'].includes(this.snap.state)) return;
    this.invalidateTimedCommits();
    const frozen = this.freeze(w);
    const next = { ...frozen, remainingMs: frozen.remainingMs + ms, expired: false };
    const clears = ['NEEDS_OUTCOME', 'EXPIRED_WHILE_PAUSED', 'TYPING'];
    this.set({ wrapUp: next, blocked: clears.includes(this.snap.blocked) ? '' : this.snap.blocked, message: '+30 seconds.' });
    if (this.snap.state === 'WRAP_UP') this.runClock();
  }

  /** Hold for notes: the clock stops until Save & dial next, Resume timer or +30. */
  hold(): void {
    const w = this.snap.wrapUp;
    if (!w || this.snap.state !== 'WRAP_UP') return;
    this.invalidateTimedCommits();
    this.set({
      wrapUp: { ...this.freeze(w), held: true },
      blocked: this.snap.blocked === 'TYPING' ? '' : this.snap.blocked,
      message: 'Holding for notes — the timer is stopped.',
    });
  }

  releaseHold(): void {
    const w = this.snap.wrapUp;
    if (!w || !w.held || this.snap.state !== 'WRAP_UP') return;
    this.invalidateTimedCommits();
    this.set({ wrapUp: { ...w, held: false } });
    this.runClock();
  }

  private onExpire(gen: number, token: number): void {
    if (gen !== this.gen || token !== this.commitToken || this.snap.state !== 'WRAP_UP') return;
    const w = this.snap.wrapUp;
    if (!w || w.held) return;
    this.set({ wrapUp: { ...w, remainingMs: 0, endsAt: null, expired: true } });
    void this.enqueue(() => this.commit(gen, 'TIMER', token));
  }

  /** Whether a TIMED commit may still act: same generation, same token, the clock really ran out. */
  private timedCommitValid(gen: number, token: number): boolean {
    const w = this.snap.wrapUp;
    return gen === this.gen && token === this.commitToken && this.snap.state === 'WRAP_UP'
      && !!w && !w.held && w.expired && this.remainingMs() === 0;
  }

  // ---------------------------------------------------------------------- outcome

  /**
   * An outcome clicked during the call or wrap-up is staged, not saved. Clicked while READY — the
   * operator rang this lead from their own phone (with a mentor listening, say) without pressing
   * Call — it starts wrap-up for this lead, so the notes still get their time. The person selected
   * at that moment is the attempt the outcome is about.
   */
  stage(choice: DispositionChoice): void {
    if (this.snap.state === 'READY' && this.snap.current && !this.dialInFlight && !this.snap.liveHandoff) {
      const cur = this.snap.current;
      const sel = this.workspace?.propertyId === cur.item.propertyId ? this.workspace.selection() : null;
      if (sel) this.set({ current: { ...cur, contactId: sel.contactId || cur.contactId, role: sel.role || cur.role, number: sel.number || cur.number } });
      this.enterWrapUp('Outcome recorded for a call made on another phone — wrap up your notes.');
    }
    if (!['ON_CALL', 'WRAP_UP', 'PAUSED'].includes(this.snap.state)) return;
    this.set({
      staged: choice, record: 'staged', error: '',
      blocked: this.snap.blocked === 'NEEDS_OUTCOME' || this.snap.blocked === 'NEEDS_DETAIL' ? '' : this.snap.blocked,
      message: `Outcome staged — it saves when the timer ends, or press ${this.snap.mode === 'AUTO' ? 'Save & dial next' : 'Save & next lead'}.`,
    });
  }

  clearStaged(): void {
    if (this.snap.record === 'saving') return;
    this.set({ staged: null, record: 'draft' });
  }

  /** Save now and move on. In ASSISTED mode while "on call", pressing it says the call ended. */
  saveAndNext(): Promise<void> {
    const gen = this.gen;
    if (this.snap.state === 'ON_CALL') {
      if (this.snap.mode === 'AUTO' && this.snap.phone !== 'ended' && this.snap.phone !== 'unknown') {
        this.set({ blocked: 'LIVE_CALL', message: 'The call is still live. Hang up first, then save.' });
        return Promise.resolve();
      }
      this.callEnded();
    }
    if (this.snap.state !== 'WRAP_UP') return Promise.resolve();
    this.invalidateTimedCommits();
    const w = this.snap.wrapUp;
    if (w) this.set({ wrapUp: { ...this.freeze(w), held: true } });
    return this.enqueue(() => this.commit(gen, 'OPERATOR', this.commitToken));
  }

  private async commit(gen: number, by: 'TIMER' | 'OPERATOR', token: number): Promise<void> {
    if (gen !== this.gen || this.snap.state !== 'WRAP_UP') return;
    if (by === 'TIMER' && !this.timedCommitValid(gen, token)) return;
    const cur = this.snap.current;
    if (!cur) return;
    const staged = this.snap.staged;
    if (!staged) {
      this.set({ blocked: 'NEEDS_OUTCOME', message: 'Choose an outcome to continue — nothing is saved or dialed until you do.' });
      return;
    }
    // The workspace of THIS lead, captured before anything is awaited (audit F4).
    const ws = this.workspace?.propertyId === cur.item.propertyId ? this.workspace : null;
    const sel = ws ? ws.selection() : null;
    // The attempt is the person dialled (or staged for), never whoever is selected now (audit F8).
    const { contactId, role, number } = cur;
    const hasOtherNumber = sel && sel.number === number ? sel.hasOtherNumber : (sel?.hasOtherNumber ?? false);
    try {
      planDisposition({ ...staged, role, attemptNumber: cur.item.attemptNumber, hasOtherNumber, now: new Date(this.deps.now()) });
    } catch (e) {
      if (e instanceof DispositionError) {
        this.set({ blocked: 'NEEDS_DETAIL', message: `${e.message} Nothing is saved or dialed until you do.` });
        return;
      }
      throw e;
    }
    // Never seal half a word: an open IME composition or a keystroke just now waits for quiet.
    if (by === 'TIMER' && ws && (ws.isComposing() || this.deps.now() - ws.lastInputAt() < TYPING_SETTLE_MS)) {
      this.set({ blocked: 'TYPING', message: 'Waiting for you to finish typing…' });
      this.clearRetry();
      this.retryTimer = this.deps.setTimer(() => {
        this.retryTimer = null;
        // Hold, +30 s, Pause, Stop or Save since then each invalidated this retry (audit F3).
        if (!this.timedCommitValid(gen, token) || this.snap.blocked !== 'TYPING') return;
        this.set({ blocked: '' });
        void this.enqueue(() => this.commit(gen, 'TIMER', token));
      }, TYPING_SETTLE_MS);
      return;
    }
    this.set({ state: 'SAVING', record: 'saving', blocked: '', error: '', message: 'Saving… notes are locked until the save lands.' });
    let notes = '';
    let result: RecordDispositionResult | undefined;
    try {
      if (cur.handoffRecorded === 'failed' || cur.handoffRecorded === 'pending') {
        // One more try before sealing, so the saved record says the call was handed off.
        await this.recordHandoff(cur.callSessionId, this.deps.provider().id, cur.providerCallId).catch(() => {});
      }
      notes = ws ? await ws.flushNotes() : '';
      if (gen !== this.gen) return;
      result = await this.deps.recordDisposition({
        item: cur.item, contactId, role, phoneNumber: number, hasOtherNumber,
        sittingId: this.snap.sittingId,
        operatorId: this.deps.operatorId(),
        liveNotes: notes,
        leadShownAt: cur.leadShownAt,
        choice: staged,
      });
      // Words typed after the notes were taken stay on THIS lead (audit F4): never in the sealed
      // record, never cleared, never carried to the next lead.
      if (ws) await this.keepLateNotes(ws, cur.item.propertyId, result, notes);
    } catch (e) {
      if (gen !== this.gen) return;
      // Stay on this lead, keep every word, offer Retry. Nothing advances on a failed save.
      const paused = this.now() === 'PAUSED';
      this.set({
        ...(paused ? { pausedFrom: 'WRAP_UP' as SequenceState } : { state: 'WRAP_UP' as SequenceState }),
        record: 'failed', blocked: 'SAVE_FAILED',
        error: e instanceof Error ? e.message : String(e),
        message: 'The save did not go through. Your notes are kept — press Retry.',
        wrapUp: this.snap.wrapUp ? { ...this.freeze(this.snap.wrapUp), held: true } : null,
      });
      return;
    }
    if (gen !== this.gen) {
      // Stopped while saving: the save stands; nothing more happens.
      return;
    }
    this.set({
      record: 'saved', saved: this.snap.saved + 1, staged: null, message: `Saved ${cur.item.address}.`,
      lastSaved: {
        propertyId: cur.item.propertyId, address: cur.item.address, kind: staged.kind,
        nextScheduled: !!result?.nextTaskId, terminalReason: result?.plan?.terminalReason ?? '',
      },
    });
    await this.advance(gen);
  }

  /**
   * After a durable save: clear the device draft only if it still says what was sealed. Anything
   * typed since is appended to the lead's history (when the app can), and kept as the draft when
   * it cannot — a failure there is a failed save, retried like one.
   */
  private async keepLateNotes(ws: WorkspaceHooks, propertyId: string, result: RecordDispositionResult | undefined, flushed: string): Promise<void> {
    const sealedNotes = result?.call?.rawNotes ?? flushed;
    let latest = flushed;
    try { latest = await ws.flushNotes(); } catch { /* the draft is still on the device */ }
    if (latest === sealedNotes || latest.trim() === sealedNotes.trim()) {
      ws.clearDraft(latest);
      return;
    }
    const callSessionId = result?.call?.id ?? '';
    if (!this.deps.recordLateNotes || !callSessionId) return; // nowhere else to put it: the draft stays
    await this.deps.recordLateNotes({ callSessionId, propertyId, sealedNotes, latestNotes: latest, operatorId: this.deps.operatorId() });
    ws.clearDraft(latest);
  }

  /** Retry a failed save (same staged outcome, latest notes). */
  retrySave(): Promise<void> {
    const gen = this.gen;
    if (this.snap.blocked !== 'SAVE_FAILED') return Promise.resolve();
    this.invalidateTimedCommits();
    this.set({ blocked: '' });
    return this.enqueue(() => this.commit(gen, 'OPERATOR', this.commitToken));
  }

  // ---------------------------------------------------------------------- next lead

  /** Pin the next callable lead. `justSkipped` is never picked straight back up. */
  private async advance(gen: number, justSkipped = ''): Promise<void> {
    if (gen !== this.gen) return;
    const previous = this.snap.current?.item.propertyId ?? '';
    let candidates: CallQueueItem[];
    try {
      candidates = (await this.deps.loadQueue()).filter((i) => i.propertyId !== previous && i.propertyId !== justSkipped && !i.skipped && i.phone);
    } catch (e) {
      if (gen !== this.gen) return;
      this.set({ state: 'PAUSED', pausedReason: 'UNCERTAIN', pausedFrom: 'READY', current: null, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (gen !== this.gen) return;
    const auto = this.snap.mode === 'AUTO';
    let skips = 0;
    for (const item of candidates) {
      if (gen !== this.gen) return;
      if (auto && !item.window.inWindow) { this.pushSkip(item, 'outside local calling hours'); continue; }
      const phone = item.phone!;
      const eligible = await this.deps.checkEligibility(item, phone.contactId, phone.number, auto);
      if (gen !== this.gen) return;
      if (!eligible.ok) {
        this.pushSkip(item, eligible.reason);
        if (++skips >= MAX_SKIPS_PER_ADVANCE) break;
        continue;
      }
      const pinned = this.pin(item, phone.contactId, phone.role, phone.number);
      const after = candidates.find((c) => c !== item && c.phone && (!auto || c.window.inWindow));
      const nextPreview = after ? {
        propertyId: after.propertyId, address: after.address, label: after.label,
        contactName: after.phone!.contactName, number: after.phone!.number,
      } : null;
      // Pause or hide arrived while saving: pin the next lead, but do not dial it.
      if (this.snap.state === 'PAUSED') {
        this.set({ current: pinned, next: nextPreview, wrapUp: null, phone: 'idle', record: 'draft', pausedFrom: 'READY' });
        return;
      }
      this.set({
        state: 'READY', current: pinned, next: nextPreview, wrapUp: null, phone: 'idle', record: 'draft', staged: null,
        message: auto ? `Next: ${item.address}.` : `Next: ${item.address} — press Call when you are ready.`,
      });
      if (auto) {
        if (!this.deps.isVisible()) { this.suspend('HIDDEN'); return; }
        await this.dial(gen, true);
      }
      return;
    }
    this.set({
      state: candidates.length === 0 || skips === 0 ? 'COMPLETE' : 'READY', current: null, wrapUp: null, phone: 'idle',
      message: candidates.length === 0 ? 'No more leads to call in this view.'
        : `Stopped looking after ${skips} leads could not be dialed — see why below.`,
    });
    if (this.snap.state === 'COMPLETE') this.teardown();
  }

  private pushSkip(item: CallQueueItem, reason: string): void {
    this.set({ skipped: [{ propertyId: item.propertyId, address: item.address, reason }, ...this.snap.skipped].slice(0, 20) });
  }

  // ---------------------------------------------------------------------- pause / resume / suspend

  /** Pause: no further dials, the wrap-up clock freezes, notes stay. Never hangs up. */
  pause(): void { this.suspend('OPERATOR'); }

  /** Suspend for a reason. Idempotent; the first reason sticks until Resume. */
  suspend(reason: PauseReason): void {
    if (this.snap.state === 'STARTING') {
      // Leaving Calls while ownership is pending cancels the startup; anything else lets it finish
      // (it checks visibility itself before an automatic dial).
      if (reason === 'NAVIGATED') this.cancelStart('Start cancelled because you left Calls.');
      return;
    }
    if (!this.active) return;
    if (this.snap.state === 'PAUSED') return;
    // A hidden tab while the operator is ON the phone (system phone) is expected: ignore it.
    if (reason === 'HIDDEN' && (this.snap.state === 'ON_CALL' || this.snap.state === 'DIALING')) return;
    this.invalidateTimedCommits();
    const from = this.snap.state;
    this.set({
      state: 'PAUSED', pausedReason: reason, pausedFrom: from === 'SAVING' ? 'SAVING' : from,
      wrapUp: this.snap.wrapUp ? this.freeze(this.snap.wrapUp) : null,
      message: PAUSE_REASON_TEXT[reason],
    });
  }

  /**
   * Resume. Re-checks the provider's view of the last call first: a call still live goes back to
   * "on call", never to a new dial. A wrap-up whose remainder ran out while paused asks the
   * operator rather than saving by itself. A provider that cannot be asked leaves the call's state
   * unknown — and only the operator saying it ended moves on (audit F13).
   */
  resume(): Promise<void> {
    if (this.snap.state !== 'PAUSED') return Promise.resolve();
    const gen = this.gen;
    return this.enqueue(async () => {
      if (gen !== this.gen || this.snap.state !== 'PAUSED') return;
      this.invalidateTimedCommits();
      const from = this.snap.pausedFrom || 'READY';
      const cur = this.snap.current;
      const provider = this.deps.provider();
      const callId = this.snap.liveHandoff?.providerCallId || cur?.providerCallId || '';
      if (callId && !this.terminalSeen.has(callId) && (from === 'ON_CALL' || from === 'DIALING' || this.snap.liveHandoff)) {
        if (provider.reconcile) {
          try {
            const state = await provider.reconcile(callId);
            if (gen !== this.gen) return;
            if (state.state === 'ended') {
              this.terminalSeen.add(callId);
              this.endHandoff('ended');
              this.set({ pausedReason: '', pausedFrom: '' });
              if (from === 'ON_CALL' || from === 'DIALING') { this.enterWrapUp('The call ended while paused — wrap up your notes.'); return; }
            } else if (state.state === 'unknown') {
              this.set({ message: PAUSE_REASON_TEXT.UNCERTAIN, pausedReason: 'UNCERTAIN' });
              return;
            } else {
              this.set({ state: 'ON_CALL', phone: state.state === 'ringing' ? 'ringing' : 'connected', pausedReason: '', pausedFrom: '', message: 'Still on the call.' });
              return;
            }
          } catch {
            this.set({ message: PAUSE_REASON_TEXT.UNCERTAIN, pausedReason: 'UNCERTAIN' });
            return;
          }
        } else if (from === 'ON_CALL' || from === 'DIALING') {
          // Nobody can be asked: the call's state is unknown until the operator says it ended.
          this.set({ state: 'ON_CALL', phone: 'unknown', pausedReason: '', pausedFrom: '', message: 'Resumed. WDW cannot ask the provider about this call — press “Call ended” once it is over.' });
          return;
        }
      }
      if (from === 'WRAP_UP' || from === 'SAVING') {
        const w = this.snap.wrapUp;
        if (w && w.remainingMs <= 0 && !w.held) {
          this.set({ state: 'WRAP_UP', pausedReason: '', pausedFrom: '', wrapUp: { ...w, expired: true }, blocked: 'EXPIRED_WHILE_PAUSED', message: 'Wrap-up time ran out while paused. Save & dial next, or add 30 seconds.' });
          return;
        }
        this.set({ state: 'WRAP_UP', pausedReason: '', pausedFrom: '', message: 'Resumed.' });
        this.runClock();
        return;
      }
      if (from === 'ON_CALL' || from === 'DIALING') {
        this.set({ state: 'ON_CALL', pausedReason: '', pausedFrom: '', message: 'Resumed — still on the call.' });
        return;
      }
      if (from === 'UNCERTAIN') {
        this.set({ state: 'READY', pausedReason: '', pausedFrom: '', message: 'Resumed.' });
        return;
      }
      this.set({ state: 'READY', pausedReason: '', pausedFrom: '', message: 'Resumed.' });
      if (this.snap.mode === 'AUTO') {
        if (!this.deps.isVisible()) { this.suspend('HIDDEN'); return; }
        if (cur) await this.dial(gen, true);
        else await this.advance(gen);
      }
    });
  }

  // ---------------------------------------------------------------------- plumbing

  private enqueue(work: () => Promise<void>): Promise<void> {
    const next = this.chain.then(work, work).catch((e) => {
      this.set({ error: e instanceof Error ? e.message : String(e) });
    });
    this.chain = next;
    return next;
  }

  private clearTimer(): void {
    if (this.timer !== null) { this.deps.clearTimer(this.timer); this.timer = null; }
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) { this.deps.clearTimer(this.retryTimer); this.retryTimer = null; }
  }

  private clearTimers(): void {
    this.clearTimer();
    this.clearRetry();
  }

  /** Wait for every queued command — for tests and for an orderly unmount. */
  idle(): Promise<void> {
    return this.chain;
  }
}
