import { useState } from 'react';
import type { FollowUpTask } from '../../domain/types';
import { useConfig, useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import { cancelFollowUp, scheduleFollowUp, updateFollowUp } from '../../services/followUpService';
import { contactFullName } from '../../domain/factories';
import { Field, Modal } from '../../components/ui';
import { FOLLOW_UP_TYPES, FOLLOW_UP_TYPE_LABELS } from '../../domain/propertyList';

/** ISO instant → the local wall-clock value a datetime-local input wants. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ScheduleFollowUpModal({ propertyId, operatorId, presetContactId, existing, onClose }: {
  propertyId: string; operatorId: string; presetContactId?: string;
  /** Edit this open task instead of scheduling a new one (owner, 2026-09-07). */
  existing?: FollowUpTask;
  onClose: () => void;
}) {
  const cfg = useConfig();
  const { data: roleData } = useQuery(async () => {
    const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === propertyId);
    const contacts = await Promise.all(roles.map((r) => repos.contacts.get(r.contactId)));
    return roles.map((role, i) => ({ role, contact: contacts[i]! })).filter((x) => x.contact);
  }, [propertyId], ['propertyContactRoles', 'contacts']);
  const [type, setType] = useState<FollowUpTask['type']>(existing?.type ?? 'CALL');
  const [dueAt, setDueAt] = useState(existing ? toLocalInput(existing.dueAt) : '');
  const [assignee, setAssignee] = useState(existing?.assignedOperatorId || operatorId);
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [contactId, setContactId] = useState(existing?.contactId ?? presetContactId ?? '');
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  // A follow-up whose contact is the owner/co-owner is a SELLER task: it belongs to the
  // property (that is where its timeline lives) but is tagged so the queue can filter and
  // label it as a seller follow-up, the way buyer and realtor tasks are. Any other contact
  // (an agent, an attorney) leaves it a plain property task.
  const selectedRole = (roleData ?? []).find((o) => o.contact.id === contactId)?.role.role;
  const entityType: 'SELLER' | 'PROPERTY' =
    selectedRole === 'SELLER' || selectedRole === 'CO_OWNER' ? 'SELLER' : 'PROPERTY';

  return (
    <Modal title={existing ? `Edit follow-up #${existing.sequenceNumber}` : 'Schedule follow-up'} onClose={onClose}>
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="grid2">
        <Field label="Type">
          <select value={type} onChange={(e) => setType(e.target.value as FollowUpTask['type'])}>
            {FOLLOW_UP_TYPES.map((t) => <option key={t} value={t}>{FOLLOW_UP_TYPE_LABELS[t]}</option>)}
          </select>
        </Field>
        <Field label="Due date/time (required)">
          <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
        </Field>
        <Field label="Assignee">
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            {cfg?.operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        <Field label="Contact">
          <select value={contactId} onChange={(e) => setContactId(e.target.value)}>
            <option value="">—</option>
            {(roleData ?? []).map((o) => <option key={o.role.id} value={o.contact.id}>{contactFullName(o.contact)} ({o.role.role})</option>)}
          </select>
        </Field>
      </div>
      <Field label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {cancelling ? (
        <div className="notice warn" style={{ marginTop: 10 }}>
          <Field label="Why is this follow-up being cancelled?">
            <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. seller sold elsewhere, duplicate task" />
          </Field>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn danger" onClick={async () => {
              try {
                await cancelFollowUp({ taskId: existing!.id, reason: cancelReason, operatorId });
                onClose();
              } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
            }}>Cancel this follow-up</button>
            <button className="btn" onClick={() => setCancelling(false)}>Keep it</button>
          </div>
        </div>
      ) : (
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn primary" onClick={async () => {
            try {
              if (!dueAt) { setError('A due date/time is required.'); return; }
              if (existing) {
                await updateFollowUp({
                  taskId: existing.id, type, reason: reason || 'Follow-up',
                  dueAt: new Date(dueAt).toISOString(), assignedOperatorId: assignee, contactId, operatorId,
                });
              } else {
                await scheduleFollowUp({
                  propertyId, contactId, entityType, type, reason: reason || 'Follow-up',
                  dueAt: new Date(dueAt).toISOString(), assignedOperatorId: assignee, operatorId,
                });
              }
              onClose();
            } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
          }}>{existing ? 'Save changes' : 'Schedule'}</button>
          <button className="btn" onClick={onClose}>{existing ? 'Close' : 'Cancel'}</button>
          {existing && (
            <button className="btn danger" style={{ marginLeft: 'auto' }} onClick={() => setCancelling(true)}>
              Cancel this follow-up…
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
