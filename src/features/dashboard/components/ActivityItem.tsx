/** One activity line: kind icon, what happened, when. */

import type { ActivityEvent, ActivityKind } from '../../../domain/dashboard';
import { Icon, type IconName } from '../../../components/icons';

const ACTIVITY_META: Record<ActivityKind, { icon: IconName; accent: string }> = {
  STAGE_CHANGE: { icon: 'home', accent: 'green' },
  COMPS_ADDED: { icon: 'bar-chart', accent: 'blue' },
  CALL: { icon: 'phone', accent: 'amber' },
  OFFER: { icon: 'send', accent: 'purple' },
  BUYER: { icon: 'user', accent: 'blue' },
  LISTING_CHANGE: { icon: 'tag', accent: 'red' },
  OTHER: { icon: 'circle', accent: 'slate' },
};

export function ActivityItem({ event, onOpen }: {
  event: ActivityEvent; onOpen: (event: ActivityEvent) => void;
}) {
  const meta = ACTIVITY_META[event.kind];
  return (
    <li>
      <button
        type="button" className="activity-item" onClick={() => onOpen(event)}
        aria-label={`${event.summary}, ${event.timeLabel}. Open the property.`}
      >
        <span className={`activity-icon accent-${meta.accent}`}><Icon name={meta.icon} size={15} /></span>
        <span className="activity-summary">{event.summary}</span>
        <span className="activity-time">{event.timeLabel}</span>
      </button>
    </li>
  );
}
