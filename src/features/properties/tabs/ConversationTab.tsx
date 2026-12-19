import { useMemo, useState } from 'react';
import { PathsDiscussed, RequiredScriptGaps } from '../../conversations/ScriptCoverage';
import { DeadReasonField } from '../../../components/DeadReasonField';
import { OTHER_NEEDS_COMMENT, resolveDeadReason } from '../../../domain/deadReason';
import type { CallOutcome, CallSession, FollowUpTask, MctpCategory, Property } from '../../../domain/types';
import { useConfig, useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import {
  applyConfirmedBindings, buildBindingApplications, completeCall, saveCallProgress,
  validateCompletion, type BindingApplication,
} from '../../../services/callService';
import { contactFullName } from '../../../domain/factories';
import { EvidenceBadge, Field, Modal } from '../../../components/ui';
import { formatDateTime } from '../../../utils/util';
import { FOLLOW_UP_TYPES, FOLLOW_UP_TYPE_LABELS } from '../../../domain/propertyList';

const OUTCOMES: CallOutcome[] = [
  'NO_ANSWER', 'VOICEMAIL_LEFT', 'WRONG_NUMBER', 'DO_NOT_CONTACT', 'AGENT_REACHED',
  'SELLER_REACHED', 'CALLBACK_REQUESTED', 'NOT_INTERESTED', 'INTERESTED_NEEDS_ANALYSIS',
  'VERBAL_OFFER_MADE', 'COUNTER_RECEIVED', 'WRITTEN_OFFER_REQUESTED', 'FOLLOW_UP_REQUIRED',
  'PROPERTY_UNAVAILABLE', 'PASS', 'OTHER',
  'VOICEMAIL_NO_MESSAGE', 'NUMBER_UNREACHABLE', 'GATEKEEPER_REACHED',
];

export default function ConversationTab({ property, operatorId, activeSession, setActiveSession, updateSession, onStartCall }: {
  property: Property;
  operatorId: string;
  activeSession: CallSession | null;
  setActiveSession: (s: CallSession | null) => void;
  updateSession: (patch: Partial<CallSession>) => void;
  onStartCall: () => void;
}) {
  const { data: sessions } = useQuery(async () => {
    const all = await repos.callSessions.getAll();
    return all.filter((s) => s.propertyId === property.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, [property.id], ['callSessions']);
  const { data: contacts } = useQuery(() => repos.contacts.getAll(), [], ['contacts']);
  const contactName = (id: string) => contactFullName(contacts?.find((c) => c.id === id));

  return (
    <div>
      {activeSession ? (
        <ActiveCallPanel property={property} session={activeSession} operatorId={operatorId}
          contactName={contactName(activeSession.contactId)}
          updateSession={updateSession} onDone={() => setActiveSession(null)} />
      ) : (
        <div className="card">
          <div className="row between">
            <h2>Conversation</h2>
            <button className="btn primary" disabled={property.doNotContact} onClick={onStartCall}>📞 Start Call</button>
          </div>
          {property.doNotContact && <div className="notice warn">Do-not-contact is set — calls are suppressed.</div>}
          <p className="small muted">Structured call capture: MCTP qualification, outcomes, and a completion gate that requires a dated next action or a terminal reason.</p>
        </div>
      )}

      <div className="card">
        <h2>Call history</h2>
        {(sessions ?? []).filter((s) => !activeSession || s.id !== activeSession.id).length === 0
          ? <p className="muted">No prior call sessions.</p>
          : (sessions ?? []).filter((s) => !activeSession || s.id !== activeSession.id).map((s) => (
            <details key={s.id} className="script-item">
              <summary>
                <strong>{formatDateTime(s.startedAt)}</strong> · {contactName(s.contactId)} ({s.contactRole}) ·{' '}
                <span className={`badge ${s.status === 'COMPLETED' ? 'stage' : 'estimated'}`}>{s.status}</span>
                {s.outcomes.length > 0 && <span className="small muted"> · {s.outcomes.join(', ')}</span>}
              </summary>
              <dl className="kv" style={{ marginTop: 8 }}>
                <dt>Script</dt><dd>{s.scriptVersionId ? `${s.scriptAudience} v${s.scriptVersionNumber}` : 'none'}</dd>
                <dt>Direction</dt><dd>{s.direction}</dd>
                {/* Recorded by the Calls page (D-127); absent on calls made before it existed. */}
                {s.phoneNumber && <><dt>Number</dt><dd>{s.phoneNumber}</dd></>}
                {s.attemptNumber && <><dt>Attempt</dt><dd>#{s.attemptNumber}</dd></>}
                {s.dialSessionId && <><dt>Made from</dt><dd>Calls page</dd></>}
                <dt>Ended</dt><dd>{s.endedAt ? formatDateTime(s.endedAt) : '—'}</dd>
                <dt>Response</dt><dd>{s.contactResponse || '—'}</dd>
                <dt>Summary</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{s.summary || '—'}</dd>
                {s.rawNotes && s.rawNotes !== s.summary && <><dt>Call notes</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{s.rawNotes}</dd></>}
                {s.terminalReason && <><dt>Terminal</dt><dd>{s.terminalReason}</dd></>}
              </dl>
              <McptReadonly session={s} />
              <PathsDiscussed session={s} />
              {Object.keys(s.answers).length > 0 && (
                <details><summary className="small">Script answers ({Object.keys(s.answers).length})</summary>
                  <dl className="kv">
                    {Object.entries(s.answers).filter(([k]) => !k.includes('.')).map(([k, v]) => (
                      <span key={k} style={{ display: 'contents' }}><dt className="mono small">{k}</dt><dd>{Array.isArray(v) ? v.join(', ') : String(v ?? '')}</dd></span>
                    ))}
                  </dl>
                </details>
              )}
              {s.status !== 'COMPLETED' && !activeSession && (
                <button className="btn small" style={{ marginTop: 6 }} onClick={() => {
                  // resume: reopen as active
                  void saveCallProgress({ ...s, status: 'IN_PROGRESS' }, operatorId).then(() => window.location.reload());
                }}>Resume this call</button>
              )}
            </details>
          ))}
      </div>
    </div>
  );
}

function McptReadonly({ session }: { session: CallSession }) {
  const rows: [string, MctpCategory][] = [
    ['Motivation', session.mctp.motivation], ['Condition', session.mctp.condition],
    ['Timeframe', session.mctp.timeframe], ['Price', session.mctp.price],
  ];
  if (rows.every(([, c]) => !c.summary && !c.details)) return null;
  return (
    <div style={{ marginTop: 6 }}>
      {rows.filter(([, c]) => c.summary || c.details).map(([label, c]) => (
        <p key={label} className="small"><strong>{label}:</strong> {c.summary} <EvidenceBadge status={c.evidenceStatus} /></p>
      ))}
    </div>
  );
}

function MctpEditor({ label, value, onChange }: {
  label: string; value: MctpCategory; onChange: (c: MctpCategory) => void;
}) {
  return (
    <div className="card tight">
      <h3>{label}</h3>
      <Field label="Summary">
        <input value={value.summary} onChange={(e) => onChange({ ...value, summary: e.target.value })} />
      </Field>
      <Field label="Details">
        <textarea rows={2} value={value.details} onChange={(e) => onChange({ ...value, details: e.target.value })} />
      </Field>
      <div className="grid2">
        <Field label="Confidence">
          <select value={value.confidence} onChange={(e) => onChange({ ...value, confidence: e.target.value as MctpCategory['confidence'] })}>
            <option value="">—</option><option value="LOW">Low</option>
            <option value="MEDIUM">Medium</option><option value="HIGH">High</option>
          </select>
        </Field>
        <Field label="Evidence status">
          <select value={value.evidenceStatus} onChange={(e) => onChange({ ...value, evidenceStatus: e.target.value as MctpCategory['evidenceStatus'] })}>
            <option value="REPORTED">REPORTED (stated on call)</option>
            <option value="VERIFIED">VERIFIED</option>
            <option value="ESTIMATED">ESTIMATED</option>
            <option value="UNKNOWN">UNKNOWN</option>
          </select>
        </Field>
      </div>
      <Field label="Unresolved questions">
        <input value={value.unresolvedQuestions} onChange={(e) => onChange({ ...value, unresolvedQuestions: e.target.value })} />
      </Field>
    </div>
  );
}

function ActiveCallPanel({ session, operatorId, contactName, updateSession, onDone }: {
  property: Property; session: CallSession; operatorId: string; contactName: string;
  updateSession: (patch: Partial<CallSession>) => void; onDone: () => void;
}) {
  const cfg = useConfig();
  const [problems, setProblems] = useState<string[]>([]);
  const [nextAction, setNextAction] = useState({ type: 'CALL' as FollowUpTask['type'], dueAt: '', assignedOperatorId: operatorId, reason: '' });
  const [completionMode, setCompletionMode] = useState<'NEXT' | 'TERMINAL'>('NEXT');
  const [terminalReason, setTerminalReason] = useState('');
  const [otherComment, setOtherComment] = useState('');
  // "Other" records the comment, or the call summary already typed (D-140).
  const resolvedTerminal = resolveDeadReason(terminalReason, otherComment, session.summary);
  const [confirming, setConfirming] = useState<BindingApplication[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const { data: scriptVersion } = useQuery(async () =>
    session.scriptVersionId ? repos.scriptVersions.get(session.scriptVersionId) : undefined,
    [session.scriptVersionId], ['scriptVersions']);

  const bindingsByAnswerId = useMemo(() => {
    const map: Record<string, string | undefined> = {};
    for (const sec of scriptVersion?.sections ?? []) {
      for (const it of sec.items) if (it.fieldBinding) map[it.id] = it.fieldBinding;
    }
    return map;
  }, [scriptVersion]);

  const toggleOutcome = (o: CallOutcome) => {
    const has = session.outcomes.includes(o);
    updateSession({ outcomes: has ? session.outcomes.filter((x) => x !== o) : [...session.outcomes, o] });
  };

  const attemptComplete = () => {
    if (completionMode === 'TERMINAL' && terminalReason && !resolvedTerminal) {
      setProblems([OTHER_NEEDS_COMMENT]);
      document.getElementById('completion-gate')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const gate = validateCompletion({
      outcomes: session.outcomes,
      nextAction: completionMode === 'NEXT' ? nextAction : undefined,
      terminalReason: completionMode === 'TERMINAL' ? resolvedTerminal : undefined,
    });
    if (!gate.ok) {
      setProblems(gate.problems);
      document.getElementById('completion-gate')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    setProblems([]);
    const apps = buildBindingApplications(session, session.answers, bindingsByAnswerId, contactName, operatorId);
    if (apps.length > 0) {
      setConfirming(apps);
      setChecked(new Set(apps.map((a) => a.binding)));
    } else {
      void finalize([]);
    }
  };

  const finalize = async (confirmed: BindingApplication[]) => {
    try {
      if (confirmed.length > 0) await applyConfirmedBindings(session, confirmed, operatorId);
      await completeCall({
        session, outcomes: session.outcomes, contactResponse: session.contactResponse,
        summary: session.summary, operatorId,
        nextAction: completionMode === 'NEXT' ? nextAction : undefined,
        terminalReason: completionMode === 'TERMINAL' ? resolvedTerminal : undefined,
      });
      setConfirming(null);
      onDone();
    } catch (e) {
      setProblems([e instanceof Error ? e.message : String(e)]);
      setConfirming(null);
    }
  };

  return (
    <div className="card" style={{ borderColor: 'var(--accent)' }}>
      <div className="row between">
        <h2>Live call — {contactName} ({session.contactRole})</h2>
        <div className="row">
          <span className="badge stage">started {formatDateTime(session.startedAt)}</span>
          {session.scriptVersionId
            ? <span className="badge neutral">script {session.scriptAudience} v{session.scriptVersionNumber}</span>
            : <span className="badge estimated">no published script</span>}
        </div>
      </div>
      <p className="small muted">Follow the script in the drawer — answers land on this session. Capture MCTP below. Completion requires at least one outcome and a next action or terminal reason.</p>

      <h3>MCTP qualification</h3>
      <div className="grid2">
        <MctpEditor label="Motivation" value={session.mctp.motivation} onChange={(c) => updateSession({ mctp: { ...session.mctp, motivation: c } })} />
        <MctpEditor label="Condition" value={session.mctp.condition} onChange={(c) => updateSession({ mctp: { ...session.mctp, condition: c } })} />
        <MctpEditor label="Timeframe" value={session.mctp.timeframe} onChange={(c) => updateSession({ mctp: { ...session.mctp, timeframe: c } })} />
        <MctpEditor label="Price" value={session.mctp.price} onChange={(c) => updateSession({ mctp: { ...session.mctp, price: c } })} />
      </div>
      <div className="grid3" style={{ marginTop: 8 }}>
        <Field label="Authority / decision makers"><input value={session.mctp.authorityDecisionMakers} onChange={(e) => updateSession({ mctp: { ...session.mctp, authorityDecisionMakers: e.target.value } })} /></Field>
        <Field label="Occupancy"><input value={session.mctp.occupancy} onChange={(e) => updateSession({ mctp: { ...session.mctp, occupancy: e.target.value } })} /></Field>
        <Field label="Payoff / liens known (as stated)"><input value={session.mctp.payoffLiensKnown} onChange={(e) => updateSession({ mctp: { ...session.mctp, payoffLiensKnown: e.target.value } })} /></Field>
        <Field label="Title / probate / HOA clues"><input value={session.mctp.titleProbateHoaClues} onChange={(e) => updateSession({ mctp: { ...session.mctp, titleProbateHoaClues: e.target.value } })} /></Field>
        <Field label="Preferred contact method"><input value={session.mctp.preferredContactMethod} onChange={(e) => updateSession({ mctp: { ...session.mctp, preferredContactMethod: e.target.value } })} /></Field>
        <Field label="Best next step"><input value={session.mctp.bestNextStep} onChange={(e) => updateSession({ mctp: { ...session.mctp, bestNextStep: e.target.value } })} /></Field>
      </div>

      <h3 style={{ marginTop: 12 }}>Raw notes</h3>
      <textarea value={session.rawNotes} onChange={(e) => updateSession({ rawNotes: e.target.value })} />

      <h3 style={{ marginTop: 12 }}>Outcomes (at least one required)</h3>
      <div className="row">
        {OUTCOMES.map((o) => (
          <label key={o} style={{ fontWeight: 400 }} className="small">
            <input type="checkbox" style={{ width: 'auto', marginRight: 4 }}
              checked={session.outcomes.includes(o)} onChange={() => toggleOutcome(o)} />
            {o}
          </label>
        ))}
      </div>
      <div className="grid2" style={{ marginTop: 8 }}>
        <Field label="Contact's response"><textarea rows={2} value={session.contactResponse} onChange={(e) => updateSession({ contactResponse: e.target.value })} /></Field>
        <Field label="Call summary"><textarea rows={2} value={session.summary} onChange={(e) => updateSession({ summary: e.target.value })} /></Field>
      </div>

      <div id="completion-gate" className="card tight" style={{ marginTop: 12, background: 'var(--surface-2)' }}>
        <PathsDiscussed session={session} />
        <RequiredScriptGaps session={session} />
        <h3>Complete call — next action or terminal reason (required)</h3>
        {problems.length > 0 && (
          <div className="notice error" role="alert">
            {problems.map((p, i) => <p key={i} style={{ margin: 0 }}>{p}</p>)}
          </div>
        )}
        <div className="row">
          <label style={{ fontWeight: 400 }}><input type="radio" name="cmode" style={{ width: 'auto', marginRight: 4 }} checked={completionMode === 'NEXT'} onChange={() => setCompletionMode('NEXT')} /> Schedule next action</label>
          <label style={{ fontWeight: 400 }}><input type="radio" name="cmode" style={{ width: 'auto', marginRight: 4 }} checked={completionMode === 'TERMINAL'} onChange={() => setCompletionMode('TERMINAL')} /> Terminal — mark property DEAD</label>
        </div>
        {completionMode === 'NEXT' ? (
          <div className="grid4" style={{ marginTop: 8 }}>
            <Field label="Type">
              <select value={nextAction.type} onChange={(e) => setNextAction({ ...nextAction, type: e.target.value as FollowUpTask['type'] })}>
                {FOLLOW_UP_TYPES.map((t) => <option key={t} value={t}>{FOLLOW_UP_TYPE_LABELS[t]}</option>)}
              </select>
            </Field>
            <Field label="Due date/time">
              <input type="datetime-local" value={nextAction.dueAt} onChange={(e) => setNextAction({ ...nextAction, dueAt: e.target.value })} />
            </Field>
            <Field label="Assignee">
              <select value={nextAction.assignedOperatorId} onChange={(e) => setNextAction({ ...nextAction, assignedOperatorId: e.target.value })}>
                {cfg?.operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </Field>
            <Field label="Reason">
              <input value={nextAction.reason} onChange={(e) => setNextAction({ ...nextAction, reason: e.target.value })} />
            </Field>
          </div>
        ) : (
          <DeadReasonField label="Dead reason (required)" reasons={cfg?.deadReasons ?? []}
            value={terminalReason} onChange={setTerminalReason}
            comment={otherComment} onCommentChange={setOtherComment}
            fallbackNote={session.summary} fallbackName="call summary" />
        )}
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn primary" onClick={attemptComplete}>✔ Complete Call</button>
          <button className="btn" onClick={async () => { await saveCallProgress(session, operatorId, true); onDone(); }}>
            Save as incomplete
          </button>
        </div>
        <p className="small muted" style={{ marginTop: 6 }}>An incomplete save does not count as a completed interaction and stays visible on the dashboard.</p>
      </div>

      {confirming && (
        <Modal title="Confirm field updates from call answers" onClose={() => setConfirming(null)}>
          <p className="small">These script answers are mapped to property fields. Confirm which should update the record — each is stored as <strong>REPORTED</strong> with {contactName} as the source. Unchecked answers stay on the call session only.</p>
          <div className="stack">
            {confirming.map((a) => (
              <label key={a.binding} style={{ fontWeight: 400 }}>
                <input type="checkbox" style={{ width: 'auto', marginRight: 6 }}
                  checked={checked.has(a.binding)}
                  onChange={(e) => setChecked((s) => { const n = new Set(s); if (e.target.checked) n.add(a.binding); else n.delete(a.binding); return n; })} />
                {a.label}
              </label>
            ))}
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={() => finalize(confirming.filter((a) => checked.has(a.binding)))}>
              Apply confirmed & complete call
            </button>
            <button className="btn" onClick={() => finalize([])}>Skip updates & complete</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
