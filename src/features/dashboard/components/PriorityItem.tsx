/** One row in Today's Priorities: kind icon, what it is, what it's about, and when. */

import type { PriorityAction, PriorityKind } from '../../../domain/dashboard';
import { Icon, type IconName } from '../../../components/icons';

export const PRIORITY_META: Record<PriorityKind, { icon: IconName; accent: string; noun: string }> = {
  CALL: { icon: 'phone', accent: 'amber', noun: 'Call' },
  FOLLOW_UP: { icon: 'message', accent: 'blue', noun: 'Follow-up' },
  AGENT_CALLBACK: { icon: 'phone', accent: 'green', noun: 'Callback' },
  ANALYSIS: { icon: 'wrench', accent: 'slate', noun: 'Analysis' },
  OFFER_EXPIRING: { icon: 'alarm', accent: 'red', noun: 'Offer' },
  OTHER: { icon: 'circle', accent: 'slate', noun: 'Task' },
};

export function PriorityItem({ action, onOpen, onComplete }: {
  action: PriorityAction;
  onOpen: (action: PriorityAction) => void;
  /**
   * Finish this one without opening the property first (D-093).
   *
   * A priority here IS a follow-up task, and finishing one has always required a next action
   * or a terminal reason — which is why it never had a checkbox. That rule is worth keeping
   * and was never the reason to make the operator navigate away to satisfy it.
   */
  onComplete: (action: PriorityAction) => void;
}) {
  const meta = PRIORITY_META[action.kind];
  return (
    <li>
      <button
        type="button" className="priority-item" onClick={() => onOpen(action)}
        aria-label={`${meta.noun}: ${action.title}${action.subtitle ? `, ${action.subtitle}` : ''}, ${action.timeLabel}`}
      >
        <span className={`priority-icon accent-${meta.accent}`}>
          <Icon name={meta.icon} size={16} />
        </span>
        <span className="priority-text">
          <span className="priority-title">{action.title}</span>
          {action.subtitle && <span className="priority-subtitle">{action.subtitle}</span>}
        </span>
        <span className="priority-time">{action.timeLabel}</span>
      </button>
      {/* Beside the row rather than inside it: the row opens the work, this finishes it, and
          a click meant for one should never do the other. */}
      <button
        type="button" className="priority-done"
        aria-label={`Finish: ${action.title}`}
        title="Record the outcome and finish this"
        onClick={() => onComplete(action)}
      >
        ✓
      </button>
    </li>
  );
}
