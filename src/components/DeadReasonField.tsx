/**
 * A dead-reason picker with a comment box for "Other" (D-140). Every close-out screen uses this one,
 * so "Other" means the same thing everywhere: the comment, or the note already written on the same
 * screen when the comment is left blank (`domain/deadReason.resolveDeadReason`).
 */
import { Field } from './ui';
import { isOtherReason } from '../domain/deadReason';
import {
  CALL_OUTCOME_OPTIONS, CONNECTION_OUTCOME_OPTIONS, NO_CONNECT_OUTCOME_OPTIONS,
} from '../features/conversations/callOutcomes';

export function DeadReasonField({
  label, reasons, value, onChange, comment, onCommentChange, fallbackNote = '', fallbackName = 'note', placeholder = '— choose a reason —',
}: {
  label: string;
  reasons: readonly string[];
  value: string;
  onChange: (choice: string) => void;
  comment: string;
  onCommentChange: (text: string) => void;
  /** What the operator already wrote on this screen, used when the comment is blank. */
  fallbackNote?: string;
  /** What that text is called on this screen: "outcome note", "call summary". */
  fallbackName?: string;
  /** The empty option's text; null for a select with no empty option. */
  placeholder?: string | null;
}) {
  const note = fallbackNote.trim();
  return (
    <>
      <Field label={label}>
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {placeholder !== null && <option value="">{placeholder}</option>}
          {reasons.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </Field>
      {isOtherReason(value) && (
        <Field label="Other — what happened?"
          hint={note ? `Leave blank to use your ${fallbackName}: “${note.length > 80 ? `${note.slice(0, 80)}…` : note}”` : `Required — or write it in the ${fallbackName}.`}>
          <textarea rows={2} value={comment} onChange={(e) => onCommentChange(e.target.value)}
            placeholder={note ? `Blank = use your ${fallbackName}` : 'Why is this lead dead?'} />
        </Field>
      )}
    </>
  );
}

/**
 * "Did you try to reach them?" on a dead-mark made outside the Calls workspace (D-149).
 *
 * Analytics counts a dial, and so a contact, only from a completed `CallSession`. A lead the
 * operator phoned and then closed out from a property screen therefore recorded nothing, and
 * the phone work vanished from the funnel.
 *
 * The operator answers this, rather than it being inferred from the dead reason. Of 67 dead
 * leads in the workspace, 58 were "Out of buy box" — screening decisions where nobody was
 * dialled — so inferring would put phantom dials in the denominator of the contact rate and
 * make it measure list screening instead of calling. Default is OFF for the same reason: the
 * common case is a lead nobody rang.
 *
 * Deliberately absent from the bulk dead-mark: closing fifty leads at once is screening, and
 * offering the tick there invites one click to assert fifty phone calls.
 */
export function DeadAttemptField({
  attempted, onAttemptedChange, outcome, onOutcomeChange,
}: {
  attempted: boolean;
  onAttemptedChange: (next: boolean) => void;
  /** A single `CallOutcome` value; the dead-mark path records one ending, not a set. */
  outcome: string;
  onOutcomeChange: (next: string) => void;
}) {
  return (
    <>
      {/* `width: auto` is not decoration: the form CSS stretches an input to the full row,
          which turns a bare checkbox into a full-width block and pushes its label onto the
          next line. Same idiom as the quality-conversation tick in CallOutcomeDialog. */}
      <label style={{ display: 'block', marginTop: 12 }}>
        <input type="checkbox" style={{ width: 'auto', marginRight: 8 }} checked={attempted}
          onChange={(e) => onAttemptedChange(e.target.checked)} />
        I tried to reach them before closing this out
      </label>
      {attempted && (
        <Field label="How did the call end?"
          hint="Recorded as a dial against this property, so your calling shows up in Analytics.">
          <select value={outcome} onChange={(e) => onOutcomeChange(e.target.value)}>
            <optgroup label="Did not connect">
              {NO_CONNECT_OUTCOME_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </optgroup>
            <optgroup label="Spoke to someone">
              {[...CONNECTION_OUTCOME_OPTIONS, ...CALL_OUTCOME_OPTIONS.filter(
                (o) => o.value === 'NOT_INTERESTED' || o.value === 'PASS' || o.value === 'AGENT_REACHED',
              )].map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </optgroup>
          </select>
        </Field>
      )}
    </>
  );
}
