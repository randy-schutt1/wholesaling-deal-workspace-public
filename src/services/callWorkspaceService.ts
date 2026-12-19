/**
 * The Calls page's service layer (D-127): today's queue, the calling sitting, and the one write
 * path a disposition goes through.
 *
 * Everything here is composition. Calls are `CallSession`s written by `callService`, next steps
 * are `FollowUpTask`s written by `followUpService`, offers go through `appendOfferEvent`, and
 * history is the property timeline. The only state this module owns is the live sitting on the
 * configuration record — and even that holds no history, only where the operator is.
 */

import type {
  AppConfiguration, CallQueueReason, CallSession, CallingConfig, CallingScope, CallingSessionState, CallingSkip,
  Contact, ContactRole, FollowUpTask, OfferEvent, Property, PropertyContactRole, PropertyLeadSource,
  DistressSignal, ScriptVersion, TimelineEvent,
} from '../domain/types';
import type { PropertyListRow } from '../domain/propertyList';
import {
  DEFAULT_CALL_WINDOW, DEFAULT_DAILY_TARGET, badNumbers, buildCallQueue, type CallQueue,
  type CallQueueItem,
} from '../domain/callQueue';
import {
  DispositionError, planDisposition, type DispositionInput, type DispositionPlan,
} from '../domain/callDispositions';
import { summarizeCalls, type CallSummary } from '../domain/callSummary';
import { normalizeScope } from '../domain/callScope';
import { readCallWindow } from '../domain/callTime';
import { dayKey } from '../domain/progress';
import { blankOfferTerms, touch } from '../domain/factories';
import { defaultConfig, getConfig } from './configService';
import { loadPropertyListRows } from './propertyListService';
import { completeCall, patchCall, saveCallProgress, startCall } from './callService';
import { scheduleFollowUp, settleTasksForCall } from './followUpService';
import { appendOfferEvent } from './analysisService';
import { appendTimelineEvent } from './timelineService';
import { publishedVersionForAudience } from './scriptService';
import { loadSavedDealNumbers, type DealNumbers } from './dealWorkspaceService';
import { WorkflowRuleError } from './propertyService';
import { repos, repositoryTransaction } from '../storage/repositories/repos';
import { nowIso, uuid } from '../utils/util';

export { DispositionError };

// ---------------------------------------------------------------------------
// Settings and the live sitting
// ---------------------------------------------------------------------------

export const DAILY_TARGET_RANGE = { min: 1, max: 500 } as const;

/** The calling settings with every absent value read as its default. */
export function resolveCallingConfig(cfg: Pick<AppConfiguration, 'calling'> | undefined): CallingConfig {
  const c = cfg?.calling;
  return {
    dailyTarget: c?.dailyTarget ?? DEFAULT_DAILY_TARGET,
    callWindowStartHour: c?.callWindowStartHour ?? DEFAULT_CALL_WINDOW.startHour,
    callWindowEndHour: c?.callWindowEndHour ?? DEFAULT_CALL_WINDOW.endHour,
    ...(c?.session ? { session: c.session } : {}),
    skips: c?.skips ?? [],
    added: c?.added ?? [],
    backlog: c?.backlog ?? [],
    autoFill: c?.autoFill ?? true,
    removed: c?.removed ?? [],
    scope: normalizeScope(c?.scope),
    savedScopes: c?.savedScopes ?? [],
    wrapUpSeconds: c?.wrapUpSeconds ?? DEFAULT_WRAP_UP_SECONDS,
  };
}

/** Wrap-up after a call, before the next lead (D-150). Editable before Start. */
export const DEFAULT_WRAP_UP_SECONDS = 60;
export const WRAP_UP_RANGE = { min: 10, max: 600 } as const;

/** Choose the Calls view (D-150). Configuration only — the queue re-reads the records. */
export async function setCallingScope(scope: CallingScope): Promise<CallingConfig> {
  const next = normalizeScope(scope);
  return updateCalling((c) => ({ ...c, scope: next }));
}

/** Save the current view under a name. Same name replaces; at most 12 kept. */
export async function saveCallingScope(name: string, scope: CallingScope): Promise<CallingConfig> {
  const label = name.trim().slice(0, 40);
  if (!label) throw new WorkflowRuleError('Name the view.');
  const next = normalizeScope(scope);
  return updateCalling((c) => {
    const others = (c.savedScopes ?? []).filter((v) => v.name.toLowerCase() !== label.toLowerCase());
    return { ...c, scope: next, savedScopes: [...others, { id: uuid(), name: label, scope: next }].slice(-12) };
  });
}

export async function deleteSavedScope(id: string): Promise<CallingConfig> {
  return updateCalling((c) => ({ ...c, savedScopes: (c.savedScopes ?? []).filter((v) => v.id !== id) }));
}

export async function setWrapUpSeconds(seconds: number): Promise<CallingConfig> {
  if (!Number.isInteger(seconds) || seconds < WRAP_UP_RANGE.min || seconds > WRAP_UP_RANGE.max) {
    throw new WorkflowRuleError(`Wrap-up must be a whole number of seconds from ${WRAP_UP_RANGE.min} to ${WRAP_UP_RANGE.max}.`);
  }
  return updateCalling((c) => ({ ...c, wrapUpSeconds: seconds }));
}

/**
 * Read-modify-write of the calling block inside ONE IndexedDB transaction, so two quick writes
 * (a skip and a pause, a disposition's advance and a target edit) cannot each read the old value
 * and have the second silently undo the first. `change` must be synchronous — only IndexedDB
 * requests may be awaited inside the transaction.
 */
async function updateCalling(
  change: (calling: CallingConfig, cfg: AppConfiguration) => CallingConfig,
): Promise<CallingConfig> {
  await getConfig(); // bootstraps a first-run workspace outside the transaction
  return repositoryTransaction(['appConfig'], async (tx) => {
    const store = repos.appConfig.inTransaction(tx);
    const cfg = (await store.get('config')) ?? defaultConfig();
    const calling = change(resolveCallingConfig(cfg), cfg);
    await store.put({ ...cfg, calling, updatedAt: nowIso() });
    return calling;
  });
}

export async function setDailyTarget(target: number): Promise<CallingConfig> {
  if (!Number.isInteger(target) || target < DAILY_TARGET_RANGE.min || target > DAILY_TARGET_RANGE.max) {
    throw new WorkflowRuleError(`The daily goal must be a whole number from ${DAILY_TARGET_RANGE.min} to ${DAILY_TARGET_RANGE.max}.`);
  }
  return updateCalling((c) => ({ ...c, dailyTarget: target }));
}

function today(cfg: AppConfiguration, now: Date): string {
  return dayKey(now, cfg.timezone);
}

/** Auto-fill on or off (D-144). Off, the queue is follow-ups and the operator's own picks. */
export async function setAutoFill(on: boolean): Promise<CallingConfig> {
  return updateCalling((c) => ({ ...c, autoFill: on }));
}

/**
 * Start calling — or pick the sitting back up. A sitting from an earlier day is ended first: the
 * queue is today's, and yesterday's "Call 12 of 37" means nothing this morning.
 */
export async function startCallingSession(operatorId: string, now = new Date()): Promise<CallingSessionState> {
  const calling = await updateCalling((c, cfg) => {
    const day = today(cfg, now);
    const existing = c.session;
    if (existing && existing.status !== 'ENDED' && existing.day === day) {
      return { ...c, session: { ...existing, status: 'ACTIVE', pausedAt: '' } };
    }
    const session: CallingSessionState = {
      id: uuid(), operatorId, day, status: 'ACTIVE', startedAt: now.toISOString(),
      pausedAt: '', endedAt: '', currentPropertyId: '', extraLeads: existing?.day === day ? existing.extraLeads : 0,
    };
    return { ...c, session };
  });
  return calling.session!;
}

export async function pauseCallingSession(now = new Date()): Promise<CallingSessionState | undefined> {
  const calling = await updateCalling((c) => (c.session && c.session.status === 'ACTIVE'
    ? { ...c, session: { ...c.session, status: 'PAUSED', pausedAt: now.toISOString() } } : c));
  return calling.session;
}

export async function resumeCallingSession(): Promise<CallingSessionState | undefined> {
  const calling = await updateCalling((c) => (c.session && c.session.status === 'PAUSED'
    ? { ...c, session: { ...c.session, status: 'ACTIVE', pausedAt: '' } } : c));
  return calling.session;
}

export async function endCallingSession(now = new Date()): Promise<CallingSessionState | undefined> {
  const calling = await updateCalling((c) => (c.session && c.session.status !== 'ENDED'
    ? { ...c, session: { ...c.session, status: 'ENDED', endedAt: now.toISOString(), currentPropertyId: '' } } : c));
  return calling.session;
}

/** Pin the lead on screen, so a refresh or a trip to another page returns to the same seller. */
export async function setCurrentLead(propertyId: string): Promise<void> {
  await updateCalling((c) => (c.session && c.session.currentPropertyId !== propertyId
    ? { ...c, session: { ...c.session, currentPropertyId: propertyId } } : c));
}

// ---------------------------------------------------------------------------
// The operator's own picks: add to Calls, move to the backlog (D-139)
// ---------------------------------------------------------------------------

export interface CallsPickResult {
  changed: number;
  /** Leads that could not be added, with why — shown to the operator, never dropped silently. */
  refused: { propertyId: string; address: string; reason: string }[];
}

/**
 * Put leads into Calls by hand. Each stays in the queue until a call on it is closed out, then the
 * ordinary rules take over. Adding a backlogged lead takes it out of the backlog. A dead, archived
 * or do-not-contact lead is refused and said so — adding it would put a call on screen that must
 * not be made.
 *
 * `day` plans the leads for a later day (D-144) — tomorrow's list, built tonight. A day that is today
 * or already past is simply today. Adding a lead sent back to the property list today undoes that.
 */
export async function addToCalls(
  propertyIds: string[], operatorId: string, now = new Date(), options: { day?: string } = {},
): Promise<CallsPickResult> {
  const at = now.toISOString();
  const cfgNow = await getConfig();
  const todayKey = today(cfgNow, now);
  const day = options.day && options.day > todayKey ? options.day : undefined;
  const refused: CallsPickResult['refused'] = [];
  const accepted: string[] = [];
  for (const id of [...new Set(propertyIds)]) {
    const p = await repos.properties.get(id);
    const address = p ? [p.address1, p.city].filter(Boolean).join(', ') : '';
    const reason = !p ? 'not found' : p.archived ? 'archived' : p.doNotContact ? 'do not contact'
      : p.stage === 'DEAD' ? 'marked dead — move it back to a stage first' : '';
    if (reason) { refused.push({ propertyId: id, address, reason }); continue; }
    accepted.push(id);
  }
  if (accepted.length) {
    const set = new Set(accepted);
    await updateCalling((c) => ({
      ...c,
      added: [
        ...(c.added ?? []).filter((a) => !set.has(a.propertyId)),
        ...accepted.map((propertyId) => ({ propertyId, at, by: operatorId, ...(day ? { day } : {}) })),
      ],
      backlog: (c.backlog ?? []).filter((b) => !set.has(b.propertyId)),
      removed: (c.removed ?? []).filter((r) => r.day === todayKey && !set.has(r.propertyId)),
    }));
    for (const propertyId of accepted) {
      await appendTimelineEvent({
        propertyId, operatorId, eventType: 'OTHER', occurredAt: at,
        summary: day ? `Added to Calls for ${day} by the operator` : 'Added to Calls by the operator',
        metadata: { callsPick: 'ADDED', ...(day ? { day } : {}) },
      });
    }
  }
  return { changed: accepted.length, refused };
}

/**
 * Take leads out of Calls into the backlog. They stay out of every day's queue — follow-ups
 * included — until added back. A call left open on one is saved as incomplete, the same as a skip.
 */
export async function moveToBacklog(propertyIds: string[], operatorId: string, now = new Date()): Promise<CallsPickResult> {
  const at = now.toISOString();
  const ids = [...new Set(propertyIds)];
  const set = new Set(ids);
  const cfg = await getConfig();
  const sittingId = cfg.calling?.session?.id ?? '';
  const open = (await repos.callSessions.getAll()).filter((s) => set.has(s.propertyId)
    && s.status === 'IN_PROGRESS' && !!sittingId && s.dialSessionId === sittingId);
  for (const s of open) await saveCallProgress(s, operatorId, true);
  await updateCalling((c) => ({
    ...c,
    added: (c.added ?? []).filter((a) => !set.has(a.propertyId)),
    backlog: [...(c.backlog ?? []).filter((b) => !set.has(b.propertyId)), ...ids.map((propertyId) => ({ propertyId, at, by: operatorId }))],
    ...(c.session && set.has(c.session.currentPropertyId) ? { session: { ...c.session, currentPropertyId: '' } } : {}),
  }));
  for (const propertyId of ids) {
    await appendTimelineEvent({
      propertyId, operatorId, eventType: 'OTHER', occurredAt: at,
      summary: 'Moved to the Calls backlog by the operator', metadata: { callsPick: 'BACKLOG' },
    });
  }
  return { changed: ids.length, refused: [] };
}

/**
 * Take leads out of Calls and back to the property list (D-144). Their picks go — whatever day they
 * were planned for — and so does any backlog entry. With `notToday` (the default) they are also out
 * of today's queue, follow-ups and auto-fill included; from tomorrow the ordinary rules apply again,
 * which is the difference from the backlog. A call left open on one is saved as incomplete.
 */
export async function removeFromCalls(
  propertyIds: string[], operatorId: string, now = new Date(), options: { notToday?: boolean } = {},
): Promise<CallsPickResult> {
  const notToday = options.notToday ?? true;
  const at = now.toISOString();
  const ids = [...new Set(propertyIds)];
  const set = new Set(ids);
  const cfg = await getConfig();
  const day = today(cfg, now);
  const sittingId = cfg.calling?.session?.id ?? '';
  if (notToday) {
    const open = (await repos.callSessions.getAll()).filter((s) => set.has(s.propertyId)
      && s.status === 'IN_PROGRESS' && !!sittingId && s.dialSessionId === sittingId);
    for (const s of open) await saveCallProgress(s, operatorId, true);
  }
  await updateCalling((c) => ({
    ...c,
    added: (c.added ?? []).filter((a) => !set.has(a.propertyId)),
    backlog: (c.backlog ?? []).filter((b) => !set.has(b.propertyId)),
    removed: [
      ...(c.removed ?? []).filter((r) => r.day === day && !set.has(r.propertyId)),
      ...(notToday ? ids.map((propertyId) => ({ day, propertyId, at, by: operatorId })) : []),
    ],
    ...(notToday && c.session && set.has(c.session.currentPropertyId) ? { session: { ...c.session, currentPropertyId: '' } } : {}),
  }));
  for (const propertyId of ids) {
    await appendTimelineEvent({
      propertyId, operatorId, eventType: 'OTHER', occurredAt: at,
      summary: 'Taken out of Calls by the operator — back on the property list', metadata: { callsPick: 'REMOVED' },
    });
  }
  return { changed: ids.length, refused: [] };
}

/**
 * "Fill for me" (D-144): WDW chooses, the operator keeps the say. The best untouched leads for `day`
 * (today unless later) are added as ordinary picks — so each is on the list to review and remove, and
 * the choice does not shift under the operator as scores move. `count` defaults to the places the
 * goal has left that day.
 */
export async function fillCalls(
  operatorId: string, now = new Date(), options: { day?: string; count?: number } = {},
): Promise<CallsPickResult & { requested: number }> {
  if (options.count !== undefined && (!Number.isInteger(options.count) || options.count < 1 || options.count > DAILY_TARGET_RANGE.max)) {
    throw new WorkflowRuleError(`Fill between 1 and ${DAILY_TARGET_RANGE.max} leads.`);
  }
  const cfg = await getConfig();
  const todayKey = today(cfg, now);
  const day = options.day && options.day > todayKey ? options.day : todayKey;
  // The queue as that day will see it: a later day is read from noon on it, so its follow-ups are due
  // and its planned picks are live.
  const when = day === todayKey ? now : noonOn(day, now, todayKey);
  const { queue } = await buildQueueFor(when, cfg, { autoFill: false, sameDay: day === todayKey });
  // Planning ahead never takes a lead off today's list: whatever today will call is not tomorrow's to fill.
  const busyToday = day === todayKey ? new Set<string>()
    : new Set((await buildQueueFor(now, cfg)).queue.items.map((i) => i.propertyId));
  const requested = options.count ?? queue.counts.openSlots;
  const ids = queue.fillCandidates.filter((id) => !busyToday.has(id)).slice(0, requested);
  if (ids.length === 0) return { changed: 0, refused: [], requested };
  const res = await addToCalls(ids, operatorId, now, day === todayKey ? {} : { day });
  return { ...res, requested };
}

/** A moment on a later day key, reached by whole days from now (never across more than a year). */
function noonOn(day: string, now: Date, todayKey: string): Date {
  const days = Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${todayKey}T12:00:00Z`)) / 86_400_000);
  return new Date(now.getTime() + Math.min(Math.max(days, 0), 366) * 86_400_000);
}

/** "Call More Leads": raise today's queue past the goal, on purpose and by a stated amount. */
export async function callMoreLeads(count: number, operatorId: string, now = new Date()): Promise<CallingSessionState> {
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new WorkflowRuleError('Add between 1 and 100 more leads.');
  }
  await startCallingSession(operatorId, now);
  const calling = await updateCalling((c) => ({
    ...c, session: { ...c.session!, extraLeads: c.session!.extraLeads + count },
  }));
  return calling.session!;
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

export interface LoadedCallQueue {
  queue: CallQueue;
  /** Settings, plus `session` only while today's sitting is live (active or paused). */
  calling: CallingConfig;
  /** Today's sitting in any state — including ended, which the summary still shows. */
  sittingToday: CallingSessionState | undefined;
  timezone: string;
  rowsById: Map<string, PropertyListRow>;
  /** Every call session closed out today, for the summary. */
  todaysSessions: CallSession[];
  /** The backlog, newest first, with each lead's row (a lead since deleted is left out). */
  backlog: { propertyId: string; at: string; row: PropertyListRow }[];
  /** Leads planned for a later day (D-144), soonest day first, with each lead's row. */
  planned: { propertyId: string; at: string; day: string; row: PropertyListRow }[];
}

/**
 * Assemble today's queue. One read per store: the property list bundle (which the list page
 * already loads the same way) plus follow-ups, calls, offers, contacts and roles — never a read
 * per lead.
 */
/**
 * The queue for the day `now` falls on. `sameDay` false reads a later day: today's skips, removals and
 * extra leads belong to today and are not carried into it.
 */
async function buildQueueFor(
  now: Date, cfg: AppConfiguration, options: { autoFill?: boolean; sameDay?: boolean; scope?: CallingScope } = {},
) {
  const [rows, tasks, sessions, offers, roles, contacts] = await Promise.all([
    loadPropertyListRows(), repos.followUpTasks.getAll(), repos.callSessions.getAll(),
    repos.offerEvents.getAll(), repos.propertyContactRoles.getAll(), repos.contacts.getAll(),
  ]);
  const calling = resolveCallingConfig(cfg);
  const day = today(cfg, now);
  const sameDay = options.sameDay ?? true;
  const queue = buildCallQueue({
    rows, tasks, sessions, offers, roles, contacts,
    skips: sameDay ? (calling.skips ?? []).filter((s) => s.day === day) : [],
    now, timezone: cfg.timezone,
    dailyTarget: calling.dailyTarget,
    extraLeads: sameDay && calling.session?.day === day ? calling.session.extraLeads : 0,
    callWindowStartHour: calling.callWindowStartHour,
    callWindowEndHour: calling.callWindowEndHour,
    added: calling.added ?? [],
    backlog: calling.backlog ?? [],
    removed: sameDay ? (calling.removed ?? []).filter((r) => r.day === day) : [],
    autoFill: options.autoFill ?? calling.autoFill,
    scope: options.scope ?? calling.scope,
  });
  return { queue, rows, sessions, calling, day };
}

export async function loadCallQueue(now = new Date()): Promise<LoadedCallQueue> {
  const cfg = await getConfig();
  const { queue, rows, sessions, calling, day } = await buildQueueFor(now, cfg);
  const liveSession = calling.session && calling.session.day === day && calling.session.status !== 'ENDED'
    ? calling.session : undefined;
  // Yesterday's sitting, or one already ended, is not today's — the page must not resume it.
  const { session: stored, ...settings } = calling;
  return {
    queue,
    calling: { ...settings, ...(liveSession ? { session: liveSession } : {}) },
    sittingToday: stored?.day === day ? stored : undefined,
    timezone: cfg.timezone,
    rowsById: new Map(rows.map((r) => [r.id, r])),
    todaysSessions: sessions.filter((s) => s.status === 'COMPLETED' && s.endedAt
      && dayKey(s.endedAt, cfg.timezone) === day),
    backlog: (() => {
      const byId = new Map(rows.map((r) => [r.id, r]));
      return (calling.backlog ?? [])
        .map((b) => ({ propertyId: b.propertyId, at: b.at, row: byId.get(b.propertyId)! }))
        .filter((b) => !!b.row)
        .sort((a, b) => b.at.localeCompare(a.at));
    })(),
    planned: (() => {
      const byId = new Map(rows.map((r) => [r.id, r]));
      return (calling.added ?? [])
        .filter((a) => !!a.day && a.day > day && byId.has(a.propertyId))
        .map((a) => ({ propertyId: a.propertyId, at: a.at, day: a.day!, row: byId.get(a.propertyId)! }))
        .sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at));
    })(),
  };
}

/** Summary of one sitting and of the whole day, from the call sessions alone. */
export function summarizeDay(todaysSessions: CallSession[], sittingId: string): { sitting: CallSummary; today: CallSummary } {
  return {
    sitting: summarizeCalls(todaysSessions.filter((s) => s.dialSessionId === sittingId)),
    today: summarizeCalls(todaysSessions),
  };
}

// ---------------------------------------------------------------------------
// One lead's context
// ---------------------------------------------------------------------------

export interface CallContactOption {
  contact: Contact;
  role: PropertyContactRole;
  /** Each number with whether a call has proved it bad. */
  phones: { label: string; number: string; bad: boolean }[];
}

export interface CallContext {
  property: Property;
  contacts: CallContactOption[];
  /** Completed and in-progress calls on this property, newest first. */
  calls: CallSession[];
  offers: OfferEvent[];
  tasks: FollowUpTask[];
  timeline: TimelineEvent[];
  leadSources: PropertyLeadSource[];
  signals: DistressSignal[];
  dealNumbers: DealNumbers | null;
  script: { audience: string; version: ScriptVersion } | null;
  /** The call on this lead that is still open from this sitting — its notes come back with it. */
  openCall: CallSession | null;
}

function scriptAudienceFor(role: ContactRole): 'SELLER' | 'LANDLORD' | 'LISTING_AGENT' {
  if (role === 'LANDLORD') return 'LANDLORD';
  if (role === 'LISTING_AGENT' || role === 'BUYER_AGENT' || role === 'BROKER') return 'LISTING_AGENT';
  return 'SELLER';
}

export async function loadCallContext(
  propertyId: string, operatorId: string, sittingId: string, role: ContactRole = 'SELLER',
): Promise<CallContext> {
  const [property, roles, contacts, sessions, offers, tasks, events, sources, signals] = await Promise.all([
    repos.properties.getOrThrow(propertyId), repos.propertyContactRoles.getAll(), repos.contacts.getAll(),
    repos.callSessions.getAll(), repos.offerEvents.getAll(), repos.followUpTasks.getAll(),
    repos.timelineEvents.getAll(), repos.propertyLeadSources.getAll(), repos.distressSignals.getAll(),
  ]);
  const contactById = new Map(contacts.map((c) => [c.id, c]));
  const bad = badNumbers(sessions);
  const mine = <T extends { propertyId: string }>(xs: T[]) => xs.filter((x) => x.propertyId === propertyId);
  const calls = mine(sessions).sort((a, b) => (b.endedAt || b.startedAt).localeCompare(a.endedAt || a.startedAt));
  const [dealNumbers, script] = await Promise.all([
    loadSavedDealNumbers(property, operatorId).catch(() => null),
    publishedVersionForAudience(scriptAudienceFor(role)),
  ]);
  return {
    property,
    contacts: mine(roles)
      .map((r) => ({ role: r, contact: contactById.get(r.contactId) }))
      .filter((x): x is { role: PropertyContactRole; contact: Contact } => !!x.contact)
      .map(({ role: r, contact }) => ({
        role: r, contact,
        phones: contact.phones.map((p) => ({ ...p, bad: bad.has(p.number.replace(/\D/g, '')) })),
      })),
    calls,
    offers: mine(offers).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
    tasks: mine(tasks).sort((a, b) => b.dueAt.localeCompare(a.dueAt)),
    timeline: mine(events).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
    leadSources: mine(sources),
    signals: mine(signals).filter((s) => s.status === 'ACTIVE'),
    dealNumbers,
    script: script ? { audience: script.definition.audience, version: script.version } : null,
    openCall: calls.find((c) => c.status === 'IN_PROGRESS' && c.dialSessionId === sittingId) ?? null,
  };
}

// ---------------------------------------------------------------------------
// Dialling, notes, skipping
// ---------------------------------------------------------------------------

/**
 * Open the call record for this dial — one `CallSession` per LOGICAL dial (D-150, audit F11).
 *
 * A logical dial is one press of Call, named by `attemptKey`. The caller makes a new key for every
 * deliberate dial and reuses it only to retry that same press.
 *
 *   - The same key on a record already handed off is the same press arriving twice (a double
 *     click): that record is returned unchanged — never re-pointed, never dialled twice.
 *   - An open record that was never handed off (nothing rang on it) is reused for the same
 *     contact and re-pointed to the number now chosen — atomically, and only while it is still
 *     un-handed-off.
 *   - Anything else — a record that was handed off under another key (or none), a provider's
 *     call, another person — is a real earlier dial. It is kept as it was and saved INCOMPLETE
 *     ("superseded by a new dial"), and a new record is opened. That includes a deliberate redial
 *     of the SAME number: the system phone cannot see a call, so a second press after the first
 *     ended is a second attempt, and the earlier record keeps its own identity.
 *
 * A hand-off is not proof that anything rang. Only COMPLETED sessions count in analytics, so a
 * superseded attempt is visible on the timeline and never inflates the dial count.
 */
export async function beginDial(input: {
  item: Pick<CallQueueItem, 'propertyId' | 'attemptNumber' | 'reason'>;
  contactId: string; role: ContactRole; phoneNumber: string; sittingId: string; operatorId: string;
  providerId?: string;
  /** The logical dial this belongs to (one Call press). Absent = a new dial. */
  attemptKey?: string;
}): Promise<CallSession> {
  const open = (await repos.callSessions.getAll()).find((s) => s.propertyId === input.item.propertyId
    && s.status === 'IN_PROGRESS' && s.dialSessionId === input.sittingId);
  if (open) {
    const physical = !!open.handedOffAt || !!open.providerCallId;
    if (physical && !!input.attemptKey && open.dialAttemptKey === input.attemptKey) return open;
    if (!physical && open.contactId === input.contactId) {
      const patched = await patchCall(open.id, (fresh) => {
        if (fresh.status !== 'IN_PROGRESS' || fresh.handedOffAt || fresh.providerCallId) return null;
        const next = {
          ...fresh, phoneNumber: input.phoneNumber,
          ...(input.attemptKey ? { dialAttemptKey: input.attemptKey } : {}),
          ...(input.providerId ? { providerId: input.providerId } : {}),
        };
        return next.phoneNumber === fresh.phoneNumber && next.dialAttemptKey === fresh.dialAttemptKey
          && next.providerId === fresh.providerId ? null : next;
      }, input.operatorId);
      const still = patched?.call;
      if (still && still.status === 'IN_PROGRESS' && !still.handedOffAt && !still.providerCallId) return still;
      // A hand-off landed on it meanwhile: it is a real attempt after all.
    }
    await supersedeAttempt(open.id, input.phoneNumber, input.operatorId);
  }
  return startCall({
    propertyId: input.item.propertyId, contactId: input.contactId, contactRole: input.role,
    operatorId: input.operatorId, direction: 'OUTBOUND', phoneNumber: input.phoneNumber,
    attemptNumber: input.item.attemptNumber, dialSessionId: input.sittingId,
    queueReason: input.item.reason,
    ...(input.providerId ? { providerId: input.providerId } : {}),
    ...(input.attemptKey ? { dialAttemptKey: input.attemptKey } : {}),
  });
}

/** Keep an earlier attempt exactly as it was and save it incomplete — never re-point it. */
async function supersedeAttempt(callSessionId: string, nextNumber: string, operatorId: string): Promise<void> {
  const res = await patchCall(callSessionId, (fresh) => (fresh.status !== 'IN_PROGRESS' ? null : {
    ...fresh, status: 'INCOMPLETE',
    summary: [fresh.summary, `Superseded by a new dial to ${nextNumber}.`].filter(Boolean).join('\n'),
  }), operatorId);
  if (res?.changed) {
    await appendTimelineEvent({
      propertyId: res.call.propertyId, operatorId, eventType: 'CALL_INCOMPLETE',
      summary: 'Call saved as incomplete (does not count as a completed interaction)',
      linkedEntityType: 'callSession', linkedEntityId: res.call.id,
    });
  }
}

/**
 * A dial attempt that was opened but never handed to the phone, and will not be: saved INCOMPLETE
 * with why (an automatic dial whose lead failed the last re-check). A record that was handed off
 * is left alone — it rang, or may have.
 */
export async function abandonUndialedAttempt(callSessionId: string, reason: string, operatorId: string): Promise<void> {
  const res = await patchCall(callSessionId, (fresh) => (fresh.status !== 'IN_PROGRESS' || fresh.handedOffAt || fresh.providerCallId ? null : {
    ...fresh, status: 'INCOMPLETE',
    summary: [fresh.summary, `Not dialled: ${reason}.`].filter(Boolean).join('\n'),
  }), operatorId);
  if (res?.changed) {
    await appendTimelineEvent({
      propertyId: res.call.propertyId, operatorId, eventType: 'CALL_INCOMPLETE',
      summary: `Call not placed — ${reason}`, linkedEntityType: 'callSession', linkedEntityId: res.call.id,
    });
  }
}

/**
 * Stamp what the phone reported onto the still-open attempt (D-150): the hand-off, the provider's
 * call id, and its start / connect / end times and terminal reason. Applied to the record as it
 * is at the moment of writing, in one transaction (audit F5), so a notes autosave and a lifecycle
 * stamp never erase each other. First report wins for every field. A completed (sealed) record is
 * history and is left alone — a provider event arriving after close-out changes nothing.
 */
export async function recordDialLifecycle(callSessionId: string, patch: Pick<Partial<CallSession>,
  'providerId' | 'providerCallId' | 'handedOffAt' | 'providerStartedAt' | 'providerConnectedAt' | 'providerEndedAt' | 'providerEndReason'>,
operatorId: string): Promise<CallSession | null> {
  const res = await patchCall(callSessionId, (fresh) => {
    if (fresh.status !== 'IN_PROGRESS') return null;
    const next: CallSession = { ...fresh };
    let changed = false;
    for (const [k, v] of Object.entries(patch) as [keyof typeof patch, string | undefined][]) {
      if (v === undefined || v === '') continue;
      // First report wins for timestamps and the call id: a duplicate or late event never moves them.
      if (fresh[k]) continue;
      (next as unknown as Record<string, string>)[k] = v;
      changed = true;
    }
    return changed ? next : null;
  }, operatorId);
  if (!res || res.call.status !== 'IN_PROGRESS') return null;
  return res.call;
}

/**
 * Re-read the records for one lead immediately before a dial (D-150) — never trust the row the
 * queue was built from a minute ago. `auto` adds the checks only an automatic dial needs (audit
 * F12): local calling hours, and that the lead is STILL in today's Calls view — rebuilt now, under
 * the current view, provider, market and role scope, with commitments kept from every source unless
 * the view is strict. A person pressing Call outside hours or outside the view chose to.
 */
export async function checkDialEligibility(input: {
  propertyId: string; contactId: string; number: string; auto: boolean; now?: Date;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const now = input.now ?? new Date();
  const [property, contact, roles, sessions, cfg] = await Promise.all([
    repos.properties.get(input.propertyId), repos.contacts.get(input.contactId),
    repos.propertyContactRoles.getAll(), repos.callSessions.getAll(), getConfig(),
  ]);
  if (!property) return { ok: false, reason: 'the property no longer exists' };
  if (property.archived) return { ok: false, reason: 'archived' };
  if (property.doNotContact) return { ok: false, reason: 'the property is marked do not contact' };
  if (property.stage === 'DEAD' || property.stage === 'CLOSED') return { ok: false, reason: `marked ${property.stage === 'DEAD' ? 'dead' : 'closed'}` };
  if (!contact) return { ok: false, reason: 'the contact was removed' };
  if (contact.doNotContact) return { ok: false, reason: 'the contact is do-not-call' };
  const link = roles.find((r) => r.propertyId === input.propertyId && r.contactId === input.contactId);
  if (!link) return { ok: false, reason: 'the contact is no longer on this property' };
  if (link.ownershipOrDecisionStatus === 'ROLE_TO_REVIEW') return { ok: false, reason: 'the contact’s role still needs confirming' };
  const digitsOnly = input.number.replace(/\D/g, '');
  if (digitsOnly.length < 10) return { ok: false, reason: 'no dialable number' };
  if (!contact.phones.some((p) => p.number.replace(/\D/g, '') === digitsOnly)) return { ok: false, reason: 'that number is no longer on the contact' };
  if (badNumbers(sessions).has(digitsOnly)) return { ok: false, reason: 'that number was marked bad on an earlier call' };
  const calling = resolveCallingConfig(cfg);
  const day = today(cfg, now);
  if ((calling.backlog ?? []).some((b) => b.propertyId === input.propertyId)) return { ok: false, reason: 'moved to the backlog' };
  if ((calling.removed ?? []).some((r) => r.day === day && r.propertyId === input.propertyId)) return { ok: false, reason: 'sent back to properties today' };
  if (input.auto) {
    const window = readCallWindow(property.state, now, calling.callWindowStartHour, calling.callWindowEndHour);
    if (!window.inWindow) return { ok: false, reason: `outside local calling hours${window.note ? ` (${window.note})` : ''}` };
    const { queue } = await buildQueueFor(now, cfg);
    const member = queue.items.find((i) => i.propertyId === input.propertyId);
    if (!member) return { ok: false, reason: 'no longer in today’s Calls view' };
    if (member.skipped) return { ok: false, reason: `skipped today — ${member.skipped.reason}` };
    const roleScope = calling.scope?.roles ?? [];
    if (roleScope.length > 0 && !roleScope.includes(link.role) && !(member.mandatory && !calling.scope?.strict)) {
      return { ok: false, reason: 'that contact’s role is outside this Calls view' };
    }
  }
  return { ok: true };
}

/** Persist live notes onto the open call, as a field patch on the latest record (audit F5). */
export async function saveLiveNotes(callSessionId: string, notes: string, operatorId: string): Promise<CallSession> {
  const res = await patchCall(callSessionId, (fresh) => (fresh.rawNotes === notes ? null : { ...fresh, rawNotes: notes }), operatorId);
  if (!res) throw new WorkflowRuleError('That call no longer exists.');
  return res.call; // a COMPLETED record comes back untouched: its notes were sealed with the call
}

/**
 * Words typed after a call was sealed (audit F4) — the save took the notes as they were when it
 * started. They stay on the lead they were written about: appended to its history as a note linked
 * to the call, never written into the sealed record and never carried to the next lead. Idempotent
 * for the same text, so a retried save records them once.
 */
export async function recordLateCallNotes(input: {
  callSessionId: string; propertyId: string; sealedNotes: string; latestNotes: string; operatorId: string;
}): Promise<boolean> {
  const latest = input.latestNotes.trim();
  if (!latest || latest === input.sealedNotes.trim()) return false;
  const added = input.latestNotes.startsWith(input.sealedNotes) ? input.latestNotes.slice(input.sealedNotes.length).trim() : latest;
  if (!added) return false;
  const id = `tl:late-notes:${input.callSessionId}:${hashText(added)}`;
  return repositoryTransaction(['timelineEvents'], async (tx) => {
    const store = repos.timelineEvents.inTransaction(tx);
    if (await store.get(id)) return false;
    await store.put({
      id, propertyId: input.propertyId, eventType: 'OTHER', occurredAt: nowIso(), operatorId: input.operatorId,
      summary: `Call notes added after the call was saved: ${added}`,
      linkedEntityType: 'callSession', linkedEntityId: input.callSessionId,
      metadata: { lateCallNotes: true },
    });
    return true;
  });
}

/** A short stable fingerprint for an id segment (FNV-1a). */
function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

export const SKIP_REASONS = [
  'Bad time for this seller', 'Research the property first', 'Need a better number', 'Other',
] as const;

/**
 * Skip a lead for now. It stays in today's queue, listed last with the reason, and the skip is
 * written to the property's history — a skipped seller never simply stops appearing.
 */
export async function skipLead(input: {
  propertyId: string; reason: string; operatorId: string; now?: Date;
}): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new WorkflowRuleError('Say why this lead is being skipped.');
  const now = input.now ?? new Date();
  const at = now.toISOString();
  const cfg = await getConfig();
  const day = today(cfg, now);
  const sittingId = cfg.calling?.session?.id ?? '';
  const open = (await repos.callSessions.getAll()).find((s) => s.propertyId === input.propertyId
    && s.status === 'IN_PROGRESS' && !!sittingId && s.dialSessionId === sittingId);
  if (open) await saveCallProgress(open, input.operatorId, true);
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'OTHER',
    summary: `Skipped in today's calls — ${reason}`,
    metadata: { callQueueSkip: true, reason, day, sittingId },
    occurredAt: at,
  });
  const skip: CallingSkip = { day, propertyId: input.propertyId, reason, at };
  await updateCalling((c) => ({
    ...c,
    skips: [...(c.skips ?? []).filter((s) => s.day === day), skip],
    ...(c.session && c.session.currentPropertyId === input.propertyId
      ? { session: { ...c.session, currentPropertyId: '' } } : {}),
  }));
}

// ---------------------------------------------------------------------------
// Disposition — the one write path
// ---------------------------------------------------------------------------

export interface RecordDispositionInput {
  item: Pick<CallQueueItem, 'propertyId' | 'attemptNumber' | 'reason' | 'dueTaskIds'>;
  contactId: string;
  role: ContactRole;
  phoneNumber: string;
  /** Whether the contact set has another usable number after this one. */
  hasOtherNumber: boolean;
  sittingId: string;
  operatorId: string;
  liveNotes: string;
  /**
   * When this lead was put on screen. A call on this lead sealed after that moment is THIS
   * close-out, already recorded — a retry then only re-runs the idempotent tail instead of
   * opening a second call record.
   */
  leadShownAt: string;
  choice: Omit<DispositionInput, 'role' | 'attemptNumber' | 'hasOtherNumber' | 'now'>;
  now?: Date;
}

export interface RecordDispositionResult {
  call: CallSession;
  plan: DispositionPlan;
  nextTaskId: string;
  offerEventId: string;
}

const inFlight = new Map<string, Promise<RecordDispositionResult>>();

/**
 * Close out a call from the Calls page.
 *
 * Idempotent and ordered so a failure part-way can be retried safely:
 *   1. the plan is validated before anything is written;
 *   2. the call record is found (or opened, when the dial happened on another phone);
 *   3. the offer, then the follow-up, are written and their ids saved on the still-open call —
 *      a retry finds the ids and does not write them again;
 *   4. `completeCall` seals the call — the commit point, after which the call is history;
 *   5. the follow-ups the call answered are settled and the sitting moves on.
 * Steps after 4 are themselves idempotent. A second click while the first is still saving gets
 * the first click's promise, not a second call record.
 */
export function recordDisposition(input: RecordDispositionInput): Promise<RecordDispositionResult> {
  const key = `${input.sittingId}:${input.item.propertyId}`;
  const running = inFlight.get(key);
  if (running) return running;
  const work = doRecordDisposition(input).finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}

async function doRecordDisposition(input: RecordDispositionInput): Promise<RecordDispositionResult> {
  const now = input.now ?? new Date();
  const { operatorId } = input;

  const sittingCalls = (await repos.callSessions.getAll()).filter((s) => s.propertyId === input.item.propertyId
    && s.dialSessionId === input.sittingId);
  const sealed = sittingCalls
    .filter((s) => s.status === 'COMPLETED' && (s.endedAt || '') >= input.leadShownAt)
    .sort((a, b) => b.endedAt.localeCompare(a.endedAt))[0];
  const open = sittingCalls.find((s) => s.status === 'IN_PROGRESS');
  // The outcome is about the person actually dialled (audit F8): an attempt already on record
  // pins the role and the contact, whoever is selected on screen now. Only a call made on
  // another phone, with no record yet, takes the screen's choice.
  const attempt = sealed ?? open;
  const role = attempt?.contactRole ?? input.role;
  const plan = planDisposition({
    ...input.choice, role, attemptNumber: input.item.attemptNumber,
    hasOtherNumber: input.hasOtherNumber, now,
  });
  if (sealed) {
    await finishDisposition(sealed, plan, input);
    return { call: sealed, plan, nextTaskId: sealed.nextActionTaskId, offerEventId: sealed.offerEventId ?? '' };
  }

  let call = open ?? await beginDial({
    item: input.item, contactId: input.contactId, role: input.role,
    phoneNumber: input.phoneNumber, sittingId: input.sittingId, operatorId,
  });

  // Notes and the one-line summary go on the open record first, so nothing typed is lost if a
  // later step fails — as field patches on the latest record, never a stale whole-record write.
  const summary = input.liveNotes.trim() ? `${plan.summary}\n${input.liveNotes.trim()}` : plan.summary;
  call = await patchOpen(call.id, (f) => ({ ...f, rawNotes: input.liveNotes, summary, phoneNumber: f.phoneNumber || input.phoneNumber }), operatorId);

  if (plan.offerCents !== null && !call.offerEventId) {
    const offer = await appendOfferEvent({
      propertyId: call.propertyId, direction: 'OUTBOUND', channel: 'VERBAL', kind: 'OFFER',
      amountCents: plan.offerCents, terms: blankOfferTerms(), analysisRunId: '', recommendedOfferId: '',
      contactId: call.contactId, statusOrResponse: 'Made on a call — awaiting response',
      operatorId, occurredAt: now.toISOString(),
    });
    call = await patchOpen(call.id, (f) => (f.offerEventId ? null : { ...f, offerEventId: offer.id }), operatorId);
  }

  if (plan.nextAction && !call.nextActionTaskId) {
    const task = await scheduleFollowUp({
      propertyId: call.propertyId, contactId: call.contactId, type: plan.nextAction.type,
      reason: plan.nextAction.reason, dueAt: plan.nextAction.dueAt,
      assignedOperatorId: operatorId, operatorId,
      // Whose follow-up it is follows the person dialled, not the person selected afterwards.
      entityType: ['SELLER', 'CO_OWNER', 'LANDLORD'].includes(call.contactRole) ? 'SELLER' : 'PROPERTY',
    });
    call = await patchOpen(call.id, (f) => (f.nextActionTaskId ? null : { ...f, nextActionTaskId: task.id }), operatorId);
  }

  const completed = await completeCall({
    session: call,
    outcomes: plan.outcomes,
    qualityConversation: plan.qualityConversation,
    contactResponse: '',
    summary,
    operatorId,
    ...(plan.nextAction ? {
      nextAction: { ...plan.nextAction, assignedOperatorId: operatorId },
      existingNextActionTaskId: call.nextActionTaskId,
    } : {}),
    ...(plan.terminalReason ? { terminalReason: plan.terminalReason } : {}),
  });

  await finishDisposition(completed, plan, input);
  return {
    call: completed, plan, nextTaskId: completed.nextActionTaskId, offerEventId: completed.offerEventId ?? '',
  };
}

/** A field patch on the still-open call; refuses (rather than rewrites) a call sealed meanwhile. */
async function patchOpen(id: string, change: (fresh: CallSession) => CallSession | null, operatorId: string): Promise<CallSession> {
  const res = await patchCall(id, change, operatorId);
  if (!res) throw new WorkflowRuleError('That call no longer exists.');
  if (res.call.status === 'COMPLETED') throw new WorkflowRuleError('This call was already saved — reload to see it.');
  return res.call;
}

async function finishDisposition(
  call: CallSession, plan: DispositionPlan, input: RecordDispositionInput,
): Promise<void> {
  await settleTasksForCall({
    propertyId: call.propertyId, answeredTaskIds: input.item.dueTaskIds,
    nextTaskId: call.nextActionTaskId, callSessionId: call.id, contactId: call.contactId,
    outcomeNote: plan.summary, operatorId: input.operatorId,
    ...(plan.terminalReason ? { terminalReason: plan.terminalReason } : {}),
  });
  if (plan.dncReason) {
    const contact = await repos.contacts.get(call.contactId);
    if (contact && contact.doNotContactReason !== plan.dncReason) {
      await repos.contacts.put(touch({ ...contact, doNotContactReason: plan.dncReason }, input.operatorId));
    }
  }
  await updateCalling((c) => (c.session && c.session.currentPropertyId === call.propertyId
    ? { ...c, session: { ...c.session, currentPropertyId: '' } } : c));
}

export type { CallQueue, CallQueueItem, CallQueueReason };
