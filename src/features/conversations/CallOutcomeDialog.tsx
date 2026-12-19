// End Call — the moment a live conversation becomes a permanent record.
//
// One dialog, five obligations, in the order the operator thinks about them:
//   1. what happened (outcome)          4. optionally, a summary line for the property notes
//   2. what happens next (or why not)   5. which discovered facts should update the record
//   3. a short summary in their words
//
// Script answers and Call Notes are already saved on the session by the time this opens — the
// dialog closes the session, it does not carry the data.

import { DeadReasonField } from '../../components/DeadReasonField';
import { OTHER_NEEDS_COMMENT, resolveDeadReason } from '../../domain/deadReason';
import { useEffect, useMemo, useState } from 'react';
import type { BindingApplication } from '../../services/callService';
import type { CallOutcome, CallSession, FollowUpTask, Operator } from '../../domain/types';
import { applyConfirmedBindings, completeCall, validateCompletion } from '../../services/callService';
import { Field, Modal } from '../../components/ui';
import { FOLLOW_UP_TYPES, FOLLOW_UP_TYPE_LABELS } from '../../domain/propertyList';
import {
  CALL_OUTCOME_OPTIONS, CONNECTION_OUTCOME_OPTIONS, NO_CONNECT_OUTCOME_OPTIONS,
  RETRY_DEFAULT, TERMINAL_LEANING_OUTCOMES, buildCallSummaryEntry, isNoConnect,
  tomorrowMorningLocal,
} from './callOutcomes';
import { canHoldQualityConversation, decisionMakerNoun } from '../../domain/callOutcomes';
import { formatAway } from './useReturnFromDialer';
import { PathsDiscussed, RequiredScriptGaps } from './ScriptCoverage';
import { usePinnedScriptSections } from './usePinnedScriptSections';
import { pathsSummaryLine } from '../../domain/conversationPaths';
import type { AnswerValue } from '../../domain/branches';

export interface EndCallResult {
  session: CallSession;
  /** Present only when the operator asked for a summary to be appended to property notes. */
  notesEntry: string | null;
}

export default function CallOutcomeDialog({
  session, contactName, operators, operatorId, deadReasons, bindings, awayMs, onClose, onCompleted,
}: {
  session: CallSession;
  contactName: string;
  operators: Operator[];
  operatorId: string;
  deadReasons: string[];
  /** Confirmable field updates discovered from mapped script answers. */
  bindings: BindingApplication[];
  /**
   * How long the window was away after the dialer handoff, when this dialog opened itself on
   * the operator's return. Null when they opened it by hand.
   */
  awayMs?: number | null;
  onClose: () => void;
  onCompleted: (result: EndCallResult) => void;
}) {
  const [outcomes, setOutcomes] = useState<CallOutcome[]>(session.outcomes);
  const [quality, setQuality] = useState(session.qualityConversation === true);
  const [summary, setSummary] = useState(session.summary);
  const [contactResponse, setContactResponse] = useState(session.contactResponse);
  const [mode, setMode] = useState<'NEXT' | 'TERMINAL'>('NEXT');
  const [next, setNext] = useState({
    type: 'CALL' as FollowUpTask['type'],
    dueAt: '',
    assignedOperatorId: operatorId,
    reason: '',
  });
  const [terminalReason, setTerminalReason] = useState('');
  const [otherComment, setOtherComment] = useState('');
  // "Other" records the comment, or the summary already typed above it (D-140).
  const resolvedTerminal = resolveDeadReason(terminalReason, otherComment, summary);
  const [appendToNotes, setAppendToNotes] = useState(false);
  const [confirmedBindings, setConfirmedBindings] = useState<Set<string>>(
    () => new Set(bindings.map((b) => b.binding)),
  );
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Which paths the call covered, for the line appended to the property notes (D-152).
  const pinnedSections = usePinnedScriptSections(session.scriptVersionId);
  const pathsLine = pinnedSections
    ? pathsSummaryLine(pinnedSections, session.answers as Record<string, AnswerValue>) : '';

  const leansTerminal = outcomes.some((o) => TERMINAL_LEANING_OUTCOMES.includes(o));
  const noConnect = isNoConnect(outcomes);

  // A dial that did not connect still owes a dated next step, and composing one by hand after
  // every unanswered ring is the friction that stops a call list at twenty. The retry fills
  // itself in — and only ever fills a field the operator has left alone, so an edited date or
  // a reason they typed is never overwritten by a later outcome click.
  const [retryTouched, setRetryTouched] = useState(false);
  useEffect(() => {
    if (!noConnect || retryTouched || mode !== 'NEXT') return;
    const first = outcomes.find((o) => RETRY_DEFAULT[o]);
    const preset = first ? RETRY_DEFAULT[first] : undefined;
    if (!preset) return;
    setNext((prev) => ({
      ...prev,
      type: prev.type === 'CALL' || prev.type === 'RESEARCH' ? preset.type : prev.type,
      dueAt: prev.dueAt || tomorrowMorningLocal(),
      reason: prev.reason || preset.reason,
    }));
  }, [noConnect, outcomes, retryTouched, mode]);

  const nextActionLine = useMemo(() => {
    if (mode === 'TERMINAL') return resolvedTerminal ? `closed out — ${resolvedTerminal}` : '';
    if (!next.dueAt) return '';
    return `${next.type.toLowerCase()} on ${new Date(next.dueAt).toLocaleString()}`
      + (next.reason ? ` — ${next.reason}` : '');
  }, [mode, next, resolvedTerminal]);

  const toggleOutcome = (value: CallOutcome) => {
    setOutcomes((prev) => prev.includes(value) ? prev.filter((o) => o !== value) : [...prev, value]);
  };

  const submit = async () => {
    const nextAction = mode === 'NEXT'
      ? { ...next, dueAt: next.dueAt ? new Date(next.dueAt).toISOString() : '' }
      : undefined;
    if (mode === 'TERMINAL' && terminalReason && !resolvedTerminal) { setProblems([OTHER_NEEDS_COMMENT]); return; }
    const gate = validateCompletion({
      outcomes,
      nextAction,
      terminalReason: mode === 'TERMINAL' ? resolvedTerminal : undefined,
    });
    if (!gate.ok) { setProblems(gate.problems); return; }
    setProblems([]);
    setSaving(true);
    try {
      const confirmed = bindings.filter((b) => confirmedBindings.has(b.binding));
      if (confirmed.length > 0) await applyConfirmedBindings(session, confirmed, operatorId);
      const completed = await completeCall({
        session: { ...session, outcomes, summary, contactResponse },
        outcomes,
        qualityConversation: quality,
        contactResponse,
        summary,
        operatorId,
        nextAction,
        terminalReason: mode === 'TERMINAL' ? resolvedTerminal : undefined,
      });
      onCompleted({
        session: completed,
        notesEntry: appendToNotes
          ? buildCallSummaryEntry({
            endedAt: completed.endedAt || new Date().toISOString(),
            contactName,
            contactRole: completed.contactRole,
            outcomes,
            summary,
            callNotes: completed.rawNotes,
            nextActionLine,
            pathsLine,
          })
          : null,
      });
    } catch (e) {
      setProblems([e instanceof Error ? e.message : String(e)]);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`End call — ${contactName || 'contact'}`} onClose={onClose} wide>
      {problems.length > 0 && (
        <div className="notice error" role="alert">
          {problems.map((p, i) => <p key={i} style={{ margin: 0 }}>{p}</p>)}
        </div>
      )}

      {/* Frequencies decide the order. Most dials end without a conversation, so the endings
          lead and the conversation outcomes follow — the reverse of how this read before
          (D-109), when "No answer" lived behind a collapsed disclosure. */}
      {typeof awayMs === 'number' && (
        <p className="small muted" style={{ marginTop: 0 }}>
          Opened when you came back — you were away {formatAway(awayMs)}. The app cannot see
          your phone, so if the call is still going, close this and carry on.
        </p>
      )}
      <h3>How did the call end? (at least one)</h3>
      <div className="outcome-grid outcome-grid-compact">
        {NO_CONNECT_OUTCOME_OPTIONS.map((o) => (
          <label key={o.value} className={`outcome-option${outcomes.includes(o.value) ? ' selected' : ''}`}>
            <input type="checkbox" checked={outcomes.includes(o.value)}
              onChange={() => toggleOutcome(o.value)} />
            <span>
              <strong>{o.label}</strong>
              <span className="small muted">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>

      <h3 style={{ marginTop: 12 }}>Or, if you spoke with them</h3>
      <div className="outcome-grid">
        {CALL_OUTCOME_OPTIONS.map((o) => (
          <label key={o.value} className={`outcome-option${outcomes.includes(o.value) ? ' selected' : ''}`}>
            <input type="checkbox" checked={outcomes.includes(o.value)}
              onChange={() => toggleOutcome(o.value)} />
            <span>
              <strong>{o.label}</strong>
              <span className="small muted">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
      <details className="outcome-more">
        <summary className="small">More outcomes (seller reached, counter, DNC…)</summary>
        <div className="outcome-grid">
          {CONNECTION_OUTCOME_OPTIONS.map((o) => (
            <label key={o.value} className={`outcome-option${outcomes.includes(o.value) ? ' selected' : ''}`}>
              <input type="checkbox" checked={outcomes.includes(o.value)}
                onChange={() => toggleOutcome(o.value)} />
              <span>
                <strong>{o.label}</strong>
                <span className="small muted">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </details>

      <div className="grid2" style={{ marginTop: 10 }}>
        <Field label="Their response, in their words">
          <textarea rows={2} value={contactResponse} onChange={(e) => setContactResponse(e.target.value)} />
        </Field>
        <Field label="Call summary">
          <textarea rows={2} value={summary} onChange={(e) => setSummary(e.target.value)}
            placeholder="One or two lines you would want to read before the next call." />
        </Field>
      </div>

      <PathsDiscussed session={session} />
      <RequiredScriptGaps session={session} />

      {/* Offered for anyone who could actually answer for the property — the owner included,
          which this gate used to exclude (D-118). The noun follows the role, because "I reached
          the agent" on a seller call is what made the confirmation look like it was not meant
          for that conversation. */}
      {canHoldQualityConversation(session.contactRole) && <label style={{ display: 'block', marginTop: 12 }}>
        <input type="checkbox" style={{ width: 'auto', marginRight: 8 }} checked={quality} onChange={(e) => setQuality(e.target.checked)} />
        I reached the {decisionMakerNoun(session.contactRole)} and collected property information (+15 points)
      </label>}
      <h3 style={{ marginTop: 12 }}>Next action (required — or a terminal reason)</h3>
      {noConnect && mode === 'NEXT' && !retryTouched && next.dueAt && (
        <p className="small muted">
          Filled in for you because nobody was reached. Change anything here, or switch to
          closing the lead out.
        </p>
      )}
      {leansTerminal && mode === 'NEXT' && (
        <p className="small muted">
          The outcome you chose usually closes a lead out. Switch to “Close this lead out” if
          there is genuinely nothing left to do.
        </p>
      )}
      <div className="row">
        <label style={{ fontWeight: 400 }}>
          <input type="radio" name="endmode" style={{ width: 'auto', marginRight: 4 }}
            checked={mode === 'NEXT'} onChange={() => setMode('NEXT')} /> Schedule next action
        </label>
        <label style={{ fontWeight: 400 }}>
          <input type="radio" name="endmode" style={{ width: 'auto', marginRight: 4 }}
            checked={mode === 'TERMINAL'} onChange={() => setMode('TERMINAL')} /> Close this lead out
        </label>
      </div>
      {mode === 'NEXT' ? (
        <div className="grid4" style={{ marginTop: 8 }}>
          <Field label="Type">
            <select value={next.type} onChange={(e) => { setRetryTouched(true); setNext({ ...next, type: e.target.value as FollowUpTask['type'] }); }}>
              {FOLLOW_UP_TYPES.map((t) => (
                <option key={t} value={t}>{FOLLOW_UP_TYPE_LABELS[t]}</option>
              ))}
            </select>
          </Field>
          <Field label="Due date/time">
            <input type="datetime-local" value={next.dueAt}
              onChange={(e) => { setRetryTouched(true); setNext({ ...next, dueAt: e.target.value }); }} />
          </Field>
          <Field label="Assignee">
            <select value={next.assignedOperatorId}
              onChange={(e) => setNext({ ...next, assignedOperatorId: e.target.value })}>
              {operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
          <Field label="Reason">
            <input value={next.reason}
              onChange={(e) => { setRetryTouched(true); setNext({ ...next, reason: e.target.value }); }} />
          </Field>
        </div>
      ) : (
        <DeadReasonField label="Reason for closing out (required)" reasons={deadReasons}
          value={terminalReason} onChange={setTerminalReason}
          comment={otherComment} onCommentChange={setOtherComment}
          fallbackNote={summary} fallbackName="call summary" />
      )}

      {bindings.length > 0 && (
        <>
          <h3 style={{ marginTop: 12 }}>Facts discovered on this call</h3>
          <p className="small muted">
            These answers map to record fields. Confirmed ones are saved as <strong>REPORTED</strong>{' '}
            with {contactName || 'the contact'} as the source; the rest stay on the call session only.
          </p>
          <div className="stack">
            {bindings.map((b) => (
              <label key={b.binding} style={{ fontWeight: 400 }}>
                <input type="checkbox" style={{ width: 'auto', marginRight: 6 }}
                  checked={confirmedBindings.has(b.binding)}
                  onChange={(e) => setConfirmedBindings((s) => {
                    const n = new Set(s);
                    if (e.target.checked) n.add(b.binding); else n.delete(b.binding);
                    return n;
                  })} />
                {b.label}
              </label>
            ))}
          </div>
        </>
      )}

      <label className="append-notes" style={{ fontWeight: 400, marginTop: 12, display: 'block' }}>
        <input type="checkbox" style={{ width: 'auto', marginRight: 6 }}
          checked={appendToNotes} onChange={(e) => setAppendToNotes(e.target.checked)} />
        Add a short call summary to the property notes
      </label>
      {appendToNotes && (
        <pre className="call-summary-preview">{buildCallSummaryEntry({
          endedAt: new Date().toISOString(),
          contactName,
          contactRole: session.contactRole,
          outcomes,
          summary,
          callNotes: session.rawNotes,
          nextActionLine,
          pathsLine,
        })}</pre>
      )}

      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={saving} onClick={submit}>
          {saving ? 'Saving…' : '✔ End call & save record'}
        </button>
        <button className="btn" disabled={saving} onClick={onClose}>Keep the call open</button>
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>
        The completed session — script answers, call notes, start and end time, outcome and next
        action — is kept permanently and can be reviewed under Conversation.
      </p>
    </Modal>
  );
}
