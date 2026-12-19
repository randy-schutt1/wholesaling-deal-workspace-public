/**
 * Today's call queue (D-127) — who the operator should ring today, and in what order.
 *
 * Pure: every input is passed in, nothing is read from storage, and `now` is a parameter. The
 * service assembles the inputs from the stores the rest of WDW already writes; this module only
 * decides. That is what lets the same rules be proved in a unit test and trusted on screen.
 *
 * Nothing about the queue is stored. It is recomputed from the records, so a follow-up scheduled
 * on the property page, an offer recorded from the OM box or a call closed out from the Deal
 * Workspace all move the queue exactly as a disposition made on the Calls page does.
 */

import type {
  CallOutcome, CallQueueReason, CallSession, CallingScope, Contact, ContactRole, FollowUpTask, OfferEvent,
  PropertyContactRole, Stage,
} from './types';
import { inScope } from './callScope';
import { ROLE_TO_REVIEW } from './leadIdentity';
import type { PropertyListRow } from './propertyList';
import { DECISION_MAKER_ROLES, isContactMade, isNoConnect } from './callOutcomes';
import { dayKey, shiftDay } from './progress';
import { readCallWindow, type CallWindowReading } from './callTime';
import { countdownText, type ForeclosureUrgency } from './foreclosureTimeline';

/**
 * Where a foreclosure puts a lead in the fill order (D-128). Only an auction inside 30 days
 * jumps the line — that is the time-bound part. A foreclosure with no date, or one far out,
 * keeps its place by deal score like any other lead, and a passed auction goes to the back
 * because it needs verifying before anyone dials it.
 */
function foreclosureFillTier(u: ForeclosureUrgency): number {
  switch (u) {
    case 'CRITICAL': return 0;
    case 'URGENT': return 1;
    case 'SOON': return 2;
    case 'AUCTION_PASSED': return 4;
    default: return 3;
  }
}

/** A foreclosure the list evidenced and that is still live — a reason to sell on its own. */
const LIVE_FORECLOSURE: readonly ForeclosureUrgency[] = [
  'CRITICAL', 'URGENT', 'SOON', 'SCHEDULED', 'NO_SALE_DATE',
];

/** Priority order. Position in this list IS the rank; the first eight are mandatory. */
export const CALL_QUEUE_REASONS: readonly CallQueueReason[] = [
  'OVERDUE_CALLBACK', 'OVERDUE_FOLLOW_UP', 'CALLBACK_TODAY', 'FOLLOW_UP_TODAY',
  'NEGOTIATION', 'OFFER_FOLLOW_UP', 'INTERESTED', 'RETRY', 'ADDED',
  'NEW_QUALIFIED', 'NEW_LEAD',
];

/**
 * The first nine: never cut to fit the daily goal. A lead the operator added by hand is one (D-139),
 * and since D-144 it takes a place in the goal like any other mandatory call — auto-fill only tops up
 * what the operator's own picks and follow-ups leave open.
 */
export const MANDATORY_REASONS: readonly CallQueueReason[] = CALL_QUEUE_REASONS.slice(0, 9);

export const CALL_QUEUE_REASON_LABELS: Record<CallQueueReason, string> = {
  OVERDUE_CALLBACK: 'Overdue Callback',
  OVERDUE_FOLLOW_UP: 'Overdue Follow-Up',
  CALLBACK_TODAY: 'Seller Callback',
  FOLLOW_UP_TODAY: 'Follow-Up Due',
  NEGOTIATION: 'Negotiation',
  OFFER_FOLLOW_UP: 'Offer Follow-Up',
  INTERESTED: 'Interested Seller',
  RETRY: 'Another Attempt',
  ADDED: 'Added by You',
  NEW_QUALIFIED: 'New Lead',
  NEW_LEAD: 'New Lead',
};

export const DEFAULT_DAILY_TARGET = 50;
export const DEFAULT_CALL_WINDOW = { startHour: 8, endHour: 21 } as const;

/**
 * Attempts without ever reaching anyone after which an un-tasked lead stops being re-offered on
 * its own. A lead with a dated follow-up is always offered when it is due, whatever the count —
 * that follow-up is somebody's decision to try again.
 */
export const MAX_UNTASKED_ATTEMPTS = 6;

/** Days a live conversation or an outstanding offer is left alone before it is re-offered. */
export const TOUCH_GAP_DAYS = 2;

/** Stages where the conversation is over, or the deal is past the phone. */
const CLOSED_STAGES: readonly Stage[] = [
  'DEAD', 'CLOSED', 'UNDER_CONTRACT', 'TITLE_DUE_DILIGENCE', 'DISPOSITION', 'CLOSING',
];

/** Endings that mean the number itself is no good — the next attempt must use another. */
export const BAD_NUMBER_OUTCOMES: readonly CallOutcome[] = ['WRONG_NUMBER', 'NUMBER_UNREACHABLE'];

/** Outcomes after which a reached seller is not "interested" and should not be re-offered. */
const NEGATIVE_OUTCOMES: readonly CallOutcome[] = [
  'NOT_INTERESTED', 'DO_NOT_CONTACT', 'PROPERTY_UNAVAILABLE', 'PASS',
];

/** Who on a property the queue will dial, best first. */
const ROLE_ORDER: readonly ContactRole[] = [
  'SELLER', 'CO_OWNER', 'LANDLORD', 'LISTING_AGENT', 'BROKER', 'BUYER_AGENT', 'ATTORNEY',
];

const IN_WINDOW: CallWindowReading = { zone: '', localTimeLabel: '', inWindow: true, note: '' };

export type QueueRow = Pick<PropertyListRow,
  | 'id' | 'address1' | 'city' | 'state' | 'zip' | 'archived' | 'doNotContact' | 'pipelineStage'
  | 'distressSignalCount' | 'motivation' | 'dealScore' | 'createdAt'
  | 'foreclosureUrgency' | 'daysToAuction' | 'leadVerdict' | 'favorite'>
  // D-150: what the Calls views read. Optional so a row built by hand in a test still works.
  & Partial<Pick<PropertyListRow, 'identity' | 'market' | 'ownerName' | 'sellerName'>>;

/**
 * Why an in-scope lead is not ready to dial (D-150). Shown to the operator — a lead never just
 * vanishes from Calls without saying why.
 */
export type AttentionReason =
  | 'NO_NUMBER' | 'DNC' | 'BAD_NUMBER' | 'ROLE_REVIEW' | 'OUTSIDE_HOURS' | 'SKIPPED'
  | 'FUTURE_FOLLOW_UP' | 'BACKLOG' | 'OUT_OF_SCOPE_COMMITMENT';

export const ATTENTION_REASON_LABELS: Record<AttentionReason, string> = {
  NO_NUMBER: 'No usable number',
  DNC: 'Do not call',
  BAD_NUMBER: 'Number marked bad',
  ROLE_REVIEW: 'Contact role to review',
  OUTSIDE_HOURS: 'Outside calling hours',
  SKIPPED: 'Skipped today',
  FUTURE_FOLLOW_UP: 'Follow-up set for a later day',
  BACKLOG: 'In the backlog',
  OUT_OF_SCOPE_COMMITMENT: 'Owed today, outside this view',
};

export interface CallAttentionItem {
  propertyId: string;
  address: string;
  reason: AttentionReason;
  detail: string;
  /** The queue reason it would have had, when it had one. */
  queueReason: CallQueueReason | '';
  /** For ROLE_REVIEW: the contact waiting for a role. */
  reviewContactId: string;
}

export interface QueuePhone {
  contactId: string;
  contactName: string;
  role: ContactRole;
  number: string;
  label: string;
}

export interface CallQueueItem {
  propertyId: string;
  /** "123 Main St, Riviera Beach" — for the queue list, which has no other record in hand. */
  address: string;
  reason: CallQueueReason;
  rank: number;
  mandatory: boolean;
  /** Human label: "Overdue Follow-Up", "Attempt #2", "New Lead". */
  label: string;
  /** One supporting line: the follow-up reason, the offer, the due date. */
  detail: string;
  /** The open CALL follow-up that put this lead here, when one did. */
  taskId: string;
  /** Every open CALL follow-up on this property due today or earlier — all are answered by the call. */
  dueTaskIds: string[];
  dueAt: string;
  /** The number this attempt will be: completed outbound attempts + 1. */
  attemptNumber: number;
  /** Best number to ring, or null when none is usable (never in `items`). */
  phone: QueuePhone | null;
  /**
   * Starred as a top prospect. Carried so the queue can show the same star the property list
   * shows — a lead marked worth working must look that way on the screen it is dialled from.
   * It does not change the order: the queue's order is what is DUE, not what is liked.
   */
  favorite: boolean;
  /** The property's state, which the local calling hours are read from. */
  state: string;
  window: CallWindowReading;
  /** Set when the operator skipped this lead today; it stays listed, last. */
  skipped: { reason: string; at: string } | null;
  lastOutcomes: CallOutcome[];
  lastTouchAt: string;
}

export interface CallQueueCounts {
  dailyTarget: number;
  /** Outbound dials closed out today, on any screen. */
  completedToday: number;
  remaining: number;
  /** completedToday + remaining — the day's queue as it stands. */
  totalToday: number;
  overdue: number;
  dueToday: number;
  /** Negotiations, outstanding offers, interested sellers and retries with no due task. */
  activeDeals: number;
  mandatory: number;
  /** Untouched leads added to reach the target. */
  newAttempts: number;
  /** Due follow-ups the queue cannot dial: no usable number, or the contact is do-not-contact. */
  dueWithoutNumber: number;
  /** Leads the operator added by hand that are in today's queue (D-139). */
  added: number;
  /** Leads the operator added that the queue cannot dial: no usable number. */
  addedWithoutNumber: number;
  /** Leads in the backlog — out of Calls until added back. */
  backlog: number;
  /**
   * Places left in the goal after today's mandatory calls and dials already made (D-144): what
   * auto-fill tops up, or what "Fill the rest for me" picks when auto-fill is off.
   */
  openSlots: number;
  /** Whether untouched leads were filled in automatically. */
  autoFill: boolean;
  /** In the queue, inside calling hours and not skipped — what Start would dial now (D-150). */
  ready: number;
  /** Commitments a strict view left out (D-150). Never silently dropped: counted and listed. */
  excludedCommitments: number;
}

export interface CallQueue {
  today: string;
  items: CallQueueItem[];
  /** The next lead to put on screen: first in-window, not skipped. '' when none. */
  nextPropertyId: string;
  counts: CallQueueCounts;
  /**
   * Every lead the goal could fill with, best first, whether or not it was filled — what "Fill for
   * me" picks from (D-144). Leads already in `items` lead the list when auto-fill is on.
   */
  fillCandidates: string[];
  /** In-scope leads that cannot be dialled now, each with why (D-150). */
  attention: CallAttentionItem[];
}

export interface CallQueueSkip { propertyId: string; reason: string; at: string }

export interface BuildCallQueueInput {
  rows: QueueRow[];
  tasks: FollowUpTask[];
  sessions: CallSession[];
  offers: OfferEvent[];
  roles: PropertyContactRole[];
  contacts: Contact[];
  /** Skips recorded today. Only the latest per property counts. */
  skips: CallQueueSkip[];
  now: Date;
  timezone: string;
  dailyTarget: number;
  extraLeads: number;
  callWindowStartHour: number;
  callWindowEndHour: number;
  /**
   * Leads the operator added by hand, with when (D-139). `day` plans one for a later day (D-144): it
   * is held out of the queue — and out of the fill — until that day, then behaves as any other pick.
   */
  added?: { propertyId: string; at: string; day?: string }[];
  /** Leads in the backlog (D-139). */
  backlog?: { propertyId: string }[];
  /** Leads the operator sent back to the property list today: out of today's queue only (D-144). */
  removed?: { propertyId: string }[];
  /** Fill untouched leads up to the goal. Off: follow-ups and the operator's picks only (D-144). */
  autoFill?: boolean;
  /** Which leads Calls prepares (D-150). Absent = the All view, exactly the pre-D-150 queue. */
  scope?: CallingScope;
}

function digits(number: string): string {
  return number.replace(/\D/g, '');
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item); else map.set(k, [item]);
  }
  return map;
}

function nameOf(c: Contact): string {
  return `${c.firstName} ${c.lastName}`.trim() || c.company || 'Unnamed contact';
}

/** Is this a follow-up the queue answers by dialling? */
export function isQueueTask(t: FollowUpTask): boolean {
  const entity = t.entityType ?? 'PROPERTY';
  return t.status === 'OPEN' && t.type === 'CALL' && !!t.propertyId
    && (entity === 'PROPERTY' || entity === 'SELLER');
}

/**
 * Numbers that have been proved bad: the most recent call placed to that number ended as a
 * wrong number or a dead line. A later successful call to the same number clears it.
 */
export function badNumbers(sessions: CallSession[]): Set<string> {
  const latestByNumber = new Map<string, CallSession>();
  for (const s of sessions) {
    if (s.status !== 'COMPLETED' || !s.phoneNumber) continue;
    const key = digits(s.phoneNumber);
    const prev = latestByNumber.get(key);
    if (!prev || (s.endedAt || s.startedAt) > (prev.endedAt || prev.startedAt)) latestByNumber.set(key, s);
  }
  const bad = new Set<string>();
  for (const [key, s] of latestByNumber) {
    if (s.outcomes.some((o) => BAD_NUMBER_OUTCOMES.includes(o))) bad.add(key);
  }
  return bad;
}

/**
 * The best number to ring on a property: a decision-maker contact that is not do-not-contact,
 * preferring the follow-up's own contact, then the primary, then role order; and the first of
 * their numbers that is a real number and not proved bad.
 */
export function choosePhone(
  roles: PropertyContactRole[], contactById: Map<string, Contact>, bad: Set<string>,
  preferContactId = '',
): QueuePhone | null {
  const candidates = roles
    .filter((r) => DECISION_MAKER_ROLES.includes(r.role))
    .map((r) => ({ role: r, contact: contactById.get(r.contactId) }))
    .filter((x): x is { role: PropertyContactRole; contact: Contact } => !!x.contact && !x.contact.doNotContact)
    .sort((a, b) => {
      const pref = (x: typeof a) => (preferContactId && x.contact.id === preferContactId ? 0 : 1);
      const primary = (x: typeof a) => (x.role.isPrimary ? 0 : 1);
      const order = (x: typeof a) => {
        const i = ROLE_ORDER.indexOf(x.role.role);
        return i === -1 ? ROLE_ORDER.length : i;
      };
      return pref(a) - pref(b) || primary(a) - primary(b) || order(a) - order(b);
    });
  for (const { role, contact } of candidates) {
    const phone = contact.phones.find((p) => digits(p.number).length >= 10 && !bad.has(digits(p.number)));
    if (phone) {
      return {
        contactId: contact.id, contactName: nameOf(contact), role: role.role,
        number: phone.number, label: phone.label,
      };
    }
  }
  return null;
}

/**
 * Why `choosePhone` found nothing — the specific blocker the operator can act on (D-150).
 * Checked in the order a fix would take: a contact waiting for its role, then do-not-call, then
 * numbers proved bad, then simply no number.
 */
export function whyNoPhone(
  roles: PropertyContactRole[], contactById: Map<string, Contact>, bad: Set<string>,
): { reason: 'ROLE_REVIEW' | 'DNC' | 'BAD_NUMBER' | 'NO_NUMBER'; contactId: string } {
  const dialable = (c: Contact | undefined) => !!c && c.phones.some((p) => digits(p.number).length >= 10);
  const review = roles.find((r) => r.ownershipOrDecisionStatus === ROLE_TO_REVIEW && dialable(contactById.get(r.contactId)));
  if (review) return { reason: 'ROLE_REVIEW', contactId: review.contactId };
  const deciders = roles.filter((r) => DECISION_MAKER_ROLES.includes(r.role))
    .map((r) => contactById.get(r.contactId)).filter((c): c is Contact => dialable(c));
  if (deciders.length > 0 && deciders.every((c) => c.doNotContact)) return { reason: 'DNC', contactId: '' };
  const live = deciders.filter((c) => !c.doNotContact);
  const allBad = live.length > 0 && live.every((c) => c.phones
    .filter((p) => digits(p.number).length >= 10).every((p) => bad.has(digits(p.number))));
  if (allBad) return { reason: 'BAD_NUMBER', contactId: '' };
  return { reason: 'NO_NUMBER', contactId: '' };
}

/** "Attempt #3" for a retry, the reason's label otherwise. */
export function labelFor(reason: CallQueueReason, attemptNumber: number): string {
  return reason === 'RETRY' ? `Attempt #${attemptNumber}` : CALL_QUEUE_REASON_LABELS[reason];
}

function money(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString('en-US')}`;
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : '';
}

export function buildCallQueue(input: BuildCallQueueInput): CallQueue {
  const { timezone, now } = input;
  const today = dayKey(now, timezone);
  const touchCutoff = shiftDay(today, -TOUCH_GAP_DAYS);
  // `dayKey` builds a formatter on every call; a workspace has thousands of stamps to bucket.
  // One formatter, and each stamp read once (the same answer `dayKey` gives).
  const dayFormat = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const dayCache = new Map<string, string>();
  const dayOf = (stamp: string): string => {
    let day = dayCache.get(stamp);
    if (day === undefined) {
      const date = new Date(stamp);
      if (!Number.isFinite(date.getTime())) day = '';
      else {
        const parts = dayFormat.formatToParts(date);
        day = ['year', 'month', 'day'].map((k) => parts.find((p) => p.type === k)!.value).join('-');
      }
      dayCache.set(stamp, day);
    }
    return day;
  };

  const contactById = new Map(input.contacts.map((c) => [c.id, c]));
  const rolesByProperty = groupBy(input.roles, (r) => r.propertyId);
  const tasksByProperty = groupBy(input.tasks.filter(isQueueTask), (t) => t.propertyId);
  const sessionsByProperty = groupBy(input.sessions, (s) => s.propertyId);
  const offersByProperty = groupBy(input.offers, (o) => o.propertyId);
  const sessionByTaskId = new Map(
    input.sessions.filter((s) => s.nextActionTaskId).map((s) => [s.nextActionTaskId, s]),
  );
  const bad = badNumbers(input.sessions);
  const latestSkip = new Map<string, CallQueueSkip>();
  for (const skip of input.skips) {
    const prev = latestSkip.get(skip.propertyId);
    if (!prev || skip.at > prev.at) latestSkip.set(skip.propertyId, skip);
  }

  const completedToday = input.sessions.filter((s) => s.status === 'COMPLETED'
    && s.direction === 'OUTBOUND' && s.endedAt && dayOf(s.endedAt) === today).length;

  const mandatory: CallQueueItem[] = [];
  const fill: CallQueueItem[] = [];
  let dueWithoutNumber = 0;
  let addedWithoutNumber = 0;
  const backlog = new Set((input.backlog ?? []).map((b) => b.propertyId));
  const addedAt = new Map((input.added ?? []).map((a) => [a.propertyId, a.at]));
  const plannedFor = new Map((input.added ?? []).filter((a) => a.day).map((a) => [a.propertyId, a.day!]));
  const removedToday = new Set((input.removed ?? []).map((r) => r.propertyId));

  const scope = input.scope;
  const scoped = !!scope && scope.view !== 'ALL';
  const attention: CallAttentionItem[] = [];
  let excludedCommitments = 0;
  const addressOf = (row: QueueRow) => [row.address1, row.city].filter(Boolean).join(', ');
  const note = (row: QueueRow, reason: AttentionReason, detail = '', queueReason: CallQueueReason | '' = '', reviewContactId = '') => {
    attention.push({ propertyId: row.id, address: addressOf(row), reason, detail, queueReason, reviewContactId });
  };

  for (const row of input.rows) {
    const rowInScope = !scope || inScope(scope, row);
    // The operator took it out of Calls: nothing brings it back but the operator (D-139).
    if (backlog.has(row.id)) {
      if (scoped && rowInScope && !row.archived && row.pipelineStage !== 'DEAD' && row.pipelineStage !== 'CLOSED') note(row, 'BACKLOG');
      continue;
    }
    // Sent back to the property list today: not today, whatever would bring it up (D-144).
    if (removedToday.has(row.id)) continue;
    if (row.archived || row.doNotContact) continue;
    if (row.pipelineStage === 'DEAD' || row.pipelineStage === 'CLOSED') continue;

    const sessions = (sessionsByProperty.get(row.id) ?? [])
      .filter((s) => s.status === 'COMPLETED')
      .sort((a, b) => (a.endedAt || a.startedAt).localeCompare(b.endedAt || b.startedAt));
    const outbound = sessions.filter((s) => s.direction === 'OUTBOUND');
    const last = sessions[sessions.length - 1];
    const lastTouchAt = last ? (last.endedAt || last.startedAt) : '';
    const lastCallToday = [...outbound].reverse()
      .find((s) => s.endedAt && dayOf(s.endedAt) === today);

    const openTasks = (tasksByProperty.get(row.id) ?? [])
      .slice().sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id));
    const dueTasks = openTasks.filter((t) => dayOf(t.dueAt) <= today)
      // Already rung today: only a follow-up scheduled AFTER that call brings it back today —
      // "call me back at three" — never the task the call just answered.
      .filter((t) => !lastCallToday || t.createdAt > (lastCallToday.endedAt || ''));
    const futureCallTask = openTasks.find((t) => dayOf(t.dueAt) > today);
    // Added by hand and not yet called since: the operator's pick outranks the rules that would
    // otherwise hold it back — a follow-up dated next week, a stage past the phone, a list verdict.
    const pickedAt = addedAt.get(row.id);
    // Planned for a later day: kept for that day — not picked yet, and not the fill's to take (D-144).
    const reserved = (plannedFor.get(row.id) ?? '') > today;
    const picked = !!pickedAt && !reserved && !outbound.some((s) => (s.endedAt || s.startedAt) > pickedAt);

    if (lastCallToday && dueTasks.length === 0 && !picked) continue; // worked today
    const attemptNumber = outbound.length + 1;
    const lastOutcomes = last?.outcomes ?? [];

    let reason: CallQueueReason | null = null;
    let task: FollowUpTask | undefined;
    let detail = '';

    if (dueTasks.length > 0) {
      // A due follow-up is answered whatever the stage, short of a closed or dead deal: somebody
      // decided to make this call and dated it.
      const classified = dueTasks.map((t) => {
        const origin = sessionByTaskId.get(t.id);
        const overdue = dayOf(t.dueAt) < today;
        const callback = !!origin?.outcomes.includes('CALLBACK_REQUESTED');
        const retry = !callback && !!origin && isNoConnect(origin.outcomes);
        const r: CallQueueReason = callback
          ? (overdue ? 'OVERDUE_CALLBACK' : 'CALLBACK_TODAY')
          : retry ? 'RETRY'
            : overdue ? 'OVERDUE_FOLLOW_UP' : 'FOLLOW_UP_TODAY';
        return { t, r };
      }).sort((a, b) => CALL_QUEUE_REASONS.indexOf(a.r) - CALL_QUEUE_REASONS.indexOf(b.r)
        || a.t.dueAt.localeCompare(b.t.dueAt));
      reason = classified[0]!.r;
      task = classified[0]!.t;
      const overdue = dayOf(task.dueAt) < today;
      detail = [
        task.reason,
        overdue ? `due ${shortDate(task.dueAt)}` : 'due today',
      ].filter(Boolean).join(' · ');
    } else {
      if (futureCallTask && !picked) { // returns on its own when it is due
        if (scoped && rowInScope) note(row, 'FUTURE_FOLLOW_UP', `due ${shortDate(futureCallTask.dueAt)}`);
        continue;
      }
      if (CLOSED_STAGES.includes(row.pipelineStage) && !picked) continue;

      const offers = (offersByProperty.get(row.id) ?? [])
        .slice().sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id));
      const latestOffer = offers[offers.length - 1];
      const lastOutboundOffer = [...offers].reverse().find((o) => o.direction === 'OUTBOUND'
        && (o.kind === 'OFFER' || o.kind === 'COUNTER') && o.amountCents > 0);
      const offerAnswered = !!lastOutboundOffer && offers.some((o) => o.occurredAt >= lastOutboundOffer.occurredAt
        && o.id !== lastOutboundOffer.id
        && ['ACCEPTANCE_VERBAL', 'REJECTION', 'WITHDRAWAL', 'PREEMPTIVE_REJECTION'].includes(o.kind));
      const lastTouchDay = [lastTouchAt, lastOutboundOffer?.occurredAt ?? '']
        .filter(Boolean).map((s) => dayOf(s)).sort().pop() ?? '';
      const restedEnough = !lastTouchDay || lastTouchDay <= touchCutoff;
      const negative = lastOutcomes.some((o) => NEGATIVE_OUTCOMES.includes(o));

      if ((latestOffer?.direction === 'INBOUND' && latestOffer.kind === 'COUNTER')
        || (lastOutcomes.includes('COUNTER_RECEIVED') && !negative)) {
        reason = 'NEGOTIATION';
        detail = latestOffer?.direction === 'INBOUND' && latestOffer.amountCents > 0
          ? `Seller countered at ${money(latestOffer.amountCents)}` : 'Seller countered';
      } else if (lastOutboundOffer && !offerAnswered && restedEnough && !negative) {
        reason = 'OFFER_FOLLOW_UP';
        detail = `Offered ${money(lastOutboundOffer.amountCents)} on ${shortDate(lastOutboundOffer.occurredAt)}`;
      } else if (sessions.length > 0 || offers.length > 0) {
        // Any history at all — a call, or an offer recorded without one — means this is not a
        // new lead. What it is instead depends on whether anyone was ever reached.
        const everReached = sessions.some((s) => isContactMade(s.outcomes));
        if (everReached && !negative && restedEnough && openTasks.length === 0) {
          reason = 'INTERESTED';
          detail = `Last spoke ${shortDate(lastTouchAt)}`;
        } else if (!everReached && outbound.length > 0 && outbound.length < MAX_UNTASKED_ATTEMPTS
          && restedEnough && openTasks.length === 0
          // Never reached, and the house has since sold at auction or gone back to the bank:
          // the person being retried no longer owns it (D-124, D-128).
          && row.foreclosureUrgency !== 'TITLE_TRANSFERRED'
          // Nor a lead its lists say is gone — sold, passed, inside the runway, thin equity (D-135).
          && row.leadVerdict?.state !== 'NOT_A_LEAD') {
          reason = 'RETRY';
          detail = `Last tried ${shortDate(lastTouchAt)}`;
        }
      } else if (row.foreclosureUrgency !== 'TITLE_TRANSFERRED' && row.leadVerdict?.state !== 'NOT_A_LEAD') {
        // A finished foreclosure is not a new lead: the list names whoever bought it (D-124). Nor is
        // any lead that fails the owner's rules (D-135) — a call to it is time wasted.
        const qualified = row.distressSignalCount > 0
          || row.motivation === 'HIGH' || row.motivation === 'MEDIUM'
          || LIVE_FORECLOSURE.includes(row.foreclosureUrgency);
        reason = qualified ? 'NEW_QUALIFIED' : 'NEW_LEAD';
        detail = row.distressSignalCount > 0
          ? `${row.distressSignalCount} reason${row.distressSignalCount === 1 ? '' : 's'} to sell on record`
          : '';
      }
    }
    if (picked && (!reason || !MANDATORY_REASONS.includes(reason))) {
      reason = 'ADDED';
      detail = [`Added ${shortDate(pickedAt!)}`, detail].filter(Boolean).join(' · ');
    }
    if (!reason) continue;
    if (reserved && !MANDATORY_REASONS.includes(reason)) continue;
    // D-150 views. A commitment (anything mandatory, the operator's picks included) is kept from
    // every source unless the view is strict — and then it is counted, never silently dropped.
    // New leads come only from the view; the Due view adds none.
    const isCommitment = MANDATORY_REASONS.includes(reason);
    if (scope?.view === 'DUE' && !isCommitment) continue;
    if (!rowInScope) {
      if (!isCommitment) continue;
      if (scope?.strict) {
        excludedCommitments += 1;
        note(row, 'OUT_OF_SCOPE_COMMITMENT', CALL_QUEUE_REASON_LABELS[reason], reason);
        continue;
      }
    }
    // The clock leads the line whatever brought the lead up — a callback on a house auctioning
    // Thursday is a different call from the same callback with no sale set.
    const clock = countdownText({ urgency: row.foreclosureUrgency, daysToAuction: row.daysToAuction });
    if (clock) detail = [clock, detail].filter(Boolean).join(' · ');

    const phone = choosePhone(rolesByProperty.get(row.id) ?? [], contactById, bad, task?.contactId ?? '');
    if (!phone) {
      if (task) dueWithoutNumber += 1;
      else if (picked) addedWithoutNumber += 1;
      const why = whyNoPhone(rolesByProperty.get(row.id) ?? [], contactById, bad);
      note(row, why.reason, CALL_QUEUE_REASON_LABELS[reason], reason, why.contactId);
      continue;
    }
    // Narrowed to sellers, or to agents: by the person the queue would actually ring.
    if (scope?.roles?.length && !scope.roles.includes(phone.role) && !(isCommitment && !scope.strict)) {
      if (isCommitment) { excludedCommitments += 1; note(row, 'OUT_OF_SCOPE_COMMITMENT', CALL_QUEUE_REASON_LABELS[reason], reason); }
      continue;
    }
    const rank = CALL_QUEUE_REASONS.indexOf(reason);
    const skip = latestSkip.get(row.id);
    const item: CallQueueItem = {
      propertyId: row.id,
      address: [row.address1, row.city].filter(Boolean).join(', '),
      favorite: !!row.favorite,
      reason,
      rank,
      mandatory: MANDATORY_REASONS.includes(reason),
      label: labelFor(reason, attemptNumber),
      detail,
      taskId: task?.id ?? '',
      dueTaskIds: dueTasks.map((t) => t.id),
      dueAt: task?.dueAt ?? '',
      attemptNumber,
      phone,
      // Read below, only for leads that make it into today's queue.
      window: IN_WINDOW,
      state: row.state,
      // A skip only holds until the lead is worked again.
      skipped: skip && (!lastTouchAt || skip.at > lastTouchAt) ? { reason: skip.reason, at: skip.at } : null,
      lastOutcomes,
      lastTouchAt,
    };
    (item.mandatory ? mandatory : fill).push(item);
  }

  const scoreOf = new Map(input.rows.map((r) => [r.id, r]));
  mandatory.sort((a, b) => a.rank - b.rank
    || (a.dueAt || a.lastTouchAt).localeCompare(b.dueAt || b.lastTouchAt)
    || a.propertyId.localeCompare(b.propertyId));
  // D-150 opt-in: among NEW leads only — never above anything owed — PPL leads with a REAL received
  // date go first, newest first. Undated leads keep their usual place; no date is assumed.
  const freshOf = (id: string) => (scope?.freshPplFirst ? (scoreOf.get(id)?.identity?.ppl.latestReceivedAt ?? '') : '');
  fill.sort((a, b) => {
    const ra = scoreOf.get(a.propertyId)!;
    const rb = scoreOf.get(b.propertyId)!;
    const fa = freshOf(a.propertyId);
    const fb = freshOf(b.propertyId);
    if (fa || fb) {
      if (!fa) return 1;
      if (!fb) return -1;
      if (fa !== fb) return fb.localeCompare(fa);
    }
    return a.rank - b.rank
      || foreclosureFillTier(ra.foreclosureUrgency) - foreclosureFillTier(rb.foreclosureUrgency)
      // Two auctions in the same band: the sooner one first.
      || (ra.daysToAuction ?? Number.MAX_SAFE_INTEGER) - (rb.daysToAuction ?? Number.MAX_SAFE_INTEGER)
      || rb.dealScore.value - ra.dealScore.value
      || rb.distressSignalCount - ra.distressSignalCount
      || ra.createdAt.localeCompare(rb.createdAt)
      || a.propertyId.localeCompare(b.propertyId);
  });

  // Mandatory calls are never cut to fit the target; untouched leads only fill what is left.
  // The extra leads the operator asked for sit on top of the target, so every dial made against
  // them still brings "remaining" down by one.
  // Leads the operator added by hand take their place in the goal (owner, 2026-09-17, D-144):
  // forty picks on a goal of fifty leave ten for the fill, not fifty more. With auto-fill off
  // nothing is filled; the open places are offered to the operator instead.
  const autoFill = input.autoFill ?? true;
  const openSlots = Math.max(0,
    input.dailyTarget + input.extraLeads - completedToday - mandatory.length);
  const chosen = [...mandatory, ...(autoFill ? fill.slice(0, openSlots) : [])];
  for (const item of chosen) {
    item.window = readCallWindow(item.state, now, input.callWindowStartHour, input.callWindowEndHour);
  }

  // Order on screen: callable now, then waiting for their local morning, then skipped.
  const bucket = (i: CallQueueItem) => (i.skipped ? 2 : i.window.inWindow ? 0 : 1);
  const position = new Map(chosen.map((item, index) => [item, index]));
  const items = chosen.slice().sort((a, b) => bucket(a) - bucket(b)
    || (a.skipped && b.skipped ? a.skipped.at.localeCompare(b.skipped.at) : 0)
    || position.get(a)! - position.get(b)!);

  const next = items.find((i) => !i.skipped && i.window.inWindow);
  for (const item of items) {
    if (item.skipped) {
      attention.push({ propertyId: item.propertyId, address: item.address, reason: 'SKIPPED', detail: item.skipped.reason, queueReason: item.reason, reviewContactId: '' });
    } else if (!item.window.inWindow) {
      attention.push({ propertyId: item.propertyId, address: item.address, reason: 'OUTSIDE_HOURS', detail: item.window.note, queueReason: item.reason, reviewContactId: '' });
    }
  }
  const overdue = chosen.filter((i) => i.dueAt && dayOf(i.dueAt) < today).length;
  const dueToday = chosen.filter((i) => i.dueAt && dayOf(i.dueAt) === today).length;
  const newAttempts = chosen.filter((i) => !i.mandatory).length;
  const added = chosen.filter((i) => i.reason === 'ADDED').length;

  return {
    today,
    items,
    nextPropertyId: next?.propertyId ?? '',
    counts: {
      dailyTarget: input.dailyTarget,
      completedToday,
      remaining: items.length,
      totalToday: completedToday + items.length,
      overdue,
      dueToday,
      activeDeals: mandatory.length - overdue - dueToday - added,
      mandatory: mandatory.length,
      newAttempts,
      dueWithoutNumber,
      added,
      addedWithoutNumber,
      backlog: input.rows.filter((r) => backlog.has(r.id)).length,
      openSlots,
      autoFill,
      ready: items.filter((i) => !i.skipped && i.window.inWindow).length,
      excludedCommitments,
    },
    fillCandidates: fill.map((i) => i.propertyId),
    attention,
  };
}
