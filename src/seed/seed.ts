// Fictional seed/demo data (spec §2.1 item 17, NFR-004). No real leads, people, or
// addresses. Also seeds the required scripts and email templates as DRAFT-reviewed
// published versions (wording pending owner/legal review — decision D-004).

import type { EmailTemplate, EmailTemplateVersion, EmailTemplateType } from '../domain/types';
import { newContact, newProperty, sourced, audit } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import { createScriptDefinition, publishVersion } from '../services/scriptService';
import { linkContact, saveProperty } from '../services/propertyService';
import { scheduleFollowUp } from '../services/followUpService';
import { uuid, nowIso } from '../utils/util';
import {
  AGENT_SCRIPT_SECTIONS, OBJECTION_SECTIONS, OFFER_PRESENTATION_SECTIONS,
  LANDLORD_SCRIPT_SECTIONS,
  SELLER_SCRIPT_SECTIONS,
} from './seedScripts';

const APPROVAL_NOTE = 'Seed wording — DRAFT pending owner and local professional review. Published for workflow testing only.';

export async function seedScriptsAndTemplates(operatorId: string): Promise<void> {
  const existing = await repos.scriptDefinitions.getAll();
  if (existing.length === 0) {
    const defs = [
      { audience: 'LISTING_AGENT' as const, name: 'Listing Agent Call Script', purpose: 'Qualify listed houses through the listing agent', sections: AGENT_SCRIPT_SECTIONS },
      { audience: 'SELLER' as const, name: 'Direct Seller Call Script', purpose: 'Qualify off-market sellers (MCTP)', sections: SELLER_SCRIPT_SECTIONS },
      { audience: 'LANDLORD' as const, name: 'Landlord Call Script', purpose: 'Qualify rental listings — would they sell rather than re-tenant', sections: LANDLORD_SCRIPT_SECTIONS },
      { audience: 'OBJECTIONS' as const, name: 'Objection / Response Library', purpose: 'Approved objection responses', sections: OBJECTION_SECTIONS },
      { audience: 'OFFER_PRESENTATION' as const, name: 'Offer Presentation', purpose: 'Structure for presenting a reviewed offer', sections: OFFER_PRESENTATION_SECTIONS },
    ];
    for (const d of defs) {
      const { draft } = await createScriptDefinition({ ...d, operatorId });
      await publishVersion(draft.id, operatorId, APPROVAL_NOTE);
    }
  }

  const templates = await repos.emailTemplates.getAll();
  if (templates.length === 0) {
    const seedTemplates: { type: EmailTemplateType; name: string; subject: string; body: string }[] = [
      {
        type: 'OFFER_SUMMARY', name: 'Offer summary',
        subject: 'Offer summary — {{property.fullAddress}}',
        body: `Hello {{contact.firstName}},

Thank you for speaking with me regarding {{property.fullAddress}}. Please review the proposed terms below:

Offer price: {{offer.amount}}
Earnest money: {{offer.earnestMoney}}
Due-diligence/inspection period: {{offer.dueDiligenceDays}} days
Closing: {{offer.closingDate}}
Financing: {{offer.financingType}}
Additional terms: {{offer.additionalTerms}}

This message is a summary for discussion and is not a substitute for the parties' reviewed and signed agreement. Please let me know what questions or counterterms the seller would like us to consider.

Thank you,
{{operator.name}}
{{operator.phone}}
{{operator.email}}`,
      },
      {
        type: 'LOI_COVER', name: 'Letter of intent cover email',
        subject: 'Letter of intent — {{property.fullAddress}}',
        body: `Hello {{contact.firstName}},

As discussed, attached/below is our letter of intent for {{property.fullAddress}} at {{offer.amount}}. This letter is a non-binding summary of proposed terms for discussion; any binding agreement would be a separate written contract reviewed by both parties.

Proposed closing: {{offer.closingDate}}
Due diligence: {{offer.dueDiligenceDays}} days
Financing: {{offer.financingType}}

Happy to walk through any part of it.

{{operator.name}}
{{operator.phone}}
{{operator.email}}`,
      },
      {
        type: 'REQUEST_INFO', name: 'Request for property information',
        subject: 'Quick information request — {{property.fullAddress}}',
        body: `Hello {{contact.firstName}},

Thank you for your time on {{property.fullAddress}}. To finish our review, could you share what you have on: recent repairs or updates, roof/HVAC age, current occupancy, and any disclosures or reports?

Anything you can send helps us get to a concrete number faster.

{{operator.name}}
{{operator.phone}}
{{operator.email}}`,
      },
      {
        type: 'REQUEST_WALKTHROUGH', name: 'Request for walkthrough / access',
        subject: 'Walkthrough request — {{property.fullAddress}}',
        body: `Hello {{contact.firstName}},

Following up on {{property.fullAddress}} — we'd like to schedule a brief walkthrough (or receive current photos/video if easier). What days and times work best?

{{operator.name}}
{{operator.phone}}
{{operator.email}}`,
      },
      {
        type: 'REQUEST_COUNTER', name: 'Request for seller counter',
        subject: 'Following up on our offer — {{property.fullAddress}}',
        body: `Hello {{contact.firstName}},

Checking in on our offer of {{offer.amount}} for {{property.fullAddress}}. If the number or terms don't work as presented, we're genuinely open to a counter — what would work for the seller?

{{operator.name}}
{{operator.phone}}
{{operator.email}}`,
      },
      {
        type: 'GENERAL_FOLLOW_UP', name: 'General follow-up',
        subject: 'Following up — {{property.fullAddress}}',
        body: `Hello {{contact.firstName}},

Just following up on {{property.fullAddress}}. Has anything changed on your end? We're still interested and happy to pick the conversation back up whenever the timing is right.

{{operator.name}}
{{operator.phone}}
{{operator.email}}`,
      },
    ];
    for (const t of seedTemplates) {
      const template: EmailTemplate = {
        id: uuid(), type: t.type, name: t.name, currentPublishedVersionId: '', ...audit(operatorId),
      };
      const version: EmailTemplateVersion = {
        id: uuid(), templateId: template.id, version: 1, status: 'PUBLISHED',
        subject: t.subject, body: t.body, approvalNote: APPROVAL_NOTE, ...audit(operatorId),
      };
      template.currentPublishedVersionId = version.id;
      await repos.emailTemplateVersions.put(version);
      await repos.emailTemplates.put(template);
    }
  }
}

/** Demo records — obviously fictional. */
export async function seedDemoData(operatorId: string): Promise<void> {
  const existing = await repos.properties.getAll();
  if (existing.length > 0) return;

  const demoProv = {
    evidenceStatus: 'REPORTED' as const, sourceName: 'Demo data (fictional)',
    sourceUrlOrReference: '', observedAt: nowIso(), enteredBy: operatorId,
    notes: 'Fictional seed record for testing.',
  };

  // 1. House with agent — canonical calculator numbers
  const p1 = newProperty(operatorId, {
    address1: '1001 Example Ave', city: 'Demoville', state: 'FL', zip: '33400',
    county: 'Demo County', propertyType: 'SINGLE_FAMILY', stage: 'READY_TO_CALL',
    market: 'Demo Market', campaign: 'Demo Campaign', source: 'Demo list',
    priority: 'HIGH', assignedOperatorId: operatorId,
  });
  p1.sqft = sourced(1000, { ...demoProv }, 'sqft');
  p1.beds = sourced(3, { ...demoProv });
  p1.baths = sourced(2, { ...demoProv });
  p1.askingPriceCents = sourced(9_500_000, { ...demoProv }, 'USD cents');
  await saveProperty(p1, operatorId, true);
  const agent = newContact(operatorId, {
    firstName: 'Alex', lastName: 'Demoagent', company: 'Fictional Realty',
    phones: [{ label: 'mobile', number: '5550100001' }],
    emails: [{ label: 'work', email: 'alex@example.invalid' }],
    provenance: { ...demoProv },
  });
  await linkContact({ propertyId: p1.id, contact: agent, role: 'LISTING_AGENT', isPrimary: true, operatorId });
  await scheduleFollowUp({
    propertyId: p1.id, contactId: agent.id, type: 'CALL', reason: 'First outreach call',
    dueAt: new Date().toISOString(), assignedOperatorId: operatorId, operatorId,
  });

  // 2. Off-market seller house
  const p2 = newProperty(operatorId, {
    address1: '77 Sample St', unit: 'B', city: 'Demoville', state: 'FL', zip: '33400',
    county: 'Demo County', propertyType: 'SINGLE_FAMILY', stage: 'RESEARCH',
    market: 'Demo Market', source: 'Driving for dollars (demo)',
  });
  p2.sqft = sourced(1842, {
    ...demoProv, evidenceStatus: 'VERIFIED', sourceName: 'County Property Appraiser (demo)',
    notes: 'Fictional verified value for demo.',
  }, 'sqft');
  await saveProperty(p2, operatorId, true);
  const seller = newContact(operatorId, {
    firstName: 'Sam', lastName: 'Demoseller',
    phones: [{ label: 'home', number: '5550100002' }],
    provenance: { ...demoProv },
  });
  await linkContact({ propertyId: p2.id, contact: seller, role: 'SELLER', isPrimary: true, operatorId });

  // 3. LAND record — proves the house-analysis block (UAT-012)
  const p3 = newProperty(operatorId, {
    address1: '0 Vacant Lot Rd', city: 'Demoville', state: 'FL', zip: '33401',
    county: 'Demo County', propertyType: 'LAND', stage: 'RESEARCH',
    market: 'Demo Market', source: 'Demo list',
    notes: 'Vacant land — house offer analysis is intentionally blocked for this record.',
  });
  await saveProperty(p3, operatorId, true);
}
