/**
 * Activity over the period: dials as bars, offers and contracts as marks on top of them.
 *
 * One chart, three series, drawn as inline SVG — no charting library, which keeps the bundle
 * where it is and keeps the drawing honest. Dials carry the scale because they are always the
 * largest number and the one the operator controls; offers and contracts ride on the same axis
 * so the relationship between effort and output is the thing the eye picks up.
 *
 * Empty buckets are drawn, not skipped. A week with no dials in it is the most useful mark on
 * the chart, and a chart of only the busy days would hide exactly that.
 */

import type { TrendBucket } from '../../../domain/analytics';
import { count, money } from '../format';
import { Icon } from '../../../components/icons';

const H = 96;
const GAP = 2;

export function TrendCard({ buckets, granularity }: {
  buckets: TrendBucket[]; granularity: 'DAY' | 'WEEK' | 'MONTH';
}) {
  // The busiest bucket, and the scale drawn against it. They are not the same number: an
  // empty period still needs a non-zero denominator to divide by, but reporting that floor as
  // the peak would tell the operator they made a call on a day they made none.
  const peak = Math.max(0, ...buckets.map((b) => b.counts.DIAL));
  const max = Math.max(1, peak);
  const width = Math.max(buckets.length * 8, 100);
  const band = width / Math.max(buckets.length, 1);
  const barWidth = Math.max(band - GAP, 1);
  const totalRevenue = buckets.reduce((n, b) => n + b.revenueCents, 0);
  const unit = granularity === 'DAY' ? 'day' : granularity === 'WEEK' ? 'week' : 'month';

  // Labels thin out rather than overlap: at most six, evenly spaced across the period.
  const labelEvery = Math.max(1, Math.ceil(buckets.length / 6));

  return (
    <section className="card trend-card" aria-label="Performance trend">
      <div className="card-head">
        <h3><Icon name="trending-up" size={16} /> Activity trend</h3>
        <span className="small muted">by {unit}</span>
      </div>
      <svg className="trend-chart" viewBox={`0 0 ${width} ${H}`} preserveAspectRatio="none"
        role="img" aria-label={`Dials, offers and contracts by ${unit} across the period`}>
        {buckets.map((b, i) => {
          const x = i * band;
          const dialH = (b.counts.DIAL / max) * H;
          const offerH = (b.counts.OFFER / max) * H;
          const contractH = (b.counts.CONTRACT / max) * H;
          return (
            <g key={b.key}>
              <title>
                {`${b.label}: ${count(b.counts.DIAL)} dials, ${count(b.counts.CONTACT)} contacts, `
                  + `${count(b.counts.OFFER)} offers, ${count(b.counts.CONTRACT)} contracts`}
              </title>
              <rect className="trend-dial" x={x} y={H - dialH} width={barWidth} height={dialH} />
              {b.counts.OFFER > 0 && (
                <rect className="trend-offer" x={x} y={H - Math.max(offerH, 2)} width={barWidth} height={Math.max(offerH, 2)} />
              )}
              {b.counts.CONTRACT > 0 && (
                <rect className="trend-contract" x={x} y={H - Math.max(contractH, 3)} width={barWidth} height={Math.max(contractH, 3)} />
              )}
            </g>
          );
        })}
      </svg>
      <div className="trend-axis" aria-hidden="true">
        {buckets.map((b, i) => (
          <span key={b.key} style={{ flex: 1 }}>{i % labelEvery === 0 ? b.label : ''}</span>
        ))}
      </div>
      <div className="trend-legend">
        <span><i className="swatch swatch-dial" /> Dials (peak {count(peak)} / {unit})</span>
        <span><i className="swatch swatch-offer" /> Offers</span>
        <span><i className="swatch swatch-contract" /> Contracts</span>
        {totalRevenue > 0 && <span className="trend-revenue">Revenue this period {money(totalRevenue)}</span>}
      </div>
    </section>
  );
}
