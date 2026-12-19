import type { EmailTemplate, EmailTemplateType, EmailTemplateVersion } from '../domain/types';
import { audit, touch } from '../domain/factories';
import { repos, repositoryTransaction } from '../storage/repositories/repos';
import { uuid } from '../utils/util';
import { WorkflowRuleError } from './propertyService';

export const EMAIL_TYPES: { value: EmailTemplateType; label: string }[] = [
  { value: 'OFFER_SUMMARY', label: 'Offer letter' },
  { value: 'CONTRACT_COVER', label: 'Contract' },
  { value: 'GENERAL_FOLLOW_UP', label: 'Follow-up' },
  { value: 'REQUEST_INFO', label: 'Information request' },
  { value: 'GENERAL_EMAIL', label: 'General email' },
  { value: 'COLD_SELLER_OUTREACH', label: 'Cold seller outreach' },
  { value: 'LOI_COVER', label: 'Letter of intent' },
  { value: 'REQUEST_WALKTHROUGH', label: 'Walkthrough request' },
  { value: 'REQUEST_COUNTER', label: 'Counter request' },
];
/** Add missing starter categories only; never replace owner wording or published versions. */
export async function ensureProgressTemplates(operatorId: string) {
  return repositoryTransaction(['emailTemplates', 'emailTemplateVersions'], async (tx) => {
    const tr = repos.emailTemplates.inTransaction(tx), vr = repos.emailTemplateVersions.inTransaction(tx);
    const existing = await tr.getAll();
    const bodies: Partial<Record<EmailTemplateType, string>> = {
      OFFER_SUMMARY: 'Hi {{contact.firstName}},\n\nFollowing our conversation about {{property.fullAddress}}, I would like to submit an offer of {{offer.amount}}.\n\nEarnest money: {{offer.earnestMoney}}\nDue diligence: {{offer.dueDiligenceDays}} days\nClosing: {{offer.closingDate}}\nAdditional terms: {{offer.additionalTerms}}\n\nPlease confirm receipt and let me know the next steps.\n\n{{operator.name}}\n{{operator.email}}',
      CONTRACT_COVER: 'Hi {{contact.firstName}},\n\nFollowing our conversation about {{property.fullAddress}}, please review the contract I am sharing for this property.\n\n[Attach the intended contract in Apple Mail before sending. Specify any requested action or deadline here.]\n\nPlease confirm receipt.\n\n{{operator.name}}\n{{operator.email}}',
      GENERAL_FOLLOW_UP: 'Hi {{contact.firstName}},\n\nI am following up on {{property.fullAddress}}. Have you had a chance to review my previous message? Please let me know if you need any additional information or have an update.\n\n{{operator.name}}\n{{operator.email}}',
      GENERAL_EMAIL: 'Hi {{contact.firstName}},\n\nRegarding {{property.fullAddress}}:\n\n[Write your message here.]\n\n{{operator.name}}\n{{operator.email}}',
      // Owner wording, 2026-09-16 (D-141): the first email to a seller reached by cold calling.
      COLD_SELLER_OUTREACH: 'Hi {{contact.firstName}},\n\nMy name is Alex. I work with a group of investors looking to buy a property in {{property.county}} for all-cash.\n\nWould you be interested in selling your property at {{property.address}} for a cash offer?\n\nAlex Morgan\n(555) 010-0000\nyou@example.com',
      REQUEST_INFO: 'Hi {{contact.firstName}},\n\nCould you share additional information about {{property.fullAddress}}?\n\n[Specify the information needed.]\n\n{{operator.name}}\n{{operator.email}}',
    };
    const subjects: Partial<Record<EmailTemplateType, string>> = {
      COLD_SELLER_OUTREACH: 'Cash offer for {{property.address}}',
    };
    for (const entry of EMAIL_TYPES) {
      if (existing.some((t) => t.type === entry.value) || !bodies[entry.value]) continue;
      const id = `progress-template-${entry.value.toLowerCase()}`, versionId = `${id}-v1`;
      await vr.put({ id: versionId, templateId: id, version: 1, status: 'PUBLISHED', subject: subjects[entry.value] ?? `${entry.label} — {{property.fullAddress}}`, body: bodies[entry.value]!, approvalNote: entry.value === 'COLD_SELLER_OUTREACH' ? '' : 'Starter wording — review and customize before sending.', ...audit(operatorId) });
      await tr.put({ id, type: entry.value, name: entry.label, currentPublishedVersionId: versionId, ...audit(operatorId) });
    }
  });
}

/** The wording an operator is about to save. */
export interface TemplateWording { subject: string; body: string }

/**
 * A brand-new template, published immediately as v1.
 *
 * Templates are owner wording (owner, 2026-09-06): the operator adds, edits and deletes them
 * freely, and the review gate lives on the draft they produce, not on the template. History
 * is still kept — every publish is a new version and the previous one is archived, never
 * rewritten — so a letter that went out under v2 can always be read back under v2.
 */
export async function createTemplate(input: {
  name: string; type: EmailTemplateType; wording: TemplateWording; operatorId: string;
}): Promise<EmailTemplate> {
  const name = input.name.trim();
  if (!name) throw new WorkflowRuleError('Give the template a name.');
  if (!input.wording.subject.trim() && !input.wording.body.trim()) {
    throw new WorkflowRuleError('A template needs a subject or a body.');
  }
  return repositoryTransaction(['emailTemplates', 'emailTemplateVersions'], async (tx) => {
    const tr = repos.emailTemplates.inTransaction(tx), vr = repos.emailTemplateVersions.inTransaction(tx);
    const id = uuid();
    const version: EmailTemplateVersion = {
      id: uuid(), templateId: id, version: 1, status: 'PUBLISHED',
      subject: input.wording.subject, body: input.wording.body,
      approvalNote: '', ...audit(input.operatorId),
    };
    const template: EmailTemplate = {
      id, type: input.type, name, currentPublishedVersionId: version.id, ...audit(input.operatorId),
    };
    await vr.put(version);
    await tr.put(template);
    return template;
  });
}

/**
 * Save new wording for an existing template as its next published version. The version that
 * was live is archived in place; drafts a draft-in-progress may hold are left alone.
 */
export async function publishTemplateWording(input: {
  templateId: string; wording: TemplateWording; operatorId: string;
}): Promise<EmailTemplateVersion> {
  return repositoryTransaction(['emailTemplates', 'emailTemplateVersions'], async (tx) => {
    const tr = repos.emailTemplates.inTransaction(tx), vr = repos.emailTemplateVersions.inTransaction(tx);
    const template = await tr.get(input.templateId);
    if (!template) throw new WorkflowRuleError('That template no longer exists.');
    const versions = (await vr.getAll()).filter((v) => v.templateId === template.id);
    const live = versions.find((v) => v.id === template.currentPublishedVersionId);
    if (live && live.subject === input.wording.subject && live.body === input.wording.body) return live;
    if (live && live.status === 'PUBLISHED') await vr.put({ ...live, status: 'ARCHIVED' });
    const next: EmailTemplateVersion = {
      id: uuid(), templateId: template.id,
      version: versions.reduce((m, v) => Math.max(m, v.version), 0) + 1,
      status: 'PUBLISHED', subject: input.wording.subject, body: input.wording.body,
      approvalNote: '', ...audit(input.operatorId),
    };
    await vr.put(next);
    await tr.put(touch({ ...template, currentPublishedVersionId: next.id }, input.operatorId));
    return next;
  });
}

export async function renameTemplate(input: {
  templateId: string; name: string; type: EmailTemplateType; operatorId: string;
}): Promise<EmailTemplate> {
  const name = input.name.trim();
  if (!name) throw new WorkflowRuleError('Give the template a name.');
  const template = await repos.emailTemplates.getOrThrow(input.templateId);
  if (template.name === name && template.type === input.type) return template;
  const next = touch({ ...template, name, type: input.type }, input.operatorId);
  await repos.emailTemplates.put(next);
  return next;
}

/**
 * Remove a template. Its versions are archived rather than deleted — a letter that went out
 * under one of them must still be readable — and the template row itself goes, so it stops
 * being offered when drafting.
 */
export async function deleteTemplate(templateId: string, operatorId: string): Promise<void> {
  const versions = (await repos.emailTemplateVersions.getAll()).filter((v) => v.templateId === templateId);
  for (const v of versions) {
    if (v.status === 'ARCHIVED') continue;
    await repos.emailTemplateVersions.put(touch({ ...v, status: 'ARCHIVED' }, operatorId));
  }
  await repos.emailTemplates.delete(templateId);
}
