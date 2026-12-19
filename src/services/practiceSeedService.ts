// Made-up leads for the practice workspace (owner request 2026-10-03). Practice only: every function here
// refuses to run outside a practice build, so the real workspace can never receive a fake lead.
//
// Every number is in 555-0100…0199, the range reserved for fiction — and the practice phone never dials
// anyway. The leads go in through the same capture and follow-up services as real ones, so what you see in
// practice is exactly what a real lead of each kind looks like: PPL from Zillow, FSBO owner, FSBO with a number
// nobody named (role to review), agent listings, a promised callback, a do-not-call contact, a lead with no
// number. Loading twice adds nothing twice (fixed listing ids match on recapture).

import { ingestListingCapture } from './listingCaptureService';
import { scheduleFollowUp } from './followUpService';
import { deleteProperty } from './propertyDeletionService';
import { isPracticeBuild } from './practiceMode';
import { repos } from '../storage/repositories/repos';
import { touch } from '../domain/factories';

const ZPID_PREFIX = '9555';

interface PracticeLead {
  n: number;
  street: string;
  fsbo: boolean | null;
  agent: { name: string; brokerage: string; phone: string; listedBy?: 'OWNER' | '' } | null;
  ppl?: { provider: string; receivedDaysAgo: number | null };
  callbackDue?: boolean;
  doNotCall?: boolean;
  price: number;
}

const phone = (n: number) => `5615550${String(100 + n).padStart(3, '0')}`;

const LEADS: PracticeLead[] = [
  { n: 1, street: '101 Practice PPL Way', fsbo: true, agent: { name: 'Pat Practice', brokerage: '', phone: phone(1), listedBy: 'OWNER' }, ppl: { provider: 'LeadZolo', receivedDaysAgo: 2 }, price: 189000 },
  { n: 2, street: '102 Practice PPL Way', fsbo: false, agent: { name: 'Avery Agent', brokerage: 'Practice Realty', phone: phone(2) }, ppl: { provider: 'LeadZolo', receivedDaysAgo: null }, price: 214000 },
  { n: 3, street: '103 Practice PPL Way', fsbo: true, agent: { name: 'Riley Owner', brokerage: '', phone: phone(3), listedBy: 'OWNER' }, ppl: { provider: '', receivedDaysAgo: 6 }, price: 172500 },
  { n: 4, street: '104 Practice FSBO Ave', fsbo: true, agent: { name: 'Jordan Seller', brokerage: '', phone: phone(4), listedBy: 'OWNER' }, price: 199900 },
  { n: 5, street: '105 Practice FSBO Ave', fsbo: true, agent: { name: '', brokerage: '', phone: phone(5) }, price: 159000 },
  { n: 6, street: '106 Practice Agent Rd', fsbo: false, agent: { name: 'Casey Agent', brokerage: 'Practice Realty', phone: phone(6) }, price: 239000 },
  { n: 7, street: '107 Practice Agent Rd', fsbo: false, agent: { name: 'Morgan Broker', brokerage: 'Sample Homes Group', phone: phone(7) }, price: 205000 },
  { n: 8, street: '108 Practice Callback Ct', fsbo: false, agent: { name: 'Taylor Agent', brokerage: 'Practice Realty', phone: phone(8) }, callbackDue: true, price: 225000 },
  { n: 9, street: '109 Practice DNC Ln', fsbo: true, agent: { name: 'Drew Nocall', brokerage: '', phone: phone(9), listedBy: 'OWNER' }, doNotCall: true, price: 181000 },
  { n: 10, street: '110 Practice NoPhone Ln', fsbo: false, agent: null, price: 167000 },
];

function assertPractice(): void {
  if (!isPracticeBuild()) {
    throw new Error('Practice leads can only be loaded in the practice workspace (./practice.sh, port 4175).');
  }
}

const dayOffset = (days: number) => {
  const d = new Date(Date.now() - days * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Load (or top up) the practice leads. Returns how many were new. */
export async function loadPracticeLeads(operatorId: string): Promise<{ created: number; total: number }> {
  assertPractice();
  let created = 0;
  for (const lead of LEADS) {
    const zpid = `${ZPID_PREFIX}${String(lead.n).padStart(4, '0')}`;
    const result = await ingestListingCapture({
      payloadVersion: 1, source: 'zillow', capturedAt: new Date().toISOString(), extensionVersion: 'practice',
      url: `https://www.zillow.com/homedetails/${zpid}_zpid/`, sourceId: zpid,
      address: { street: lead.street, city: 'Riviera Beach', state: 'FL', zip: '33404' },
      listing: { price: lead.price, status: 'FOR_SALE', ...(lead.fsbo === null ? {} : { forSaleByOwner: lead.fsbo }) },
      facts: { beds: 3, baths: 2, sqft: 1250 + lead.n * 20, yearBuilt: 1970 + lead.n },
      ...(lead.agent ? { agent: lead.agent } : {}),
      ...(lead.ppl ? { ppl: { isPpl: true, provider: lead.ppl.provider, receivedAt: lead.ppl.receivedDaysAgo === null ? '' : dayOffset(lead.ppl.receivedDaysAgo) } } : {}),
    });
    if (result.status === 'created') created += 1;
    const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === result.propertyId);
    const contactId = roles[0]?.contactId ?? '';
    if (lead.doNotCall && contactId) {
      const c = await repos.contacts.get(contactId);
      if (c && !c.doNotContact) {
        await repos.contacts.put(touch({ ...c, doNotContact: true, doNotContactAt: new Date().toISOString(), doNotContactReason: 'Practice: asked not to be called' }, operatorId));
      }
    }
    if (lead.callbackDue && contactId) {
      const open = (await repos.followUpTasks.getAll()).some((t) => t.propertyId === result.propertyId && t.status === 'OPEN');
      if (!open) {
        await scheduleFollowUp({
          propertyId: result.propertyId, contactId, type: 'CALL', reason: 'Practice: promised to call back this morning',
          dueAt: new Date(Date.now() - 60 * 60_000).toISOString(), assignedOperatorId: operatorId, operatorId, entityType: 'PROPERTY',
        });
      }
    }
  }
  return { created, total: LEADS.length };
}

/** Remove the practice leads and everything recorded on them (calls, tasks, offers), then load them fresh. */
export async function resetPracticeLeads(operatorId: string): Promise<{ removed: number; created: number }> {
  assertPractice();
  const listings = await repos.listingRecords.getAll();
  const ids = [...new Set(listings.filter((l) => l.mlsOrReferenceId.startsWith(ZPID_PREFIX)).map((l) => l.propertyId))];
  for (const id of ids) {
    if (await repos.properties.get(id)) await deleteProperty(id);
  }
  const { created } = await loadPracticeLeads(operatorId);
  return { removed: ids.length, created };
}
