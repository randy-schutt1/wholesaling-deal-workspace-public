/**
 * Dashboard domain model — the command centre's read model.
 *
 * These types describe what the dashboard *displays*, not new storage. Wherever the
 * workspace already owns a concept it is reused by reference (`Property`, `Contact`,
 * `FollowUpTask`, `OfferEvent`, `TimelineEvent`, `Stage`), and only the genuinely new
 * concepts are defined here:
 *
 *   - `DealScore` / `Opportunity` — ranking of live records (derived, never stored)
 *   - `AttentionSignal` — the seam for a future "Needs Attention" engine
 *   - `DashboardSnapshot` — one immutable read model the page renders
 *
 * Nothing here performs I/O. Assembly lives in `src/services/dashboardService.ts`.
 */

import type { ISODate, Priority, Stage, UUID } from './types';

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------
//
// There was a `Metric` row here — six KPI tiles with a trend line each, and the `Trend`
// vocabulary they needed. The row was folded into the Pipeline card, which reads three of
// those numbers off `PipelineOverviewModel` instead, and the type outlived the thing that
// rendered it: the provider went on building six objects on every dashboard load that nothing
// drew. Removed 2026-09-12 (D-117). Analytics is where period-over-period comparison lives
// now, and it has its own tile model built for that job.

/**
 * A displayed pipeline column. `stages` lists the underlying workspace stages the column
 * aggregates — the dashboard shows seven business-readable steps while the record model
 * keeps fourteen granular stages.
 */
export interface PipelineStageSummary {
  key: string;
  label: string;
  count: number;
  stages: Stage[];
  icon: string;
  accent: 'blue' | 'amber' | 'green' | 'purple' | 'slate';
}

export interface PipelineOverviewModel {
  stages: PipelineStageSummary[];
  totalProperties: number;
  addedThisWeek: number;
  /**
   * The headline numbers the funnel cannot show, carried here since the pipeline card is now
   * the single home for them (the separate KPI row was folded in). `projectedFeesCents` is
   * event-based — the value of offers actually awaiting a response, not properties parked in
   * the offer stage — so it reads $0 when nothing real is outstanding.
   */
  projectedFeesCents: number;
  closingsThisPeriod: number;
  /**
   * Leads that can be called right now: somebody reachable, a recorded reason to sell, and no
   * attempt made yet (D-108). Deliberately NOT the READY_TO_CALL stage — nothing in the app
   * sets that stage, which is why the funnel reads 0 beside a four-figure lead count. This is
   * the question the operator was actually asking of that number.
   */
  callableNow: number;
}

// ---------------------------------------------------------------------------
// Opportunities + scoring
// ---------------------------------------------------------------------------

export type DealScoreBand = 'STRONG' | 'MEDIUM' | 'WEAK' | 'UNSCORED';

/** One weighted input to a score, kept so the number is explainable rather than magic. */
export interface DealScoreFactor {
  key: string;
  label: string;
  /** 0–100 contribution before weighting. */
  score: number;
  weight: number;
  /** Plain-language reason shown on hover / in the Deal Workspace. */
  detail: string;
}

export interface DealScore {
  propertyId: UUID;
  /** 0–100. */
  value: number;
  band: DealScoreBand;
  factors: DealScoreFactor[];
  computedAt: ISODate;
  /** True when required inputs (ARV, repairs, asking) are missing — score is provisional. */
  provisional: boolean;
}

export interface Opportunity {
  rank: number;
  propertyId: UUID;
  address1: string;
  cityState: string;
  stage: Stage;
  stageLabel: string;
  /** Object URL or data URI for the row thumbnail; '' renders the placeholder. */
  thumbnailUrl: string;
  askingCents: number | null;
  estimatedOfferCents: number | null;
  potentialFeeCents: number | null;
  score: DealScore;
}

// ---------------------------------------------------------------------------
// Today's priorities
// ---------------------------------------------------------------------------

export type PriorityKind =
  | 'CALL' | 'FOLLOW_UP' | 'AGENT_CALLBACK' | 'ANALYSIS' | 'OFFER_EXPIRING' | 'OTHER';

export interface PriorityAction {
  id: UUID;
  kind: PriorityKind;
  title: string;
  /** Secondary line: contact role, address, or reason. */
  subtitle: string;
  /** Pre-formatted local time, e.g. "9:00 AM". */
  timeLabel: string;
  dueAt: ISODate;
  propertyId: UUID;
  /** Route the action launcher opens for this step. */
  href: string;
  priority: Priority;
}

// ---------------------------------------------------------------------------
// Follow-up queue
// ---------------------------------------------------------------------------

export type FollowUpBucketKey =
  | 'OVERDUE' | 'DUE_TODAY' | 'DUE_TOMORROW' | 'DUE_THIS_WEEK' | 'NO_NEXT_ACTION';

/**
 * The `?bucket=` value the Follow-Up page reads to open on the right view. Kept here so the
 * live provider and the demo provider cannot drift into emitting different links for the
 * same bucket, and so the page and the dashboard agree on one vocabulary.
 */
export const FOLLOW_UP_BUCKET_PARAM: Record<FollowUpBucketKey, string> = {
  OVERDUE: 'overdue',
  DUE_TODAY: 'today',
  DUE_TOMORROW: 'tomorrow',
  DUE_THIS_WEEK: 'week',
  NO_NEXT_ACTION: 'no-next-action',
};

export function followUpBucketHref(key: FollowUpBucketKey): string {
  return `/follow-up?bucket=${FOLLOW_UP_BUCKET_PARAM[key]}`;
}

export interface FollowUpBucketSummary {
  key: FollowUpBucketKey;
  label: string;
  count: number;
  /** "3 seller calls, 1 agent callback" — a breakdown, not a repeat of the count. */
  detail: string;
  tone: 'DANGER' | 'WARN' | 'NEUTRAL' | 'INFO';
  href: string;
}

export interface FollowUpQueueModel {
  buckets: FollowUpBucketSummary[];
  /** Operational-leak callout under the buckets. */
  leak: { count: number; title: string; hint: string; href: string } | null;
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

export type ActivityKind =
  | 'STAGE_CHANGE' | 'COMPS_ADDED' | 'CALL' | 'OFFER' | 'BUYER' | 'LISTING_CHANGE' | 'OTHER';

export interface ActivityEvent {
  id: UUID;
  kind: ActivityKind;
  summary: string;
  occurredAt: ISODate;
  /** Pre-formatted relative stamp: "9:15 AM", "Yesterday", "2 days ago". */
  timeLabel: string;
  propertyId: UUID;
  href: string;
}

// ---------------------------------------------------------------------------
// Needs-Attention engine seam
// ---------------------------------------------------------------------------

export type AttentionKind =
  | 'OVERDUE_ACTION' | 'MISSING_NEXT_ACTION' | 'OFFER_EXPIRING' | 'MISSING_ANALYSIS'
  | 'STALLED' | 'BUYER_RISK' | 'REVIEW_REQUIRED';

export type AttentionSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

/**
 * One generated recommendation. The dashboard renders signals today from a small set of
 * deterministic rules; a richer engine can replace the rule set without touching the UI as
 * long as it emits this shape.
 */
export interface AttentionSignal {
  id: string;
  kind: AttentionKind;
  severity: AttentionSeverity;
  title: string;
  detail: string;
  propertyId: UUID | '';
  href: string;
  /** Higher sorts first within a severity. */
  weight: number;
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

/**
 * Period presets. The first five are the dashboard's; `TODAY`, `LAST_90_DAYS`, `YEAR_TO_DATE`
 * and `CUSTOM` were added for Analytics, where the question is often "how did this quarter
 * compare" rather than "what does this week look like". Each surface picks the subset it
 * offers — `DATE_RANGE_KEYS` for the dashboard, `ANALYTICS_RANGE_KEYS` for Analytics — so
 * adding a preset for one screen never silently appears on the other.
 *
 * `CUSTOM` carries no derivable dates: it is only ever produced by `customDateRange`, from two
 * dates the operator picked.
 */
export type DateRangeKey =
  | 'TODAY' | 'THIS_WEEK' | 'LAST_WEEK' | 'THIS_MONTH' | 'LAST_30_DAYS' | 'LAST_90_DAYS'
  | 'THIS_QUARTER' | 'YEAR_TO_DATE' | 'CUSTOM';

export interface DateRange {
  key: DateRangeKey;
  label: string;
  startIso: ISODate;
  endIso: ISODate;
}

export interface DashboardFilters {
  /** '' = every market. */
  market: string;
  /** '' = every stage group. */
  stageKey: string;
  /** '' = every operator. */
  operatorId: string;
  /** Hide records marked do-not-contact / archived. Default true. */
  activeOnly: boolean;
}

export const DEFAULT_FILTERS: DashboardFilters = {
  market: '', stageKey: '', operatorId: '', activeOnly: true,
};

export interface DashboardSnapshot {
  generatedAt: ISODate;
  range: DateRange;
  pipeline: PipelineOverviewModel;
  opportunities: Opportunity[];
  priorities: PriorityAction[];
  followUp: FollowUpQueueModel;
  activity: ActivityEvent[];
  attention: AttentionSignal[];
}

/**
 * Provider seam — swap for a Supabase/API implementation without touching components.
 *
 * There is one provider. The seam is not the demo/live switch it briefly carried; it is the
 * boundary that keeps every dashboard component ignorant of where its numbers come from.
 */
export interface DashboardDataProvider {
  load(range: DateRange, filters: DashboardFilters): Promise<DashboardSnapshot>;
}
