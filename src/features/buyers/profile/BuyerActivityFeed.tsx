/**
 * What has actually happened with this buyer, newest first.
 *
 * Append-only history: every entry names what happened, when, who did it, and — when there is
 * one — the property it was about. The property is a link, because "passed on 712 Palm St" is
 * only useful if you can get to 712 Palm St.
 *
 * Icon and tone come from the event type, so a deal sent, a pass and a commitment are
 * distinguishable at a glance without reading any of the lines.
 */

import type { BuyerActivity, BuyerActivityType } from '../../../domain/types';
import { relativeTime } from '../../../domain/buyer';
import { formatDateTime } from '../../../utils/util';
import { Icon, type IconName } from '../../../components/icons';
import type { Tone } from '../components/buyerBits';

const EVENT_STYLE: Record<BuyerActivityType, { icon: IconName; tone: Tone }> = {
  BUYER_CREATED: { icon: 'user-plus', tone: 'slate' },
  BUYER_UPDATED: { icon: 'script', tone: 'slate' },
  NOTE_ADDED: { icon: 'script', tone: 'slate' },
  CALL_STARTED: { icon: 'phone', tone: 'amber' },
  CALL_COMPLETED: { icon: 'phone', tone: 'green' },
  CALL_INCOMPLETE: { icon: 'phone', tone: 'amber' },
  EMAIL_DRAFT_PREPARED: { icon: 'mail', tone: 'blue' },
  EMAIL_OPENED_IN_CLIENT: { icon: 'mail', tone: 'blue' },
  EMAIL_SENT_CONFIRMED: { icon: 'send', tone: 'green' },
  DEAL_SENT: { icon: 'send', tone: 'blue' },
  DEAL_VIEWED: { icon: 'search', tone: 'blue' },
  BUYER_INTERESTED: { icon: 'flame', tone: 'amber' },
  MORE_INFO_REQUESTED: { icon: 'info', tone: 'amber' },
  WALKTHROUGH_SCHEDULED: { icon: 'calendar', tone: 'amber' },
  OFFER_RECEIVED: { icon: 'dollar', tone: 'purple' },
  BUYER_COMMITTED: { icon: 'handshake', tone: 'green' },
  EMD_RECEIVED: { icon: 'dollar', tone: 'green' },
  BUYER_PASSED: { icon: 'minus', tone: 'red' },
  DEAL_CLOSED: { icon: 'check', tone: 'green' },
  BUY_BOX_UPDATED: { icon: 'filter', tone: 'purple' },
  PROOF_OF_FUNDS_UPDATED: { icon: 'key', tone: 'blue' },
  PROPERTY_LINKED: { icon: 'link', tone: 'slate' },
  PROPERTY_UNLINKED: { icon: 'link', tone: 'slate' },
  FOLLOW_UP_SCHEDULED: { icon: 'calendar', tone: 'amber' },
  FOLLOW_UP_COMPLETED: { icon: 'check', tone: 'green' },
  STATUS_CHANGED: { icon: 'tag', tone: 'purple' },
  OTHER: { icon: 'circle', tone: 'slate' },
};

export function BuyerActivityFeed({ events, operatorName, propertyLabel, onOpenProperty, limit = 30 }: {
  events: BuyerActivity[];
  /** Resolves an operator id to a display name. */
  operatorName: (id: string) => string;
  /** Resolves a property id to a short address. Returns '' for one we cannot find. */
  propertyLabel: (id: string) => string;
  onOpenProperty: (id: string) => void;
  limit?: number;
}) {
  const shown = events.slice(0, limit);

  return (
    <section className="rl-card">
      <div className="rl-card-head">
        <h3>Recent Activity</h3>
        {events.length > shown.length && (
          <span className="rl-card-note">Showing {shown.length} of {events.length}</span>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Nothing recorded yet. Deals sent, responses, calls, emails and notes all land here.
        </p>
      ) : (
        <div className="rl-activity">
          {shown.map((event) => {
            const style = EVENT_STYLE[event.activityType] ?? EVENT_STYLE.OTHER;
            const address = event.propertyId ? propertyLabel(event.propertyId) : '';
            return (
              <div className="rl-activity-item" key={event.id}>
                <span className={`rl-activity-icon rl-badge tone-${style.tone}`} aria-hidden="true">
                  <Icon name={style.icon} size={13} />
                </span>
                <span className="rl-activity-body">
                  <span className="rl-activity-when" title={formatDateTime(event.occurredAt)}>
                    {formatDateTime(event.occurredAt)} · {relativeTime(event.occurredAt)}
                  </span>
                  <span className="rl-activity-what">{event.summary}</span>
                  <span className="rl-activity-who">
                    {operatorName(event.operatorId)}
                    {address && (
                      <>
                        {' · '}
                        <button
                          type="button" className="rl-activity-prop"
                          onClick={() => onOpenProperty(event.propertyId)}
                        >
                          {address}
                        </button>
                      </>
                    )}
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
