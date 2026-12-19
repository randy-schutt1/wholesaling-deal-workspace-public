// The Property Deal Workspace — the operator's live command centre while a seller or listing
// agent is on the phone.
//
// The next action sits in the header beside the action buttons, so it is on screen whichever
// tab is open. The default view below it is the three-column call workspace: facts and
// contacts on the left, the repair evidence and the estimate it drives in the middle, the
// economics on the right, with the call script in a drawer that never covers the numbers. The deeper record tabs (photos, offers, timeline,
// the full comps and repair editors) stay where they were — this page changed what opens
// first, not what exists.
//
// Everything the operator needs mid-call is reachable without leaving: launch the call, open
// the script, capture what they hear, re-underwrite it, set the next action, and step to the
// next property in the filtered list they came from.

import { DeadAttemptField, DeadReasonField } from '../../components/DeadReasonField';
import { resolveDeadReason } from '../../domain/deadReason';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useConfig, useQuery } from '../../app/hooks';
import { useCallerName } from '../../app/useCallerName';
import { repos } from '../../storage/repositories/repos';
import { contactFullName, splitFullName, touch } from '../../domain/factories';
import { changeStage, setDoNotContact, setPropertyArchived } from '../../services/propertyService';
import { markDeadFromProperty } from '../../services/callService';
import { DeletePropertyDialog } from './components/DeletePropertyDialog';
import { appendTimelineEvent } from '../../services/timelineService';
import { applyConditionAnswer } from '../../services/dealWorkspaceService';
import { saveCallProgress, buildBindingApplications, type BindingApplication } from '../../services/callService';
import type { CallOutcome, CallSession, Contact, FollowUpTask, Property, Stage } from '../../domain/types';
import { Modal, ConfirmDialog } from '../../components/ui';
import PhotosTab from './tabs/PhotosTab';
import OverviewTab from './tabs/OverviewTab';
import PropertyListingTab from './tabs/PropertyListingTab';
import ContactsTab from './tabs/ContactsTab';
import ConversationTab from './tabs/ConversationTab';
import CompsArvTab from './tabs/CompsArvTab';
import RepairsTab from './tabs/RepairsTab';
import OfferAnalysisTab from './tabs/OfferAnalysisTab';
import OffersTab from './tabs/OffersTab';
import FollowUpTab from './tabs/FollowUpTab';
import TimelineTab from './tabs/TimelineTab';
import ScriptDrawer from '../conversations/ScriptDrawer';
import StartCallModal from '../conversations/StartCallModal';
import CallOutcomeDialog from '../conversations/CallOutcomeDialog';
import { useReturnFromDialer } from '../conversations/useReturnFromDialer';
import ScheduleFollowUpModal from '../follow-up/ScheduleFollowUpModal';
import CompleteFollowUpModal from '../follow-up/CompleteFollowUpModal';
import DraftEmailModal from '../communications/DraftEmailModal';
import PropertyForm from './PropertyForm';
import DealWorkspace, { type WorkspaceCallbacks } from './workspace/DealWorkspace';
import PropertyHeader from './workspace/PropertyHeader';
import DealMilestones from '../progress/DealMilestones';
import LeadStatusBar from './workspace/LeadStatusBar';
import PipelineProgress from './workspace/PipelineProgress';
import DealSummaryBar from './workspace/DealSummaryBar';
import PropertyNavigation from './workspace/PropertyNavigation';
import EmailRecipientPicker, { NoEmailNotice, recipientsFor, type EmailRecipient } from './workspace/EmailAction';
import { saveContactField, type ContactEntry } from './workspace/ContactsCard';
import DispositionTab from './tabs/DispositionTab';
import ContractTab from './tabs/ContractTab';
import DocumentsTab from './tabs/DocumentsTab';
import { NO_NEIGHBOURS, resolveNeighbours } from './listContext';
import './workspace/workspace.css';

/**
 * Five modes over the twelve panels (D-080).
 *
 * Twelve equal tabs made every panel look equally likely to be the next thing to do, so the
 * operator picked a feature before picking a step. The panels themselves are unchanged and
 * every one is still one click from its mode; what changed is that the first choice is now
 * between five kinds of work rather than twelve places.
 *
 * `?tab=` remains the URL contract and the mode is derived from it, so every existing deep
 * link, every saved next/previous position and every old bookmark still resolves — there is
 * no redirect here because nothing moved.
 */
const MODES = [
  ['call', 'Call', ['workspace', 'contacts', 'conversation']],
  ['analysis', 'Analysis', ['comps', 'repairs', 'analysis', 'strategy']],
  // Under contract, then dispose to a buyer, then close — one phase of work, so the contract
  // panel joins the buyers it will be assigned to rather than taking a mode of its own (D-100).
  ['disposition', 'Disposition', ['disposition', 'contract']],
  ['activity', 'Activity', ['offers', 'followup', 'timeline']],
  // The record of the asset: its facts, its pictures, and its paperwork.
  ['property', 'Property', ['property', 'photos', 'documents']],
] as const;

const TABS = [
  ['workspace', 'Call Workspace'], ['contacts', 'Contacts'], ['conversation', 'Conversation'],
  ['comps', 'Comps & ARV'], ['repairs', 'Repairs'], ['analysis', 'Offer Analysis'],
  ['strategy', 'Strategy'],
  ['disposition', 'Matched Buyers'],
  ['contract', 'Contract & Closing'],
  ['offers', 'Offers & Communications'], ['followup', 'Follow-Up'], ['timeline', 'History'],
  ['property', 'Property & Listing'], ['photos', 'Photos'], ['documents', 'Documents'],
] as const;

export type TabKey = (typeof TABS)[number][0];
type ModeKey = (typeof MODES)[number][0];

const TAB_LABELS = new Map<string, string>(TABS.map(([k, l]) => [k, l]));

/** Which mode owns a panel. Unknown keys fall back to Call, whose first panel is the default. */
function modeForTab(tab: string): ModeKey {
  return MODES.find(([, , tabs]) => (tabs as readonly string[]).includes(tab))?.[0] ?? 'call';
}

export default function WorkspacePage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const cfg = useConfig();
  const tab = (params.get('tab') ?? 'workspace') as TabKey;
  const activeMode = modeForTab(tab);
  const [, activeModeLabel, modeTabs] = MODES.find(([k]) => k === activeMode)!;
  const op = cfg?.currentOperatorId ?? 'op-owner';

  const { data: property, error, loading } = useQuery(() => repos.properties.get(id), [id], ['properties']);
  const [activeSession, setActiveSession] = useState<CallSession | null>(null);
  // A hand-made Upgrade Needs tick, relayed to the script drawer so "Items to cite" follows it.
  const [upgradeToggle, setUpgradeToggle] = useState<{ categoryId: string; needed: boolean; seq: number } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(() => window.innerWidth > 1024);
  const [drawerWidth, setDrawerWidth] = useState<number>(() => Number(localStorage.getItem('wdw-drawer-w')) || 380);
  const [milestoneKind,setMilestoneKind] = useState<'contracts'|'closings'|null>(null);
  const [showStartCall, setShowStartCall] = useState(false);
  const [showEndCall, setShowEndCall] = useState(false);
  // The `tel:` handoff, and how long the operator was away from the window after it. See
  // useReturnFromDialer: this is an inference about a call ending, never an observation of one.
  const [dialedAt, setDialedAt] = useState<number | null>(null);
  const [awayMs, setAwayMs] = useState<number | null>(null);
  const [endCallBindings, setEndCallBindings] = useState<BindingApplication[]>([]);
  // A follow-up can be opened for the property in general (contactId '') or preselected to a
  // specific contact — the "Follow up" button on the owner's row schedules a seller task.
  const [followUp, setFollowUp] = useState<{ contactId: string } | null>(null);
  const [completingTask, setCompletingTask] = useState<FollowUpTask | null>(null);
  const [emailTarget, setEmailTarget] = useState<{ contactId?: string; email?: string } | null>(null);
  const [pickingRecipient, setPickingRecipient] = useState(false);
  const [noEmail, setNoEmail] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [showDead, setShowDead] = useState(false);
  const [showDnc, setShowDnc] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deadReason, setDeadReason] = useState('');
  const [deadComment, setDeadComment] = useState('');
  // The dead-mark attempt (D-149). Default OFF: most dead-marks are screening, not a dial.
  const [deadAttempted, setDeadAttempted] = useState(false);
  const [deadOutcome, setDeadOutcome] = useState('NO_ANSWER');
  const [actionError, setActionError] = useState('');
  /** Bumped when a call summary is appended, so the Notes textarea reloads from the record. */
  const [notesSignal, setNotesSignal] = useState(0);
  /** Bumped when a script answer moves an Upgrade Need, so the workspace re-reads its state. */
  const [upgradeSignal, setUpgradeSignal] = useState(0);

  const setTab = useCallback((t: TabKey) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  }, [params, setParams]);

  // Contacts and open tasks are read here rather than inside each card, so the header, the
  // contacts card and the tasks card are always looking at the same rows.
  const { data: contactEntries } = useQuery<ContactEntry[]>(async () => {
    const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === id);
    const contacts = await Promise.all(roles.map((r) => repos.contacts.get(r.contactId)));
    return roles
      .map((role, i) => ({ role, contact: contacts[i] }))
      .filter((x): x is ContactEntry => !!x.contact);
  }, [id], ['propertyContactRoles', 'contacts']);

  const { data: tasks } = useQuery(async () =>
    (await repos.followUpTasks.getAll()).filter((t) => t.propertyId === id),
  [id], ['followUpTasks']);

  // Previous/Next walk the operator's own filtered, sorted result set — rebuilt from their
  // saved filters when this tab has no remembered list, so the buttons work however the
  // property was reached. Re-runs when a property is added or removed, not on every write.
  const { data: neighbours } = useQuery(() => resolveNeighbours(id), [id], ['properties']);

  // Resume an in-progress/incomplete session if one exists — once per property, from the
  // first read for that property. The query keeps its last rows on screen while a write
  // refetches underneath, so right after a call completes (or the route changes) the rows
  // can still be a moment stale; adopting from them again would revive the session that was
  // just ended, or carry another property's call across. Tagging the rows with the id they
  // were read for and resuming only once closes both doors.
  const { data: openSessions } = useQuery(async () => {
    const all = await repos.callSessions.getAll();
    return { propertyId: id, sessions: all.filter((s) => s.propertyId === id && s.status !== 'COMPLETED') };
  }, [id], ['callSessions']);
  const resumedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!openSessions || openSessions.propertyId !== id || resumedFor.current === id) return;
    resumedFor.current = id;
    if (!activeSession && openSessions.sessions.length > 0) {
      setActiveSession([...openSessions.sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]!);
    }
  }, [openSessions, activeSession, id]);

  // Everything scoped to the record we are leaving is dropped when the id changes: the live
  // call, and every dialog opened *about* that property. Each of these acts on whatever the
  // page is currently showing, so a "Mark dead" or "Log a closing" left open across a
  // Previous/Next would land on the wrong address. Keyed on identity rather than unmount,
  // because the page does not unmount when only the id in the route changes.
  useEffect(() => {
    setActiveSession(null); resumedFor.current = null;
    setShowStartCall(false); setShowEndCall(false); setEndCallBindings([]);
    setFollowUp(null); setCompletingTask(null);
    setEmailTarget(null); setPickingRecipient(false); setNoEmail(false);
    setShowEdit(false); setShowDead(false); setShowDnc(false); setDeadReason('');
    setMilestoneKind(null); setActionError('');
    setUpgradeToggle(null);
  }, [id]);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (activeSession && activeSession.status === 'IN_PROGRESS') { e.preventDefault(); }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [activeSession]);

  const updateSession = useMemo(() => (patch: Partial<CallSession>) => {
    setActiveSession((s) => {
      if (!s) return s;
      const next = { ...s, ...patch };
      // The failure used to be swallowed, which meant a script answer captured mid-call could
      // silently fail to store while staying on screen. The operator is on the phone and will
      // not retype what they already heard, so the only honest option is to say so. The
      // handlers run in a microtask, outside this updater.
      void saveCallProgress(next, op).then(
        () => setActionError(''),
        (e: unknown) => setActionError(
          `That call answer was not saved: ${e instanceof Error ? e.message : String(e)}. `
          + 'It is on screen but not stored — re-enter it before ending the call.',
        ),
      );
      return next;
    });
  }, [op]);

  /** Call Notes are saved through the session repository, and report failures honestly. */
  const saveCallNotes = useCallback(async (notes: string) => {
    if (!activeSession) return;
    const next = { ...activeSession, rawNotes: notes };
    setActiveSession(next);
    await saveCallProgress(next, op);
  }, [activeSession, op]);

  const contactName = useCallback((contactId: string) =>
    contactFullName((contactEntries ?? []).find((e) => e.contact.id === contactId)?.contact),
  [contactEntries]);

  // The listing agent, so the call script can confirm the name already on file rather than
  // asking the operator to type it a second time and letting the two drift apart.
  const listingAgent = useMemo(() => {
    const entry = (contactEntries ?? []).find((e) => e.role.role === 'LISTING_AGENT');
    return entry ? { id: entry.contact.id, name: contactFullName(entry.contact) } : null;
  }, [contactEntries]);

  /**
   * A building-system answer on the call ticks (or clears) the matching Upgrade Need.
   *
   * Owned here rather than in the workspace card because the drawer stays open across every
   * tab: the operator can be on Photos, with `DealWorkspace` unmounted, and the answer still
   * has to reach the record. The card re-reads its state from `upgradeSignal` when it is
   * mounted. Returns the sentence the drawer echoes back, since the checkbox it moved is in
   * another column and may not be on screen.
   */
  const applyConditionToUpgrades = useCallback(async (itemId: string, answer: unknown) => {
    if (!property) return null;
    try {
      const result = await applyConditionAnswer({ property, itemId, answer, operatorId: op });
      if (!result) return null;
      if (result.changed) setUpgradeSignal((n) => n + 1);
      const name = result.effect.categoryLabel;
      switch (result.outcome) {
        case 'MARKED': return `Marked ${name} in Upgrade Needs.`;
        case 'CLEARED': return `Cleared ${name} from Upgrade Needs.`;
        case 'ALREADY_MARKED': return `${name} is already marked in Upgrade Needs.`;
        // Deliberately left alone: a judgement the operator made themselves is not the
        // script's to overrule, so say what was kept rather than pretending nothing happened.
        case 'KEPT_MANUAL': return `${name} was marked by hand — left as it is.`;
        case 'NOT_MARKED': return `${name} is not marked in Upgrade Needs.`;
      }
    } catch {
      // The answer itself is already saved; a failed tick must not look like a failed answer.
      return null;
    }
  }, [property, op]);

  // The seller, for the same reason: the LeadZolo lead arrives with the owner's name on it,
  // so the opening line reads it out and the script confirms it rather than asking for it.
  // Falls back to the primary contact — an imported owner is not always filed under SELLER.
  const seller = useMemo(() => {
    const entries = contactEntries ?? [];
    const entry = entries.find((e) => e.role.role === 'SELLER')
      ?? entries.find((e) => e.role.role === 'CO_OWNER')
      ?? entries.find((e) => e.role.isPrimary);
    return entry
      ? { id: entry.contact.id, name: contactFullName(entry.contact), firstName: entry.contact.firstName }
      : null;
  }, [contactEntries]);

  /** A corrected agent name from the script, written back onto the contact record. */
  const renameListingAgent = useCallback(async (name: string) => {
    if (!listingAgent) return;
    const fresh = await repos.contacts.getOrThrow(listingAgent.id);
    const previous = contactFullName(fresh);
    // Provenance moves with the value: a name corrected on a call is REPORTED by the person
    // who said it, whatever the imported list originally claimed.
    await repos.contacts.put(touch({
      ...fresh,
      ...splitFullName(name),
      provenance: {
        ...fresh.provenance,
        evidenceStatus: 'REPORTED',
        sourceName: 'Corrected on a call',
        observedAt: new Date().toISOString(),
        enteredBy: op,
      },
    }, op));
    await appendTimelineEvent({
      propertyId: id, operatorId: op, eventType: 'FIELD_VALUE_UPDATED',
      summary: `Listing agent name corrected on a call: ${previous || '(unnamed)'} → ${name}`,
      linkedEntityType: 'contact', linkedEntityId: listingAgent.id,
    });
  }, [listingAgent, id, op]);

  /** The same, for a seller name corrected on the call. */
  const renameSeller = useCallback(async (name: string) => {
    if (!seller) return;
    const fresh = await repos.contacts.getOrThrow(seller.id);
    const previous = contactFullName(fresh);
    await repos.contacts.put(touch({
      ...fresh,
      ...splitFullName(name),
      provenance: {
        ...fresh.provenance,
        evidenceStatus: 'REPORTED',
        sourceName: 'Corrected on a call',
        observedAt: new Date().toISOString(),
        enteredBy: op,
      },
    }, op));
    await appendTimelineEvent({
      propertyId: id, operatorId: op, eventType: 'FIELD_VALUE_UPDATED',
      summary: `Seller name corrected on a call: ${previous || '(unnamed)'} → ${name}`,
      linkedEntityType: 'contact', linkedEntityId: seller.id,
    });
  }, [seller, id, op]);

  /**
   * What the `{…}` placeholders in the spoken script lines stand for here. The street line
   * rather than the full postal address: "your property on 412 SW 3rd St" is what a person
   * says on the phone, and nobody reads a zip code out loud.
   */
  // `{your name}` is the caller's own name — the signed-in account's, or a real operator name —
  // never a placeholder like "Owner" (D-154). With none, the token stays and the drawer says why.
  const callerName = useCallerName(cfg);
  const scriptTokens = useMemo(() => ({
    sellerName: seller?.name ?? '',
    sellerFirstName: seller?.firstName ?? '',
    agentName: listingAgent?.name ?? '',
    address: property?.address1 ?? '',
    operatorName: callerName.name,
  }), [seller, listingAgent, property, callerName.name]);

  /**
   * A phone or email typed into the script, written straight onto the right contact: the
   * person on the live call when there is one; otherwise the listing agent for the agent
   * script and the owner for the seller script. Returns where it landed, for the drawer.
   */
  const syncContactField = useCallback(async (binding: 'contact.phone' | 'contact.email', value: string) => {
    const entries = contactEntries ?? [];
    let target: Contact | undefined;
    if (activeSession) target = entries.find((e) => e.contact.id === activeSession.contactId)?.contact
      ?? (await repos.contacts.get(activeSession.contactId)) ?? undefined;
    if (!target && activeSession?.scriptAudience !== 'SELLER') target = entries.find((e) => e.role.role === 'LISTING_AGENT')?.contact;
    if (!target) target = (entries.find((e) => e.role.role === 'SELLER') ?? entries.find((e) => e.role.isPrimary) ?? entries[0])?.contact;
    if (!target) return null;
    await saveContactField({
      contact: target, kind: binding === 'contact.phone' ? 'phone' : 'email', value,
      propertyId: id, operatorId: op, sourceName: 'Stated on a call',
    });
    return `Saved to ${contactFullName(target)} in Owner & Contacts.`;
  }, [contactEntries, activeSession, id, op]);

  /** Collect the mapped answers worth offering as record updates when the call ends. */
  const openEndCall = useCallback(async () => {
    if (!activeSession) return;
    const version = activeSession.scriptVersionId
      ? await repos.scriptVersions.get(activeSession.scriptVersionId) : undefined;
    const bindingsByAnswerId: Record<string, string | undefined> = {};
    for (const section of version?.sections ?? []) {
      for (const item of section.items) if (item.fieldBinding) bindingsByAnswerId[item.id] = item.fieldBinding;
    }
    setEndCallBindings(buildBindingApplications(
      activeSession, activeSession.answers, bindingsByAnswerId,
      contactName(activeSession.contactId), op,
    ));
    setShowEndCall(true);
  }, [activeSession, contactName, op]);

  // Coming back from the dialer is the moment the call ended, so the close-out is already open
  // when the operator looks at the screen. The browser is never told about the hang-up — this
  // infers it from the window regaining focus, and says so in the dialog.
  useReturnFromDialer({
    dialedAt,
    enabled: !!activeSession && activeSession.status === 'IN_PROGRESS' && !showEndCall,
    onReturn: (ms) => { setAwayMs(ms); void openEndCall(); },
  });

  // Previous/Next is a walk through one cohort doing one job — comparing repairs across ten
  // leads, or reading comps. Dropping back to the default tab on every step made the
  // operator re-choose the same mode at each record; the work mode travels with them now.
  const goToProperty = useCallback((propertyId: string) => {
    navigate(`/properties/${propertyId}?tab=${tab}`);
    window.scrollTo({ top: 0 });
  }, [navigate, tab]);

  const backToList = useCallback(() => navigate('/properties'), [navigate]);

  if (error) return <div className="content"><div className="notice error">{error}</div></div>;
  // `loading` also goes true on every background refetch (any store write re-runs the
  // query). Gate the placeholder on there being nothing to show, or saving a photo would
  // tear the whole record down and rebuild it.
  if (!property && loading) return <div className="content"><p className="muted">Loading property…</p></div>;
  if (!property) {
    return (
      <div className="content">
        <div className="notice warn">
          <h2>That property is not in this workspace</h2>
          <p>
            No record with id <code>{id}</code> exists in this browser profile. It may have
            been deleted, it may belong to a different device, or the link may have come from
            the dashboard&rsquo;s demo dataset — demo records are illustrative and are never
            written to your workspace.
          </p>
          <button className="btn" onClick={backToList}>Back to properties</button>
        </div>
      </div>
    );
  }

  const setStage = async (to: Stage) => {
    setActionError('');
    if (to === 'UNDER_CONTRACT') { setMilestoneKind('contracts'); return; }
    if (to === 'CLOSED') { setMilestoneKind('closings'); return; }
    if (to === 'DEAD') { setShowDead(true); return; }
    try { await changeStage(property.id, to, op); } catch (e) { setActionError(e instanceof Error ? e.message : String(e)); }
  };

  const entries = contactEntries ?? [];
  const owner = entries.find((e) => e.role.role === 'SELLER' || e.role.isPrimary) ?? entries[0];
  const recipients = recipientsFor(entries);

  const startEmail = () => {
    if (recipients.length === 0) { setNoEmail(true); return; }
    if (recipients.length === 1) {
      setEmailTarget({ contactId: recipients[0]!.contact.id, email: recipients[0]!.email });
      return;
    }
    setPickingRecipient(true);
  };

  const callbacks: WorkspaceCallbacks = {
    onEditProperty: () => setShowEdit(true),
    onOpenAnalysis: () => setTab('analysis'),
    onOpenRepairs: () => setTab('repairs'),
    onOpenComps: () => setTab('comps'),
    onAddContact: () => setTab('contacts'),
    onEditContact: () => setTab('contacts'),
    onCallContact: () => setShowStartCall(true),
    onEmailContact: (entry, email) => setEmailTarget({ contactId: entry.contact.id, email }),
    onStartCall: () => setShowStartCall(true),
    onAddTask: () => setFollowUp({ contactId: '' }),
    onScheduleContactFollowUp: (entry) => setFollowUp({ contactId: entry.contact.id }),
    onCompleteTask: (task) => setCompletingTask(task),
    onViewTasks: () => setTab('followup'),
    onUpgradeToggled: (categoryId, needed) => setUpgradeToggle((prev) => ({ categoryId, needed, seq: (prev?.seq ?? 0) + 1 })),
  };

  return (
    <div className="workspace">
      <div className="workspace-record">
        <div className="content workspace-page" style={{ maxWidth: 'none' }}>
          <DealMilestones key={`${property.id}:${milestoneKind}`} propertyId={property.id} operatorId={op} initialKind={milestoneKind} onDismiss={()=>setMilestoneKind(null)} />
          <PropertyHeader
            property={property}
            ownerName={contactFullName(owner?.contact)}
            ownerRole={owner?.role.role ?? ''}
            tasks={tasks ?? []}
            operators={cfg?.operators ?? []}
            operatorId={op}
            neighbours={neighbours ?? NO_NEIGHBOURS}
            onGoToProperty={goToProperty}
            onBack={backToList}
            onStageChange={(s) => void setStage(s)}
            onCompleteTask={(task) => setCompletingTask(task)}
            onViewTasks={() => setTab('followup')}
            callDisabled={property.doNotContact || !!activeSession}
            actions={{
              onEditProperty: () => setShowEdit(true),
              onSendEmail: startEmail,
              onCall: () => setShowStartCall(true),
              onScheduleFollowUp: () => setFollowUp({ contactId: '' }),
              onViewHistory: () => setTab('timeline'),
              onClassifyStrategy: () => setTab('strategy'),
              onMarkDead: () => setShowDead(true),
              onSetDnc: () => setShowDnc(true),
              onDeleteProperty: () => setShowDelete(true),
              onOpenPhotos: () => setTab('photos'),
              onRunAnalysis: () => setTab('analysis'),
            }}
          />

          <LeadStatusBar property={property} operatorId={op}
            onMarkDead={(reason) => { setDeadReason(reason); setShowDead(true); }} />

          <PipelineProgress stage={property.stage} onChange={(s) => void setStage(s)} />

          {/* Sticky, so the decision survives a scroll through comps or a buyer list. */}
          <DealSummaryBar property={property} operatorId={op} />

          {actionError && <div className="notice error" role="alert">{actionError}</div>}

          <div className="tabs wk-modes" role="tablist" aria-label="Workspace mode">
            {MODES.map(([key, label, tabs]) => (
              <button key={key} role="tab" aria-selected={activeMode === key}
                className={activeMode === key ? 'active' : ''}
                onClick={() => setTab(tabs[0] as TabKey)}>{label}</button>
            ))}
          </div>
          {/* The panels of the current mode. A mode holding one panel needs no second row —
              the mode button already selected it. */}
          {modeTabs.length > 1 && (
            <div className="tabs wk-mode-tabs" role="tablist" aria-label={`${activeModeLabel} panels`}>
              {modeTabs.map((key) => (
                <button key={key} role="tab" aria-selected={tab === key}
                  className={tab === key ? 'active' : ''}
                  onClick={() => setTab(key as TabKey)}>{TAB_LABELS.get(key)}</button>
              ))}
            </div>
          )}

          {tab === 'workspace' && cfg && (
            <DealWorkspace
              property={property}
              config={cfg}
              operatorId={op}
              contacts={entries}
              notesSignal={notesSignal}
              upgradeSignal={upgradeSignal}
              callbacks={callbacks}
            />
          )}
          {/* Deal strategy and the current recommendation predate this redesign and have no
              home in the three-column call layout. They stay a click away rather than being
              dropped for a visual match. */}
          {tab === 'strategy' && <OverviewTab property={property} operatorId={op} />}
          {tab === 'property' && <PropertyListingTab property={property} operatorId={op} />}
          {tab === 'contacts' && <ContactsTab property={property} operatorId={op} />}
          {tab === 'conversation' && (
            <ConversationTab property={property} operatorId={op}
              activeSession={activeSession} setActiveSession={setActiveSession} updateSession={updateSession}
              onStartCall={() => setShowStartCall(true)} />
          )}
          {tab === 'photos' && <PhotosTab property={property} operatorId={op} />}
          {tab === 'comps' && <CompsArvTab property={property} operatorId={op} />}
          {tab === 'repairs' && <RepairsTab property={property} operatorId={op} />}
          {tab === 'analysis' && <OfferAnalysisTab property={property} operatorId={op} />}
          {tab === 'offers' && <OffersTab property={property} operatorId={op} onDraftEmail={startEmail} />}
          {tab === 'followup' && <FollowUpTab property={property} operatorId={op} onSchedule={() => setFollowUp({ contactId: '' })} />}
          {tab === 'timeline' && <TimelineTab property={property} operatorId={op} />}
          {tab === 'disposition' && <DispositionTab property={property} operatorId={op} />}
          {tab === 'contract' && <ContractTab property={property} operatorId={op} />}
          {tab === 'documents' && <DocumentsTab property={property} operatorId={op} />}

          <PropertyNavigation neighbours={neighbours ?? NO_NEIGHBOURS} onBack={backToList} onGo={goToProperty} />
        </div>
      </div>

      <ScriptDrawer property={property} session={activeSession} updateSession={updateSession}
        width={drawerWidth} onResize={(w) => { setDrawerWidth(w); localStorage.setItem('wdw-drawer-w', String(w)); }}
        open={drawerOpen} onToggle={() => setDrawerOpen((o) => !o)} operatorId={op}
        onStartCall={() => setShowStartCall(true)}
        onEndCall={() => void openEndCall()}
        saveCallNotes={saveCallNotes}
        linkedAgent={listingAgent}
        onRenameAgent={renameListingAgent}
        linkedSeller={seller}
        onRenameSeller={renameSeller}
        tokens={scriptTokens}
        callerNameSetup={callerName.setup}
        onConditionAnswer={applyConditionToUpgrades}
        onContactField={syncContactField}
        upgradeToggle={upgradeToggle}
        onOpenTab={setTab}
        primaryRole={contactEntries === undefined ? undefined
          : (contactEntries.find((e) => e.role.isPrimary)?.role.role ?? contactEntries[0]?.role.role ?? null)} />

      {showStartCall && (
        <StartCallModal property={property} operatorId={op} onClose={() => setShowStartCall(false)}
          onStarted={(s, meta) => {
            setActiveSession(s); setShowStartCall(false);
            setDialedAt(meta?.dialed ? Date.now() : null); setAwayMs(null);
            // Auto-expand only where there's room beside the content (desktop). At
            // tablet/mobile widths the drawer overlays the page, so it stays collapsed
            // to a rail by default — it must never cover the deal numbers.
            setDrawerOpen(window.innerWidth > 1024);
          }} />
      )}
      {showEndCall && activeSession && cfg && (
        <CallOutcomeDialog
          session={activeSession}
          contactName={contactName(activeSession.contactId)}
          operators={cfg.operators}
          operatorId={op}
          deadReasons={cfg.deadReasons}
          bindings={endCallBindings}
          awayMs={awayMs}
          onClose={() => setShowEndCall(false)}
          onCompleted={async ({ notesEntry }) => {
            setShowEndCall(false);
            setActiveSession(null);
            setDialedAt(null); setAwayMs(null);
            if (notesEntry) {
              // Appended, never substituted: the operator's own working notes stay above it.
              const fresh = await repos.properties.getOrThrow(property.id);
              const notes = fresh.notes.trim() ? `${fresh.notes.trimEnd()}\n\n${notesEntry}` : notesEntry;
              await repos.properties.put({
                ...fresh, notes, updatedAt: new Date().toISOString(), updatedBy: op,
              });
              setNotesSignal((n) => n + 1);
            }
          }} />
      )}
      {followUp && (
        <ScheduleFollowUpModal propertyId={property.id} operatorId={op} presetContactId={followUp.contactId} onClose={() => setFollowUp(null)} />
      )}
      {completingTask && (
        <CompleteFollowUpModal task={completingTask} onClose={() => setCompletingTask(null)} />
      )}
      {pickingRecipient && (
        <EmailRecipientPicker recipients={recipients} onClose={() => setPickingRecipient(false)}
          onPick={(r: EmailRecipient) => {
            setPickingRecipient(false);
            setEmailTarget({ contactId: r.contact.id, email: r.email });
          }} />
      )}
      {noEmail && (
        <NoEmailNotice onClose={() => setNoEmail(false)}
          onAddContact={() => { setNoEmail(false); setTab('contacts'); }} />
      )}
      {emailTarget && (
        <DraftEmailModal property={property} operatorId={op} onClose={() => setEmailTarget(null)}
          initialContactId={emailTarget.contactId} initialEmail={emailTarget.email} />
      )}
      {showEdit && (
        <PropertyForm existing={property} onClose={() => setShowEdit(false)} onSaved={() => setShowEdit(false)} />
      )}
      {showDead && (
        <Modal title="Mark property DEAD" onClose={() => setShowDead(false)}>
          <DeadReasonField label="Dead reason (required)" reasons={cfg?.deadReasons ?? []}
            value={deadReason} onChange={setDeadReason}
            comment={deadComment} onCommentChange={setDeadComment} />
          <DeadAttemptField attempted={deadAttempted} onAttemptedChange={setDeadAttempted}
            outcome={deadOutcome} onOutcomeChange={setDeadOutcome} />
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn danger" disabled={!resolveDeadReason(deadReason, deadComment)} onClick={async () => {
              try {
                const res = await markDeadFromProperty({
                  propertyId: property.id, operatorId: op,
                  deadReason: resolveDeadReason(deadReason, deadComment),
                  attempted: deadAttempted, outcomes: [deadOutcome as CallOutcome],
                });
                // The lead is dead either way; say so when the dial could not be recorded, so a
                // missing attempt is visible rather than silently dropped.
                if (deadAttempted && !res.callRecorded) setActionError(`Marked dead, but the call was not recorded: ${res.reason}`);
                setShowDead(false); setDeadReason(''); setDeadComment('');
                setDeadAttempted(false); setDeadOutcome('NO_ANSWER');
              } catch (e) { setActionError(e instanceof Error ? e.message : String(e)); setShowDead(false); }
            }}>Mark DEAD</button>
            <button className="btn" onClick={() => setShowDead(false)}>Cancel</button>
          </div>
        </Modal>
      )}
      {showDnc && (
        <ConfirmDialog title="Set do-not-contact" onClose={() => setShowDnc(false)}
          scope="This suppresses call and email quick actions for this property and cancels all open outreach tasks (call/text/email). This is recorded on the timeline."
          onConfirm={async () => { await setDoNotContact(property.id, op); setShowDnc(false); }} />
      )}
      {showDelete && (
        <DeletePropertyDialog
          propertyId={property.id}
          onClose={() => setShowDelete(false)}
          // The record being looked at is gone, so there is nothing to return to.
          onDeleted={() => { setShowDelete(false); navigate('/properties'); }}
          onArchive={async () => {
            setShowDelete(false);
            await setPropertyArchived(property.id, true, op);
            navigate('/properties');
          }}
        />
      )}
    </div>
  );
}

/** Shared by list rows and the workspace: the property's primary contact and their name. */
export function usePrimaryContact(propertyId: string) {
  return useQuery(async () => {
    const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === propertyId);
    const primary = roles.find((r) => r.isPrimary) ?? roles[0];
    const contact: Contact | undefined = primary ? await repos.contacts.get(primary.contactId) : undefined;
    return { primary, contact, name: contactFullName(contact) };
  }, [propertyId], ['propertyContactRoles', 'contacts']);
}

export type { Property };
