// Day tasks — the operator's own to-do list on the dashboard's Today's Priorities card.
//
// Standalone personal tasks that belong to no property, buyer or realtor. Freely added,
// reordered by hand (drag-and-drop rewrites `sortOrder`), completed and deleted — a to-do is
// working state, not a historical record, so unlike a FollowUpTask it has no completion gate
// and no append-only rules.

import type { DayTask } from '../domain/types';
import { audit } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import { uuid, nowIso } from '../utils/util';

export class DayTaskError extends Error {}

/** Open tasks for an operator, in the operator's chosen order. */
export async function listOpenDayTasks(operatorId: string): Promise<DayTask[]> {
  return (await repos.dayTasks.getAll())
    .filter((t) => t.operatorId === operatorId && !t.done)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
}

/** Add a task to the end of the operator's list. */
export async function addDayTask(operatorId: string, title: string): Promise<DayTask> {
  const trimmed = title.trim();
  if (!trimmed) throw new DayTaskError('A task needs a title.');
  const open = await listOpenDayTasks(operatorId);
  const nextOrder = open.length ? Math.max(...open.map((t) => t.sortOrder)) + 1 : 0;
  const task: DayTask = {
    id: uuid(), operatorId, title: trimmed, sortOrder: nextOrder, done: false, completedAt: '',
    ...audit(operatorId),
  };
  await repos.dayTasks.put(task);
  return task;
}

export async function renameDayTask(id: string, title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) throw new DayTaskError('A task needs a title.');
  const task = await repos.dayTasks.getOrThrow(id);
  await repos.dayTasks.put({ ...task, title: trimmed, updatedAt: nowIso() });
}

/** Toggle done. A completed task drops out of the open list but is kept until deleted. */
export async function setDayTaskDone(id: string, done: boolean): Promise<void> {
  const task = await repos.dayTasks.getOrThrow(id);
  await repos.dayTasks.put({
    ...task, done, completedAt: done ? nowIso() : '', updatedAt: nowIso(),
  });
}

export async function deleteDayTask(id: string): Promise<void> {
  await repos.dayTasks.delete(id);
}

/**
 * Persist a new order. `orderedIds` is the operator's open tasks in the order they should now
 * appear; each task's `sortOrder` is rewritten to its index. Ids not owned by the operator or
 * not currently open are ignored, so a stale drag cannot reorder someone else's list.
 */
export async function reorderDayTasks(operatorId: string, orderedIds: string[]): Promise<void> {
  const open = await listOpenDayTasks(operatorId);
  const byId = new Map(open.map((t) => [t.id, t]));
  let order = 0;
  for (const id of orderedIds) {
    const task = byId.get(id);
    if (!task) continue;
    if (task.sortOrder !== order) {
      await repos.dayTasks.put({ ...task, sortOrder: order, updatedAt: nowIso() });
    }
    order += 1;
  }
}
