/**
 * Delete a property, for good.
 *
 * The dialog's whole job is to make an irreversible act an informed one, so it counts the
 * records first and shows them before offering the button. "This will also delete 3 completed
 * calls and an offer" is a different decision from "this will delete an empty duplicate", and
 * the operator can only tell which one they are making if the screen says so.
 *
 * Archive is offered alongside — not as a footnote, but as a button — because for most reasons
 * an operator reaches for Delete, Archive is the better answer and keeps the record.
 */

import { useState } from 'react';
import { Modal } from '../../../components/ui';
import { useQuery } from '../../../app/hooks';
import {
  deleteProperty, describePropertyDeletion, type DeletionPlan,
} from '../../../services/propertyDeletionService';

const CONFIRM_WORD = 'DELETE';

export function DeletePropertyDialog({ propertyId, onClose, onDeleted, onArchive }: {
  propertyId: string;
  onClose: () => void;
  onDeleted: () => void;
  /** Offered as the reversible alternative. Omitted where the caller has no archive path. */
  onArchive?: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { data: plan, loading } = useQuery<DeletionPlan>(
    () => describePropertyDeletion(propertyId), [propertyId], [],
  );

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      await deleteProperty(propertyId);
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal title="Delete this property" onClose={onClose}>
      {loading && !plan && <p className="muted small">Counting what this would remove…</p>}
      {error && <div className="notice error" role="alert">{error}</div>}
      {plan && (
        <>
          <div className="notice warn">
            <strong>{plan.address}</strong> and everything recorded against it will be removed
            from this workspace. This cannot be undone, and it is not the same as archiving.
          </div>

          {plan.carriesWork && (
            <div className="notice error" role="note">
              This property carries work you actually did. Deleting it removes that work from
              your funnel and your totals as though it never happened — if the goal is to get it
              out of the way, archive it instead.
            </div>
          )}

          {plan.lines.length > 0 ? (
            <>
              <h3 className="delete-subhead">What goes with it</h3>
              <ul className="delete-inventory">
                {plan.lines.map((line) => (
                  <li key={line.key} className={line.history ? 'is-history' : ''}>
                    <b>{line.count.toLocaleString('en-US')}</b>
                    {' '}{line.label}{line.count === 1 ? '' : 's'}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="small">
              Nothing else is recorded against it — no calls, no offers, no analysis. This is the
              clean case: an empty record, most likely a duplicate.
            </p>
          )}

          {plan.contactsRemoved.length > 0 && (
            <p className="small muted">
              Contacts removed with it: {plan.contactsRemoved.join(', ')} — they are linked to no
              other property.
            </p>
          )}
          {plan.contactsKept.length > 0 && (
            <p className="small muted">
              Kept: {plan.contactsKept.join(', ')} — also linked to other properties.
            </p>
          )}
          {plan.relationshipHistoryKept > 0 && (
            <p className="small muted">
              {plan.relationshipHistoryKept} buyer/agent record{plan.relationshipHistoryKept === 1 ? '' : 's'}
              {' '}mentioning this address stay on those relationships — that history is theirs,
              not the property&rsquo;s.
            </p>
          )}

          <div style={{ margin: '12px 0' }}>
            <label htmlFor="delete-confirm">
              Type <strong>{CONFIRM_WORD}</strong> to confirm
            </label>
            <input id="delete-confirm" value={typed} autoComplete="off"
              onChange={(e) => setTyped(e.target.value)} />
          </div>

          <div className="row">
            <button className="btn danger" disabled={typed !== CONFIRM_WORD || busy}
              onClick={() => void run()}>
              {busy ? 'Deleting…' : 'Delete permanently'}
            </button>
            {onArchive && (
              <button className="btn" disabled={busy} onClick={onArchive}>Archive instead</button>
            )}
            <button className="btn" disabled={busy} onClick={onClose}>Cancel</button>
          </div>
        </>
      )}
    </Modal>
  );
}
