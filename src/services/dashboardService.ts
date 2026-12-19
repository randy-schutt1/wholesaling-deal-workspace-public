/**
 * Dashboard assembly — turns the workspace's stores into one `DashboardSnapshot`.
 *
 * `liveDashboardProvider` derives everything from IndexedDB (properties, follow-up tasks,
 * offers, timeline, comps, photos). It is the only provider — the fictional demo dataset the
 * dashboard used to open on was removed at the owner's instruction (D-050), and the mock
 * market-intelligence feed that supplied Market Watch, Flip Signals and the Sources tray went
 * with those three unrendered cards.
 *
 * The page never talks to a repository directly; it asks `getDashboardProvider()` for one.
 * Replacing IndexedDB with Supabase or an HTTP API later means writing another provider,
 * not touching a component.
 *
 * Derivation notes (assumptions are documented rather than hidden):
 *   - "Est. Offer" is the property's REVIEWED recommended offer. The dashboard never runs
 *     the canonical offer formula itself.
 *   - "Potential Fee" = as-is comp value − recommended offer, and is null unless both exist.
 *     It is an ESTIMATED sensitivity figure, never a quoted fee.
 *   - "Projected Fees" sums the potential fee of every property with an outstanding offer.
 *   - Signed contracts and closings use explicit dated milestone confirmations.
 *     Closing-period counts use actual closing dates, never property edit timestamps.
 */

import type {
  ActivityEvent, DashboardDataProvider, DashboardFilters, DashboardSnapshot, DateRange,
  Opportunity, PipelineStageSummary, PriorityAction,
} from '../domain/dashboard';
import { followUpBucketHref } from '../domain/dashboard';
import type { Comp, FollowUpTask, Property, Stage, TimelineEvent } from '../domain/types';
import { STAGE_LABELS } from '../domain/stages';
import { valueFromComps } from '../domain/compValuation';
import { repos } from '../storage/repositories/repos';
import { loadPropertyRows, displayArvCents, type PropertyRow } from '../features/properties/propertyRows';
import { bucketTasks } from './followUpService';
import { computeDealScore } from './dealScoreService';
import { buildAttentionSignals } from './needsAttentionService';
import { withinRange } from '../domain/dateRange';
import { nowIso, relativeStamp } from '../utils/util';
import { loadProgress } from './progressService';
import { dayKey } from '../domain/progress';
import { getConfig } from './configService';

// ---------------------------------------------------------------------------
// Stage grouping: fourteen record stages → the seven columns the business thinks in
// ---------------------------------------------------------------------------

interface StageGroupDef {
  key: string; label: string; stages: Stage[];
  icon: string; accent: PipelineStageSummary['accent'];
}

export const STAGE_GROUPS: StageGroupDef[] = [
  { key: 'NEW_LEADS', label: 'New Leads', stages: ['RESEARCH'], icon: 'user-plus', accent: 'blue' },
  { key: 'READY_TO_CALL', label: 'Ready to Call', stages: ['READY_TO_CALL'], icon: 'phone', accent: 'amber' },
  { key: 'ANALYZING', label: 'Analyzing', stages: ['CONTACT_ATTEMPTED', 'CONTACTED', 'QUALIFIED', 'ANALYSIS'], icon: 'bar-chart', accent: 'green' },
  { key: 'OFFERS_MADE', label: 'Offers Made', stages: ['OFFER_MADE', 'FOLLOW_UP'], icon: 'send', accent: 'purple' },
  { key: 'UNDER_CONTRACT', label: 'Under Contract', stages: ['UNDER_CONTRACT', 'TITLE_DUE_DILIGENCE'], icon: 'handshake', accent: 'amber' },
  { key: 'BUYER_SECURED', label: 'Buyer Secured', stages: ['DISPOSITION'], icon: 'user', accent: 'blue' },
  { key: 'CLOSING', label: 'Closing', stages: ['CLOSING'], icon: 'key', accent: 'green' },
];

const ACTIVE_STAGE_EXCLUSIONS: Stage[] = ['CLOSED', 'DEAD'];

// ---------------------------------------------------------------------------
// Derivations
// ---------------------------------------------------------------------------

/** As-is comp value less the reviewed offer. Null unless both are known. */
export function potentialFeeCents(
  row: PropertyRow,
  compsForProperty: Comp[],
): number | null {
  const offer = row.recommended?.recommendedAmountCents ?? null;
  if (offer === null) return null;
  const asIs = valueFromComps(compsForProperty, 'AS_IS', row.property.sqft.value);
  if (asIs.valueCents === null) return null;
  const fee = asIs.valueCents - offer;
  return fee > 0 ? fee : null;
}

function isActive(p: Property): boolean {
  return !p.archived && !ACTIVE_STAGE_EXCLUSIONS.includes(p.stage);
}

/**
 * The filters that narrow WHICH RECORDS the operator is looking at — market, operator, stage
 * group — as opposed to the active-only switch, which narrows to records still being worked.
 *
 * Split out because a completed outcome must not be filtered out by the switch that hides
 * finished work. A closing moves its property to CLOSED by definition, so counting closings
 * against the active-only set counted them against a set they can never be in: a workspace
 * that closed a deal this week reported "Closings this period: 0" while Analytics, which reads
 * the dated milestone, reported 1. Scope still applies — narrowing to one market must narrow
 * its closings too.
 */
function matchesScope(row: PropertyRow, filters: DashboardFilters): boolean {
  const p = row.property;
  if (filters.market && p.market !== filters.market) return false;
  if (filters.operatorId && p.assignedOperatorId !== filters.operatorId) return false;
  if (filters.stageKey) {
    const group = STAGE_GROUPS.find((g) => g.key === filters.stageKey);
    if (group && !group.stages.includes(p.stage)) return false;
  }
  return true;
}

function matchesFilters(row: PropertyRow, filters: DashboardFilters): boolean {
  const p = row.property;
  if (filters.activeOnly && (!isActive(p) || p.doNotContact)) return false;
  return matchesScope(row, filters);
}

const PRIORITY_KIND_BY_TASK: Record<FollowUpTask['type'], PriorityAction['kind']> = {
  CALL: 'CALL', TEXT: 'FOLLOW_UP', EMAIL: 'FOLLOW_UP', RESEARCH: 'ANALYSIS',
  WAIT_FOR_DOCS: 'OTHER', OTHER: 'OTHER',
};

const ACTIVITY_KIND_BY_EVENT: Partial<Record<TimelineEvent['eventType'], ActivityEvent['kind']>> = {
  STAGE_CHANGED: 'STAGE_CHANGE',
  ANALYSIS_RUN_SAVED: 'COMPS_ADDED',
  RECOMMENDATION_SAVED: 'COMPS_ADDED',
  CALL_COMPLETED: 'CALL',
  CALL_STARTED: 'CALL',
  OFFER_EVENT: 'OFFER',
  CONTACT_LINKED: 'BUYER',
  PROPERTY_IMPORTED: 'LISTING_CHANGE',
  FIELD_VALUE_UPDATED: 'LISTING_CHANGE',
};

function timeLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// ---------------------------------------------------------------------------
// Live provider
// ---------------------------------------------------------------------------

export const liveDashboardProvider: DashboardDataProvider = {
  async load(range: DateRange, filters: DashboardFilters): Promise<DashboardSnapshot> {
    const [rows, tasks, events, offers, comps] = await Promise.all([
      loadPropertyRows(),
      repos.followUpTasks.getAll(),
      repos.timelineEvents.getAll(),
      repos.offerEvents.getAll(),
      repos.comps.getAll(),
    ]);
    const visible = rows.filter((r) => matchesFilters(r, filters));
    const visibleIds = new Set(visible.map((r) => r.property.id));
    // Finished work is in scope for the counts that exist to report it, even when the
    // active-only switch has hidden it from the pipeline above.
    const inScopeIds = new Set(rows.filter((r) => matchesScope(r, filters)).map((r) => r.property.id));
    const byProperty = new Map(visible.map((r) => [r.property.id, r]));
    const compsByProperty = new Map<string, Comp[]>();
    for (const c of comps) {
      const list = compsByProperty.get(c.propertyId);
      if (list) list.push(c); else compsByProperty.set(c.propertyId, [c]);
    }

    const buckets = bucketTasks(tasks.filter((t) => visibleIds.has(t.propertyId)));
    const repairEstimates = await repos.repairEstimates.getAll();
    const propertiesWithRepairs = new Set(repairEstimates.map((r) => r.propertyId));

    // ---- pipeline -----------------------------------------------------------
    const stages: PipelineStageSummary[] = STAGE_GROUPS.map((g) => ({
      key: g.key, label: g.label, stages: g.stages, icon: g.icon, accent: g.accent,
      count: visible.filter((r) => g.stages.includes(r.property.stage)).length,
    }));
    const addedThisWeek = visible.filter((r) => withinRange(r.property.createdAt, range)).length;

    // ---- opportunities ------------------------------------------------------
    const scored = visible.map((row) => {
      const propertyComps = compsByProperty.get(row.property.id) ?? [];
      const fee = potentialFeeCents(row, propertyComps);
      const score = computeDealScore({
        propertyId: row.property.id,
        stage: row.property.stage,
        askingCents: row.property.askingPriceCents.value,
        estimatedOfferCents: row.recommended?.recommendedAmountCents ?? null,
        potentialFeeCents: fee,
        arvCents: displayArvCents(row),
        sqft: row.property.sqft.value,
        hasRepairEstimate: propertiesWithRepairs.has(row.property.id),
        hasReachableContact: row.allContacts.some((c) => c.phones.length > 0 || c.emails.length > 0),
        doNotContact: row.property.doNotContact,
        attempts: row.attempts,
        lastActivityAt: events
          .filter((e) => e.propertyId === row.property.id)
          .reduce((m, e) => (e.occurredAt > m ? e.occurredAt : m), ''),
        priority: row.property.priority,
      });
      return { row, fee, score };
    });

    const opportunities: Opportunity[] = scored
      .sort((a, b) => b.score.value - a.score.value
        || a.row.property.address1.localeCompare(b.row.property.address1))
      .slice(0, 8)
      .map(({ row, fee, score }, i) => ({
        rank: i + 1,
        propertyId: row.property.id,
        address1: `${row.property.address1}${row.property.unit ? `, ${row.property.unit}` : ''}`,
        cityState: [row.property.city, row.property.state].filter(Boolean).join(', '),
        stage: row.property.stage,
        stageLabel: STAGE_LABELS[row.property.stage],
        thumbnailUrl: '',
        askingCents: row.property.askingPriceCents.value,
        estimatedOfferCents: row.recommended?.recommendedAmountCents ?? null,
        potentialFeeCents: fee,
        score,
      }));

    // ---- today's priorities -------------------------------------------------
    const priorities: PriorityAction[] = [...buckets.overdue, ...buckets.today]
      .map((t) => {
        const row = byProperty.get(t.propertyId);
        const kind = PRIORITY_KIND_BY_TASK[t.type];
        return {
          id: t.id,
          kind,
          title: kind === 'CALL'
            ? `Call ${row?.property.address1 ?? 'property'}`
            : t.reason || `${t.type} follow-up`,
          subtitle: row?.property.address1 ?? '',
          timeLabel: timeLabel(t.dueAt),
          dueAt: t.dueAt,
          propertyId: t.propertyId,
          href: `/properties/${t.propertyId}?tab=followup`,
          priority: row?.property.priority ?? 'NORMAL',
        };
      });

    // Outstanding outbound offers with no response are time-critical work too.
    const latestOfferByProperty = new Map<string, typeof offers[number]>();
    for (const o of [...offers].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))) {
      latestOfferByProperty.set(o.propertyId, o);
    }
    const openOffers = [...latestOfferByProperty.values()].filter((o) =>
      visibleIds.has(o.propertyId) && o.direction === 'OUTBOUND'
      && !/accept|reject|withdraw/i.test(o.statusOrResponse));

    for (const o of openOffers) {
      const row = byProperty.get(o.propertyId);
      priorities.push({
        id: `offer-${o.id}`, kind: 'OFFER_EXPIRING',
        title: 'Offer awaiting response',
        subtitle: row?.property.address1 ?? '',
        timeLabel: relativeStamp(o.occurredAt),
        dueAt: o.occurredAt,
        propertyId: o.propertyId,
        href: `/properties/${o.propertyId}?tab=offers`,
        priority: row?.property.priority ?? 'NORMAL',
      });
    }
    priorities.sort((a, b) => a.dueAt.localeCompare(b.dueAt));

    // ---- follow-up queue ----------------------------------------------------
    const startTomorrow = new Date(); startTomorrow.setHours(24, 0, 0, 0);
    const endTomorrow = new Date(startTomorrow.getTime() + 86_399_999);
    const endOfWeek = new Date(); endOfWeek.setHours(23, 59, 59, 999);
    endOfWeek.setDate(endOfWeek.getDate() + (7 - ((endOfWeek.getDay() + 6) % 7) - 1));

    const dueTomorrow = buckets.upcoming.filter((t) => {
      const d = new Date(t.dueAt);
      return d >= startTomorrow && d <= endTomorrow;
    });
    const dueThisWeek = buckets.upcoming.filter((t) => new Date(t.dueAt) <= endOfWeek);
    const missingNext = visible.filter((r) => !r.nextTask);

    const overdueDetail = (() => {
      const sellerCalls = buckets.overdue.filter((t) => t.type === 'CALL').length;
      const other = buckets.overdue.length - sellerCalls;
      if (buckets.overdue.length === 0) return 'Nothing overdue';
      const parts = [];
      if (sellerCalls) parts.push(`${sellerCalls} call${sellerCalls === 1 ? '' : 's'}`);
      if (other) parts.push(`${other} other follow-up${other === 1 ? '' : 's'}`);
      return parts.join(', ');
    })();

    // ---- activity -----------------------------------------------------------
    const activity: ActivityEvent[] = events
      .filter((e) => visibleIds.has(e.propertyId))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .slice(0, 8)
      .map((e) => ({
        id: e.id,
        kind: ACTIVITY_KIND_BY_EVENT[e.eventType] ?? 'OTHER',
        summary: e.summary,
        occurredAt: e.occurredAt,
        timeLabel: relativeStamp(e.occurredAt),
        propertyId: e.propertyId,
        href: `/properties/${e.propertyId}`,
      }));

    // ---- the pipeline card's own figures ------------------------------------
    const projectedFees = scored
      .filter(({ row }) => openOffers.some((o) => o.propertyId === row.property.id))
      .reduce((sum, { fee }) => sum + (fee ?? 0), 0);
    const progress = await loadProgress();
    const config = await getConfig();
    const closedThisRange = progress.activities.filter(a => a.kind === 'closings' && inScopeIds.has(a.propertyId) && a.day >= dayKey(range.startIso, config.timezone) && a.day <= dayKey(range.endIso, config.timezone));

    // "Callable now" used to count the READY_TO_CALL STAGE, and nothing in the app ever sets
    // that stage — so a workspace with 1,298 leads read 0 and the number linked to an empty
    // screen. It counts the leads that are actually callable right now, on the same three
    // facts the Call List view filters on (D-108), and the card opens that list.
    const callable = visible.filter((r) => (
      !r.property.doNotContact
      && r.attempts === 0
      && r.distressSignalCount > 0
      && r.allContacts.some((c) => !c.doNotContact && (c.phones.length > 0 || c.emails.length > 0))
    ));
    const readyToCall = callable.length;

    const snapshot: DashboardSnapshot = {
      generatedAt: nowIso(),
      range,
      pipeline: {
        stages, totalProperties: visible.length, addedThisWeek,
        projectedFeesCents: projectedFees, closingsThisPeriod: closedThisRange.length,
        callableNow: readyToCall,
      },
      opportunities,
      priorities,
      followUp: {
        buckets: [
          { key: 'OVERDUE', label: 'Overdue', count: buckets.overdue.length, detail: overdueDetail, tone: 'DANGER', href: followUpBucketHref('OVERDUE') },
          { key: 'DUE_TODAY', label: 'Due Today', count: buckets.today.length, detail: `${buckets.today.length} follow-ups`, tone: 'WARN', href: followUpBucketHref('DUE_TODAY') },
          { key: 'DUE_TOMORROW', label: 'Due Tomorrow', count: dueTomorrow.length, detail: `${dueTomorrow.length} follow-ups`, tone: 'NEUTRAL', href: followUpBucketHref('DUE_TOMORROW') },
          { key: 'DUE_THIS_WEEK', label: 'Due This Week', count: dueThisWeek.length, detail: `${dueThisWeek.length} follow-ups`, tone: 'NEUTRAL', href: followUpBucketHref('DUE_THIS_WEEK') },
          { key: 'NO_NEXT_ACTION', label: 'No Next Action', count: missingNext.length, detail: `${missingNext.length} leads need next action`, tone: 'INFO', href: followUpBucketHref('NO_NEXT_ACTION') },
        ],
        leak: missingNext.length > 0
          ? {
            count: missingNext.length,
            title: `${missingNext.length} lead${missingNext.length === 1 ? '' : 's'} have no next action`,
            hint: 'Add a next action to stay on track.',
            href: '/properties?next=MISSING',
          }
          : null,
      },
      activity,
      attention: [],
    };

    return { ...snapshot, attention: buildAttentionSignals(snapshot) };
  },
};

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

/**
 * The dashboard reads the operator's own records. There is no second dataset.
 *
 * There used to be: a fictional demo the dashboard opened on, so a brand-new workspace was not
 * an all-zero screen. That argument expired the moment there was a real property to show, and
 * it kept applying anyway — a command centre of invented addresses and invented totals sat
 * over a workspace with live deals in it until someone found the toggle at the foot of the
 * page. Removed at the owner's instruction (2026-09-05, D-050): a workspace with nothing in it
 * showing zeros is telling the truth, which is worth more than a demonstration.
 *
 * The provider indirection stays. It is what lets IndexedDB be replaced by an API later
 * without touching a component, and that was never about the demo.
 */
export function getDashboardProvider(): DashboardDataProvider {
  return liveDashboardProvider;
}
