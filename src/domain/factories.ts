// Factories for blank/default domain objects. Blank means UNKNOWN — never invented.

import type {
  AuditMeta, Brokerage, Buyer, BuyerContact, BuyerOrganization, Contact, MctpCapture,
  MctpCategory, OfferTerms, Property, Provenance, Realtor, SourcedValue,
} from './types';
import { blankPreferences } from './realtor';
import { blankBuyBox, blankCriteria, blankFundingProfile, blankProofOfFunds } from './buyer';
import { normalizedAddressKey } from './normalize';
import { nowIso, uuid } from '../utils/util';

export function blankProvenance(enteredBy = ''): Provenance {
  return {
    evidenceStatus: 'UNKNOWN', sourceName: '', sourceUrlOrReference: '',
    observedAt: '', enteredBy, notes: '',
  };
}

export function blankSourced<T>(unit?: string): SourcedValue<T> {
  return { value: null, unit, ...blankProvenance() };
}

export function sourced<T>(value: T | null, p: Partial<Provenance> = {}, unit?: string): SourcedValue<T> {
  return { value, unit, ...blankProvenance(), ...p };
}

export function audit(operatorId: string): AuditMeta {
  const t = nowIso();
  return { createdAt: t, createdBy: operatorId, updatedAt: t, updatedBy: operatorId };
}

export function touch<T extends AuditMeta>(record: T, operatorId: string): T {
  return { ...record, updatedAt: nowIso(), updatedBy: operatorId };
}

export function newProperty(operatorId: string, partial: Partial<Property> = {}): Property {
  const base: Property = {
    id: uuid(),
    address1: '', unit: '', city: '', state: '', zip: '', county: '',
    normalizedAddressKey: '',
    apn: '',
    propertyType: 'SINGLE_FAMILY',
    beds: blankSourced<number>(), baths: blankSourced<number>(),
    sqft: blankSourced<number>('sqft'), lotSize: blankSourced<number>('sqft'),
    yearBuilt: blankSourced<number>(),
    occupancyStatus: blankSourced(),
    askingPriceCents: blankSourced<number>('USD cents'),
    stage: 'RESEARCH', priority: 'NORMAL',
    assignedOperatorId: '', currentStrategyClassificationId: '', currentRecommendedOfferId: '',
    listingUrl: '', market: '', campaign: '', source: '', tags: [],
    deadReason: '', reactivationDate: '', doNotContact: false, archived: false,
    notes: '', rawSourceData: null, importBatchId: '',
    ...audit(operatorId),
  };
  const p = { ...base, ...partial };
  p.normalizedAddressKey = normalizedAddressKey(p.address1, p.zip, p.unit);
  return p;
}

export function newContact(operatorId: string, partial: Partial<Contact> = {}): Contact {
  return {
    id: uuid(),
    firstName: '', lastName: '', company: '',
    phones: [], emails: [],
    preferredChannel: 'UNKNOWN', doNotContact: false,
    provenance: blankProvenance(operatorId),
    notes: '',
    ...audit(operatorId),
    ...partial,
  };
}

export function blankMctpCategory(): MctpCategory {
  return {
    summary: '', details: '', confidence: '', evidenceStatus: 'UNKNOWN',
    sourceContactId: '', unresolvedQuestions: '',
  };
}

export function blankMctp(): MctpCapture {
  return {
    motivation: blankMctpCategory(), condition: blankMctpCategory(),
    timeframe: blankMctpCategory(), price: blankMctpCategory(),
    authorityDecisionMakers: '', occupancy: '', payoffLiensKnown: '',
    titleProbateHoaClues: '', preferredContactMethod: '', bestNextStep: '',
  };
}

export function blankOfferTerms(): OfferTerms {
  return {
    earnestMoneyCents: null, dueDiligenceDays: null, closingDate: '',
    closingTimeframeDays: null, financingType: '', closingCompany: '',
    contingencies: '', additionalTerms: '',
  };
}

export function contactFullName(c: Contact | undefined): string {
  if (!c) return '';
  return [c.firstName, c.lastName].filter(Boolean).join(' ') || c.company || '(unnamed contact)';
}

/**
 * The inverse of `contactFullName`, for the places a name arrives as one string: a CSV
 * column, or a correction typed into the call script. First token is the first name and
 * everything after it is the last name — crude, but it round-trips `contactFullName`, and
 * guessing at particles or suffixes would mangle more names than it fixed.
 */
export function splitFullName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') };
}

export function propertyFullAddress(p: Property): string {
  const line = [p.address1, p.unit ? `Unit ${p.unit}` : ''].filter(Boolean).join(', ');
  const area = [p.city, p.state].filter(Boolean).join(', ');
  return [line, area, p.zip].filter(Boolean).join(', ');
}

/**
 * A blank Realtor. Everything unestablished — no invented markets, no assumed
 * investor-friendliness, no fabricated response time. Partial records are expected: agent
 * details arrive gradually, a business card first and the working preferences after the
 * first real conversation.
 */
export function newRealtor(operatorId: string, partial: Partial<Realtor> = {}): Realtor {
  const base: Realtor = {
    id: uuid(),
    firstName: '', lastName: '', displayName: '', avatarUrl: '',
    brokerageId: '', brokerageName: '', licenseNumber: '',
    phone: '', mobilePhone: '', officePhone: '',
    email: '', officeEmail: '', secondaryEmail: '', website: '',
    assistantName: '', assistantEmail: '',
    preferredContactMethod: [], bestTimeToCall: '', respondsBestBy: [],
    agentTypes: [], specialties: [], markets: [], zipCodes: [], propertyTypes: [], dealTypes: [],
    minPriceCents: null, maxPriceCents: null, coverageNotes: '',
    status: 'NEW',
    preferences: blankPreferences(),
    investorFriendlyScore: null,
    dealsTogether: null,
    averageResponseMinutes: null,
    lastActivityAt: '',
    nextFollowUpAt: '', followUpReason: '', followUpPriority: '', followUpOwner: '',
    leadSource: '', tags: [], notes: '', archived: false,
    ...audit(operatorId),
  };
  const r = { ...base, ...partial };
  // Preferences merge field-by-field: a partial that names two of them must not drop the
  // other fourteen back to undefined.
  r.preferences = { ...blankPreferences(), ...(partial.preferences ?? {}) };
  return r;
}

export function newBrokerage(operatorId: string, partial: Partial<Brokerage> = {}): Brokerage {
  return {
    id: uuid(),
    name: '', officePhone: '', officeEmail: '', website: '', address: '',
    markets: [], notes: '',
    ...audit(operatorId),
    ...partial,
  };
}

/**
 * A blank buyer.
 *
 * Everything unknown: no buy box bounds, no criteria answered, no proof of funds, no
 * capacity judgement. Buyer records fill in gradually — a name and a market from a REIA
 * meeting, the price band after the first call, the criteria after the first deal they pass
 * on — and a factory that guessed any of it would put claims about a buyer's business into
 * the database that nobody ever made.
 */
export function newBuyer(operatorId: string, partial: Partial<Buyer> = {}): Buyer {
  const base: Buyer = {
    id: uuid(),
    displayName: '', organizationId: '', organizationName: '', logoUrl: '',
    primaryContactId: '', website: '',
    buyerTypes: [], strategies: [], status: 'NEW',
    buyBox: blankBuyBox(),
    criteria: blankCriteria(),
    dealPreferences: [],
    funding: blankFundingProfile(),
    proofOfFunds: blankProofOfFunds(),
    buyingCapacity: null,
    preferredContactMethod: [], bestTimeToCall: '',
    assistantName: '', assistantEmail: '', acquisitionsEmail: '', dispositionEmail: '',
    titleCompany: '', attorney: '',
    dealsClosed: null, averageAssignmentFeeCents: null, lastActivityAt: '',
    nextFollowUpAt: '', followUpReason: '', followUpPriority: '', followUpOwner: '',
    leadSource: '', tags: [], notes: '', archived: false,
    ...audit(operatorId),
  };
  const b = { ...base, ...partial };
  // Nested objects merge field-by-field: a partial that names two buy-box bounds must not
  // drop the other eighteen back to undefined.
  b.buyBox = { ...blankBuyBox(), ...(partial.buyBox ?? {}) };
  b.criteria = { ...blankCriteria(), ...(partial.criteria ?? {}) };
  b.funding = { ...blankFundingProfile(), ...(partial.funding ?? {}) };
  b.proofOfFunds = { ...blankProofOfFunds(), ...(partial.proofOfFunds ?? {}) };
  return b;
}

export function newBuyerOrganization(
  operatorId: string, partial: Partial<BuyerOrganization> = {},
): BuyerOrganization {
  return {
    id: uuid(),
    name: '', entityType: '', website: '', officePhone: '', officeEmail: '', address: '',
    markets: [], notes: '',
    ...audit(operatorId),
    ...partial,
  };
}

/**
 * A blank contact at a buyer.
 *
 * `id` and `buyerId` are taken from the arguments and NOT from `partial`, which is the whole
 * point of the destructure below. The Add Buyer drawer builds its contact draft before the
 * buyer exists, so that draft carries `buyerId: ''` — spreading it last wrote contacts that
 * belonged to nobody and vanished from the profile the moment it was saved. The owner of a
 * record is not something a partial gets to overwrite.
 */
export function newBuyerContact(
  operatorId: string, buyerId: string, partial: Partial<BuyerContact> = {},
): BuyerContact {
  const { id: _ignoredId, buyerId: _ignoredBuyerId, ...rest } = partial;
  return {
    firstName: '', lastName: '', role: '',
    phone: '', mobilePhone: '', officePhone: '',
    email: '', secondaryEmail: '',
    isPrimary: false, preferredContactMethod: [], bestTimeToCall: '', notes: '',
    doNotContact: false,
    ...audit(operatorId),
    ...rest,
    id: uuid(),
    buyerId,
  };
}

/** "Maya Rodriguez", or '' when neither name is recorded. Never "undefined undefined". */
export function buyerContactName(c: BuyerContact | undefined): string {
  if (!c) return '';
  return [c.firstName, c.lastName].map((s) => (s ?? '').trim()).filter(Boolean).join(' ');
}
