/**
 * Performance breakdown — one comparison table, one dimension at a time.
 *
 * The dimension is a segmented control rather than ten dropdowns in a filter bar, because the
 * question is always "compare these against each other", never "show me the intersection of
 * six things". Geography is three of the choices rather than a section of its own: a separate
 * geography block would have been this same table with a different `groupBy`.
 *
 * Columns were cut to the ones that change a decision. There is no "leads" percentage, no
 * per-step count for buyer-secured, and no average days column — those live where they can be
 * read properly, in the funnel and in the deals card.
 */

import type { SegmentDimension, SegmentRow } from '../../../domain/analytics';
import {
  CONFIDENCE_LABELS, MULTI_VALUED_DIMENSIONS, SEGMENT_DIMENSIONS, SEGMENT_DIMENSION_LABELS,
} from '../../../domain/analytics';
import { CONFIDENCE_MARK, count, money, pct } from '../format';
import { Icon } from '../../../components/icons';

/** Rows beyond this are hidden behind "show all" — a ZIP table can be hundreds long. */
const VISIBLE_ROWS = 8;

export function BreakdownCard({ dimension, onDimension, rows, expanded, onExpanded }: {
  dimension: SegmentDimension;
  onDimension: (d: SegmentDimension) => void;
  rows: SegmentRow[];
  expanded: boolean;
  onExpanded: (on: boolean) => void;
}) {
  const shown = expanded ? rows : rows.slice(0, VISIBLE_ROWS);
  const overlapping = MULTI_VALUED_DIMENSIONS.includes(dimension);

  return (
    <section className="card breakdown-card" aria-label="Performance breakdown">
      <div className="card-head">
        <h3><Icon name="bar-chart" size={16} /> Performance breakdown</h3>
      </div>
      <div className="segmented" role="tablist" aria-label="Break down by">
        {SEGMENT_DIMENSIONS.map((d) => (
          <button key={d} type="button" role="tab" aria-selected={d === dimension}
            className={d === dimension ? 'selected' : ''} onClick={() => onDimension(d)}>
            {SEGMENT_DIMENSION_LABELS[d]}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="card-empty">Nothing recorded in this period to break down.</p>
      ) : (
        <>
          <div className="table-scroll">
            <table className="breakdown-table">
              <thead>
                <tr>
                  <th scope="col">{SEGMENT_DIMENSION_LABELS[dimension]}</th>
                  <th scope="col" className="num">Leads</th>
                  <th scope="col" className="num">Dials</th>
                  <th scope="col" className="num">Contact</th>
                  <th scope="col" className="num">Quality</th>
                  <th scope="col" className="num">Offers</th>
                  <th scope="col" className="num">Contracts</th>
                  <th scope="col" className="num">Closed</th>
                  <th scope="col" className="num">Revenue</th>
                  <th scope="col" className="num">Per dial</th>
                  <th scope="col">Signal</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.segment}>
                    {/* The row opens the records it counted. Two dimensions have no equivalent
                        filter on the property list and are deliberately not linked — see
                        `segmentHref`. */}
                    <th scope="row">
                      {row.href
                        ? <a href={`#${row.href}`} title={`Open the ${row.segment} properties`}>{row.segment}</a>
                        : row.segment}
                    </th>
                    <td className="num">{count(row.counts.LEAD)}</td>
                    <td className="num">{count(row.counts.DIAL)}</td>
                    <td className="num" title={`${count(row.counts.CONTACT)} contacts`}>{pct(row.contactRate, 0)}</td>
                    <td className="num">{count(row.counts.QUALITY)}</td>
                    <td className="num">{count(row.counts.OFFER)}</td>
                    <td className="num">{count(row.counts.CONTRACT)}</td>
                    <td className="num">{count(row.counts.CLOSED)}</td>
                    <td className="num">{row.revenueCents > 0 ? money(row.revenueCents) : '—'}</td>
                    <td className="num">{row.revenuePerDialCents ? money(row.revenuePerDialCents) : '—'}</td>
                    <td>
                      <span className={`conf conf-${row.confidence.toLowerCase()}`}
                        title={`${CONFIDENCE_LABELS[row.confidence]} — ${count(row.counts.DIAL)} dials`}>
                        {CONFIDENCE_MARK[row.confidence]} {CONFIDENCE_LABELS[row.confidence]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > VISIBLE_ROWS && (
            <button type="button" className="link-btn" onClick={() => onExpanded(!expanded)}>
              {expanded ? 'Show top 8 only' : `Show all ${rows.length} segments`}
            </button>
          )}
        </>
      )}
      <p className="card-footnote">
        Contact is of dials in the same segment and period. Revenue is fees actually received.
        {' '}Segment names open the properties behind them where the list can filter on them.
        {overlapping && ' A lead can carry more than one seller signal, so these rows overlap and do not sum to the totals above.'}
      </p>
    </section>
  );
}
