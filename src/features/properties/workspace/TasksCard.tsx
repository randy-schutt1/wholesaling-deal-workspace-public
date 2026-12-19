// Tasks / Next Action — the one thing that must happen next, then everything else.
//
// The primary next action stays visually loud because the workspace's whole discipline is
// that no lead leaves a call without a dated next step. Ticking a task opens the completion
// dialog rather than silently closing it: completion requires another dated action or a
// terminal reason, and a checkbox cannot express either.

import type { FollowUpTask, Operator } from '../../../domain/types';
import { formatDateTime } from '../../../utils/util';

const TYPE_LABELS: Record<FollowUpTask['type'], string> = {
  CALL: 'Call', TEXT: 'Text', EMAIL: 'Email', RESEARCH: 'Research',
  WAIT_FOR_DOCS: 'Waiting on documents', OTHER: 'Task',
};

export interface TaskDisplay {
  task: FollowUpTask;
  overdue: boolean;
  dueToday: boolean;
}

export function describeTasks(tasks: FollowUpTask[], now = new Date()): TaskDisplay[] {
  const endOfDay = new Date(now); endOfDay.setHours(23, 59, 59, 999);
  return tasks
    .filter((t) => t.status === 'OPEN')
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .map((task) => ({
      task,
      overdue: new Date(task.dueAt) < now,
      dueToday: new Date(task.dueAt) <= endOfDay && new Date(task.dueAt) >= now,
    }));
}

export default function TasksCard({
  tasks, operators, priority, onStartCall, onComplete, onAdd, onViewAll, callDisabled,
}: {
  tasks: FollowUpTask[];
  operators: Operator[];
  priority: string;
  onStartCall: () => void;
  onComplete: (task: FollowUpTask) => void;
  onAdd: () => void;
  onViewAll: () => void;
  callDisabled: boolean;
}) {
  const open = describeTasks(tasks);
  const [primary, ...rest] = open;
  const assignee = (id: string) => operators.find((o) => o.id === id)?.name ?? '';

  return (
    <section className="card tasks-card">
      <div className="row between card-head">
        <h2>Tasks / Next Action</h2>
        <button className="link-btn" onClick={onAdd}>+ Add Task</button>
      </div>

      {primary ? (
        <div className={`next-action${primary.overdue ? ' overdue' : ''}`}>
          <div className="next-action-head">
            <span className="next-action-icon" aria-hidden="true">
              {primary.task.type === 'CALL' ? '☎' : primary.task.type === 'EMAIL' ? '✉' : '◆'}
            </span>
            <strong>{primary.task.reason || TYPE_LABELS[primary.task.type]}</strong>
            {(priority === 'HIGH' || priority === 'URGENT') && (
              <span className={`badge priority-${priority}`}>{priority === 'URGENT' ? 'Urgent' : 'High Priority'}</span>
            )}
            {primary.overdue && <span className="badge dead">Overdue</span>}
          </div>
          {/* Due date and the two buttons share a row: in the header band, a line of its own
              for each was two lines the operator had to travel to read one fact. */}
          <div className="next-action-foot">
            <div className="next-action-meta small">
              <span>🗓 Due {formatDateTime(primary.task.dueAt)}</span>
              {assignee(primary.task.assignedOperatorId) && <span> · {assignee(primary.task.assignedOperatorId)}</span>}
            </div>
            <div className="row next-action-buttons">
              {primary.task.type === 'CALL' ? (
                // The accessible name names the task, not just the verb: a screen-reader user
                // hearing "Start Call" twice on one page cannot tell which call is which.
                <button className="btn primary" disabled={callDisabled}
                  aria-label={`Start call for: ${primary.task.reason || TYPE_LABELS[primary.task.type]}`}
                  title={callDisabled ? 'Suppressed: do-not-contact' : 'Start a call session'}
                  onClick={onStartCall}>☎ Start Call</button>
              ) : (
                <button className="btn primary" onClick={() => onComplete(primary.task)}>Complete…</button>
              )}
              <button className="btn small"
                aria-label={`Log the outcome of: ${primary.task.reason || TYPE_LABELS[primary.task.type]}`}
                onClick={() => onComplete(primary.task)}>Log outcome…</button>
            </div>
          </div>
        </div>
      ) : (
        <div className="next-action empty-next">
          <strong>No next action set</strong>
          <p className="small">
            A property with no dated next step is how leads go quiet. Add one before you move on.
          </p>
          <button className="btn primary" onClick={onAdd}>+ Add Task</button>
        </div>
      )}

      {rest.length > 0 && (
        <ul className="task-list">
          {rest.map(({ task, overdue }) => (
            <li key={task.id} className={overdue ? 'overdue' : ''}>
              <span className="task-label">{task.reason || TYPE_LABELS[task.type]}</span>
              <span className="task-due small muted">Due {formatDateTime(task.dueAt)}</span>
              {/* A button, not a checkbox (D-094).
                  This was a checkbox hardcoded to `checked={false}`, so clicking it snapped
                  straight back and opened a dialog — which reads as a broken checkbox, and
                  was reported as one. Finishing a follow-up needs a next action or a terminal
                  reason, so it can never be the instant toggle a checkbox promises. The same
                  ✓ as Today's priorities, because it does the same thing. */}
              <button
                type="button" className="task-done"
                aria-label={`Finish: ${task.reason || TYPE_LABELS[task.type]}`}
                title="Record the outcome and finish this"
                onClick={() => onComplete(task)}
              >
                ✓
              </button>
            </li>
          ))}
        </ul>
      )}

      <button className="link-btn task-viewall" onClick={onViewAll}>
        View all tasks ({open.length})
      </button>
    </section>
  );
}
