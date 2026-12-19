/**
 * Deals and revenue: what closed, what it paid, and how long each leg of the cycle takes.
 *
 * The closed-deal list is driven by CLOSED events rather than by payments, so a closing with no
 * fee recorded appears with a blank fee instead of vanishing. Hiding it would make this card
 * agree with the revenue total by concealing the reason the revenue total is wrong.
 *
 * Velocity is medians, and each leg shows the number of deals behind it. Two contracts closing
 * in 21 days is not a 21-day cycle time, and the sample count beside the number is what stops
 * it being read as one.
 */

import type { ClosedDealRow, VelocityRow } from '../../../domain/analytics';
import { count, money } from '../format';
import { Icon } from '../../../components/icons';
import { formatDate } from '../../../utils/util';

export function DealsRevenueCard({ deals, velocity, fees }: {
  deals: ClosedDealRow[];
  velocity: VelocityRow[];
  fees: { totalCents: number; meanCents: number | null; medianCents: number | null; count: number };
}) {
  return (
    <section className="card deals-card" aria-label="Deals and revenue">
      <div className="card-head">
        <h3><Icon name="dollar" size={16} /> Deals &amp; revenue</h3>
      </div>

      <div className="deals-figures">
        <span><b>{money(fees.totalCents)}</b> received</span>
        <span><b>{money(fees.meanCents)}</b> average fee</span>
        <span><b>{money(fees.medianCents)}</b> median fee</span>
        <span><b>{count(fees.count)}</b> paid</span>
      </div>

      {deals.length === 0 ? (
        <p className="card-empty">No deals closed in this period.</p>
      ) : (
        <ul className="deals-list">
          {deals.map((d) => (
            <li key={`${d.propertyId}-${d.day}`}>
              <a href={`#/properties/${d.propertyId}`} className="deals-label">{d.label}</a>
              <span className="deals-meta">
                {formatDate(`${d.day}T12:00:00.000Z`)}
                {d.daysLeadToClose !== null && ` · ${count(d.daysLeadToClose)} days from lead`}
              </span>
              <span className={`deals-fee${d.feeCents === null ? ' missing' : ''}`}>
                {d.feeCents === null ? 'Fee not recorded' : money(d.feeCents)}
              </span>
            </li>
          ))}
        </ul>
      )}

      <h4 className="deals-subhead">How long each step takes</h4>
      <ul className="velocity-list">
        {velocity.map((v) => (
          <li key={v.leg}>
            <span>{v.label}</span>
            <span className="velocity-value">
              {v.medianDays === null ? '—' : `${count(v.medianDays)} days`}
              <span className="velocity-sample">{v.sample > 0 ? `n=${v.sample}` : 'no completions'}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="card-footnote">
        Median days, counted for deals that reached the later step inside this period.
      </p>
    </section>
  );
}
