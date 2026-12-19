/**
 * What has actually happened with this agent, newest first.
 *
 * Append-only history: every entry names what happened, when, who did it, and — when there is
 * one — the property it was about. The property is a link, because "spoke about 1001 Example
 * Ave" is only useful if you can get to 1001 Example Ave.
 *
 * Icon and tone come from the event type, so a completed call and a shared lead are
 * distinguishable at a glance without reading either line.
 */

import type { RealtorActivity, RealtorActivityType } from '../../../domain/types';
import { relativeTime } from '../../../domain/realtor';
import { formatDateTime } from '../../../utils/util';
import { Icon, type IconName } from '../../../components/icons';
import type { Tone } from '../components/realtorBits';

const EVENT_STYLE: Record<RealtorActivityType, { icon: IconName; tone: Tone }> = {
  REALTOR_CREATED: { icon: 'user-plus', tone: 'slate' },
  REALTOR_UPDATED: { icon: 'script', tone: 'slate' },
  NOTE_ADDED: { icon: 'script', tone: 'slate' },
  CALL_STARTED: { icon: 'phone', tone: 'amber' },
  CALL_COMPLETED: { icon: 'phone', tone: 'green' },
  CALL_INCOMPLETE: { icon: 'phone', tone: 'amber' },
  EMAIL_DRAFT_PREPARED: { icon: 'mail', tone: 'blue' },
  EMAIL_OPENED_IN_CLIENT: { icon: 'mail', tone: 'blue' },
  EMAIL_SENT_CONFIRMED: { icon: 'send', tone: 'green' },
  COMP_REQUEST_SENT: { icon: 'bar-chart', tone: 'blue' },
  LEAD_SHARED: { icon: 'send', tone: 'purple' },
  OPPORTUNITY_RECEIVED: { icon: 'flame', tone: 'amber' },
  OFFER_SUBMITTED_THROUGH_AGENT: { icon: 'dollar', tone: 'green' },
  COMPS_PROVIDED: { icon: 'bar-chart', tone: 'blue' },
  BUYER_INTRODUCED: { icon: 'handshake', tone: 'purple' },
  PROPERTY_LINKED: { icon: 'link', tone: 'slate' },
  PROPERTY_UNLINKED: { icon: 'link', tone: 'slate' },
  FOLLOW_UP_SCHEDULED: { icon: 'calendar', tone: 'amber' },
  FOLLOW_UP_COMPLETED: { icon: 'check', tone: 'green' },
  STATUS_CHANGED: { icon: 'tag', tone: 'purple' },
  OTHER: { icon: 'circle', tone: 'slate' },
};

export function RealtorActivityFeed({ events, operatorName, propertyLabel, onOpenProperty, limit = 30 }: {
  events: RealtorActivity[];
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
          Nothing recorded yet. Calls, emails, notes and property links all land here.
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
