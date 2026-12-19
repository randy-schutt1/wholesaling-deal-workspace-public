import { useState } from 'react';
import type { FollowUpTask, Property } from '../../../domain/types';
import { useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { bucketTasks } from '../../../services/followUpService';
import CompleteFollowUpModal from '../../follow-up/CompleteFollowUpModal';
import ScheduleFollowUpModal from '../../follow-up/ScheduleFollowUpModal';
import { formatDateTime } from '../../../utils/util';
import { useConfig } from '../../../app/hooks';

export default function FollowUpTab({ property, operatorId, onSchedule }: {
  property: Property; operatorId: string; onSchedule: () => void;
}) {
  const cfg = useConfig();
  const [completing, setCompleting] = useState<FollowUpTask | null>(null);
  const [editing, setEditing] = useState<FollowUpTask | null>(null);
  const { data: tasks } = useQuery(async () =>
    (await repos.followUpTasks.getAll()).filter((t) => t.propertyId === property.id)
      .sort((a, b) => b.sequenceNumber - a.sequenceNumber), [property.id], ['followUpTasks']);

  const buckets = bucketTasks(tasks ?? []);
  const opName = (id: string) => cfg?.operators.find((o) => o.id === id)?.name ?? id;

  const TaskRow = ({ t, overdue }: { t: FollowUpTask; overdue?: boolean }) => (
    <tr>
      <td>#{t.sequenceNumber}</td>
      <td><span className="badge neutral">{t.type}</span></td>
      <td>{t.reason}</td>
      <td className={overdue ? 'small' : 'small'} style={overdue ? { color: 'var(--danger)', fontWeight: 700 } : undefined}>{formatDateTime(t.dueAt)}</td>
      <td>{opName(t.assignedOperatorId)}</td>
      <td>
        {t.status === 'OPEN'
          ? (
            <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
              <button className="btn small primary" onClick={() => setCompleting(t)}>Complete…</button>
              <button className="btn small" aria-label={`Edit follow-up #${t.sequenceNumber}`} onClick={() => setEditing(t)}>Edit</button>
            </span>
          )
          : <span className={`badge ${t.status === 'COMPLETED' ? 'verified' : 'dead'}`}>{t.status}</span>}
      </td>
      <td className="small">{t.outcomeNote || t.terminalReason || ''}</td>
    </tr>
  );

  return (
    <div className="card">
      <div className="row between">
        <h2>Follow-up tasks</h2>
        <button className="btn small primary" disabled={property.doNotContact} onClick={onSchedule}>+ Schedule follow-up</button>
      </div>
      {property.doNotContact && <div className="notice warn small">Do-not-contact: new outreach tasks are blocked.</div>}
      {(tasks ?? []).length === 0 ? <p className="muted">No follow-up tasks for this property.</p> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>#</th><th>Type</th><th>Reason</th><th>Due</th><th>Assignee</th><th>Status</th><th>Outcome</th></tr></thead>
            <tbody>
              {buckets.overdue.map((t) => <TaskRow key={t.id} t={t} overdue />)}
              {buckets.today.map((t) => <TaskRow key={t.id} t={t} />)}
              {buckets.upcoming.map((t) => <TaskRow key={t.id} t={t} />)}
              {buckets.completed.map((t) => <TaskRow key={t.id} t={t} />)}
              {buckets.cancelled.map((t) => <TaskRow key={t.id} t={t} />)}
            </tbody>
          </table>
        </div>
      )}
      {completing && <CompleteFollowUpModal task={completing} onClose={() => setCompleting(null)} />}
      {editing && <ScheduleFollowUpModal propertyId={property.id} operatorId={operatorId} existing={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
