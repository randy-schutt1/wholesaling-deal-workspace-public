// What a call's script answers cover, read against the exact script version the call was
// pinned to (D-152): which conversation paths were discussed and where each landed, and which
// required questions that APPLY to this call are still blank. Shared by the drawer's Call
// Summary, End Call and the Conversation history, so the three never disagree.

import type { CallSession } from '../../domain/types';
import type { AnswerValue } from '../../domain/branches';
import { RETIRED_SCRIPT_ITEM_IDS } from '../../seed/agentCallFramework';
import { pathLabel, qualificationSummary, requiredScriptGaps } from '../../domain/conversationPaths';
import { usePinnedScriptSections } from './usePinnedScriptSections';


/**
 * Which conversation paths this call actually covered, and the key results each recorded. The
 * path left open is shown apart from what was discussed: they are different facts. Renders
 * nothing for a script without paths (agent, landlord, or a seller call before D-152).
 */
export function PathsDiscussed({ session }: { session: CallSession }) {
  const sections = usePinnedScriptSections(session.scriptVersionId);
  if (!sections || !sections.some((s) => s.path)) return null;
  const summaries = qualificationSummary(sections, session.answers as Record<string, AnswerValue>);
  return (
    <div className="script-item paths-discussed">
      <div className="prompt">Conversation paths</div>
      <p className="small" style={{ margin: '0 0 4px' }}>
        Discussed: {summaries.length
          ? summaries.map((s) => `${s.label} (${s.answered} answer${s.answered === 1 ? '' : 's'})`).join(', ')
          : 'neither yet'}
        {' · '}Left open: {session.conversationPath ? pathLabel(session.conversationPath) : 'none chosen'}
      </p>
      {summaries.map((s) => (
        <div key={s.path} style={{ marginTop: 6 }}>
          <strong className="small">{s.label}</strong>
          {s.lines.length > 0 && (
            <dl className="kv small" style={{ margin: '2px 0 0' }}>
              {s.lines.map((l) => (
                <span key={l.itemId} style={{ display: 'contents' }}><dt>{l.label}</dt><dd>{l.value}</dd></span>
              ))}
            </dl>
          )}
          {s.notRecorded.length > 0 && (
            <p className="small muted" style={{ margin: '2px 0 0' }}>Not recorded: {s.notRecorded.join('; ')}</p>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Required script questions still blank — among the shared ones and the OPEN path only.
 *
 * Advisory, as the required mark has always been here: what blocks a close-out is an outcome
 * plus a next action or a terminal reason (`validateCompletion`). A no-answer dial leaves every
 * one of these blank, rightly. A Seller Finance question on a Cash Offer call is never listed.
 */
export function RequiredScriptGaps({ session }: { session: CallSession }) {
  const sections = usePinnedScriptSections(session.scriptVersionId);
  if (!sections) return null;
  const gaps = requiredScriptGaps(
    sections, session.answers as Record<string, AnswerValue>, session.conversationPath, RETIRED_SCRIPT_ITEM_IDS,
  );
  if (gaps.length === 0) return null;
  return (
    <div className="notice info small" role="note" style={{ marginTop: 10 }}>
      <strong>Script questions marked required and still blank</strong>
      {session.conversationPath ? ` (shared, and the ${pathLabel(session.conversationPath)} path)` : ' (shared)'}:
      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
        {gaps.map((g) => <li key={g.itemId}>{g.prompt} <span className="muted">— {g.sectionTitle}</span></li>)}
      </ul>
      <span className="muted">They do not stop you ending the call; a call nobody answered leaves them blank.</span>
    </div>
  );
}
