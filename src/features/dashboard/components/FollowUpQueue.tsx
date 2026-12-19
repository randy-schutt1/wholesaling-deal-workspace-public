/**
 * Follow-Up Queue — where relationships leak.
 *
 * The tone ladder (danger → warn → neutral → info) is deliberately shallow: this card is
 * meant to draw the eye to an operational gap without turning the screen into an alarm
 * panel. The leak callout at the bottom is informational blue, not red, for the same reason.
 */

import { useNavigate } from 'react-router-dom';
import type { FollowUpQueueModel } from '../../../domain/dashboard';
import { Icon } from '../../../components/icons';
import { FollowUpRow } from './FollowUpRow';

export function FollowUpQueue({ model }: { model: FollowUpQueueModel }) {
  const navigate = useNavigate();

  return (
    <section className="card followup-card" aria-labelledby="followup-heading">
      <div className="card-head">
        <h3 id="followup-heading">Follow-Up Queue</h3>
        {/* Follow-Up stopped being its own navigation entry (D-079): this card is the queue,
            and the full page — overdue, upcoming, completed, missing next action — is one
            click from it, the same way Activity reaches the property list. */}
        <button type="button" className="link-btn" onClick={() => navigate('/follow-up')}>
          View all
        </button>
      </div>

      <ul className="followup-list">
        {model.buckets.map((b) => (
          <FollowUpRow key={b.key} bucket={b} onOpen={(bucket) => navigate(bucket.href)} />
        ))}
      </ul>

      {model.leak && (
        <div className="leak-panel">
          <Icon name="info" size={17} className="leak-icon" />
          <div className="leak-text">
            <span className="leak-title">{model.leak.title}</span>
            <span className="leak-hint">{model.leak.hint}</span>
          </div>
          <button type="button" className="link-btn" onClick={() => navigate(model.leak!.href)}>
            View Leads
          </button>
        </div>
      )}
    </section>
  );
}
