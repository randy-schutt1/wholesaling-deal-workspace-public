// Email drafts: render → human review → handoff. V1 NEVER sends email itself and never
// claims SENT without explicit operator confirmation (spec §7.5, §10, FR-018/019).

import type {
  CommunicationDraft, Contact, EmailTemplateVersion, OfferEvent, Operator, Property,
  PropertyContactRole,
} from '../domain/types';
import { renderTemplate, type TemplateVariable } from '../domain/templates';
import { formatCents } from '../domain/money';
import { contactFullName, propertyFullAddress, audit, touch } from '../domain/factories';
import { ImmutableRecordError, repos, repositoryTransaction } from '../storage/repositories/repos';
import { appendTimelineEvent } from './timelineService';
import { WorkflowRuleError } from './propertyService';
import { nowIso, uuid, formatDate } from '../utils/util';
import { isOfferPurpose } from '../domain/progress';
import { getConfig } from './configService';
import { nextDayDue } from './progressService';
import { loadSavedDealNumbers } from './dealWorkspaceService';

/**
 * A county as a letter says it: "Palm Beach County". Imports store it however the list spelled
 * it — "PALM BEACH", "Palm Beach", "Miami-Dade County" — and a seller should read none of that.
 * Blank stays blank, so the draft shows the variable as missing rather than a bare "County".
 */
export function countyForLetter(county: string): string {
  let name = county.trim().replace(/\s+/g, ' ');
  if (!name) return '';
  if (!/[a-z]/.test(name)) {
    name = name.toLowerCase().replace(/(^|[\s\-.'])([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
  }
  name = name.replace(/(^|\s+)county$/i, '');
  return name ? `${name} County` : '';
}

export function buildTemplateValues(input: {
  property: Property;
  contact: Contact;
  role: PropertyContactRole | undefined;
  offer: OfferEvent | undefined;
  operator: Operator | undefined;
}): Partial<Record<TemplateVariable, string>> {
  const { property, contact, role, offer, operator } = input;
  const v: Partial<Record<TemplateVariable, string>> = {
    'contact.firstName': contact.firstName,
    'contact.fullName': contactFullName(contact),
    'contact.role': role?.role ?? '',
    'property.fullAddress': propertyFullAddress(property),
    'property.address': property.address1,
    'property.city': property.city, 'property.state': property.state, 'property.zip': property.zip,
    'property.county': countyForLetter(property.county),
    'property.beds': property.beds.value === null ? '' : String(property.beds.value),
    'property.baths': property.baths.value === null ? '' : String(property.baths.value),
    'property.sqft': property.sqft.value === null ? '' : String(property.sqft.value),
    'property.yearBuilt': property.yearBuilt.value === null ? '' : String(property.yearBuilt.value),
    'property.notes': property.notes,
    'contact.email': contact.emails[0]?.email ?? '',
    'property.currentAskingPrice': property.askingPriceCents.value !== null ? formatCents(property.askingPriceCents.value) : '',
    'operator.name': operator?.name ?? '',
    'operator.phone': operator?.phone ?? '',
    'operator.email': operator?.email ?? '',
  };
  if (offer) {
    v['offer.amount'] = formatCents(offer.amountCents);
    v['offer.earnestMoney'] = offer.terms.earnestMoneyCents !== null ? formatCents(offer.terms.earnestMoneyCents) : '';
    v['offer.dueDiligenceDays'] = offer.terms.dueDiligenceDays !== null ? String(offer.terms.dueDiligenceDays) : '';
    v['offer.closingDate'] = offer.terms.closingDate ? formatDate(offer.terms.closingDate) : '';
    v['offer.closingTimeframeDays'] = offer.terms.closingTimeframeDays !== null ? String(offer.terms.closingTimeframeDays) : '';
    v['offer.financingType'] = offer.terms.financingType;
    v['offer.closingCompany'] = offer.terms.closingCompany;
    v['offer.additionalTerms'] = offer.terms.additionalTerms;
    v['offer.contingencies'] = offer.terms.contingencies;
  }
  return v;
}

export async function prepareDraft(input: {
  purpose?: CommunicationDraft['purpose'];
  propertyId: string; contactId: string; recipientEmail: string;
  templateVersion: EmailTemplateVersion;
  offerEventId: string;
  values: Partial<Record<TemplateVariable, string>>;
  operatorId: string;
}): Promise<CommunicationDraft> {
  const subject = renderTemplate(input.templateVersion.subject, input.values);
  const body = renderTemplate(input.templateVersion.body, input.values);
  const unresolved = [...new Set([...subject.unresolvedVariables, ...body.unresolvedVariables])];
  const draft: CommunicationDraft = {
    id: uuid(),
    ...(input.purpose ? { purpose: input.purpose } : {}),
    propertyId: input.propertyId,
    contactId: input.contactId,
    recipientEmail: input.recipientEmail,
    templateId: input.templateVersion.templateId,
    templateVersionId: input.templateVersion.id,
    offerEventId: input.offerEventId,
    renderedSubject: subject.text,
    renderedBody: body.text,
    unresolvedVariables: unresolved,
    reviewed: false, reviewedAt: '',
    status: 'DRAFT_PREPARED', openedAt: '', sentConfirmedAt: '', sentConfirmedNote: '',
    handoffMethod: '',
    operatorId: input.operatorId,
    ...audit(input.operatorId),
  };
  await repos.communicationDrafts.put(draft);
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'EMAIL_DRAFT_PREPARED',
    summary: `Email draft prepared: "${draft.renderedSubject.slice(0, 80)}"`,
    linkedEntityType: 'communicationDraft', linkedEntityId: draft.id,
  });
  return draft;
}

export async function saveDraftEdits(draft: CommunicationDraft, subject: string, body: string, operatorId: string): Promise<CommunicationDraft> {
  if (draft.status === 'SENT_EXTERNALLY_CONFIRMED') {
    throw new WorkflowRuleError('A confirmed-sent draft is part of history and cannot be edited.');
  }
  const stillMissing = draft.unresolvedVariables.filter((v) => subject.includes(`⟦MISSING: ${v}⟧`) || body.includes(`⟦MISSING: ${v}⟧`));
  const next = touch({
    ...draft, renderedSubject: subject, renderedBody: body,
    unresolvedVariables: stillMissing,
    reviewed: false, reviewedAt: '', // edits invalidate a prior review
  }, operatorId);
  await repos.communicationDrafts.put(next);
  return next;
}

export async function markReviewed(draftId: string, operatorId: string): Promise<CommunicationDraft> {
  const draft = await repos.communicationDrafts.getOrThrow(draftId);
  if (draft.unresolvedVariables.length > 0) {
    throw new WorkflowRuleError(
      `This draft has unresolved variables (${draft.unresolvedVariables.join(', ')}). Resolve or remove them before marking it reviewed — the app will not invent values.`,
    );
  }
  const next = touch({ ...draft, reviewed: true, reviewedAt: nowIso() }, operatorId);
  await repos.communicationDrafts.put(next);
  return next;
}

/**
 * Practical ceiling for a mailto: URL. Windows caps the command line around 2048 bytes and
 * several clients silently truncate the body past roughly this length — a silently
 * truncated offer email is worse than being told to use the copy handoff.
 */
export const MAILTO_SAFE_LENGTH = 1800;

export function buildMailtoUrl(draft: CommunicationDraft): string {
  // The address goes in the path, where encodeURIComponent would turn "@" into %40 — legal
  // but rejected by some desktop clients. Only characters that break URL parsing are escaped.
  const address = draft.recipientEmail.trim().replace(/[\s<>"]/g, '');
  // CRLF is what mail clients expect; a bare \n collapses paragraphs in several of them.
  const body = draft.renderedBody.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
  return `mailto:${address}?subject=${encodeURIComponent(draft.renderedSubject)}&body=${encodeURIComponent(body)}`;
}

/**
 * Gmail's own compose window, in the named account, with the draft filled in. Unlike mailto —
 * which goes to whatever the computer's default mail app is and sends from that app's default
 * account — this pins the sender. It is a link the operator opens, not a send: Gmail still
 * waits for them to press Send.
 */
export function buildGmailComposeUrl(draft: CommunicationDraft, fromEmail: string): string {
  const params = new URLSearchParams({
    authuser: fromEmail.trim(), view: 'cm', fs: '1',
    to: draft.recipientEmail.trim(), su: draft.renderedSubject, body: draft.renderedBody.replace(/\r\n/g, '\n'),
  });
  return `https://mail.google.com/mail/?${params.toString()}`;
}

/** True when the mailto URL is long enough that a client may truncate the body. */
export function mailtoMayTruncate(draft: CommunicationDraft): boolean {
  return buildMailtoUrl(draft).length > MAILTO_SAFE_LENGTH;
}

/** Record that the operator opened their email client. This is NOT a send claim. */
export async function markOpenedInClient(draftId: string, method: 'MAILTO' | 'GMAIL' | 'COPY', operatorId: string): Promise<CommunicationDraft> {
  const draft = await repos.communicationDrafts.getOrThrow(draftId);
  if (!draft.reviewed) throw new WorkflowRuleError('The draft must be reviewed before handoff.');
  if (draft.status === 'SENT_EXTERNALLY_CONFIRMED') return draft; // history is closed
  await assertDraftCanContact(draft);
  const next = touch({
    ...draft,
    status: 'OPENED_IN_EMAIL_CLIENT' as const,
    openedAt: nowIso(), handoffMethod: method,
  }, operatorId);
  await repos.communicationDrafts.put(next);
  await appendTimelineEvent({
    propertyId: draft.propertyId, operatorId, eventType: 'EMAIL_OPENED_IN_CLIENT',
    summary: method === 'MAILTO'
      ? 'Opened in email client (not sent — sending happens in the external email app)'
      : method === 'GMAIL'
        ? 'Opened in Gmail compose (not sent — sending happens in Gmail)'
        : 'Reviewed draft copied to clipboard (not sent)',
    linkedEntityType: 'communicationDraft', linkedEntityId: draft.id,
  });
  return next;
}

/** Manual operator confirmation that the email was actually sent from their client. */
export async function confirmSentExternally(draftId: string, note: string, operatorId: string, followUpDueAt?: string): Promise<CommunicationDraft> {
  const cfg = await getConfig();
  const dueAt = followUpDueAt || nextDayDue(cfg.timezone);
  if (!Number.isFinite(Date.parse(dueAt))) throw new WorkflowRuleError('Choose a valid follow-up date.');
  return repositoryTransaction(['communicationDrafts', 'properties', 'contacts', 'offerEvents', 'emailTemplates', 'followUpTasks', 'timelineEvents'], async (tx) => {
    const dr = repos.communicationDrafts.inTransaction(tx), pr = repos.properties.inTransaction(tx);
    const draft = await dr.get(draftId);
    if (!draft) throw new WorkflowRuleError('Draft not found.');
    if (draft.status === 'SENT_EXTERNALLY_CONFIRMED') throw new ImmutableRecordError('This send is already confirmed.');
    if (!draft.reviewed || draft.unresolvedVariables.length) throw new WorkflowRuleError('Review the completed draft before confirming it was sent.');
    const property = await pr.get(draft.propertyId);
    const contact = await repos.contacts.inTransaction(tx).get(draft.contactId);
    if (!property || !contact) throw new WorkflowRuleError('Property or contact not found.');
    const template = await repos.emailTemplates.inTransaction(tx).get(draft.templateId);
    const purpose = draft.purpose ?? template?.type;
    const offer = draft.offerEventId ? await repos.offerEvents.inTransaction(tx).get(draft.offerEventId) : undefined;
    if (draft.purpose && isOfferPurpose(purpose) && (!offer || offer.propertyId !== property.id || offer.direction !== 'OUTBOUND' || !['OFFER','COUNTER'].includes(offer.kind) || offer.amountCents <= 0)) {
      throw new WorkflowRuleError('An offer letter needs a linked outbound offer with an amount for this property.');
    }
    const qualifies = isOfferPurpose(purpose) && offer && offer.propertyId === property.id && offer.direction === 'OUTBOUND' && ['OFFER','COUNTER'].includes(offer.kind) && offer.amountCents > 0;
    const stamp = nowIso();
    const next = touch({ ...draft, status: 'SENT_EXTERNALLY_CONFIRMED' as const, sentConfirmedAt: stamp, sentConfirmedNote: note }, operatorId);
    await dr.put(next);
    const er = repos.timelineEvents.inTransaction(tx);
    const history = await er.getAll();
    await er.put({ id: uuid(), propertyId: property.id, operatorId, eventType: 'EMAIL_SENT_CONFIRMED', occurredAt: stamp,
      summary: `Operator confirmed the email was sent externally${note ? ` — ${note}` : ''}`, linkedEntityType: 'communicationDraft', linkedEntityId: draft.id, metadata: {} });
    if (qualifies) {
      const voided = new Set(history.map((e) => e.metadata.progressVoidId));
      const templates = await repos.emailTemplates.inTransaction(tx).getAll();
      const previous = (await dr.getAll()).some((d) => d.id !== draft.id && d.status === 'SENT_EXTERNALLY_CONFIRMED' && d.offerEventId === draft.offerEventId && isOfferPurpose(d.purpose ?? templates.find(t=>t.id===d.templateId)?.type) && !voided.has(d.id));
      // A re-opened or resent copy of the same offer does not create another follow-up.
      if (!previous && !property.doNotContact && !contact.doNotContact) {
        const tr = repos.followUpTasks.inTransaction(tx);
        const tasks = await tr.getAll();
        const task = { id: uuid(), propertyId: property.id, entityType: 'PROPERTY' as const,
          realtorId: '', buyerId: '', contactId: contact.id, sourceDraftId: draft.id, type: 'EMAIL' as const,
          reason: `Follow up on offer for ${property.address1}`, dueAt,
          sequenceNumber: tasks.filter((t) => t.propertyId === property.id).reduce((n,t) => Math.max(n,t.sequenceNumber),0) + 1,
          assignedOperatorId: operatorId, preferredChannel: 'EMAIL', status: 'OPEN' as const,
          completedAt: '', outcomeNote: '', nextTaskId: '', terminalReason: '', ...audit(operatorId) };
        await tr.put(task);
        await er.put({ id: uuid(), propertyId: property.id, operatorId, eventType: 'FOLLOW_UP_SCHEDULED', occurredAt: stamp,
          summary: 'Offer follow-up scheduled', linkedEntityType: 'followUpTask', linkedEntityId: task.id, metadata: { sourceDraftId: draft.id, dueAt } });
      }
      if (['RESEARCH','READY_TO_CALL','CONTACT_ATTEMPTED','CONTACTED','QUALIFIED','ANALYSIS','FOLLOW_UP'].includes(property.stage)) {
        await pr.put(touch({ ...property, stage: 'OFFER_MADE' }, operatorId));
        await er.put({ id: uuid(), propertyId: property.id, operatorId, eventType: 'STAGE_CHANGED', occurredAt: stamp,
          summary: 'Written offer confirmed sent', linkedEntityType: 'communicationDraft', linkedEntityId: draft.id, metadata: { from: property.stage, to: 'OFFER_MADE' } });
      }
    }
    return next;
  });
}

/** Always re-read saved page data at the moment a draft is created or explicitly refreshed. */
export async function currentProfileTemplateValues(propertyId: string, contactId: string, offerEventId: string, operatorId: string) {
  const [property, contact, roles, offer, cfg] = await Promise.all([
    repos.properties.getOrThrow(propertyId), repos.contacts.getOrThrow(contactId), repos.propertyContactRoles.getAll(),
    offerEventId ? repos.offerEvents.getOrThrow(offerEventId) : Promise.resolve(undefined), getConfig(),
  ]);
  if (property.doNotContact || contact.doNotContact) throw new WorkflowRuleError('This property or contact is marked do-not-contact.');
  const role = roles.find((r) => r.propertyId === propertyId && r.contactId === contactId);
  if (!role) throw new WorkflowRuleError('Choose a contact linked to this property.');
  if (offer && offer.propertyId !== propertyId) throw new WorkflowRuleError('The offer belongs to another property.');
  const stored = cfg.operators.find((o) => o.id === operatorId);
  const operator = stored ? { ...stored, email: stored.email || 'you@example.com' } : undefined;
  const numbers = await loadSavedDealNumbers(property, operatorId);
  const mao = numbers?.mao.maoCents;
  // The MAO is the offer (owner, 2026-09-06). With no offer event linked yet, the letter is
  // written at the maximum allowable offer the workspace is showing; recording the offer
  // event happens when the draft is created, so history still carries an explicit amount.
  const maoAsOffer = !offer && mao != null && mao > 0 ? { 'offer.amount': formatCents(mao) } : {};
  return { ...buildTemplateValues({ property, contact, role, offer, operator }), ...maoAsOffer,
    'property.arv': numbers?.arv.cents == null ? '' : formatCents(numbers.arv.cents),
    'property.arvBasis': numbers?.arv.label ?? '',
    'property.estimatedRepairs': numbers?.repairsCents == null ? '' : formatCents(numbers.repairsCents),
    'property.maximumOffer': numbers?.mao.maoCents == null ? '' : formatCents(numbers.mao.maoCents),
  };
}

export async function refreshDraftFromProfile(draftId: string, operatorId: string): Promise<CommunicationDraft> {
  const draft = await repos.communicationDrafts.getOrThrow(draftId);
  if (draft.status === 'SENT_EXTERNALLY_CONFIRMED') throw new WorkflowRuleError('Sent letters remain unchanged.');
  const version = await repos.emailTemplateVersions.getOrThrow(draft.templateVersionId);
  const values = await currentProfileTemplateValues(draft.propertyId, draft.contactId, draft.offerEventId, operatorId);
  const subject = renderTemplate(version.subject, values), body = renderTemplate(version.body, values);
  const next = touch({ ...draft, renderedSubject: subject.text, renderedBody: body.text,
    unresolvedVariables: [...new Set([...subject.unresolvedVariables, ...body.unresolvedVariables])],
    reviewed: false, reviewedAt: '', status: 'DRAFT_PREPARED' as const, openedAt: '', handoffMethod: '' as const }, operatorId);
  await repos.communicationDrafts.put(next);
  return next;
}


export async function assertDraftCanContact(draft: CommunicationDraft): Promise<void> {
  const [property, contact] = await Promise.all([repos.properties.getOrThrow(draft.propertyId), repos.contacts.getOrThrow(draft.contactId)]);
  if (property.doNotContact || contact.doNotContact) throw new WorkflowRuleError('This property or contact is marked do-not-contact; email handoff is suppressed.');
}
