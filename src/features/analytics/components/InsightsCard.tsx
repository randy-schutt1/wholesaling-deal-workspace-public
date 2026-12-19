/**
 * Insights and data-quality notes.
 *
 * Every insight names its sample size and carries a confidence label, and none is generated
 * from a handful of records. The section is as much a brake as a prompt: the failure mode of
 * a wholesaling dashboard is not missing an insight, it is betting a month of dialling on a
 * comparison of four calls against six.
 *
 * The notes below the insights are the other half of that honesty — they say when the numbers
 * are incomplete and what to do about it, rather than quietly presenting a funnel with a step
 * that cannot currently be recorded.
 */

import type { DataQualityNote, Insight } from '../../../domain/analytics';
import { CONFIDENCE_LABELS } from '../../../domain/analytics';
import { CONFIDENCE_MARK } from '../format';
import { Icon } from '../../../components/icons';

export function InsightsCard({ insights, notes }: {
  insights: Insight[]; notes: DataQualityNote[];
}) {
  return (
    <section className="card insights-card" aria-label="Insights">
      <div className="card-head">
        <h3><Icon name="alarm" size={16} /> What the numbers say</h3>
      </div>
      {insights.length === 0 ? (
        <p className="card-empty">
          Not enough activity in this period to compare anything honestly. Insights appear once a
          segment has enough dials behind it to mean something.
        </p>
      ) : (
        <ul className="insight-list">
          {insights.map((i) => (
            <li key={i.id} className={`insight tone-${i.tone.toLowerCase()}`}>
              <strong>{i.headline}</strong>
              <span>{i.detail}</span>
              <span className={`conf conf-${i.confidence.toLowerCase()}`}>
                {CONFIDENCE_MARK[i.confidence]} {CONFIDENCE_LABELS[i.confidence]}
              </span>
            </li>
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <>
          <h4 className="deals-subhead">Before you act on these</h4>
          <ul className="note-list">
            {notes.map((n) => (
              <li key={n.id}>
                <strong>{n.title}</strong>
                <span>{n.detail}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
