/**
 * Logging a call with a buyer.
 *
 * The realtor call flow's shape with the buyer's vocabulary. What is kept is the part that
 * matters: a conversation cannot be closed without either a dated next action or an explicit
 * reason there is nothing to follow up. That gate is why a buyer relationship does not
 * quietly go cold six weeks after a promising call.
 *
 * "Regarding" is optional and defaults to none — plenty of buyer calls are buy-box
 * conversations with no address, and forcing a property onto them would either block the call
 * or attach it to the wrong house.
 */

import { useRef, useState } from 'react';
import type { BuyerCallOutcome, BuyerCallSession, Operator } from '../../../domain/types';
import type { BuyerPropertySummary } from '../../../domain/buyer';
import { Field, Modal } from '../../../components/ui';
import {
  completeBuyerCall, saveBuyerCallProgress, startBuyerCall, validateBuyerCallCompletion,
} from '../../../services/buyerService';
import { todayIso } from '../../../utils/util';
import { PhoneLink } from '../../../components/PhoneLink';

/**
 * Outcomes that can actually happen on a buyer call. The seller-side ones from the property
 * flow are left out — a buyer is not a motivated seller and "SELLER_REACHED" is not something
 * that happens when you dial an acquisitions desk.
 */
const BUYER_OUTCOMES: { value: BuyerCallOutcome; label: string }[] = [
  { value: 'INTERESTED', label: 'Interested' },
  { value: 'PASSED', label: 'Passed' },
  { value: 'OFFER_MADE', label: 'Offer made' },
  { value: 'WALKTHROUGH_REQUESTED', label: 'Walkthrough requested' },
  { value: 'COMMITTED', label: 'Committed' },
  { value: 'BUY_BOX_UPDATED', label: 'Buy box updated' },
  { value: 'FOLLOW_UP', label: 'Follow-up required' },
  { value: 'NO_ANSWER', label: 'No answer' },
  { value: 'VOICEMAIL_LEFT', label: 'Voicemail left' },
  { value: 'WRONG_CONTACT', label: 'Wrong contact' },
  { value: 'INACTIVE_BUYER', label: 'Inactive buyer' },
  { value: 'OTHER', label: 'Other' },
];

/** Tomorrow at 9am — a sane default that is never in the past. */
function defaultDueAt(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function CallBuyerModal({
  buyerId, buyerName, phone, contactId, matched, operators, operatorId, initialPropertyId,
  onClose, onDone,
}: {
  buyerId: string;
  buyerName: string;
  phone: string;
  contactId: string;
  matched: BuyerPropertySummary[];
  operators: Operator[];
  operatorId: string;
  initialPropertyId?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [propertyId, setPropertyId] = useState(initialPropertyId ?? '');
  const [outcomes, setOutcomes] = useState<BuyerCallOutcome[]>([]);
  const [notes, setNotes] = useState('');
  const [summary, setSummary] = useState('');
  const [wantsNext, setWantsNext] = useState(true);
  const [nextType, setNextType] = useState<'CALL' | 'TEXT' | 'EMAIL' | 'RESEARCH' | 'OTHER'>('CALL');
  const [nextDueAt, setNextDueAt] = useState(defaultDueAt);
  const [nextOwner, setNextOwner] = useState(operatorId);
  const [nextReason, setNextReason] = useState('');
  const [terminalReason, setTerminalReason] = useState('');

  /**
   * The session is created on the first real action, not when the dialog opens.
   *
   * Opening a dialog is not a conversation. Creating the record on open leaves an orphaned
   * IN_PROGRESS session behind every time the operator opens this by mistake and cancels —
   * and, because effects run twice under StrictMode, a second orphan on every single open.
   * Call sessions cannot be deleted (they are history), so those orphans would be permanent.
   */
  const sessionRef = useRef<BuyerCallSession | null>(null);
  const ensureSession = async (): Promise<BuyerCallSession> => {
    if (sessionRef.current) return sessionRef.current;
    const started = await startBuyerCall({
      buyerId, propertyId: initialPropertyId, contactId, operatorId,
    });
    sessionRef.current = started;
    return started;
  };

  const toggleOutcome = (value: BuyerCallOutcome) => setOutcomes((prev) => (
    prev.includes(value) ? prev.filter((o) => o !== value) : [...prev, value]
  ));

  const nextAction = wantsNext
    ? {
      type: nextType, dueAt: nextDueAt ? new Date(nextDueAt).toISOString() : '',
      assignedOperatorId: nextOwner, reason: nextReason,
    }
    : undefined;
  const gate = validateBuyerCallCompletion({ outcomes, nextAction, terminalReason });

  const complete = async () => {
    setBusy(true);
    setError('');
    try {
      const session = await ensureSession();
      await completeBuyerCall({
        session: { ...session, propertyId },
        outcomes, notes, summary, operatorId, nextAction,
        terminalReason: wantsNext ? '' : terminalReason,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveIncomplete = async () => {
    setBusy(true);
    setError('');
    try {
      const session = await ensureSession();
      await saveBuyerCallProgress({ ...session, propertyId, notes, summary }, operatorId, true);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Call ${buyerName}`} onClose={onClose} wide>
      {error && <div className="notice error small" role="alert">{error}</div>}

      <p className="small muted" style={{ marginTop: 0 }}>
        {phone
          ? <>Dialling <PhoneLink number={phone} displayName={buyerName}>{phone}</PhoneLink> is up to you — this app does not place calls. What it does is make sure the conversation is recorded and has a next step.</>
          : <>No phone number on file for this buyer. Record the conversation here anyway; add the number in Edit Buyer.</>}
      </p>

      <div className="grid2">
        <Field label="Regarding (optional)" hint="Leave as a general call when it is a buy-box conversation.">
          <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
            <option value="">General buy-box call</option>
            {matched.map((m) => (
              <option key={m.propertyId} value={m.propertyId}>{m.address} — {m.locality}</option>
            ))}
          </select>
        </Field>
        <Field label="One-line summary" hint="What the feed will show for this call.">
          <input value={summary} placeholder="e.g. Raising Palm Beach budget to $350k next month"
            onChange={(e) => setSummary(e.target.value)} />
        </Field>
      </div>

      <Field label="Call notes">
        <textarea rows={5} value={notes}
          placeholder="What they said, what they will take, what to send them next…"
          onChange={(e) => setNotes(e.target.value)} />
      </Field>

      <fieldset style={{ border: 0, padding: 0, margin: '10px 0 0' }}>
        <legend className="pp-field-label" style={{ padding: 0 }}>Outcomes</legend>
        <div className="rl-chips">
          {BUYER_OUTCOMES.map((o) => (
            <label key={o.value} className={`rl-chip${outcomes.includes(o.value) ? ' on' : ''}`}>
              <input type="checkbox" checked={outcomes.includes(o.value)}
                onChange={() => toggleOutcome(o.value)} />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>

      {outcomes.includes('BUY_BOX_UPDATED') && (
        <p className="notice info small" style={{ marginTop: 10 }}>
          Recording this outcome does not change the buy box. Edit it yourself in Edit Buyer —
          the platform never rewrites what a buyer buys off the back of one conversation.
        </p>
      )}

      <div className="row" style={{ marginTop: 14, gap: 14 }}>
        <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
          <input type="checkbox" style={{ width: 'auto', minHeight: 0, margin: 0 }}
            checked={wantsNext} onChange={(e) => setWantsNext(e.target.checked)} />
          Schedule a next action
        </label>
      </div>

      {wantsNext ? (
        <div className="grid4" style={{ marginTop: 8 }}>
          <Field label="Type">
            <select value={nextType} onChange={(e) => setNextType(e.target.value as typeof nextType)}>
              <option value="CALL">Call</option>
              <option value="TEXT">Text</option>
              <option value="EMAIL">Email</option>
              <option value="RESEARCH">Research</option>
              <option value="OTHER">Other</option>
            </select>
          </Field>
          <Field label="Due">
            <input type="datetime-local" value={nextDueAt} min={`${todayIso()}T00:00`}
              onChange={(e) => setNextDueAt(e.target.value)} />
          </Field>
          <Field label="Owner">
            <select value={nextOwner} onChange={(e) => setNextOwner(e.target.value)}>
              {operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
          <Field label="Reason">
            <input value={nextReason} placeholder="e.g. Send foundation photos"
              onChange={(e) => setNextReason(e.target.value)} />
          </Field>
        </div>
      ) : (
        <Field label="Why there is nothing to follow up"
          hint="Required when no next action is scheduled — this is what keeps a buyer from quietly going cold.">
          <input value={terminalReason} placeholder="e.g. Buyer has stopped acquiring this year"
            onChange={(e) => setTerminalReason(e.target.value)} />
        </Field>
      )}

      {!gate.ok && (
        <ul className="small muted" style={{ margin: '10px 0 0', paddingLeft: 18 }}>
          {gate.problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}

      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn primary" disabled={!gate.ok || busy} onClick={() => void complete()}>
          Complete call
        </button>
        <button className="btn" disabled={busy} onClick={() => void saveIncomplete()}>
          Save as incomplete
        </button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
