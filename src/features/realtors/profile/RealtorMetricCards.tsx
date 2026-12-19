/**
 * Four numbers that say whether this relationship is worth investing in.
 *
 * Each one is careful about what it is actually claiming:
 *
 *   - **Deals Together** shows the operator's recorded count when there is one. When there
 *     is not, it shows the number of linked properties and *says* that is what it counted —
 *     rather than presenting a link count as a deal count.
 *   - **Avg Response Time** says "Not measured" rather than showing a plausible zero. We do
 *     not time replies yet, and a fabricated 2.4 hrs would be worse than a blank.
 *   - **Last Activity** is relative, because recency is how it gets judged.
 *   - **Investor-Friendly Score** shows whether it is the operator's judgement or read off
 *     the recorded working preferences, and says how many answers it is based on.
 */

import type { RealtorListRow } from '../../../domain/realtor';
import { formatResponseMinutes, relativeTime } from '../../../domain/realtor';
import type { InvestorFriendlyReading } from '../../../domain/realtor';
import { Icon, type IconName } from '../../../components/icons';
import { SCORE_TONE, scoreLabel } from '../components/realtorBits';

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

export function RealtorMetricCards({ row, reading }: {
  row: RealtorListRow;
  reading: InvestorFriendlyReading;
}) {
  const recorded = row.dealsTogether !== null;
  const dealsValue = recorded ? String(row.dealsTogether) : String(row.relatedPropertyCount);
  const dealsHint = recorded
    ? `Recorded by operator · ${row.relatedPropertyCount} propert${row.relatedPropertyCount === 1 ? 'y' : 'ies'} linked`
    : row.relatedPropertyCount > 0
      ? 'Properties linked — no deal count recorded'
      : 'No properties linked yet';

  const responseValue = row.averageResponseMinutes === null
    ? 'Not measured'
    : formatResponseMinutes(row.averageResponseMinutes);

  return (
    <div className="rl-strip">
      <Metric
        icon="handshake" tone="tone-amber"
        label="Deals Together" value={dealsValue} hint={dealsHint}
      />
      <Metric
        icon="clock"
        label="Avg Response Time"
        value={responseValue}
        valueClass={row.averageResponseMinutes === null ? 'unknown' : ''}
        hint={row.averageResponseMinutes === null ? 'Recorded manually in Edit Realtor' : 'Operator-recorded average'}
      />
      <Metric
        icon="calendar" tone="tone-slate"
        label="Last Activity"
        value={relativeTime(row.lastActivityAt)}
        valueClass={row.lastActivityAt ? '' : 'unknown'}
        hint={row.lastContactAt ? `Last contact ${relativeTime(row.lastContactAt)}` : 'No contact recorded'}
      />
      <Metric
        icon="trending-up" tone="tone-green"
        label="Investor-Friendly Score"
        value={scoreLabel(reading.score)}
        valueClass={SCORE_TONE[reading.score]}
        hint={`${reading.basis === 'MANUAL' ? 'Set by operator' : 'Derived'} · ${reading.explanation}`}
      />
    </div>
  );
}
