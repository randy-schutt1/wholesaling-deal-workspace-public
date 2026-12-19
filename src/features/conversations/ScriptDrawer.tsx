// Right-side call drawer — spec §6.5, §8. Modes: Seller Script, Agent Script, Landlord,
// Objections, Offer Presentation, Call Summary — Seller first since D-152. Stays open across workspace tabs, and holds the two
// things that belong to the live conversation rather than to the property: the script answers
// and the Call Notes.
//
// The workspace stays visible beside it at desktop widths and behind a dismissible backdrop
// below that — mid-call the operator must never lose sight of the MAO.

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  CallSession, ContactRole, ConversationPath, MctpCategory, Property, Resource, ScriptDefinition, ScriptItem,
  ScriptSection, ScriptVersion,
} from '../../domain/types';
import { useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import { publishedVersionForAudience } from '../../services/scriptService';
import { CATEGORY_META, listFavorites, openResource } from '../../services/resourceService';
import { isVisible, type AnswerValue } from '../../domain/branches';
import { EvidenceBadge } from '../../components/ui';
import { Icon, type IconName } from '../../components/icons';
import { linkLabel } from '../../utils/url';
import CallSessionNotes from './CallSessionNotes';
import { PathsDiscussed } from './ScriptCoverage';
import WordingEditor from '../scripts/WordingEditor';
import { labelForOutcome } from './callOutcomes';
import { formatDateTime } from '../../utils/util';
import { clearFormDraft, readFormDraft, writeFormDraft } from '../../app/formDraft';
import { AGENT_NAME_ITEM_ID, RETIRED_SCRIPT_ITEM_IDS } from '../../seed/agentCallFramework';
import { SELLER_NAME_ITEM_ID } from '../../seed/seedScripts';
import { fillScriptTokens, type ScriptTokenContext } from '../../domain/scriptTokens';
import {
  OFFER_SCOPE_ITEM_ID, applyEffectToOfferScope, conditionEffect, upgradeToggleEffect,
} from '../../domain/scriptConditions';
import {
  CONVERSATION_PATHS, arrangeSections, humanizeOption, isAnswered, isConversationPath, pathAnswerCount, pathLabel,
  readCents,
} from '../../domain/conversationPaths';
import { qualifySeller, type SellerQualification } from '../../domain/sellerQualification';
import { formatCents } from '../../domain/money';
import { formatDate } from '../../utils/util';

/** A contact this property is linked to by role — the listing agent, or the seller. */
export interface LinkedAgent { id: string; name: string }

type Mode = 'AGENT' | 'SELLER' | 'LANDLORD' | 'OBJECTIONS' | 'OFFER_PRESENTATION' | 'SUMMARY';

/** The audience row. Seller leads it: most calls are PPL sellers (owner, 2026-10-03, D-152). */
const MODES: readonly [Mode, string][] = [
  ['SELLER', 'Seller'], ['AGENT', 'Agent'], ['LANDLORD', 'Landlord'],
  ['OBJECTIONS', 'Objections'], ['OFFER_PRESENTATION', 'Offer'], ['SUMMARY', 'Call Summary'],
];

/**
 * The script a live call opens on. The session's own pinned audience decides; a call that
 * started with no published script falls back to who is on the phone, by the same rule
 * `startCall` uses — so an agent call never opens on the seller script because Seller is
 * listed first, and a PPL seller call never opens on the agent one.
 */
function modeForSession(session: CallSession): Mode {
  if (session.scriptAudience === 'SELLER') return 'SELLER';
  if (session.scriptAudience === 'LANDLORD') return 'LANDLORD';
  if (session.scriptAudience === 'LISTING_AGENT') return 'AGENT';
  const role = session.contactRole;
  if (role === 'LANDLORD') return 'LANDLORD';
  if (role === 'LISTING_AGENT' || role === 'BUYER_AGENT' || role === 'BROKER') return 'AGENT';
  return 'SELLER';
}

/**
 * The script to prepare with before any call: the one for whoever this property's primary
 * contact is. A PPL seller is the primary contact (D-151), so a PPL lead idles on Seller; an
 * agent-listed property idles on Agent. Unknown or no contact — Seller, the first button.
 */
function modeForRole(role: ContactRole | null | undefined): Mode {
  if (role === 'LANDLORD') return 'LANDLORD';
  if (role === 'LISTING_AGENT' || role === 'BUYER_AGENT' || role === 'BROKER') return 'AGENT';
  return 'SELLER';
}

type Answers = Record<string, AnswerValue>;

/**
 * A per-property, per-audience script scratchpad backed by localStorage.
 *
 * Written rather than reused from `useFormDraft` because that hook restores exactly once per
 * mount — correct for a modal that opens on one record, wrong for a drawer that stays mounted
 * while the operator switches between Agent, Seller and Objections. Here the stored key is
 * part of the state, so a key change reloads that key's answers and a write can never land on
 * the scratchpad it was not typed into.
 */
function useScriptScratchpad(key: string): [Answers, (next: Answers) => void] {
  const [state, setState] = useState<{ key: string; answers: Answers }>(
    () => ({ key, answers: readFormDraft<Answers>(key) ?? {} }),
  );

  // Switching property or audience swaps in that scratchpad's contents.
  useEffect(() => {
    setState((prev) => (prev.key === key ? prev : { key, answers: readFormDraft<Answers>(key) ?? {} }));
  }, [key]);

  // Persist only while the state still belongs to the current key, so the render that lands
  // between a key change and the reload above cannot write the old answers to the new key.
  useEffect(() => {
    if (state.key !== key) return;
    // An empty scratchpad is erased rather than stored, so merely opening the drawer on a
    // property does not litter storage with a draft that holds nothing.
    const persist = () => {
      if (Object.keys(state.answers).length === 0) clearFormDraft(key);
      else writeFormDraft(key, state.answers);
    };
    const timer = window.setTimeout(persist, 300);
    const flush = () => { window.clearTimeout(timer); persist(); };
    window.addEventListener('pagehide', flush);
    return () => { window.clearTimeout(timer); window.removeEventListener('pagehide', flush); };
  }, [key, state]);

  const set = (next: Answers) => setState({ key, answers: next });
  return [state.key === key ? state.answers : {}, set];
}

/**
 * The conversation path chosen while preparing, before any call — kept beside the answer
 * scratchpad, under its own per-property, per-audience key. Written straight away: it is one
 * click, and nothing about it is worth debouncing.
 */
function usePathScratchpad(key: string): [ConversationPath | undefined, (p: ConversationPath) => void] {
  const read = (k: string) => {
    const v = readFormDraft<string>(k);
    return isConversationPath(v) ? v : undefined;
  };
  // State remembers which key it belongs to; a different key (another property or audience)
  // is read straight from storage, so one scratchpad's path can never show on another.
  const [state, setState] = useState<{ key: string; path: ConversationPath | undefined }>(
    () => ({ key, path: read(key) }),
  );
  const set = (path: ConversationPath) => {
    writeFormDraft(key, path);
    setState({ key, path });
  };
  return [state.key === key ? state.path : read(key), set];
}

export default function ScriptDrawer({
  property, session, updateSession, width, onResize, open, onToggle, onEndCall,
  operatorId, saveCallNotes, linkedAgent, onRenameAgent, linkedSeller, onRenameSeller,
  onConditionAnswer, onContactField, upgradeToggle, tokens, onOpenTab, primaryRole, callerNameSetup,
}: {
  property: Property;
  session: CallSession | null;
  updateSession: (patch: Partial<CallSession>) => void;
  width: number;
  onResize: (w: number) => void;
  open: boolean;
  onToggle: () => void;
  operatorId: string;
  /** Starting a call is owned by the property header; the drawer no longer duplicates it. */
  onStartCall?: () => void;
  onEndCall: () => void;
  /** Persists Call Notes for the live session; resolves once written. */
  saveCallNotes: (notes: string) => Promise<void>;
  /** Listing agent from Owner & Contacts, so the script can confirm rather than re-ask. */
  linkedAgent?: LinkedAgent | null;
  /** Writes a corrected agent name back to that contact. Rejects on failure. */
  onRenameAgent?: (name: string) => Promise<void>;
  /** Seller/owner from Owner & Contacts — the name the LeadZolo lead arrived with. */
  linkedSeller?: LinkedAgent | null;
  /** Writes a corrected seller name back to that contact. Rejects on failure. */
  onRenameSeller?: (name: string) => Promise<void>;
  /**
   * What the `{…}` placeholders in the spoken lines stand for on this property. A token with
   * nothing behind it stays on screen as a token — see `domain/scriptTokens`.
   */
  tokens?: ScriptTokenContext;
  /**
   * Set when there is no name to read for `{your name}` (D-154): what to do about it. The drawer
   * shows it rather than letting a placeholder like "Owner" be read out as somebody's name.
   */
  callerNameSetup?: string;
  /**
   * Offers a condition answer to Upgrade Needs. Resolves to a sentence describing what
   * happened, or null when the answer means nothing for repairs.
   */
  onConditionAnswer?: (itemId: string, answer: AnswerValue) => Promise<string | null>;
  /**
   * Writes a phone number or email address given on the call onto the contact record the
   * moment it is typed (owner, 2026-09-06). Resolves to a sentence saying whose record it
   * landed on, or null when there is no contact to write to.
   */
  onContactField?: (binding: 'contact.phone' | 'contact.email', value: string) => Promise<string | null>;
  /**
   * A box the operator ticked or unticked by hand in Upgrade Needs. The drawer carries it
   * into "Items to cite when justifying the number" exactly as a condition answer would
   * — same list, same rule, opposite direction. `seq` makes each click distinct.
   */
  upgradeToggle?: { categoryId: string; needed: boolean; seq: number } | null;
  /**
   * Opens a tab of the property beside the drawer — the Cash Offer path's way to the existing
   * offer analysis and offer record. Absent where there is no such tab.
   */
  onOpenTab?: (tab: 'analysis' | 'offers') => void;
  /**
   * The role of the property's primary contact — undefined while the contacts are loading,
   * null when there is none. Decides which script the drawer prepares with before a call.
   */
  primaryRole?: ContactRole | null;
}) {
  // Idle, the drawer prepares for the person most likely to be rung: the primary contact's
  // script. A live call follows its own audience (below). A tab the operator picks on this
  // property is theirs until they move to another property.
  const [mode, setModeState] = useState<Mode>(() => (session ? modeForSession(session) : modeForRole(primaryRole)));
  const pickedFor = useRef('');
  const pickMode = (m: Mode) => { pickedFor.current = property.id; setModeState(m); };
  const setMode = setModeState;
  useEffect(() => {
    if (session || primaryRole === undefined || pickedFor.current === property.id) return;
    setMode(modeForRole(primaryRole));
  }, [property.id, primaryRole, session?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [editingWording, setEditingWording] = useState(false);
  const [wordingNotice, setWordingNotice] = useState('');
  const dragging = useRef(false);

  useEffect(() => {
    // A landlord call opens on the landlord script (D-087), an agent call on the agent one,
    // a seller call on the seller one — whatever the drawer was showing before it started.
    if (session) setMode(modeForSession(session));
  }, [session?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (!dragging.current) return;
      const w = Math.min(Math.max(window.innerWidth - e.clientX, 280), 640);
      onResize(w);
    };
    const up = () => { dragging.current = false; };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [onResize]);

  // Session's exact script version for reading, and the current published one for editing.
  //
  // Both, not one: a live call must keep reading the version it started with, but a wording
  // fix must land on what is published now — otherwise correcting a sentence mid-call would
  // fork the script from a frozen ancestor and quietly discard every edit made since.
  const { data: version } = useQuery<{
    v: ScriptVersion | null; live: boolean;
    editable: { definition: ScriptDefinition; version: ScriptVersion } | null;
  }>(async () => {
    const audience = mode === 'AGENT' ? 'LISTING_AGENT' : mode === 'SELLER' ? 'SELLER'
      : mode === 'LANDLORD' ? 'LANDLORD'
        : mode === 'OBJECTIONS' ? 'OBJECTIONS' : mode === 'OFFER_PRESENTATION' ? 'OFFER_PRESENTATION' : null;
    if (!audience) return { v: null, live: false, editable: null };
    const pub = await publishedVersionForAudience(audience);
    if (session && session.scriptVersionId && session.scriptAudience === audience) {
      const v = await repos.scriptVersions.get(session.scriptVersionId);
      return { v: v ?? null, live: true, editable: pub };
    }
    return { v: pub?.version ?? null, live: false, editable: pub };
  }, [mode, session?.id], ['scriptVersions', 'scriptDefinitions']);

  // The script is writable whether or not a call is running.
  //
  // With a live call, answers go where they always did: onto the CallSession, which is the
  // record. Without one they go to a per-property, per-audience scratchpad in localStorage —
  // the same mechanism the property form uses for unsaved work. That distinction is the
  // point: preparing for a call must not fabricate a call. Nothing here reaches a backup, an
  // export, or the timeline, and no CALL_STARTED event is invented because someone typed a
  // note. When a call does start, `draftAnswers` is offered as its opening state.
  const draftKey = `script:${property.id}:${mode}`;
  const [draftAnswers, setDraftAnswers] = useScriptScratchpad(draftKey);
  const [draftPath, setDraftPath] = usePathScratchpad(`script-path:${property.id}:${mode}`);

  // A call that starts with a prepared scratchpad opens on it rather than blank. Runs once
  // per session, and never overwrites an answer the session already carries — a resumed call
  // is the authority on its own answers.
  //
  // The scratchpad is the one for the CALL's audience, not whichever the drawer happened to be
  // showing: with Seller listed first, an agent call started from the seller view would
  // otherwise open carrying the seller notes (D-152). The in-memory copy is used when it is
  // the same scratchpad, because the last keystroke may not have reached storage yet.
  const seededFor = useRef('');
  useEffect(() => {
    if (!session || seededFor.current === session.id) return;
    seededFor.current = session.id;
    const sessionMode = modeForSession(session);
    const sessionKey = `script:${property.id}:${sessionMode}`;
    const draft = sessionKey === draftKey ? draftAnswers : (readFormDraft<Answers>(sessionKey) ?? {});
    const patch: Partial<CallSession> = {};
    if (Object.keys(draft).length > 0) {
      patch.answers = { ...draft, ...session.answers } as CallSession['answers'];
    }
    // The path chosen while preparing comes along the same way, and never replaces one the
    // call already has — a resumed call is the authority on its own state.
    const draftPath = readFormDraft<string>(`script-path:${property.id}:${sessionMode}`);
    if (!session.conversationPath && isConversationPath(draftPath)) patch.conversationPath = draftPath;
    if (Object.keys(patch).length > 0) updateSession(patch);
  }, [session?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the last condition answer did to Upgrade Needs, per item. The checkbox it moved is
  // in another column and can be behind another tab, so the drawer says so where the
  // operator is actually looking.
  const [upgradeEcho, setUpgradeEcho] = useState<Record<string, string>>({});
  useEffect(() => { setUpgradeEcho({}); }, [property.id, mode]);

  const answers = (session ? session.answers : draftAnswers) as Record<string, AnswerValue>;

  // The open conversation path. On a live call it is part of the call record, saved like an
  // answer (and reported like one when the save fails); before a call it is scratch. Only a
  // call reading this audience's script owns it — browsing Agent mid-seller-call shows no path.
  const sessionOwnsMode = !!session && modeForSession(session) === mode;
  const activePath: ConversationPath | undefined = session
    ? (sessionOwnsMode ? session.conversationPath : undefined)
    : draftPath;
  const [pathAnnouncement, setPathAnnouncement] = useState('');
  const choosePath = (path: ConversationPath) => {
    // Opening a path writes that one field and nothing else: no answer is cleared, no offer,
    // strategy, MAO, follow-up or call is touched, and nothing is said about the seller.
    if (session) {
      if (!sessionOwnsMode) return;
      if (session.conversationPath !== path) updateSession({ conversationPath: path });
    } else if (draftPath !== path) {
      setDraftPath(path);
    }
    setPathAnnouncement(`${pathLabel(path)} questions open.`);
  };
  const setAnswer = (id: string, value: AnswerValue, binding?: string) => {
    const next = { ...answers, [id]: value } as Record<string, AnswerValue>;
    // Bindings also index answers by binding path so showWhen can reference them.
    if (binding) next[binding] = value;

    // A component the agent says needs work is a component you cite when you justify the
    // number, so the section 2 answer carries forward to the section 4 scope list rather
    // than being ticked a second time four sections later. Folded into the same write as
    // the answer itself: two writes would race on the session.
    const effect = conditionEffect(id, value);
    let scopeChange = '';
    if (effect) {
      const before = next[OFFER_SCOPE_ITEM_ID];
      const after = applyEffectToOfferScope(effect, Array.isArray(before) ? before : undefined);
      if (after !== before) {
        next[OFFER_SCOPE_ITEM_ID] = after;
        scopeChange = effect.kind === 'MARK'
          ? ` Added to the offer scope.`
          : ` Removed from the offer scope.`;
      }
    }

    if (session) updateSession({ answers: next as CallSession['answers'] });
    else setDraftAnswers(next);

    // "Roof: NEEDS REPLACEMENT" and a ticked Roof box are the same statement, so the answer
    // carries it across rather than the operator recording it twice. Fire-and-report: the
    // answer above is already saved, and a tick that fails must not look like a lost answer.
    if (!onConditionAnswer) return;
    void onConditionAnswer(id, value).then((upgrades) => {
      const message = upgrades ? `${upgrades}${scopeChange}` : '';
      setUpgradeEcho((prev) => {
        if (!message) {
          if (!(id in prev)) return prev;
          const rest = { ...prev };
          delete rest[id];
          return rest;
        }
        return { ...prev, [id]: message };
      });
    });
  };

  // Upgrade Needs → offer scope. Applied to the live session's answers when a call is
  // running, otherwise to the agent scratchpad — which is where section 4 lives — whether or
  // not that is the mode on screen. Going through this component's own state (rather than
  // writing localStorage from outside) means a keystroke the debounce has not flushed yet is
  // never overwritten by the reload.
  const lastToggle = useRef(0);
  useEffect(() => {
    if (!upgradeToggle || upgradeToggle.seq === lastToggle.current) return;
    lastToggle.current = upgradeToggle.seq;
    const effect = upgradeToggleEffect(upgradeToggle.categoryId, upgradeToggle.needed);
    if (!effect) return;
    if (session) {
      const before = session.answers[OFFER_SCOPE_ITEM_ID];
      const after = applyEffectToOfferScope(effect, Array.isArray(before) ? before : undefined);
      if (after !== before) updateSession({ answers: { ...session.answers, [OFFER_SCOPE_ITEM_ID]: after } as CallSession['answers'] });
      return;
    }
    const agentKey = `script:${property.id}:AGENT`;
    if (mode === 'AGENT') {
      const before = draftAnswers[OFFER_SCOPE_ITEM_ID];
      const after = applyEffectToOfferScope(effect, Array.isArray(before) ? before : undefined);
      if (after !== before) setDraftAnswers({ ...draftAnswers, [OFFER_SCOPE_ITEM_ID]: after });
      return;
    }
    const stored = readFormDraft<Answers>(agentKey) ?? {};
    const before = stored[OFFER_SCOPE_ITEM_ID];
    const after = applyEffectToOfferScope(effect, Array.isArray(before) ? before : undefined);
    if (after !== before) writeFormDraft(agentKey, { ...stored, [OFFER_SCOPE_ITEM_ID]: after });
  }, [upgradeToggle]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) {
    return (
      <button type="button" className={`drawer-rail${session ? ' live' : ''}`} onClick={onToggle}
        aria-expanded={false} aria-label="Open script drawer">
        <span className="drawer-rail-chevron" aria-hidden="true">◂</span>
        <span className="drawer-rail-label">{session ? 'Live call' : 'Open Script'}</span>
      </button>
    );
  }

  return (
    <>
      {/* Overlay-mode backdrop (CSS shows it only under the tablet/mobile breakpoint) —
          click to dismiss without hunting for the small close button. */}
      <div className="drawer-backdrop" onClick={onToggle} aria-hidden="true" />
      <div className="drawer-resize" role="separator" aria-label="Resize script drawer — drag left to widen, right to narrow" tabIndex={0}
        onMouseDown={() => { dragging.current = true; }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') onResize(Math.min(width + 24, 640));
          if (e.key === 'ArrowRight') onResize(Math.max(width - 24, 280));
        }} />
      <aside className="drawer" style={{ width }} aria-label="Call script drawer">
        <div className="row between">
          <strong>Call Script</strong>
          <button className="btn small" onClick={onToggle} aria-expanded={true} aria-label="Collapse script drawer">✕</button>
        </div>
        {session && (
          <div className="drawer-live">
            <span className="live-dot" aria-hidden="true" />
            <span>Live call started {formatDateTime(session.startedAt)}</span>
            <button className="btn small primary" onClick={onEndCall}>End Call</button>
          </div>
        )}
        <div className="row" style={{ margin: '8px 0' }} role="group" aria-label="Script audience">
          {MODES.map(([m, label]) => (
            <button key={m} type="button" className={`btn small${mode === m ? ' primary' : ''}`}
              aria-pressed={mode === m} onClick={() => pickMode(m)}>{label}</button>
          ))}
        </div>
        {callerNameSetup && (mode === 'SELLER' || mode === 'AGENT' || mode === 'LANDLORD') && (
          <div className="notice warn small caller-name-setup" role="status">
            {callerNameSetup} <Link to="/settings">Set the caller name</Link>
          </div>
        )}
        {/* Favourited resources, one click away mid-call — a text-script, the NDNCA, a tool —
            so a lookup never pulls the operator off the call and out of the app. */}
        <CallResources />
        {/* The wording is wrong at the moment you are reading it — which is often mid-call,
            with the agent still talking. So the editor opens here, over the drawer, at any
            time, rather than sending the operator to another page. A live call keeps reading
            the version it started with; the editor says so. */}
        {mode !== 'SUMMARY' && version?.editable && (
          <button type="button" className="link-btn small drawer-edit-wording"
            onClick={() => setEditingWording(true)}>
            Edit this script&rsquo;s wording
          </button>
        )}
        {wordingNotice && (
          <div className="notice info small" role="status">
            {wordingNotice}
            <button className="link-btn small" onClick={() => setWordingNotice('')}>Dismiss</button>
          </div>
        )}
        {editingWording && version?.editable && (
          <WordingEditor
            definition={version.editable.definition}
            version={version.editable.version}
            operatorId={operatorId}
            duringLiveCall={!!session && version.live}
            onClose={() => setEditingWording(false)}
            onPublished={(v) => {
              setEditingWording(false);
              setWordingNotice(
                session && version.live
                  ? `Published v${v.version}. This call keeps the wording it started with — the new one is ready for the next call.`
                  : `Published v${v.version}. The drawer is reading it now.`,
              );
            }}
          />
        )}
        {mode === 'SUMMARY' ? (
          <CallSummary session={session} property={property} />
        ) : !version?.v ? (
          <p className="muted small">No published script for this audience yet. Create one under Scripts.</p>
        ) : (
          <div>
            {(() => {
              // Each section collapses, so a long script does not fill the drawer. The first
              // section starts open; the rest are one click away. A script with conversation
              // paths (D-152) shows its shared opening, then the chooser, then the open path,
              // then the shared close.
              const visible = version.v.sections.filter((s) => isVisible(s.showWhen, answers));
              const arranged = arrangeSections(visible, activePath);
              // What the answers so far say about which path to lead with (D-154). Read only from
              // answers — nothing here opens a path or records anything.
              const qualification = arranged.hasPaths ? qualifySeller(answers) : null;
              const renderSection = (section: ScriptSection, open: boolean) => (
                <details key={section.id} className={`script-section${section.path ? ' script-section-path' : ''}`} open={open}>
                  <summary className="script-section-title">{section.title}</summary>
                  {section.items
                    .filter((it) => !RETIRED_SCRIPT_ITEM_IDS.has(it.id))
                    .filter((it) => isVisible(it.showWhen, answers))
                    .map((item) => (
                      <ScriptItemView key={item.id} item={item}
                        value={answers[item.id]}
                        linkedAgent={linkedAgent ?? null}
                        onRenameAgent={onRenameAgent}
                        linkedSeller={linkedSeller ?? null}
                        onRenameSeller={onRenameSeller}
                        tokens={tokens}
                        upgradeEcho={upgradeEcho[item.id]}
                        onContactField={onContactField}
                        reference={onFileReference(item, property)}
                        onChange={(v) => setAnswer(item.id, v, item.fieldBinding)} />
                    ))}
                </details>
              );
              if (!arranged.hasPaths) return arranged.before.map((section, i) => renderSection(section, i === 0));
              return (
                <>
                  {arranged.before.map((section, i) => renderSection(section, i === 0))}
                  <PathChooser
                    active={activePath}
                    counts={{
                      CASH_OFFER: pathAnswerCount(version.v.sections, answers, 'CASH_OFFER'),
                      SELLER_FINANCE: pathAnswerCount(version.v.sections, answers, 'SELLER_FINANCE'),
                    }}
                    disabled={!!session && (!sessionOwnsMode || session.status === 'COMPLETED')}
                    disabledReason={session && !sessionOwnsMode
                      ? 'This call is reading another script, so a path here would not be part of it.' : ''}
                    onChoose={choosePath}
                    announcement={pathAnnouncement}
                    qualification={qualification}
                  />
                  {activePath && (
                    <div className="path-body" role="region" aria-label={`${pathLabel(activePath)} questions`}>
                      {activePath === 'SELLER_FINANCE' && qualification?.financeAvailability === 'UNAVAILABLE' && (
                        // An answer changed after this path was opened. Nothing recorded here is
                        // cleared; the caller is pointed back to Cash, not moved there.
                        <div className="notice warn small path-ineligible" role="status">
                          <strong>Seller Finance no longer fits.</strong> {qualification.financeReason} The answers
                          here are kept.{' '}
                          {!(session && session.status === 'COMPLETED') && (
                            <button type="button" className="btn small" onClick={() => choosePath('CASH_OFFER')}>Switch to Cash Offer</button>
                          )}
                        </div>
                      )}
                      <FromTheOpening answers={answers} path={activePath} onOpenTab={onOpenTab}
                        property={property} qualification={qualification} />
                      {arranged.path.map((section, i) => renderSection(section, i === 0))}
                    </div>
                  )}
                  {arranged.after.map((section) => renderSection(section, false))}
                </>
              );
            })()}
          </div>
        )}

        {/* Kept at the foot of the drawer but always one scroll away, because the things
            worth writing down arrive at unpredictable moments in a call. */}
        {session ? (
          <CallSessionNotes sessionId={session.id} notes={session.rawNotes}
            onSave={saveCallNotes} disabled={session.status === 'COMPLETED'} />
        ) : (
          <LastCallNotes propertyId={property.id} />
        )}
      </aside>
    </>
  );
}

/**
 * A value already on the property that a script question asks the seller to confirm — the asking
 * price, the occupancy (D-154). Shown beside the question as a reference, with where it came from;
 * it never becomes the answer until the caller says the seller confirmed it, and the property only
 * takes the seller's answer through the completion confirmation.
 */
interface OnFileReference {
  label: string;
  display: string;
  /** Source, evidence status and date, as far as the record knows them. */
  detail: string;
  /** What "They confirmed it" records as the answer. */
  answer: string;
  matches: (value: AnswerValue) => boolean;
}

function provenanceDetail(v: { sourceName?: string; evidenceStatus?: string; observedAt?: string }): string {
  return [
    v.sourceName?.trim(),
    v.evidenceStatus && v.evidenceStatus !== 'UNKNOWN' ? v.evidenceStatus.toLowerCase() : '',
    v.observedAt ? formatDate(v.observedAt) : '',
  ].filter(Boolean).join(' · ');
}

function onFileReference(item: ScriptItem, property: Property): OnFileReference | null {
  if (item.fieldBinding === 'property.askingPrice') {
    const cents = property.askingPriceCents.value;
    if (cents === null) return null;
    return {
      label: 'Asking price on file', display: formatCents(cents), detail: provenanceDetail(property.askingPriceCents),
      answer: String(cents / 100), matches: (v) => readCents(v) === cents,
    };
  }
  if (item.fieldBinding === 'property.occupancyStatus') {
    const occ = property.occupancyStatus.value;
    if (!occ || occ === 'UNKNOWN') return null;
    return {
      label: 'Occupancy on file', display: humanizeOption(occ), detail: provenanceDetail(property.occupancyStatus),
      answer: occ, matches: (v) => v === occ,
    };
  }
  return null;
}

function ScriptItemView({
  item, value, onChange, linkedAgent, onRenameAgent, linkedSeller, onRenameSeller,
  upgradeEcho, onContactField, tokens, reference,
}: {
  item: ScriptItem;
  value: AnswerValue;
  onChange: (v: AnswerValue) => void;
  linkedAgent?: LinkedAgent | null;
  onRenameAgent?: (name: string) => Promise<void>;
  linkedSeller?: LinkedAgent | null;
  onRenameSeller?: (name: string) => Promise<void>;
  tokens?: ScriptTokenContext;
  /** What this answer just did to Upgrade Needs, when it did anything. */
  upgradeEcho?: string;
  onContactField?: (binding: 'contact.phone' | 'contact.email', value: string) => Promise<string | null>;
  /** What the property already says about this answer, to confirm rather than re-ask. */
  reference?: OnFileReference | null;
}) {
  // The words as the operator will read them: names and address filled in from the record,
  // unfilled tokens left visible. Used for the capture prompts too, since a few of them
  // repeat the address back.
  const prompt = fillScriptTokens(item.prompt, tokens ?? {});
  // A line the app wrote and the owner has not reviewed says so, quietly (D-152). Rewording it
  // in the editor removes the mark.
  const proposed = item.wordingStatus === 'PROPOSED'
    ? <span className="wording-proposed" title="Wording proposed by the app — pending your review. Edit it under “Edit this script’s wording”.">proposed wording</span>
    : null;
  if (item.type === 'INFORMATION_ONLY') {
    // Set upright, not italic. These are the lines the operator reads out loud mid-call, and
    // italic body text is the slowest thing on the page to read at a glance. They stay
    // distinguishable from the capture questions by what they lack: no bold prompt, no
    // control underneath.
    return <div className="script-item"><div className="script-line">{prompt}</div>{proposed}</div>;
  }
  // Every control is named by its own prompt. The prompt renders as a div rather than a
  // <label> because one script item can own a radio group or a checkbox list, which a single
  // label cannot address — so the name is carried on the controls themselves. Without this a
  // screen reader announces "edit text, blank" for every question in the script.
  const named = { 'aria-label': prompt };
  return (
    <div className="script-item">
      <div className="prompt">{prompt}{item.required && ' *'}{proposed && <> {proposed}</>}</div>
      {item.fieldBinding && !isContactBinding(item.fieldBinding) && <div className="small muted">↳ updates {item.fieldBinding} after your confirmation at call completion</div>}
      {reference && (
        <div className="small on-file">
          {reference.label}: <strong>{reference.display}</strong>
          {reference.detail && <span className="muted"> · {reference.detail}</span>}
          {reference.matches(value) ? (
            <span className="muted"> — confirmed on this call</span>
          ) : isAnswered(value) ? (
            <span className="muted"> — their answer differs; the property keeps this unless you confirm theirs when you complete the call</span>
          ) : (
            <>
              <span className="muted"> — not confirmed yet</span>{' '}
              <button type="button" className="link-btn small" onClick={() => onChange(reference.answer)}>They confirmed it</button>
            </>
          )}
        </div>
      )}
      {isContactBinding(item.fieldBinding) && (
        <ContactSyncField
          binding={item.fieldBinding}
          value={(value as string) ?? ''}
          onChange={onChange}
          onSync={onContactField}
          named={named}
        />
      )}
      {item.id === AGENT_NAME_ITEM_ID && (
        <ContactNameField
          value={(value as string) ?? ''}
          onChange={onChange}
          contact={linkedAgent ?? null}
          onRename={onRenameAgent}
          roleLabel="listing agent"
          named={named}
        />
      )}
      {item.id === SELLER_NAME_ITEM_ID && (
        <ContactNameField
          value={(value as string) ?? ''}
          onChange={onChange}
          contact={linkedSeller ?? null}
          onRename={onRenameSeller}
          roleLabel="seller"
          named={named}
        />
      )}
      {item.type === 'BOOLEAN' && (
        <div className="row" role="radiogroup" {...named}>
          {['true', 'false'].map((v) => (
            <label key={v} style={{ fontWeight: 400 }}>
              <input type="radio" name={item.id} style={{ width: 'auto', marginRight: 4 }}
                checked={value === v} onChange={() => onChange(v)} />
              {v === 'true' ? 'Yes' : 'No'}
            </label>
          ))}
        </div>
      )}
      {(item.type === 'SINGLE_SELECT' || item.type === 'CONDITION_RATING') && (
        <select {...named} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {(item.options ?? []).map((o) => <option key={o} value={o}>{humanizeOption(o)}</option>)}
        </select>
      )}
      {item.type === 'MULTI_SELECT' && (
        <div role="group" {...named}>
          {(item.options ?? []).map((o) => (
            <label key={o} style={{ fontWeight: 400, display: 'block' }}>
              <input type="checkbox" style={{ width: 'auto', marginRight: 4 }}
                checked={Array.isArray(value) && value.includes(o)}
                onChange={(e) => {
                  const arr = Array.isArray(value) ? [...value] : [];
                  onChange(e.target.checked ? [...arr, o] : arr.filter((x) => x !== o));
                }} />
              {humanizeOption(o)}
            </label>
          ))}
        </div>
      )}
      {(item.type === 'TEXT' || item.type === 'PHONE' || item.type === 'EMAIL')
        && item.id !== AGENT_NAME_ITEM_ID && item.id !== SELLER_NAME_ITEM_ID
        && !isContactBinding(item.fieldBinding) && (
        <input {...named} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />
      )}
      {item.type === 'LONG_TEXT' && (
        <textarea {...named} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />
      )}
      {(item.type === 'NUMBER' || item.type === 'CURRENCY') && (
        <input {...named} inputMode="decimal" placeholder={item.type === 'CURRENCY' ? '$' : ''}
          value={(value as string | number) ?? ''} onChange={(e) => onChange(e.target.value)} />
      )}
      {item.type === 'DATE' && (
        <input {...named} type="date" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />
      )}
      {item.type === 'DATETIME' && (
        <input {...named} type="datetime-local" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />
      )}
      {item.id === 's_owes' && value === 'FREE_AND_CLEAR' && (
        <div className="small muted">↳ Recorded as free and clear — the seller's statement, not a title search.</div>
      )}
      {upgradeEcho && (
        <div className="small upgrade-echo" role="status">
          <span aria-hidden="true">↳ </span>{upgradeEcho}
        </div>
      )}
    </div>
  );
}

type ContactBinding = 'contact.phone' | 'contact.email';
function isContactBinding(binding: string | undefined): binding is ContactBinding {
  return binding === 'contact.phone' || binding === 'contact.email';
}

/**
 * A phone or email asked for on the call, written to the contact as soon as it is typed.
 *
 * The answer is still recorded on the call like any other; what changes is that the contact
 * card does not wait for the end-of-call confirmation to show it. Commit happens on blur or
 * Enter, never per keystroke, so a half-typed number is never written to the record, and the
 * line underneath says which record it landed on rather than doing it silently.
 */
function ContactSyncField({ binding, value, onChange, onSync, named }: {
  binding: ContactBinding;
  value: string;
  onChange: (v: AnswerValue) => void;
  onSync?: (binding: ContactBinding, value: string) => Promise<string | null>;
  named: { 'aria-label': string };
}) {
  const [draft, setDraft] = useState(value);
  const [status, setStatus] = useState<'' | 'saving' | 'synced' | 'error'>('');
  const [message, setMessage] = useState('');
  useEffect(() => { setDraft(value); }, [value]);
  const latest = useRef({ draft, value });
  latest.current = { draft, value };

  const commit = async () => {
    const { draft: typed, value: stored } = latest.current;
    const next = typed.trim();
    if (next === stored.trim()) return;
    onChange(next);
    if (!next || !onSync) return;
    const looksRight = binding === 'contact.email'
      ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)
      : next.replace(/\D/g, '').length >= 10;
    if (!looksRight) {
      setStatus('error');
      setMessage(binding === 'contact.email'
        ? 'Recorded on the call, but it does not look like an email address so the contact was not changed.'
        : 'Recorded on the call, but it does not look like a full phone number so the contact was not changed.');
      return;
    }
    setStatus('saving');
    try {
      const where = await onSync(binding, next);
      if (where) { setStatus('synced'); setMessage(where); }
      else { setStatus('error'); setMessage('Recorded on the call. No contact is linked to write it to yet.'); }
    } catch (e) {
      setStatus('error');
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <input
        {...named}
        type={binding === 'contact.email' ? 'email' : 'tel'}
        inputMode={binding === 'contact.email' ? 'email' : 'tel'}
        value={draft}
        disabled={status === 'saving'}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          void commit();
          (e.target as HTMLInputElement).blur();
        }}
      />
      {status === 'saving' && <div className="small muted">Saving…</div>}
      {status === 'synced' && <div className="small notice ok" role="status">{message}</div>}
      {status === 'error' && <div className="small notice warn" role="status">{message}</div>}
      {status === '' && <div className="small muted">↳ saved to the contact card as you type it</div>}
    </>
  );
}

/**
 * A name question — "Agent name", "Seller name" — rendered against the contact already on
 * the record rather than as an empty box.
 *
 * The name is already there — the operator is confirming it, not re-keying it — so the
 * primary control is a checkbox that records the contact's name as the answer in one click.
 * The text box below is for the case the checkbox exists to expose: the person on the phone
 * is not who the list said. A correction typed there is written back to the contact, so the
 * two never quietly disagree, and the card says so rather than doing it silently.
 *
 * With no contact linked in that role, this degrades to the plain text box it replaced, plus
 * a line saying why there is nothing to confirm against.
 */
function ContactNameField({ value, onChange, contact: agent, onRename, roleLabel, named }: {
  value: string;
  onChange: (v: AnswerValue) => void;
  contact: LinkedAgent | null;
  onRename?: (name: string) => Promise<void>;
  /** How the missing-contact line names the role: "listing agent", "seller". */
  roleLabel: string;
  named: { 'aria-label': string };
}) {
  const [draft, setDraft] = useState(value);
  const [status, setStatus] = useState<'' | 'saving' | 'synced' | 'error'>('');
  const [message, setMessage] = useState('');

  // Follow the record when it changes elsewhere — a rename from the Contacts tab, or the
  // answer arriving with a resumed call session.
  useEffect(() => { setDraft(value); }, [value]);

  // Read through a ref rather than the closure: blur can land in the same tick as the last
  // keystroke, and a commit built on the previous render's `draft` would decide nothing had
  // been typed and quietly drop the correction.
  const latest = useRef({ draft, value });
  latest.current = { draft, value };

  if (!agent) {
    return (
      <>
        <input {...named} value={draft}
          onChange={(e) => { setDraft(e.target.value); onChange(e.target.value); }} />
        <div className="small muted">
          No {roleLabel} is linked to this property yet. Add one under Owner &amp; Contacts
          and this field will confirm against it.
        </div>
      </>
    );
  }

  const matches = value.trim() !== '' && value.trim() === agent.name.trim();

  const commit = async () => {
    const { draft: typed, value: stored } = latest.current;
    const next = typed.trim();
    // Nothing typed. Tabbing through the field must never rewrite the contact — and a stale
    // answer left by an earlier call is exactly the value that would otherwise be committed
    // as this call's correction.
    if (next === stored.trim()) return;
    onChange(next);
    if (!next || next === agent.name.trim() || !onRename) return;
    setStatus('saving');
    try {
      await onRename(next);
      setStatus('synced');
      setMessage(`Updated in Owner & Contacts — was “${agent.name}”.`);
    } catch (e) {
      setStatus('error');
      setMessage(e instanceof Error ? e.message : String(e));
      setDraft(stored);
    }
  };

  return (
    <>
      <label className="agent-confirm" style={{ fontWeight: 400 }}>
        <input
          type="checkbox"
          style={{ width: 'auto', marginRight: 6 }}
          checked={matches}
          onChange={(e) => {
            const next = e.target.checked ? agent.name : '';
            setDraft(next);
            onChange(next);
            setStatus('');
          }}
        />
        <span><strong>{agent.name}</strong> — as listed in Owner &amp; Contacts</span>
      </label>
      <input
        {...named}
        value={draft}
        placeholder={agent.name}
        disabled={status === 'saving'}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          void commit();
          (e.target as HTMLInputElement).blur();
        }}
      />
      {status === 'saving' && <div className="small muted">Saving…</div>}
      {status === 'synced' && <div className="small notice ok" role="status">{message}</div>}
      {status === 'error' && <div className="small notice error" role="alert">{message}</div>}
      {status === '' && (
        <div className="small muted">
          Typing a different name here updates the contact as well.
        </div>
      )}
    </>
  );
}

/**
 * The two conversation-path buttons (D-152).
 *
 * Real toggle buttons in a named group: the open one says so in words ("open") as well as in
 * colour, `aria-pressed` carries it to a screen reader, and a polite live region announces
 * the switch. A path that already holds answers says how many, so a caller who explored the
 * other path can see it was not lost. Nothing is chosen until the caller chooses.
 *
 * D-154: above the buttons, what the quick qualification says — which path to lead with and why,
 * or the question still to ask — and the suggested path is marked "suggested". Seller Finance is
 * disabled while the owner's debt rule rules it out (unless it is already open, so its answers
 * stay readable), with the reason in words. A suggestion never opens anything.
 */
function PathChooser({ active, counts, disabled, disabledReason, onChoose, announcement, qualification }: {
  active: ConversationPath | undefined;
  counts: Record<ConversationPath, number>;
  disabled: boolean;
  disabledReason: string;
  onChoose: (path: ConversationPath) => void;
  announcement: string;
  qualification?: SellerQualification | null;
}) {
  const financeBlocked = qualification?.financeAvailability === 'UNAVAILABLE';
  return (
    <div className="path-chooser">
      <div className="path-chooser-label" id="path-chooser-label">Choose a conversation path</div>
      {qualification && (
        <div className="path-guidance small" role="status" aria-live="polite">
          {qualification.suggested
            ? <><strong>Lead with {pathLabel(qualification.suggested)}.</strong> {qualification.suggestionReason}</>
            : qualification.suggestionReason}
          {qualification.financeAvailability !== 'AVAILABLE' && (
            <div className={`path-finance-${qualification.financeAvailability.toLowerCase()}`}>
              {financeBlocked ? 'Seller Finance unavailable: ' : 'Seller Finance pending: '}{qualification.financeReason}
            </div>
          )}
        </div>
      )}
      <div className="path-chooser-buttons" role="group" aria-labelledby="path-chooser-label">
        {CONVERSATION_PATHS.map(({ id, label }) => {
          const isOpen = active === id;
          const n = counts[id];
          const blocked = id === 'SELLER_FINANCE' && financeBlocked && !isOpen;
          const suggested = qualification?.suggested === id;
          return (
            <button key={id} type="button" disabled={disabled || blocked}
              className={`path-button${isOpen ? ' open' : ''}${suggested ? ' suggested' : ''}`}
              aria-pressed={isOpen}
              onClick={() => onChoose(id)}>
              <span className="path-button-label">{isOpen && <span aria-hidden="true">✓ </span>}{label}</span>
              <span className="path-button-meta">
                {isOpen ? 'open'
                  : blocked ? `unavailable — debt stays${n > 0 ? ` · ${n} answer${n === 1 ? '' : 's'} kept` : ''}`
                    : n > 0 ? `${n} answer${n === 1 ? '' : 's'} kept${suggested ? ' · suggested' : ''}`
                      : suggested ? 'suggested' : 'not opened'}
              </span>
            </button>
          );
        })}
      </div>
      {!active && !disabled && (
        <p className="small muted path-chooser-hint">
          Pick one to open its questions. Choosing a path records nothing about the seller — you
          can switch back and forth, and every answer is kept.
        </p>
      )}
      {disabled && disabledReason && <p className="small muted path-chooser-hint">{disabledReason}</p>}
      <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
    </div>
  );
}

/**
 * What the shared opening already established, at the top of the open path — so neither path
 * asks for the price, the timing or what is owed a second time. Each figure is labelled as what
 * it is: the seller's number, not an agreed one; their statement, not a verified fact.
 *
 * D-154: the price falls back to the asking price already on the property, marked as not yet
 * confirmed, and keeps it visible beside the seller's own number when the two differ; what is
 * owed is the structured debt answer.
 */
function FromTheOpening({ answers, path, onOpenTab, property, qualification }: {
  answers: Record<string, AnswerValue>;
  path: ConversationPath;
  onOpenTab?: (tab: 'analysis' | 'offers') => void;
  property: Property;
  qualification?: SellerQualification | null;
}) {
  const text = (id: string) => (isAnswered(answers[id]) ? String(answers[id]).trim() : '');
  const askingCents = readCents(answers.s_price);
  const onFileCents = property.askingPriceCents.value;
  const onFile = onFileCents !== null ? formatCents(onFileCents) : '';
  const onFileFrom = provenanceDetail(property.askingPriceCents);
  const price = askingCents !== null
    ? `${formatCents(askingCents)} — their number, not agreed${onFileCents !== null && onFileCents !== askingCents ? ` (on file: ${onFile})` : ''}`
    : text('s_price') || (onFile ? `${onFile} on file${onFileFrom ? ` (${onFileFrom})` : ''} — not confirmed with them yet` : '');
  const occupancy = text('s_occupancy');
  const rows: [string, string][] = [
    ['Their asking price', price],
    ['Timing', text('s_timeframe')],
    ['Owed, as they stated it', qualification?.debtSummary || text('s_payoff')],
    ['Occupancy', occupancy ? humanizeOption(occupancy) : ''],
    ['Cash or monthly', text('s_pay_pref') ? humanizeOption(text('s_pay_pref')) : ''],
  ];
  return (
    <div className="path-context">
      <div className="path-context-title">From the opening</div>
      <dl className="path-context-list">
        {rows.map(([label, value]) => (
          <div key={label} className="path-context-row">
            <dt>{label}</dt>
            <dd>{value || <span className="muted">not recorded yet</span>}</dd>
          </div>
        ))}
      </dl>
      {path === 'CASH_OFFER' && (
        <p className="small muted" style={{ margin: '6px 0 0' }}>
          The calculated estimate (MAO) is on the Deal Workspace. Nothing here records an offer —
          a number you propose is recorded on the Offers tab.
        </p>
      )}
      {path === 'SELLER_FINANCE' && (
        <p className="small muted" style={{ margin: '6px 0 0' }}>
          This path records what was discussed. The workspace does not price seller-finance
          terms yet, so nothing here makes a proposal financially qualified.
        </p>
      )}
      {onOpenTab && (
        <div className="row" style={{ marginTop: 6 }}>
          {path === 'CASH_OFFER' && (
            <button type="button" className="btn small" onClick={() => onOpenTab('analysis')}>Open offer analysis</button>
          )}
          <button type="button" className="btn small" onClick={() => onOpenTab('offers')}>Record an offer…</button>
        </div>
      )}
    </div>
  );
}

/**
 * The operator's favourited resources, pinned into the live call. A LINK opens in a new tab;
 * a FILE opens its locally-stored copy in the browser's viewer. Collapsed by default so it
 * never competes with the script, and reactive to the Resource Library — starring one there
 * makes it appear here without a reload.
 */
function CallResources() {
  const { data: favorites } = useQuery(listFavorites, [], ['resources']);
  const [error, setError] = useState('');
  const favs = favorites ?? [];
  const openFav = async (r: Resource) => {
    setError('');
    try { await openResource(r); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <details className="call-resources">
      <summary className="call-resources-title">★ Favorite resources{favs.length ? ` (${favs.length})` : ''}</summary>
      {favs.length === 0 ? (
        <p className="small muted" style={{ margin: '6px 2px 0' }}>
          Star a script, contract or tool in the Resource Library and it appears here for
          one-click access during a call.
        </p>
      ) : (
        <ul className="call-resource-list">
          {favs.map((r) => (
            <li key={r.id}>
              <button type="button" className="call-resource" onClick={() => openFav(r)} title={`Open ${r.title}`}>
                <Icon name={CATEGORY_META[r.category].icon as IconName} size={13} />
                <span className="call-resource-title">{r.title}</span>
                <span className="muted small call-resource-meta">
                  {r.kind === 'LINK' ? linkLabel(r.url) : r.hasFile ? 'PDF' : 'not imported'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <div className="notice error small" role="alert" style={{ marginTop: 6 }}>{error}</div>}
    </details>
  );
}

function CallSummary({ session, property }: { session: CallSession | null; property: Property }) {
  if (!session) return <p className="muted small">Start a call to build a summary.</p>;
  const cat = (label: string, c: MctpCategory) => (
    <div className="script-item" key={label}>
      <div className="prompt">{label}</div>
      {c.summary ? <p style={{ margin: 0 }}>{c.summary}</p> : <p className="muted small" style={{ margin: 0 }}>Not captured yet</p>}
      <div className="row small" style={{ marginTop: 4 }}>
        <EvidenceBadge status={c.evidenceStatus} />
        {c.confidence && <span className="badge neutral">confidence: {c.confidence}</span>}
      </div>
    </div>
  );
  return (
    <div>
      <p className="small muted">MCTP snapshot for {property.address1} (edit on the Conversation tab)</p>
      {cat('Motivation', session.mctp.motivation)}
      {cat('Condition', session.mctp.condition)}
      {cat('Timeframe', session.mctp.timeframe)}
      {cat('Price', session.mctp.price)}
      <div className="script-item">
        <div className="prompt">Best next step</div>
        <p style={{ margin: 0 }}>{session.mctp.bestNextStep || <span className="muted small">Not set</span>}</p>
      </div>
      <PathsDiscussed session={session} />
    </div>
  );
}


/**
 * With no call running, the drawer shows the notes from the most recent completed call rather
 * than an empty box — the first thing an operator wants before dialling again is what was said
 * last time.
 */
function LastCallNotes({ propertyId }: { propertyId: string }) {
  const { data: last } = useQuery(async () => {
    const all = await repos.callSessions.getAll();
    return all
      .filter((s) => s.propertyId === propertyId && s.status === 'COMPLETED')
      .sort((a, b) => (b.endedAt || b.startedAt).localeCompare(a.endedAt || a.startedAt))[0];
  }, [propertyId], ['callSessions']);

  if (!last) return null;
  return (
    <section className="call-notes past">
      <h3>Notes from the last call</h3>
      <p className="small muted">
        {formatDateTime(last.endedAt || last.startedAt)}
        {last.outcomes.length > 0 && ` · ${last.outcomes.map(labelForOutcome).join(', ')}`}
      </p>
      {last.rawNotes.trim()
        ? <pre className="call-notes-readonly">{last.rawNotes}</pre>
        : <p className="small muted">No call notes were recorded.</p>}
    </section>
  );
}
