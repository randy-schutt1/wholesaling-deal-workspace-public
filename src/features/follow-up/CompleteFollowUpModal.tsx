import { useState } from 'react';
import type { FollowUpTask } from '../../domain/types';
import { useConfig } from '../../app/hooks';
import { completeFollowUp } from '../../services/followUpService';
import { Field, Modal } from '../../components/ui';
import { DeadReasonField } from '../../components/DeadReasonField';
import { OTHER_NEEDS_COMMENT, resolveDeadReason } from '../../domain/deadReason';
import { FOLLOW_UP_TYPES, FOLLOW_UP_TYPE_LABELS } from '../../domain/propertyList';

export default function CompleteFollowUpModal({ task, onClose }: { task: FollowUpTask; onClose: () => void }) {
  const cfg = useConfig();
  const operatorId = cfg?.currentOperatorId ?? 'op-owner';
  const [outcomeNote, setOutcomeNote] = useState('');
  const [mode, setMode] = useState<'NEXT' | 'TERMINAL'>('NEXT');
  const [next, setNext] = useState({ type: 'CALL' as FollowUpTask['type'], dueAt: '', assignedOperatorId: task.assignedOperatorId, reason: '' });
  const [terminalReason, setTerminalReason] = useState('');
  const [otherComment, setOtherComment] = useState('');
  const [error, setError] = useState('');
  // A task on a lead closes the lead out — it is marked dead with this reason (D-140). A realtor or
  // buyer task closes only itself.
  const entity = task.entityType ?? 'PROPERTY';
  const closesLead = !!task.propertyId && (entity === 'PROPERTY' || entity === 'SELLER');

  const submit = async () => {
    try {
      let reason: string | undefined;
      if (mode === 'TERMINAL') {
        reason = resolveDeadReason(terminalReason, otherComment, outcomeNote);
        if (terminalReason && !reason) { setError(OTHER_NEEDS_COMMENT); return; }
      }
      await completeFollowUp({
        taskId: task.id, outcomeNote, operatorId,
        nextAction: mode === 'NEXT' ? { ...next, dueAt: next.dueAt ? new Date(next.dueAt).toISOString() : '' } : undefined,
        terminalReason: reason,
      });
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <Modal title={`Complete follow-up #${task.sequenceNumber}`} onClose={onClose}>
      {error && <div className="notice error" role="alert">{error}</div>}
      <Field label="Outcome note"><textarea value={outcomeNote} onChange={(e) => setOutcomeNote(e.target.value)} /></Field>
      <p className="small muted">Completion requires either another dated next action or a terminal reason — leads must not disappear.</p>
      <div className="row">
        <label style={{ fontWeight: 400 }}><input type="radio" name="fmode" style={{ width: 'auto', marginRight: 4 }} checked={mode === 'NEXT'} onChange={() => setMode('NEXT')} /> Schedule next action</label>
        <label style={{ fontWeight: 400 }}><input type="radio" name="fmode" style={{ width: 'auto', marginRight: 4 }} checked={mode === 'TERMINAL'} onChange={() => setMode('TERMINAL')} /> {closesLead ? 'Close this lead out (mark dead)' : 'Terminal (close out)'}</label>
      </div>
      {mode === 'NEXT' ? (
        <div className="grid2" style={{ marginTop: 8 }}>
          <Field label="Type">
            <select value={next.type} onChange={(e) => setNext({ ...next, type: e.target.value as FollowUpTask['type'] })}>
              {FOLLOW_UP_TYPES.map((t) => <option key={t} value={t}>{FOLLOW_UP_TYPE_LABELS[t]}</option>)}
            </select>
          </Field>
          <Field label="Due date/time"><input type="datetime-local" value={next.dueAt} onChange={(e) => setNext({ ...next, dueAt: e.target.value })} /></Field>
          <Field label="Assignee">
            <select value={next.assignedOperatorId} onChange={(e) => setNext({ ...next, assignedOperatorId: e.target.value })}>
              {cfg?.operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
          <Field label="Reason"><input value={next.reason} onChange={(e) => setNext({ ...next, reason: e.target.value })} /></Field>
        </div>
      ) : (
        <>
          <DeadReasonField label={closesLead ? 'Dead reason' : 'Terminal reason'} reasons={cfg?.deadReasons ?? []}
            value={terminalReason} onChange={setTerminalReason} placeholder="— choose —"
            comment={otherComment} onCommentChange={setOtherComment}
            fallbackNote={outcomeNote} fallbackName="outcome note" />
          {closesLead && <p className="small muted">The lead moves to Dead with this reason, recorded on its timeline. It can be moved back to any stage from its page.</p>}
        </>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={() => void submit()}>Complete follow-up</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
