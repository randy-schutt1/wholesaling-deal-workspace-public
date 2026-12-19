// Call sessions: start, save incomplete, complete with the next-action/terminal gate
// (spec §7.2, FR-006, FR-007). Confirmed script answers update mapped fields only after
// caller confirmation (spec §8.1).

import type {
  CallOutcome, CallSession, Contact, ContactRole, FollowUpTask, Property, ScriptAudience,
} from '../domain/types';
import { matchUpgradeCategory } from '../domain/upgradeNeeds';
import { blankMctp, touch } from '../domain/factories';
import { audit } from '../domain/factories';
import { repos, repositoryTransaction } from '../storage/repositories/repos';
import { NO_CONNECT_OUTCOMES, canHoldQualityConversation } from '../domain/callOutcomes';
import { appendTimelineEvent } from './timelineService';
import { changeStage, WorkflowRuleError } from './propertyService';
import { publishedVersionForAudience } from './scriptService';
import { scheduleFollowUp } from './followUpService';
import { parseCurrencyToCents } from '../domain/money';
import { nowIso, uuid } from '../utils/util';

/** MCTP statements come from the person on the call — default the source contact. */
function withMctpSource(mctp: ReturnType<typeof blankMctp>, contactId: string) {
  const stamp = (c: typeof mctp.motivation) => ({ ...c, sourceContactId: contactId });
  return {
    ...mctp,
    motivation: stamp(mctp.motivation), condition: stamp(mctp.condition),
    timeframe: stamp(mctp.timeframe), price: stamp(mctp.price),
  };
}

export async function startCall(input: {
  propertyId: string; contactId: string; contactRole: ContactRole; operatorId: string;
  direction?: 'OUTBOUND' | 'INBOUND';
  /** Calls workspace (D-127): what was rung, which attempt, which sitting, and why. */
  phoneNumber?: string; attemptNumber?: number; dialSessionId?: string;
  queueReason?: CallSession['queueReason'];
  /** D-150: the dialer, and the logical dial (one Call press) this record belongs to. */
  providerId?: string; dialAttemptKey?: string;
}): Promise<CallSession> {
  const property = await repos.properties.getOrThrow(input.propertyId);
  if (property.doNotContact) {
    throw new WorkflowRuleError('This property is marked do-not-contact. Calls are suppressed.');
  }
  const contact = await repos.contacts.getOrThrow(input.contactId);
  if (contact.doNotContact) {
    throw new WorkflowRuleError('This contact is marked do-not-contact.');
  }
  // Who is on the phone decides which script opens. A landlord has not decided to sell — the
  // seller script assumes they have, and asking someone filling a vacancy about their moving
  // timeline is how a call stops being taken seriously in the first thirty seconds (D-087).
  const audience: ScriptAudience =
    input.contactRole === 'LANDLORD' ? 'LANDLORD'
      : input.contactRole === 'LISTING_AGENT' || input.contactRole === 'BUYER_AGENT'
        || input.contactRole === 'BROKER' ? 'LISTING_AGENT'
        : 'SELLER';
  const published = await publishedVersionForAudience(audience);
  const session: CallSession = {
    id: uuid(),
    propertyId: input.propertyId,
    contactId: input.contactId,
    contactRole: input.contactRole,
    direction: input.direction ?? 'OUTBOUND',
    status: 'IN_PROGRESS',
    startedAt: nowIso(),
    endedAt: '',
    scriptVersionId: published?.version.id ?? '',
    scriptAudience: published ? audience : '',
    scriptVersionNumber: published?.version.version ?? null,
    outcomes: [], contactResponse: '', summary: '', rawNotes: '',
    answers: {}, confirmedBindings: [], mctp: withMctpSource(blankMctp(), input.contactId),
    nextActionTaskId: '', terminalReason: '',
    operatorId: input.operatorId,
    // Omitted stays omitted: a session started from the Deal Workspace records none of these,
    // and an absent number is "not recorded", not an empty one.
    ...(input.phoneNumber ? { phoneNumber: input.phoneNumber } : {}),
    ...(input.attemptNumber ? { attemptNumber: input.attemptNumber } : {}),
    ...(input.dialSessionId ? { dialSessionId: input.dialSessionId } : {}),
    ...(input.queueReason ? { queueReason: input.queueReason } : {}),
    ...(input.providerId ? { providerId: input.providerId } : {}),
    ...(input.dialAttemptKey ? { dialAttemptKey: input.dialAttemptKey } : {}),
    ...audit(input.operatorId),
  };
  await repos.callSessions.put(session);
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'CALL_STARTED',
    summary: `Call started with ${input.contactRole}`, linkedEntityType: 'callSession', linkedEntityId: session.id,
  });
  return session;
}

/**
 * Change fields of the LATEST stored call inside one IndexedDB transaction (D-150 audit F5).
 *
 * Two writers race on an open call: the notes autosave and the phone's lifecycle stamps (hand-off,
 * connect, end). Each used to read the whole record, await, and write its stale copy back — so
 * whichever landed second erased the other's fields, and an attempt that had rung could look
 * un-dialled. `change` now sees the record as it is at the moment of writing and returns the
 * next one (or null: nothing to change). A COMPLETED record is history: it is returned untouched,
 * and the repository guard refuses it inside the same transaction. `change` must be synchronous.
 */
export async function patchCall(
  callSessionId: string, change: (fresh: CallSession) => CallSession | null, operatorId: string,
): Promise<{ call: CallSession; changed: boolean } | null> {
  return repositoryTransaction(['callSessions'], async (tx) => {
    const store = repos.callSessions.inTransaction(tx);
    const fresh = await store.get(callSessionId);
    if (!fresh) return null;
    if (fresh.status === 'COMPLETED') return { call: fresh, changed: false };
    const next = change(fresh);
    if (!next) return { call: fresh, changed: false };
    const written = touch({ ...next, id: fresh.id }, operatorId);
    await store.put(written);
    return { call: written, changed: true };
  });
}

export async function saveCallProgress(session: CallSession, operatorId: string, markIncomplete = false): Promise<CallSession> {
  const next = touch({ ...session, status: markIncomplete ? 'INCOMPLETE' as const : session.status }, operatorId);
  await repos.callSessions.put(next);
  if (markIncomplete) {
    await appendTimelineEvent({
      propertyId: session.propertyId, operatorId, eventType: 'CALL_INCOMPLETE',
      summary: 'Call saved as incomplete (does not count as a completed interaction)',
      linkedEntityType: 'callSession', linkedEntityId: session.id,
    });
  }
  return next;
}

export interface CompleteCallInput {
  session: CallSession;
  outcomes: CallOutcome[];
  qualityConversation?: boolean;
  contactResponse: string;
  summary: string;
  operatorId: string;
  nextAction?: {
    type: FollowUpTask['type']; dueAt: string; assignedOperatorId: string; reason: string;
    contactId?: string;
  };
  terminalReason?: string; // DEAD reason
  /**
   * A follow-up the caller already scheduled for this call (D-127). Used instead of scheduling
   * `nextAction` again, so a close-out retried after a failure cannot leave two tasks behind.
   * `nextAction` is still required alongside it — it is what the completion gate reads.
   */
  existingNextActionTaskId?: string;
}

export interface CallGateResult { ok: boolean; problems: string[] }

export function validateCompletion(input: Pick<CompleteCallInput, 'outcomes' | 'nextAction' | 'terminalReason'>): CallGateResult {
  const problems: string[] = [];
  if (input.outcomes.length === 0) problems.push('Select at least one call outcome.');
  const hasNext = !!input.nextAction && !!input.nextAction.dueAt && !!input.nextAction.type && !!input.nextAction.assignedOperatorId;
  const hasTerminal = !!input.terminalReason && input.terminalReason.trim() !== '';
  if (!hasNext && !hasTerminal) {
    problems.push('Completing a call requires either a dated next action (type, assignee, due date/time) or a terminal dead reason. This keeps every lead from disappearing.');
  }
  return { ok: problems.length === 0, problems };
}

/**
 * The completed record: the PERSISTED session with only the caller-editable capture fields taken
 * from the input. Identity fields (property, contact, role, script snapshot, start time) and the
 * phone's own lifecycle stamps cannot be swapped at completion time.
 */
function sealCall(latest: CallSession, input: CompleteCallInput, nextActionTaskId: string): CallSession {
  return touch({
    ...latest,
    outcomes: input.outcomes,
    qualityConversation: input.qualityConversation === true,
    contactResponse: input.contactResponse,
    summary: input.summary,
    rawNotes: input.session.rawNotes,
    answers: input.session.answers,
    confirmedBindings: input.session.confirmedBindings,
    mctp: input.session.mctp,
    status: 'COMPLETED',
    endedAt: nowIso(),
    nextActionTaskId,
    terminalReason: input.terminalReason ?? '',
  }, input.operatorId);
}

export async function completeCall(input: CompleteCallInput): Promise<CallSession> {
  const gate = validateCompletion(input);
  if (!gate.ok) throw new WorkflowRuleError(gate.problems.join(' '));
  const fresh = await repos.callSessions.getOrThrow(input.session.id);
  if (fresh.status === 'COMPLETED') throw new WorkflowRuleError('This call is already completed.');

  if (input.qualityConversation && !canHoldQualityConversation(fresh.contactRole)) {
    throw new WorkflowRuleError(
      'A quality conversation has to be with someone who could answer for the property — the '
      + 'owner, a co-owner, a landlord, an agent or broker, or the attorney on an estate.',
    );
  }
  const profileDataCollected = input.qualityConversation && (await repos.timelineEvents.getAll()).some(e => e.propertyId === fresh.propertyId && e.occurredAt >= fresh.startedAt && ['FIELD_VALUE_UPDATED','PROPERTY_UPDATED'].includes(e.eventType));
  if (input.qualityConversation && !profileDataCollected && (!input.summary.trim() && !input.contactResponse.trim() && !input.session.rawNotes.trim() && !Object.values(input.session.answers).some((v) => v !== null && v !== '' && (!Array.isArray(v) || v.length)))) {
    throw new WorkflowRuleError('Capture what you learned in the summary or call notes.');
  }
  if (input.qualityConversation && input.outcomes.some((o) => NO_CONNECT_OUTCOMES.includes(o))) {
    throw new WorkflowRuleError('A no-answer, voicemail or wrong-number attempt cannot be a quality conversation.');
  }
  let nextActionTaskId = '';
  if (input.nextAction && input.existingNextActionTaskId) {
    const existing = await repos.followUpTasks.get(input.existingNextActionTaskId);
    if (!existing || existing.propertyId !== fresh.propertyId) {
      throw new WorkflowRuleError('The scheduled next action does not belong to this call.');
    }
    nextActionTaskId = existing.id;
  } else if (input.nextAction) {
    // Identity from the PERSISTED session. A different next-action contact is allowed
    // only if that contact is actually linked to this property.
    let nextContactId = fresh.contactId;
    if (input.nextAction.contactId && input.nextAction.contactId !== fresh.contactId) {
      const roles = await repos.propertyContactRoles.getAll();
      const linked = roles.some(
        (r) => r.propertyId === fresh.propertyId && r.contactId === input.nextAction!.contactId,
      );
      if (!linked) {
        throw new WorkflowRuleError('The next-action contact is not linked to this property.');
      }
      nextContactId = input.nextAction.contactId;
    }
    const task = await scheduleFollowUp({
      propertyId: fresh.propertyId,
      contactId: nextContactId,
      type: input.nextAction.type,
      reason: input.nextAction.reason || 'Post-call next action',
      dueAt: input.nextAction.dueAt,
      assignedOperatorId: input.nextAction.assignedOperatorId,
      operatorId: input.operatorId,
    });
    nextActionTaskId = task.id;
  }

  // Sealed against the record as it is NOW, inside one transaction (D-150 audit F5): a phone
  // lifecycle stamp that landed while the follow-up was being written is kept, and a record a
  // racing close-out already sealed is refused here rather than rewritten.
  const completed = await repositoryTransaction(['callSessions'], async (tx) => {
    const store = repos.callSessions.inTransaction(tx);
    const latest = await store.get(fresh.id);
    if (!latest) throw new WorkflowRuleError('This call no longer exists.');
    if (latest.status === 'COMPLETED') throw new WorkflowRuleError('This call is already completed.');
    const sealed = sealCall(latest, input, nextActionTaskId);
    await store.put(sealed);
    return sealed;
  });

  await appendTimelineEvent({
    propertyId: completed.propertyId, operatorId: input.operatorId, eventType: 'CALL_COMPLETED',
    summary: `Call completed — ${input.outcomes.join(', ')}`,
    linkedEntityType: 'callSession', linkedEntityId: completed.id,
    metadata: { outcomes: input.outcomes },
  });

  // Stage bookkeeping: reaching someone moves CONTACT_ATTEMPTED→CONTACTED; a pure attempt
  // moves READY_TO_CALL→CONTACT_ATTEMPTED. Operator can always adjust manually.
  const property = await repos.properties.getOrThrow(completed.propertyId);
  // Reaching a gatekeeper is not reaching the seller, so it leaves the stage at
  // CONTACT_ATTEMPTED like any other unanswered dial (D-109).
  const reached = input.outcomes.some((o) => ['AGENT_REACHED', 'SELLER_REACHED', 'INTERESTED_NEEDS_ANALYSIS', 'VERBAL_OFFER_MADE', 'COUNTER_RECEIVED', 'WRITTEN_OFFER_REQUESTED'].includes(o));
  if (input.terminalReason?.trim()) {
    await changeStage(property.id, 'DEAD', input.operatorId, input.terminalReason.trim());
  } else if (reached && ['RESEARCH', 'READY_TO_CALL', 'CONTACT_ATTEMPTED'].includes(property.stage)) {
    await changeStage(property.id, 'CONTACTED', input.operatorId);
  } else if (!reached && ['READY_TO_CALL', 'RESEARCH'].includes(property.stage)) {
    await changeStage(property.id, 'CONTACT_ATTEMPTED', input.operatorId);
  }
  if (input.outcomes.includes('DO_NOT_CONTACT')) {
    const c = await repos.contacts.get(completed.contactId);
    // When and why, wherever the call was closed out (D-127). A flag already set keeps the
    // moment it was first set — a second call recording the same request is not a new request.
    if (c) {
      await repos.contacts.put(touch({
        ...c,
        doNotContact: true,
        doNotContactAt: c.doNotContact && c.doNotContactAt ? c.doNotContactAt : completed.endedAt,
        doNotContactReason: c.doNotContact && c.doNotContactReason
          ? c.doNotContactReason : (input.terminalReason?.trim() || 'Asked not to be contacted on a call'),
      }, input.operatorId));
    }
    // Full suppression workflow (spec §16): property DNC + cancel open outreach tasks.
    const { setDoNotContact } = await import('./propertyService');
    await setDoNotContact(completed.propertyId, input.operatorId);
  }
  return completed;
}

// ---------- confirmed field bindings ----------

/**
 * One confirmable consequence of a script answer.
 *
 * `target` says what the application touches. Property updates are the common case and stay
 * the default so existing callers are unaffected; contact and upgrade-need targets exist
 * because the two things most often discovered mid-call are an email address and a component
 * that needs work.
 */
export interface BindingApplication {
  binding: string;
  label: string;
  target?: 'PROPERTY' | 'CONTACT' | 'UPGRADE_NEED';
  /** PROPERTY target. Identity for other targets. */
  apply: (p: Property) => Property;
  /** CONTACT target. */
  applyContact?: (c: Contact) => Contact;
  /** UPGRADE_NEED target: the category id to tick. */
  upgradeCategoryId?: string;
}

/**
 * Map confirmed script answers to property field updates. Values captured on a call are
 * REPORTED (statement by the person on the phone), with the contact as source.
 */
export function buildBindingApplications(
  session: CallSession,
  answers: Record<string, string | string[] | number | boolean | null>,
  bindingsByAnswerId: Record<string, string | undefined>,
  contactName: string,
  operatorId: string,
): BindingApplication[] {
  const apps: BindingApplication[] = [];
  const prov = {
    evidenceStatus: 'REPORTED' as const,
    sourceName: contactName || 'Call contact',
    sourceUrlOrReference: `call:${session.id}`,
    observedAt: nowIso(),
    enteredBy: operatorId,
    notes: 'Captured on call; statement by contact — not independently verified.',
  };
  for (const [answerId, raw] of Object.entries(answers)) {
    const binding = bindingsByAnswerId[answerId];
    if (!binding || raw === null || raw === undefined || String(raw).trim() === '') continue;
    const asNum = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,\s]/g, ''));
    switch (binding) {
      case 'property.sqft':
        if (Number.isFinite(asNum) && asNum > 0) apps.push({ binding, label: `Square footage → ${asNum} (REPORTED)`, apply: (p) => ({ ...p, sqft: { ...p.sqft, value: asNum, ...prov, unit: 'sqft' } }) });
        break;
      case 'property.beds':
        if (Number.isFinite(asNum) && asNum > 0) apps.push({ binding, label: `Beds → ${asNum} (REPORTED)`, apply: (p) => ({ ...p, beds: { ...p.beds, value: asNum, ...prov } }) });
        break;
      case 'property.baths':
        if (Number.isFinite(asNum) && asNum > 0) apps.push({ binding, label: `Baths → ${asNum} (REPORTED)`, apply: (p) => ({ ...p, baths: { ...p.baths, value: asNum, ...prov } }) });
        break;
      case 'property.yearBuilt':
        if (Number.isFinite(asNum) && asNum > 1700) apps.push({ binding, label: `Year built → ${asNum} (REPORTED)`, apply: (p) => ({ ...p, yearBuilt: { ...p.yearBuilt, value: asNum, ...prov } }) });
        break;
      case 'property.askingPrice': {
        const cents = typeof raw === 'number' ? Math.round(raw * 100) : parseCurrencyToCents(String(raw));
        if (cents !== null && cents > 0) apps.push({ binding, label: `Asking price → $${(cents / 100).toLocaleString()} (REPORTED)`, apply: (p) => ({ ...p, askingPriceCents: { ...p.askingPriceCents, value: cents, ...prov, unit: 'USD cents' } }) });
        break;
      }
      case 'property.occupancyStatus': {
        const v = String(Array.isArray(raw) ? raw[0] : raw).toUpperCase().replace(/[^A-Z]/g, '_');
        if (['OWNER_OCCUPIED', 'TENANT_OCCUPIED', 'VACANT', 'UNKNOWN'].includes(v)) {
          apps.push({ binding, label: `Occupancy → ${v} (REPORTED)`, apply: (p) => ({ ...p, occupancyStatus: { ...p.occupancyStatus, value: v as Property['occupancyStatus']['value'], ...prov } }) });
        }
        break;
      }
      case 'contact.phone': {
        const digits = String(Array.isArray(raw) ? raw[0] : raw).replace(/\D/g, '');
        if (digits.length >= 10) {
          const number = String(Array.isArray(raw) ? raw[0] : raw).trim();
          apps.push({
            binding, label: `Phone for ${contactName || 'this contact'} → ${number} (REPORTED)`,
            target: 'CONTACT',
            apply: (p) => p,
            applyContact: (c) => c.phones.some((ph) => ph.number.replace(/\D/g, '') === digits) ? c : ({
              ...c,
              phones: [{ label: c.phones[0]?.label ?? 'main', number }, ...c.phones.slice(1)],
              provenance: {
                ...c.provenance, evidenceStatus: 'REPORTED',
                sourceName: contactName || 'Stated on call',
                sourceUrlOrReference: `call:${session.id}`,
                observedAt: nowIso(), enteredBy: operatorId,
                notes: 'Given on a call; statement by contact — not independently verified.',
              },
            }),
          });
        }
        break;
      }
      case 'contact.email': {
        const email = String(Array.isArray(raw) ? raw[0] : raw).trim();
        // Only a plausible address is offered. A mis-heard string saved as an email address
        // is worse than no address: it silently routes a real offer nowhere.
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          apps.push({
            binding, label: `Email for ${contactName || 'this contact'} → ${email} (REPORTED)`,
            target: 'CONTACT',
            apply: (p) => p,
            applyContact: (c) => ({
              ...c,
              emails: [{ label: c.emails[0]?.label ?? 'main', email }, ...c.emails.slice(1)],
              provenance: {
                ...c.provenance, evidenceStatus: 'REPORTED',
                sourceName: contactName || 'Stated on call',
                sourceUrlOrReference: `call:${session.id}`,
                observedAt: nowIso(), enteredBy: operatorId,
                notes: 'Given on a call; statement by contact — not independently verified.',
              },
            }),
          });
        }
        break;
      }
      default: {
        // `property.upgradeNeed.<category>` — a script question about a component. The answer
        // ticks the box in Upgrade Needs, which moves the recommended repair rate and the MAO.
        if (binding.startsWith('property.upgradeNeed.')) {
          const category = matchUpgradeCategory(binding.slice('property.upgradeNeed.'.length));
          const affirmative = ['true', 'yes', 'needs work', 'needs_work', 'poor', 'bad', 'replace']
            .includes(String(raw).trim().toLowerCase());
          if (category && affirmative) {
            apps.push({
              binding, label: `Upgrade Needs → mark ${category.label} as needing work (REPORTED)`,
              target: 'UPGRADE_NEED', upgradeCategoryId: category.id, apply: (p) => p,
            });
          }
        }
        break; // conversation.* answers stay on the session only
      }
    }
  }
  return apps;
}

export async function applyConfirmedBindings(
  session: CallSession,
  applications: BindingApplication[],
  operatorId: string,
): Promise<void> {
  if (applications.length === 0) return;

  const propertyApps = applications.filter((a) => (a.target ?? 'PROPERTY') === 'PROPERTY');
  if (propertyApps.length > 0) {
    let property = await repos.properties.getOrThrow(session.propertyId);
    for (const app of propertyApps) property = app.apply(property);
    await repos.properties.put(touch(property, operatorId));
  }

  const contactApps = applications.filter((a) => a.target === 'CONTACT' && a.applyContact);
  if (contactApps.length > 0) {
    let contact = await repos.contacts.getOrThrow(session.contactId);
    for (const app of contactApps) contact = app.applyContact!(contact);
    await repos.contacts.put(touch(contact, operatorId));
  }

  const upgradeApps = applications.filter((a) => a.target === 'UPGRADE_NEED' && a.upgradeCategoryId);
  if (upgradeApps.length > 0) {
    // Imported lazily: the deal-workspace service imports the repositories too, and a static
    // edge in both directions would make the module graph circular.
    const { setUpgradeNeed } = await import('./dealWorkspaceService');
    const property = await repos.properties.getOrThrow(session.propertyId);
    for (const app of upgradeApps) {
      await setUpgradeNeed({
        property,
        categoryId: app.upgradeCategoryId!,
        needed: true,
        source: 'Seller reported (call)',
        operatorId,
      });
    }
  }

  await appendTimelineEvent({
    propertyId: session.propertyId, operatorId, eventType: 'FIELD_VALUE_UPDATED',
    summary: `Caller confirmed ${applications.length} field update(s) from call answers`,
    linkedEntityType: 'callSession', linkedEntityId: session.id,
    metadata: { bindings: applications.map((a) => a.binding) },
  });
}

// ---------------------------------------------------------------------------
// Closing a lead out from outside the Calls workspace
// ---------------------------------------------------------------------------

/**
 * Mark a lead dead from a property screen, recording the dial when there was one (D-149).
 *
 * The problem this solves: `changeStage(→DEAD)` writes a timeline event and nothing else, so a
 * lead the operator actually phoned before binning it produced no `CallSession` — and Analytics
 * counts a dial, and therefore a contact, only from a completed session
 * (`domain/progress` line 57, `domain/analytics` DIAL/CONTACT). The operator's phone work
 * simply vanished from the funnel.
 *
 * What is deliberately NOT done: inferring the attempt from the dead reason. Of 67 dead leads
 * in the 2026-09-13 workspace, 58 were "Out of buy box" — screening decisions where nobody was
 * ever dialled. Counting those as attempts would put 58 phantom dials in the denominator of
 * `contactRate` and make the one number that says whether the problem is the list or the pitch
 * measure neither. So the operator ASSERTS the attempt; the machine never guesses it.
 *
 * `attempted` false is exactly the old behaviour. True reuses the ordinary call path rather
 * than writing a second kind of record: `completeCall` with a terminal reason already marks the
 * property dead, so this is one dial logged and closed out, not a synthetic event that every
 * future reader of `callSessions` would have to learn about.
 *
 * Falls back to a plain stage change, and says so, when there is nobody to record the call
 * against — no linked contact, or a do-not-contact flag that means the dial cannot have
 * happened. A lead still gets marked dead; only the attempt is dropped.
 */
export async function markDeadFromProperty(input: {
  propertyId: string;
  operatorId: string;
  /** Already resolved through `domain/deadReason.resolveDeadReason`. */
  deadReason: string;
  /** The operator's own answer to "did you try to reach them?". */
  attempted: boolean;
  /** How the dial ended. Ignored when `attempted` is false. */
  outcomes?: CallOutcome[];
  /** Optional note, kept as the call summary. */
  note?: string;
}): Promise<{ stage: 'DEAD'; callRecorded: boolean; reason: string }> {
  const noCall = async (reason: string) => {
    await changeStage(input.propertyId, 'DEAD', input.operatorId, input.deadReason);
    return { stage: 'DEAD' as const, callRecorded: false, reason };
  };
  if (!input.attempted) return noCall('No attempt was reported.');

  const outcomes = (input.outcomes ?? []).length > 0 ? input.outcomes! : (['NO_ANSWER'] as CallOutcome[]);

  const property = await repos.properties.getOrThrow(input.propertyId);
  if (property.doNotContact) return noCall('The property is marked do-not-contact.');

  const roles = (await repos.propertyContactRoles.getAll())
    .filter((r) => r.propertyId === input.propertyId);
  const role = roles.find((r) => r.isPrimary) ?? roles[0];
  if (!role) return noCall('No contact is linked to this property, so there is nobody to record the call against.');

  const contact = await repos.contacts.get(role.contactId);
  if (!contact || contact.doNotContact) {
    return noCall('That contact is marked do-not-contact, so the dial cannot be recorded.');
  }

  // The ordinary path from here: one dial, closed out with the dead reason. `completeCall`
  // performs the stage change itself, which is why this does not also call `changeStage`.
  const session = await startCall({
    propertyId: input.propertyId,
    contactId: role.contactId,
    contactRole: role.role,
    operatorId: input.operatorId,
  });
  await completeCall({
    session: { ...session, rawNotes: input.note ?? '' },
    outcomes,
    contactResponse: '',
    summary: input.note ?? '',
    qualityConversation: false,
    terminalReason: input.deadReason,
    operatorId: input.operatorId,
  });
  return { stage: 'DEAD', callRecorded: true, reason: '' };
}
