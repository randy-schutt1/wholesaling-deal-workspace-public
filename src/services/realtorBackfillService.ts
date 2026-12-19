/**
 * Build Realtor records from the agents already recorded on your properties.
 *
 * The listing agent for most of these properties was captured twice when the list was
 * imported: as a `Contact` with the LISTING_AGENT role, and as raw import columns
 * ("Source - Listing Agent", "Source - Brokerage"). Neither is a relationship record — the
 * contact is a person attached to one transaction, and the raw column is a string on a
 * property — so the Realtors screen starts empty even though the agents are right there.
 *
 * This reads both and produces the canonical records, deterministically. It is a one-way
 * derivation with no guessing: an agent's coverage is assembled from the properties they are
 * actually on, and everything the source data does not establish — phone, email, licence,
 * every working preference, response time, deal count — is left unset rather than invented.
 * An agent we have never spoken to must not arrive looking like one we know.
 *
 * Idempotent. Re-running matches existing agents by name, merges any new markets/ZIPs/property
 * types onto them, and adds only the links that are missing.
 */

import type { Property, Realtor, RealtorSpecialty } from '../domain/types';
import { newRealtor } from '../domain/factories';
import { realtorDisplayName } from '../domain/realtor';
import { repos } from '../storage/repositories/repos';
import { appendRealtorActivity, linkRealtorToProperty, resolveBrokerage } from './realtorService';
import { touch } from '../domain/factories';

/** Raw import column names carrying agent identity. */
const AGENT_COLUMN = 'Source - Listing Agent';
const BROKERAGE_COLUMN = 'Source - Brokerage';
const LISTING_SOURCE_COLUMN = 'Source - Listing Source';

/**
 * Values that occupy the agent column but are not an agent.
 *
 * An FSBO listing records "— owner direct —" as its listing agent, which is a marker meaning
 * *there is no agent*. Turning that into a Realtor would create a fictitious person, link three
 * unrelated properties to them, and put them in the call list — the exact opposite of what this
 * module is for. Matched after normalising, so any dash variant is caught.
 */
function isNotAnAgent(value: string): boolean {
  const v = value.trim().toLowerCase().replace(/[—–-]/g, '').replace(/\s+/g, ' ').trim();
  if (!v) return true;
  return [
    'owner direct', 'owner', 'fsbo', 'by owner', 'for sale by owner', 'n/a', 'na', 'none',
    'unknown', 'tbd',
  ].includes(v);
}

/** A brokerage string that names no brokerage. */
function isNotABrokerage(value: string): boolean {
  const v = value.trim().toLowerCase().replace(/[—–-]/g, '').trim();
  return !v || ['fsbo', 'n/a', 'na', 'none', 'unknown'].includes(v);
}

/** Match key for an agent name: case- and spacing-insensitive, punctuation kept. */
export function agentKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function cleanCell(raw: Record<string, string> | null | undefined, key: string): string {
  const value = raw?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

/** "MLS / Agent" → "MLS Listing", so it lands on the same menu value the form offers. */
function leadSourceFor(listingSource: string, propertySource: string): string {
  const s = listingSource.toLowerCase();
  if (s.includes('mls') || s.includes('agent')) return 'MLS Listing';
  if (s.includes('zillow')) return 'Zillow';
  return listingSource || propertySource || '';
}

/** What an agent listing this property evidences about the niches they work. */
function specialtiesFor(properties: Property[]): RealtorSpecialty[] {
  const out = new Set<RealtorSpecialty>(['LISTING']);
  for (const p of properties) {
    if (p.propertyType === 'MULTI_FAMILY') out.add('MULTIFAMILY');
    else if (p.propertyType === 'LAND') out.add('LAND');
    else out.add('RESIDENTIAL');
  }
  return [...out];
}

export interface BackfillAgentPlan {
  name: string;
  brokerage: string;
  /** Addresses this agent is the listing agent for. */
  addresses: string[];
  markets: string[];
  zips: string[];
  leadSource: string;
  /** True when a Realtor with this name already exists — it will be merged, not duplicated. */
  existing: boolean;
  /** How many property contacts will be pointed at this agent record. */
  contactsLinked: number;
}

export interface RealtorBackfillReport {
  /** Agents that will be / were created. */
  created: number;
  /** Agents already on file, merged rather than duplicated. */
  merged: number;
  /** Property links created. */
  linked: number;
  /** Transaction contacts pointed at the agent record they turned out to be. */
  contactsLinked: number;
  brokeragesCreated: number;
  /** Properties that yielded no agent, and why — never silently dropped. */
  skipped: { address: string; reason: string }[];
  plans: BackfillAgentPlan[];
}

interface Gathered {
  name: string;
  brokerage: string;
  leadSource: string;
  properties: Property[];
  /**
   * Contacts on those properties that are provably this same agent — same name, agent role.
   * These get `realtorId` pointing at the record derived here, so the transaction contact and
   * the relationship record stop being two unconnected people.
   */
  contactIds: string[];
}

/**
 * Read every property and group them by the listing agent recorded on them.
 *
 * The raw import column wins over the linked contact: it is the same name (they were written
 * together at import) but it also carries the brokerage, which the contact record does not.
 * The contact is the fallback for a property imported without raw columns.
 */
async function gather(): Promise<{ agents: Map<string, Gathered>; skipped: { address: string; reason: string }[] }> {
  const [properties, roles, contacts] = await Promise.all([
    repos.properties.getAll(), repos.propertyContactRoles.getAll(), repos.contacts.getAll(),
  ]);
  const contactById = new Map(contacts.map((c) => [c.id, c]));
  const agents = new Map<string, Gathered>();
  const skipped: { address: string; reason: string }[] = [];

  for (const property of properties) {
    if (property.archived) continue;
    const raw = property.rawSourceData;
    let name = cleanCell(raw, AGENT_COLUMN);
    let brokerage = cleanCell(raw, BROKERAGE_COLUMN);

    // The agent-role contact on this property is now resolved ALWAYS, not only as a fallback
    // when the raw column is empty. The raw column still wins for the name and brokerage —
    // it carries both, the contact carries one — but the contact is the person this agent
    // record has to be linked to, and reading it only when the raw column was missing meant
    // the common case produced no link at all.
    const agentRole = roles.find((r) => r.propertyId === property.id
      && (r.role === 'LISTING_AGENT' || r.role === 'BUYER_AGENT' || r.role === 'BROKER'));
    const contact = agentRole ? contactById.get(agentRole.contactId) : undefined;
    const contactName = contact
      ? [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim()
      : '';

    if (!name) {
      name = contactName;
      if (contact) brokerage = brokerage || contact.company.trim();
    }

    const label = property.address1 || '(no address)';
    if (!name) {
      skipped.push({ address: label, reason: 'No listing agent recorded on this property' });
      continue;
    }
    if (isNotAnAgent(name)) {
      skipped.push({ address: label, reason: `Listed "${name}" — for sale by owner, no agent` });
      continue;
    }

    const key = agentKey(name);
    // Only link a contact whose name actually matches the agent this property is filed under.
    // A property whose raw column says "Sarah Mitchell" and whose agent-role contact is
    // someone else describes two different people, and pointing one at the other would create
    // exactly the false identity this link exists to prevent.
    const linkableContactId = contact && contactName && agentKey(contactName) === key
      ? contact.id
      : '';
    const existing = agents.get(key);
    if (existing) {
      existing.properties.push(property);
      if (linkableContactId && !existing.contactIds.includes(linkableContactId)) {
        existing.contactIds.push(linkableContactId);
      }
      if (!existing.brokerage && !isNotABrokerage(brokerage)) existing.brokerage = brokerage;
    } else {
      agents.set(key, {
        name,
        brokerage: isNotABrokerage(brokerage) ? '' : brokerage,
        leadSource: leadSourceFor(cleanCell(raw, LISTING_SOURCE_COLUMN), property.source),
        properties: [property],
        contactIds: linkableContactId ? [linkableContactId] : [],
      });
    }
  }
  return { agents, skipped };
}

function coverageOf(properties: Property[]) {
  const markets = new Set<string>();
  const zips = new Set<string>();
  const propertyTypes = new Set<Property['propertyType']>();
  for (const p of properties) {
    // The market label if the workspace uses one, else the county — never both, and never a
    // city, which is finer than the markets the filter menu offers.
    const market = (p.market || p.county).trim();
    if (market) markets.add(market);
    if (p.zip) zips.add(p.zip);
    propertyTypes.add(p.propertyType);
  }
  return {
    markets: [...markets].sort(),
    zips: [...zips].sort(),
    propertyTypes: [...propertyTypes],
  };
}

/** Union two lists, preserving the existing order and appending what is new. */
function mergeList<T>(existing: T[], incoming: T[]): T[] {
  const out = [...existing];
  for (const item of incoming) if (!out.includes(item)) out.push(item);
  return out;
}

/**
 * Derive the Realtor records.
 *
 * `dryRun` returns exactly the same report without writing anything, so the UI can show what
 * is about to happen to a real dataset before it happens.
 */
export async function backfillRealtorsFromProperties(
  operatorId: string,
  options: { dryRun?: boolean } = {},
): Promise<RealtorBackfillReport> {
  const { dryRun = false } = options;
  const { agents, skipped } = await gather();
  const [existingRealtors, existingRelationships, existingBrokerages] = await Promise.all([
    repos.realtors.getAll(),
    repos.realtorPropertyRelationships.getAll(),
    repos.brokerages.getAll(),
  ]);

  const byKey = new Map(existingRealtors.map((r) => [agentKey(realtorDisplayName(r)), r]));
  const linkKeys = new Set(existingRelationships.map((r) => `${r.realtorId}|${r.propertyId}`));
  const brokerageNames = new Set(existingBrokerages.map((b) => b.name.trim().toLowerCase()));

  const report: RealtorBackfillReport = {
    created: 0, merged: 0, linked: 0, contactsLinked: 0, brokeragesCreated: 0, skipped, plans: [],
  };

  for (const gathered of [...agents.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const coverage = coverageOf(gathered.properties);
    const found = byKey.get(agentKey(gathered.name));

    report.plans.push({
      name: gathered.name,
      brokerage: gathered.brokerage,
      addresses: gathered.properties.map((p) => p.address1 || '(no address)'),
      markets: coverage.markets,
      zips: coverage.zips,
      leadSource: gathered.leadSource,
      existing: !!found,
      contactsLinked: gathered.contactIds.length,
    });

    const willCreateBrokerage = !!gathered.brokerage
      && !brokerageNames.has(gathered.brokerage.trim().toLowerCase());
    if (willCreateBrokerage) {
      report.brokeragesCreated++;
      brokerageNames.add(gathered.brokerage.trim().toLowerCase());
    }
    if (found) report.merged++; else report.created++;

    const newLinks = gathered.properties
      .filter((p) => !found || !linkKeys.has(`${found.id}|${p.id}`)).length;
    report.linked += newLinks;
    report.contactsLinked += gathered.contactIds.length;

    if (dryRun) continue;

    const brokerage = gathered.brokerage
      ? await resolveBrokerage(gathered.brokerage, operatorId, { markets: coverage.markets })
      : null;

    let realtor: Realtor;
    if (found) {
      // Merge: widen the coverage with anything new, never narrow it and never overwrite a
      // detail the operator has since filled in by hand.
      realtor = touch({
        ...found,
        brokerageName: found.brokerageName || gathered.brokerage,
        brokerageId: found.brokerageId || brokerage?.id || '',
        markets: mergeList(found.markets, coverage.markets),
        zipCodes: mergeList(found.zipCodes, coverage.zips),
        propertyTypes: mergeList(found.propertyTypes, coverage.propertyTypes),
        specialties: mergeList(found.specialties, specialtiesFor(gathered.properties)),
        agentTypes: found.agentTypes.length > 0 ? found.agentTypes : ['LISTING_AGENT'],
        leadSource: found.leadSource || gathered.leadSource,
      }, operatorId);
      await repos.realtors.put(realtor);
    } else {
      realtor = newRealtor(operatorId, {
        displayName: gathered.name,
        // The name arrives as one string from a listing. Splitting it is a guess about which
        // token is the surname, and it would be a guess stored as fact — so `displayName`
        // carries it verbatim and the name parts stay empty until someone fills them in.
        brokerageName: gathered.brokerage,
        brokerageId: brokerage?.id ?? '',
        agentTypes: ['LISTING_AGENT'],
        specialties: specialtiesFor(gathered.properties),
        markets: coverage.markets,
        zipCodes: coverage.zips,
        propertyTypes: coverage.propertyTypes,
        // NEW, not ACTIVE: these agents came off a listing, not off a conversation. Every
        // working preference stays UNKNOWN, and no deal count or response time is invented.
        status: 'NEW',
        leadSource: gathered.leadSource,
        tags: ['from-properties'],
        notes: `Imported from the listing agent recorded on ${gathered.properties.length} `
          + `propert${gathered.properties.length === 1 ? 'y' : 'ies'} in this workspace. `
          + 'Contact details, working preferences and relationship history are not yet '
          + 'established — nothing here has been confirmed with the agent.',
      });
      await repos.realtors.put(realtor);
      await appendRealtorActivity({
        realtorId: realtor.id, activityType: 'REALTOR_CREATED', operatorId,
        summary: `Imported from listing data on ${gathered.properties.length} propert`
          + `${gathered.properties.length === 1 ? 'y' : 'ies'}`,
        details: gathered.properties.map((p) => p.address1).join(', '),
      });
      byKey.set(agentKey(gathered.name), realtor);
    }

    for (const property of gathered.properties) {
      if (linkKeys.has(`${realtor.id}|${property.id}`)) continue;
      await linkRealtorToProperty({
        realtorId: realtor.id,
        propertyId: property.id,
        relationshipType: 'LISTING_AGENT',
        // The listing agent is who you call about that house, and these properties have
        // exactly one agent each.
        isPrimary: true,
        notes: 'Derived from the listing data imported with this property.',
        operatorId,
      });
      linkKeys.add(`${realtor.id}|${property.id}`);
    }

    // The transaction contacts that are this agent now say so. Written last, so a contact is
    // only pointed at a realtor record that certainly exists.
    for (const contactId of gathered.contactIds) {
      const contact = await repos.contacts.get(contactId);
      // An operator who has already linked this contact by hand keeps their answer: this
      // derivation widens what is known, it never overrules a person.
      if (!contact || contact.realtorId) continue;
      await repos.contacts.put(touch({ ...contact, realtorId: realtor.id }, operatorId));
    }
  }

  return report;
}
