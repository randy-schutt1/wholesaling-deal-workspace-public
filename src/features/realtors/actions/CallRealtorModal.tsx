/**
 * Logging a call with an agent.
 *
 * The property call flow's shape, minus the parts that only make sense with an address. What
 * is kept is the part that matters: a conversation cannot be closed without either a dated
 * next action or an explicit reason there is nothing to follow up. That gate is why a
 * relationship does not quietly go cold six weeks after a promising call.
 *
 * "Regarding" is optional and defaults to none — most agent calls are relationship calls, and
 * forcing a property onto them would either block the call or attach it to the wrong address.
 */

import { useRef, useState } from 'react';
import type { CallOutcome, Operator, RealtorCallSession } from '../../../domain/types';
import type { RelatedPropertySummary } from '../../../domain/realtor';
import { Field, Modal } from '../../../components/ui';
import {
  completeRealtorCall, saveRealtorCallProgress, startRealtorCall,
  validateRealtorCallCompletion,
} from '../../../services/realtorService';
import { todayIso } from '../../../utils/util';
import { PhoneLink } from '../../../components/PhoneLink';

/**
 * Outcomes that can actually happen on an agent call. The seller-specific ones from the
 * property flow are left out — offering an agent a price is `VERBAL_OFFER_MADE`, but
 * "SELLER_REACHED" is not something that happens when you dial a brokerage.
 */
const AGENT_OUTCOMES: { value: CallOutcome; label: string }[] = [
  { value: 'AGENT_REACHED', label: 'Agent reached' },
  { value: 'NO_ANSWER', label: 'No answer' },
  { value: 'VOICEMAIL_LEFT', label: 'Voicemail left' },
  { value: 'CALLBACK_REQUESTED', label: 'Callback requested' },
  { value: 'INTERESTED_NEEDS_ANALYSIS', label: 'Opportunity to analyse' },
  { value: 'VERBAL_OFFER_MADE', label: 'Verbal offer made' },
  { value: 'COUNTER_RECEIVED', label: 'Counter received' },
  { value: 'WRITTEN_OFFER_REQUESTED', label: 'Written offer requested' },
  { value: 'PROPERTY_UNAVAILABLE', label: 'Property unavailable' },
  { value: 'NOT_INTERESTED', label: 'Not interested' },
  { value: 'FOLLOW_UP_REQUIRED', label: 'Follow-up required' },
  { value: 'WRONG_NUMBER', label: 'Wrong number' },
  { value: 'DO_NOT_CONTACT', label: 'Asked not to be contacted' },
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

export function CallRealtorModal({
  realtorId, realtorName, phone, related, operators, operatorId, initialPropertyId, onClose, onDone,
}: {
  realtorId: string;
  realtorName: string;
  phone: string;
  related: RelatedPropertySummary[];
  operators: Operator[];
  operatorId: string;
  initialPropertyId?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [propertyId, setPropertyId] = useState(initialPropertyId ?? '');
  const [outcomes, setOutcomes] = useState<CallOutcome[]>([]);
  const [quality,setQuality]=useState(false);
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
   * Opening a dialog is not a conversation. Creating the record on open left an orphaned
   * IN_PROGRESS session behind every time the operator opened this by mistake and cancelled —
   * and, because effects run twice under StrictMode, a second orphan on every single open.
   * Call sessions cannot be deleted (they are history), so those orphans were permanent.
   *
   * This matches the property call flow, which also creates its session on an explicit
   * action. Notes typed before that first action are still protected: "Save as incomplete"
   * is itself an action, so it creates the session and stores them.
   */
  const sessionRef = useRef<RealtorCallSession | null>(null);
  const ensureSession = async (): Promise<RealtorCallSession> => {
    if (sessionRef.current) return sessionRef.current;
    const started = await startRealtorCall({ realtorId, propertyId, operatorId });
    sessionRef.current = started;
    return started;
  };

  const toggleOutcome = (value: CallOutcome) => setOutcomes((prev) => (
    prev.includes(value) ? prev.filter((o) => o !== value) : [...prev, value]
  ));

  const nextAction = wantsNext
    ? {
      type: nextType, dueAt: nextDueAt ? new Date(nextDueAt).toISOString() : '',
      assignedOperatorId: nextOwner, reason: nextReason,
    }
    : undefined;
  const gate = validateRealtorCallCompletion({ outcomes, nextAction, terminalReason });

  const complete = async () => {
    setBusy(true);
    setError('');
    try {
      const session = await ensureSession();
      await completeRealtorCall({
        session: { ...session, propertyId },
        outcomes, notes, summary, operatorId, nextAction, qualityConversation:quality,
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
      await saveRealtorCallProgress({ ...session, propertyId, notes, summary }, operatorId, true);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Call ${realtorName}`} onClose={onClose} wide>
      {error && <div className="notice error small" role="alert">{error}</div>}

      <p className="small muted" style={{ marginTop: 0 }}>
        {phone
          ? <>Dialling <PhoneLink number={phone} displayName={realtorName}>{phone}</PhoneLink> is up to you — this app does not place calls. What it does is make sure the conversation is recorded and has a next step.</>
          : <>No phone number on file for this agent. Record the conversation here anyway; add the number in Edit Realtor.</>}
      </p>

      {propertyId && <label><input type="checkbox" style={{width:'auto',marginRight:8}} checked={quality} onChange={e=>setQuality(e.target.checked)}/>I reached the agent and collected property information (+15 points)</label>}
      <div className="grid2">
        <Field label="Regarding (optional)" hint="Leave as a general call when there is no single property.">
          <select value={propertyId} onChange={(e) => {setPropertyId(e.target.value);setQuality(false);}}>
            <option value="">General relationship call</option>
            {related.map((r) => (
              <option key={r.propertyId} value={r.propertyId}>{r.address} — {r.locality}</option>
            ))}
          </select>
        </Field>
        <Field label="One-line summary" hint="What the feed will show for this call.">
          <input value={summary} placeholder="e.g. Agent has another fixer coming next week"
            onChange={(e) => setSummary(e.target.value)} />
        </Field>
      </div>

      <Field label="Call notes">
        <textarea rows={5} value={notes} placeholder="What was said, what they promised, what to check before the next call…"
          onChange={(e) => setNotes(e.target.value)} />
      </Field>

      <fieldset style={{ border: 0, padding: 0, margin: '10px 0 0' }}>
        <legend className="pp-field-label" style={{ padding: 0 }}>Outcomes</legend>
        <div className="rl-chips">
          {AGENT_OUTCOMES.map((o) => (
            <label key={o.value} className={`rl-chip${outcomes.includes(o.value) ? ' on' : ''}`}>
              <input type="checkbox" checked={outcomes.includes(o.value)}
                onChange={() => toggleOutcome(o.value)} />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>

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
            <input value={nextReason} placeholder="e.g. Ask about the 33461 fixer listing"
              onChange={(e) => setNextReason(e.target.value)} />
          </Field>
        </div>
      ) : (
        <Field label="Why there is nothing to follow up"
          hint="Required when no next action is scheduled — this is what keeps a relationship from quietly going cold.">
          <input value={terminalReason} placeholder="e.g. Agent has left the business"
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
