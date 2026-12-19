/**
 * The acquisition funnel: eight steps, counts, step conversion, and the biggest leak marked.
 *
 * Bars are sized against the top of the funnel rather than each against the step above, so the
 * shape of the whole thing is visible at a glance — a funnel where every bar is full width
 * because each step is drawn relative to its own predecessor tells you nothing about where the
 * business actually is.
 *
 * Each row carries its definition in a tooltip and in the accessible name. A conversion rate
 * whose definition is not within reach of the number is a rate people argue with instead of
 * acting on.
 */

import type { FunnelRow } from '../../../domain/analytics';
import { CONFIDENCE_LABELS, STEP_LABELS, FUNNEL_STEPS } from '../../../domain/analytics';
import { CONFIDENCE_MARK, count, pct } from '../format';
import { Icon } from '../../../components/icons';

export function FunnelCard({ rows }: { rows: FunnelRow[] }) {
  const leak = rows.find((r) => r.biggestLeak && r.lost > 0);
  const empty = rows.every((r) => r.count === 0);

  return (
    <section className="card funnel-card" aria-label="Acquisition funnel">
      <div className="card-head">
        <h3><Icon name="funnel" size={16} /> Acquisition funnel</h3>
      </div>
      {empty ? (
        <p className="card-empty">
          No completed calls, offers or closings in this period. The funnel fills itself as calls
          are closed out and offers recorded — nothing here is typed in twice.
        </p>
      ) : (
        <ol className="funnel-list">
          {rows.map((row, i) => {
            const above = i === 0 ? null : STEP_LABELS[FUNNEL_STEPS[i - 1]!];
            return (
              <li key={row.step} className={`funnel-row${row.biggestLeak ? ' leaking' : ''}`}>
                <span className="funnel-step" title={row.definition}>{row.label}</span>
                <span className="funnel-bar" aria-hidden="true">
                  <span className="funnel-fill" style={{ width: `${Math.max(row.share * 100, row.count > 0 ? 1.5 : 0)}%` }} />
                </span>
                <span className="funnel-count">{count(row.count)}</span>
                <span className="funnel-conv"
                  title={above ? `${pct(row.conversion)} of ${above.toLowerCase()} — ${CONFIDENCE_LABELS[row.confidence]}` : row.definition}>
                  {row.conversion === null ? '—' : pct(row.conversion)}
                  {row.conversion !== null && (
                    <span className={`conf conf-${row.confidence.toLowerCase()}`} aria-hidden="true">
                      {CONFIDENCE_MARK[row.confidence]}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {leak && (
        <p className="funnel-leak" role="note">
          <Icon name="alert" size={14} /> Biggest drop-off: <strong>{STEP_LABELS[FUNNEL_STEPS[FUNNEL_STEPS.indexOf(leak.step) - 1]!]} → {leak.label}</strong>
          {' '}— {count(leak.lost)} lost, {pct(leak.conversion)} carried through.
        </p>
      )}
      <p className="card-footnote">
        Each percentage is of the step directly above it, over the same period.
        {' '}● meaningful · ◐ early signal · ○ too few to read.
      </p>
    </section>
  );
}
