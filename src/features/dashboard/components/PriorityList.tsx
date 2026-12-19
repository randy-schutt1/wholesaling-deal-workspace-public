/**
 * Today's Priorities — the "what needs my attention today?" answer, and the launcher for the
 * day's work.
 *
 * Two things live here: the operator's own day-tasks (added with +, reordered by drag, checked
 * off) and the follow-ups/offers the workspace surfaces automatically for today (a follow-up
 * scheduled on a property lands here the moment it is due). The amber CTA walks the whole list
 * one step at a time.
 */

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PriorityAction } from '../../../domain/dashboard';
import type { DayTask } from '../../../domain/types';
import { useConfig, useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import type { FollowUpTask } from '../../../domain/types';
import CompleteFollowUpModal from '../../follow-up/CompleteFollowUpModal';
import {
  addDayTask, deleteDayTask, listOpenDayTasks, reorderDayTasks, setDayTaskDone,
} from '../../../services/dayTaskService';
import { PriorityItem } from './PriorityItem';
import { StartMyDayDrawer } from './StartMyDayDrawer';

export function PriorityList({ actions }: { actions: PriorityAction[] }) {
  const navigate = useNavigate();
  const cfg = useConfig();
  const operatorId = cfg?.currentOperatorId || 'op-owner';
  const { data: dayTasks, refresh } = useQuery(
    () => listOpenDayTasks(operatorId), [operatorId], ['dayTasks'],
  );

  const [running, setRunning] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [error, setError] = useState('');
  // A local copy of the day-task order so a drag can reorder live before it is persisted; it
  // re-syncs whenever the stored list changes.
  const [order, setOrder] = useState<DayTask[]>([]);
  const [dragId, setDragId] = useState<string | null>(null);
  useEffect(() => { setOrder(dayTasks ?? []); }, [dayTasks]);

  // Day-tasks join the Start-My-Day walk as plain steps with no record to open.
  const dayTaskActions: PriorityAction[] = order.map((t) => ({
    id: `day-${t.id}`, kind: 'OTHER', title: t.title, subtitle: '',
    timeLabel: '', dueAt: '', propertyId: '', href: '', priority: 'NORMAL',
  }));
  const walkActions = [...dayTaskActions, ...actions];

  const submitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setError('');
    try {
      await addDayTask(operatorId, newTitle);
      setNewTitle('');
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /**
   * Ticked tasks are struck through for a beat before they leave (D-093).
   *
   * The row vanishing the instant the box is clicked gives no confirmation that the click
   * landed on the task the operator meant — on a list of five similar follow-ups, an
   * instant disappearance and a misclick look identical. The strike is the receipt.
   */
  const [justDone, setJustDone] = useState<Set<string>>(new Set());
  const complete = (id: string) => {
    setJustDone((prev) => new Set(prev).add(id));
    void setDayTaskDone(id, true).then(() => {
      window.setTimeout(() => {
        refresh();
        setJustDone((prev) => { const next = new Set(prev); next.delete(id); return next; });
      }, 550);
    });
  };
  const remove = (id: string) => { void deleteDayTask(id).then(refresh); };

  /**
   * A priority's id is the follow-up task's id, so finishing one is the ordinary completion
   * flow — the same modal, the same rule about a next action or a terminal reason (D-093).
   */
  const [completing, setCompleting] = useState<FollowUpTask | null>(null);
  const openCompletion = async (taskId: string) => {
    const task = await repos.followUpTasks.get(taskId);
    // Gone already — finished in another tab, or on the property itself.
    if (!task || task.status !== 'OPEN') { refresh(); return; }
    setCompleting(task);
  };

  const onDragOver = (e: React.DragEvent, overId: string) => {
    e.preventDefault();
    if (!dragId || dragId === overId) return;
    setOrder((prev) => {
      const from = prev.findIndex((t) => t.id === dragId);
      const to = prev.findIndex((t) => t.id === overId);
      if (from < 0 || to < 0) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    });
  };
  const onDrop = () => {
    if (!dragId) return;
    setDragId(null);
    void reorderDayTasks(operatorId, order.map((t) => t.id)).then(refresh);
  };

  return (
    <section className="card priority-card" aria-labelledby="priorities-heading">
      <div className="card-head">
        <h3 id="priorities-heading">
          Today&rsquo;s Priorities
          <span className="count-badge">{walkActions.length}</span>
        </h3>
        <div className="priority-head-actions">
          <button type="button" className="btn small icon-btn" aria-label="Add a task"
            aria-expanded={adding} onClick={() => { setError(''); setAdding((a) => !a); }}>+</button>
          <button type="button" className="link-btn" onClick={() => navigate('/follow-up')}>View all</button>
        </div>
      </div>

      {adding && (
        <form className="daytask-add" onSubmit={submitAdd}>
          <input autoFocus value={newTitle} onChange={(e) => setNewTitle(e.target.value)}
            aria-label="New task" placeholder="Add a task and press Enter…" />
          <button type="submit" className="btn small primary" disabled={!newTitle.trim()}>Add</button>
        </form>
      )}
      {error && <div className="notice error small" role="alert">{error}</div>}

      {walkActions.length === 0 && !adding ? (
        <p className="card-empty">
          Nothing scheduled yet. Add a task with <strong>+</strong>, or schedule a follow-up on a
          property and it appears here when it&rsquo;s due.
        </p>
      ) : (
        <div className="priority-scroll">
          {order.length > 0 && (
            <ul className="daytask-list">
              {order.map((t) => (
                <li
                  key={t.id}
                  className={`daytask-row${dragId === t.id ? ' dragging' : ''}${justDone.has(t.id) ? ' done' : ''}`}
                  draggable
                  onDragStart={() => setDragId(t.id)}
                  onDragOver={(e) => onDragOver(e, t.id)}
                  onDrop={onDrop}
                  onDragEnd={onDrop}
                >
                  <span className="daytask-grip" aria-hidden="true" title="Drag to reorder">⠿</span>
                  <input type="checkbox" className="daytask-check" checked={justDone.has(t.id)}
                    disabled={justDone.has(t.id)}
                    aria-label={`Mark done: ${t.title}`} onChange={() => complete(t.id)} />
                  <span className={`daytask-title${justDone.has(t.id) ? ' done' : ''}`}>{t.title}</span>
                  <button type="button" className="daytask-del" aria-label={`Delete task: ${t.title}`}
                    onClick={() => remove(t.id)}>✕</button>
                </li>
              ))}
            </ul>
          )}
          {actions.length > 0 && (
            <ul className="priority-list">
              {actions.map((a) => (
                <PriorityItem
                  key={a.id} action={a}
                  onOpen={(action) => navigate(action.href)}
                  onComplete={(action) => void openCompletion(action.id)}
                />
              ))}
            </ul>
          )}
        </div>
      )}

      {completing && (
        <CompleteFollowUpModal
          task={completing}
          onClose={() => { setCompleting(null); refresh(); }}
        />
      )}

      <button
        type="button" className="start-day-btn" disabled={walkActions.length === 0}
        onClick={() => setRunning(true)}
      >
        Start My Day — {walkActions.length} Action{walkActions.length === 1 ? '' : 's'}
      </button>

      {running && <StartMyDayDrawer actions={walkActions} onClose={() => setRunning(false)} />}
    </section>
  );
}
