/**
 * Four numbers that say whether this buyer is worth sending your next deal to.
 *
 * Each one is careful about what it is actually claiming:
 *
 *   - **Deals Closed** shows the operator's recorded count when there is one. When there is
 *     not, it shows the number of relationships that reached CLOSED and *says* that is what
 *     it counted — rather than presenting a link count as a deal count.
 *   - **Avg Assignment Fee** is the fee WE earned on deals sold to this buyer, averaged over
 *     the closed deals that actually have a fee recorded. A closed deal with no fee entered
 *     is excluded from both halves rather than counted as zero, which would quietly
 *     understate the buyer.
 *   - **Last Activity** is relative, because recency is how it gets judged.
 *   - **Buying Capacity** shows whether it is the operator's judgement or read off the
 *     recorded evidence, and lists what that evidence is.
 */

import type { BuyerListRow, BuyingCapacityReading } from '../../../domain/buyer';
import { relativeTime } from '../../../domain/buyer';
import { formatCents } from '../../../domain/money';
import { Icon, type IconName } from '../../../components/icons';
import { CAPACITY_TONE, capacityLabel } from '../components/buyerBits';

function Metric({ icon, tone, label, value, valueClass, hint }: {
  icon: IconName;
  tone?: string;
  label: string;
  value: string;
  valueClass?: string;
  hint?: string;
}) {
  return (
    <div className="rl-tile">
      <span className={`rl-tile-icon ${tone ?? ''}`.trim()} aria-hidden="true">
        <Icon name={icon} size={17} />
      </span>
      <span className="rl-tile-text">
        <span className="rl-tile-label">{label}</span>
        <span className={`rl-tile-value big ${valueClass ?? ''}`.trim()}>{value}</span>
        {hint && <span className="rl-tile-hint" title={hint}>{hint}</span>}
      </span>
    </div>
  );
}

export function BuyerMetricCards({ row, reading }: {
  row: BuyerListRow;
  reading: BuyingCapacityReading;
}) {
  const recorded = row.dealsClosed !== null;
  const dealsValue = recorded ? String(row.dealsClosed) : String(row.closedRelationshipCount);
  const dealsHint = recorded
    ? `Recorded by operator · ${row.closedRelationshipCount} closed in this workspace`
    : row.closedRelationshipCount > 0
      ? 'Counted from closed deals in this workspace'
      : 'No closed deals recorded yet';

  const feeValue = row.averageAssignmentFeeCents === null
    ? 'Not recorded'
    : formatCents(row.averageAssignmentFeeCents);

  const capacityHint = reading.basis === 'MANUAL'
    ? `Set by operator${reading.evidence.length > 0 ? ` · ${reading.evidence.join(' · ')}` : ''}`
    : reading.evidence.length > 0
      ? `Derived · ${reading.evidence.join(' · ')}`
      : reading.explanation;

  return (
    <div className="rl-strip">
      <Metric
        icon="handshake" tone="tone-amber"
        label="Deals Closed" value={dealsValue} hint={dealsHint}
      />
      <Metric
        icon="dollar" tone="tone-green"
        label="Avg Assignment Fee"
        value={feeValue}
        valueClass={row.averageAssignmentFeeCents === null ? 'unknown' : ''}
        hint={row.averageAssignmentFeeCents === null
          ? 'Averaged from closed deals once fees are recorded'
          : 'What we earned on deals sold to this buyer'}
      />
      <Metric
        icon="calendar" tone="tone-slate"
        label="Last Activity"
        value={relativeTime(row.lastActivityAt)}
        valueClass={row.lastActivityAt ? '' : 'unknown'}
        hint={row.lastDealSentAt
          ? `Last deal sent ${relativeTime(row.lastDealSentAt)}`
          : 'No deal sent to this buyer yet'}
      />
      <Metric
        icon="trending-up" tone="tone-purple"
        label="Buying Capacity"
        value={capacityLabel(reading.capacity)}
        valueClass={CAPACITY_TONE[reading.capacity]}
        hint={capacityHint}
      />
    </div>
  );
}
