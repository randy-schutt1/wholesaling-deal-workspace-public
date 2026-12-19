/**
 * "Start My Day" — the daily action launcher.
 *
 * This is the workflow the dashboard exists to start: rather than reading a list and
 * deciding, the operator is walked through one action at a time in due order — call,
 * follow-up, analysis, offer — with the record it concerns and a single button that hands
 * off into the Deal Workspace tab where that work is actually done.
 *
 * What is real here: the queue, its ordering, the step-by-step navigation, the handoff
 * routes and the session summary. What is not yet real: nothing is recorded as completed
 * from inside this drawer — completing a follow-up has rules (a dated next action or a
 * terminal reason, `followUpService.completeFollowUp`) and this launcher deliberately routes
 * to that flow instead of duplicating it. "Skip" and "Done" only advance the local walk.
 */

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PriorityAction } from '../../../domain/dashboard';
import { Icon } from '../../../components/icons';
import { PRIORITY_META } from './PriorityItem';

export function StartMyDayDrawer({ actions, onClose }: {
  actions: PriorityAction[]; onClose: () => void;
}) {
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [handled, setHandled] = useState<Record<string, 'done' | 'skipped'>>({});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const total = actions.length;
  const action = actions[index];
  const doneCount = Object.values(handled).filter((v) => v === 'done').length;
  const finished = index >= total;

  const advance = (state: 'done' | 'skipped') => {
    if (!action) return;
    setHandled((h) => ({ ...h, [action.id]: state }));
    setIndex((i) => i + 1);
  };

  return (
    <div className="drawer-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="day-drawer" role="dialog" aria-modal="true" aria-label="Start my day">
        <header className="day-drawer-head">
          <div>
            <h2>Start My Day</h2>
            <p className="day-drawer-sub">
              {finished ? 'Session complete' : `Action ${index + 1} of ${total}`}
            </p>
          </div>
          <button type="button" className="btn small" onClick={onClose} aria-label="Close the daily walkthrough">
            ✕ Close
          </button>
        </header>

        <div className="day-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(index, total)}>
          <span className="day-progress-fill" style={{ width: `${total ? (Math.min(index, total) / total) * 100 : 0}%` }} />
        </div>

        {finished ? (
          <div className="day-summary">
            <p className="day-summary-headline">
              {doneCount} of {total} action{total === 1 ? '' : 's'} worked.
            </p>
            <p className="muted small">
              Nothing was marked complete on the records themselves — each action was handed
              off to its property so the follow-up rules (a dated next action or a terminal
              reason) stay in one place.
            </p>
            <ul className="day-recap">
              {actions.map((a) => (
                <li key={a.id}>
                  <Icon name={handled[a.id] === 'done' ? 'check' : 'minus'} size={14} />
                  <span>{a.title}</span>
                  <span className="muted small">{handled[a.id] === 'done' ? 'worked' : 'skipped'}</span>
                </li>
              ))}
            </ul>
            <div className="day-actions">
              <button type="button" className="btn" onClick={() => { setIndex(0); setHandled({}); }}>
                Run again
              </button>
              <button type="button" className="btn primary" onClick={onClose}>Back to dashboard</button>
            </div>
          </div>
        ) : action ? (
          <div className="day-step">
            <span className={`day-step-kind accent-${PRIORITY_META[action.kind].accent}`}>
              <Icon name={PRIORITY_META[action.kind].icon} size={16} />
              {PRIORITY_META[action.kind].noun}
            </span>
            <h3 className="day-step-title">{action.title}</h3>
            {action.subtitle && <p className="day-step-subtitle">{action.subtitle}</p>}
            <p className="day-step-time">Scheduled {action.timeLabel}</p>

            <div className="day-actions">
              {/* A day-task carries no record to open — only the auto follow-up/offer actions
                  navigate. For those, "Mark worked" just advances the walk. */}
              {action.href && (
                <button
                  type="button" className="btn primary big"
                  onClick={() => { navigate(action.href); onClose(); }}
                >
                  Open the record
                </button>
              )}
              <button type="button" className="btn primary" onClick={() => advance('done')}>Mark worked</button>
              <button type="button" className="btn" onClick={() => advance('skipped')}>Skip</button>
            </div>

            <ol className="day-queue">
              {actions.map((a, i) => (
                <li key={a.id} className={i === index ? 'current' : i < index ? 'past' : ''}>
                  <span className="day-queue-time">{a.timeLabel}</span>
                  <span className="day-queue-title">{a.title}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="card-empty">Nothing is scheduled for today.</p>
        )}
      </aside>
    </div>
  );
}
