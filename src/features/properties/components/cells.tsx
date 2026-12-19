/**
 * Table cell primitives for the property list.
 *
 * One rule governs all of them: a value that is not known renders as an em dash, never as
 * zero and never as a blank cell. "$0" and "—" mean different things to someone deciding
 * whether a deal is worth a call, and this workspace never lets the UI blur them.
 */

import type { ReactNode } from 'react';
import { formatCents } from '../../../domain/money';
import type { DealScore } from '../../../domain/dashboard';
import { ScoreBadge } from '../../../components/ScoreBadge';
import { StatusBadge, toneForStage, type BadgeTone } from '../../../components/StatusBadge';
import { countdownText, FORECLOSURE_URGENCY_LABELS, type ForeclosureUrgency } from '../../../domain/foreclosureTimeline';
import { STAGE_LABELS } from '../../../domain/stages';
import type { AssignmentStatus, LeadTemperature, SellerMotivation } from '../../../domain/propertyList';
import { ASSIGNMENT_STATUS_LABELS, LEAD_TEMPERATURE_LABELS } from '../../../domain/propertyList';
import type { DistressSignalKind, Stage } from '../../../domain/types';
import { DISTRESS_LABELS } from '../../../domain/distress';

export const DASH = '—';

export function Blank() {
  return <span className="pp-muted" aria-label="Not recorded">{DASH}</span>;
}

/** Money in whole dollars. `tone="positive"` is used for a modelled assignment fee. */
export function CurrencyCell({ cents, tone }: { cents: number | null; tone?: 'positive' | 'negative' }) {
  if (cents === null) return <Blank />;
  const cls = tone === 'positive' ? 'pp-fee pp-num' : tone === 'negative' ? 'pp-drop pp-num' : 'pp-num';
  return <span className={cls}>{formatCents(cents)}</span>;
}

export function NumberCell({ value, suffix }: { value: number | null; suffix?: string }) {
  if (value === null || !Number.isFinite(value)) return <Blank />;
  return <span className="pp-num">{value.toLocaleString('en-US')}{suffix}</span>;
}

export function PercentCell({ value }: { value: number | null }) {
  if (value === null || !Number.isFinite(value)) return <Blank />;
  return <span className="pp-num">{value.toFixed(1)}%</span>;
}

/** "3 / 2". A property with neither figure recorded shows a dash, not "— / —". */
export function BedsBathsCell({ beds, baths }: { beds: number | null; baths: number | null }) {
  if (beds === null && baths === null) return <Blank />;
  const fmt = (n: number | null) => (n === null ? DASH : String(n));
  return <span className="pp-num">{fmt(beds)} / {fmt(baths)}</span>;
}

export function StageCell({ stage }: { stage: Stage }) {
  return <StatusBadge label={STAGE_LABELS[stage]} tone={toneForStage(stage)} />;
}

const ASSIGNMENT_TONES: Record<AssignmentStatus, Parameters<typeof StatusBadge>[0]['tone']> = {
  NOT_EVALUATED: 'slate', POTENTIAL: 'blue', STRONG_CANDIDATE: 'green',
  UNDER_CONTRACT: 'purple', ASSIGNED: 'purple', DOUBLE_CLOSE: 'purple',
  CLOSED: 'green', PASSED: 'red',
};

export function AssignmentStatusCell({ status }: { status: AssignmentStatus }) {
  return <StatusBadge label={ASSIGNMENT_STATUS_LABELS[status]} tone={ASSIGNMENT_TONES[status]} />;
}

const TEMPERATURE_TONES: Record<LeadTemperature, Parameters<typeof StatusBadge>[0]['tone']> = {
  HOT: 'red', WARM: 'amber', COLD: 'blue', UNKNOWN: 'slate',
};

export function LeadTemperatureCell({ temperature }: { temperature: LeadTemperature }) {
  if (temperature === 'UNKNOWN') return <Blank />;
  return <StatusBadge label={LEAD_TEMPERATURE_LABELS[temperature]} tone={TEMPERATURE_TONES[temperature]} />;
}

export function MotivationCell(
  { motivation, reasons = [] }: { motivation: SellerMotivation; reasons?: DistressSignalKind[] },
) {
  if (motivation === 'UNKNOWN') return <Blank />;
  const tone = motivation === 'HIGH' ? 'green' : motivation === 'MEDIUM' ? 'amber' : 'slate';
  const label = motivation.charAt(0) + motivation.slice(1).toLowerCase();
  // A band with no stated reason is a rating pretending to be evidence. Where the band came
  // from recorded signals, the badge says which ones (D-108).
  const title = reasons.length
    ? `Because: ${reasons.map((k) => DISTRESS_LABELS[k]).join(', ')}`
    : undefined;
  return <StatusBadge label={label} tone={tone} title={title} />;
}

/**
 * The foreclosure clock (D-128): how long until the auction, coloured by how much that should
 * change today's calls. Red inside a week, amber inside a month, blue beyond. A passed date is
 * shown rather than hidden — it is the thing to verify before dialling — and a case that
 * finished says so instead of counting down to a sale that already happened.
 */
export function AuctionCell({ urgency, daysToAuction, auctionDate }: {
  urgency: ForeclosureUrgency; daysToAuction: number | null; auctionDate: string;
}) {
  if (urgency === 'NONE') return <Blank />;
  const tone: BadgeTone = urgency === 'CRITICAL' ? 'red'
    : urgency === 'URGENT' || urgency === 'SOON' ? 'amber'
      : urgency === 'SCHEDULED' ? 'blue'
        : urgency === 'AUCTION_PASSED' ? 'purple' : 'slate';
  const label = countdownText({ urgency, daysToAuction });
  const date = auctionDate
    ? new Date(`${auctionDate}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    : '';
  const title = [FORECLOSURE_URGENCY_LABELS[urgency], auctionDate && `Sale date ${auctionDate}`]
    .filter(Boolean).join(' · ');
  return (
    <span className="pp-auction-cell">
      <StatusBadge label={label} tone={tone} title={title} />
      {date && urgency !== 'TITLE_TRANSFERRED' && urgency !== 'RESOLVED'
        ? <span className="pp-auction-date">{date}</span> : null}
    </span>
  );
}

/**
 * Deal score, 0–100.
 *
 * The number is derived on read by `services/dealScoreService.ts` and never stored — it is
 * a triage aid, not an analysis result. The badge's tooltip explains every factor, and a
 * record missing the inputs that matter is marked provisional rather than ranked as if
 * complete.
 */
export function DealScoreBadge({ score }: { score: DealScore }) {
  return <ScoreBadge score={score} />;
}

/**
 * Relative timestamp: "Today 9:15 AM", "Yesterday 4:20 PM", then an absolute date.
 * Anything inside the last two days is expressed relative to now, because when triaging a
 * list the question is "did I touch this today?" rather than "what date was it?".
 */
export function formatRelativeDateTime(iso: string, now = new Date()): string {
  if (!iso) return DASH;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = d.getTime();
  if (t >= startOfToday) return `Today ${time}`;
  if (t >= startOfToday - 86_400_000) return `Yesterday ${time}`;
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

export function DateTimeCell({ iso, overdue }: { iso: string; overdue?: boolean }) {
  if (!iso) return <Blank />;
  const label = formatRelativeDateTime(iso);
  return <span className={overdue ? 'pp-overdue' : 'pp-muted'} title={new Date(iso).toLocaleString()}>{label}</span>;
}

export function TextCell({ value }: { value: string }) {
  return value.trim() ? <>{value}</> : <Blank />;
}

/** Wrapper that keeps a cell's click from also opening the property. */
export function StopClick({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={className}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      role="presentation"
    >
      {children}
    </span>
  );
}
