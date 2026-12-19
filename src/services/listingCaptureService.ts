// Ingest one listing captured by the browser extension — D-111.
//
// The extension is an INTAKE accelerator, not a second workspace. So this service does no new
// kind of work: it builds the same `Property` the importer builds, deduplicates it with the
// same keys, enriches with the same strictly-additive rule, and records the same append-only
// lead-source provenance. Everything it writes goes through the repositories, so the cloud
// outbox mirrors a captured property exactly as it mirrors a typed one.
//
// The governing rule, which is the whole reason this is a service and not a form:
//
//   IMPORTED WEB DATA IS SOURCE DATA. WHAT THE OPERATOR TYPED IS OPERATING DATA.
//   OPERATING DATA WINS.
//
// Pressing "Add to WDW" on a property already in the workspace must therefore be SAFE — not
// merely non-duplicating. It fills blanks, appends to the listing's price history, and records
// that the listing was seen again. It never touches a stage, a note, an offer, a task, an
// analysis, a repair estimate, or any value already answered.

import type {
  Contact, ListingPriceHistoryEntry, ListingRecord, Property, PropertyLeadSource,
} from '../domain/types';
import {
  CaptureValidationError, captureAddressLine, normalizeListingCapture, readCapturedPpl, type NormalizedCapture,
} from '../domain/listingCapture';
import { audit, newContact, newProperty, sourced, touch } from '../domain/factories';
import { normalizedAddressKey, normalizeStreet, normalizeUnit, normalizeZip } from '../domain/normalize';
import { addressMatchesQuery, likelySameAddress } from '../domain/addressMatch';
import { mergePublicRecord } from '../domain/publicRecord';
import { STAGE_LABELS } from '../domain/stages';
import { getConfig } from './configService';
import { enrichProperty } from './importService';
import { recordLeadSource, leadSourcesFor, hasSameSource } from './leadSourceService';
import { addPplSource, type AttributionResult } from './leadAttributionService';
import { linkContact } from './propertyService';
import { ROLE_TO_REVIEW, normalizeProvider } from '../domain/leadIdentity';
import { appendTimelineEvent } from './timelineService';
import { repos } from '../storage/repositories/repos';
import { nowIso, uuid } from '../utils/util';

/** How a capture is labelled wherever provenance is shown. */
export const CAPTURE_LIST_NAME = 'Zillow capture (browser extension)';

export interface CaptureIngestResult {
  status: 'created' | 'existing';
  propertyId: string;
  /** Hash route for the property workspace. The extension prefixes its configured base URL. */
  propertyPath: string;
  address: string;
  /** Blank fields this capture filled on a property that already existed. */
  filled: string[];
  /** True when the matched property is archived — the operator needs to know before calling. */
  archived: boolean;
  /**
   * Which identifier matched an existing record, for the operator to weigh. 'OPERATOR' when the
   * operator picked the record themselves in the popup (D-156).
   */
  matchedOn: 'LISTING_ID' | 'LISTING_URL' | 'ADDRESS' | 'OPERATOR' | '';
  /**
   * What happened to the property's listing link (D-156): `filled` — it had none and now has this
   * one; `same` — it already had this one; `kept` — it had a DIFFERENT link, which was kept;
   * `replaced` — it had a different link and the operator asked for this one instead.
   */
  listingLink: { status: 'filled' | 'same' | 'kept' | 'replaced' | 'new'; previous: string };
  /** Fields that came from the page text because the structured read missed them. */
  textFallbackFields: string[];
  /**
   * "Also a PPL lead" (D-150): what happened to the PPL record, or null when it was not ticked.
   * A `failed` here means the property IS saved and only the PPL mark is missing — the popup
   * offers Retry for exactly that, through `addPplToCapturedProperty`.
   */
  ppl: AttributionResult | null;
  /**
   * The seller as the PPL provider has them (D-151): linked as a SELLER contact, or matched to
   * one already on the property. null when the operator gave no seller name or phone.
   */
  pplSeller: PplSellerResult | null;
  /** Who the captured contact was linked as, and why (D-150). '' when no contact was linked. */
  contactRole: 'SELLER' | 'LISTING_AGENT' | 'UNKNOWN' | '';
  contactRoleReason: string;
}

export interface PplSellerResult {
  status: 'added' | 'matched' | 'failed';
  contactId: string;
  /** Whether the seller is the property's primary contact — the one Calls rings first. */
  isPrimary: boolean;
  /** One sentence for the operator. */
  message: string;
}

/**
 * Provenance stamped on every value a capture writes.
 *
 * REPORTED, never VERIFIED: a listing page is the seller's side of an argument. The source URL
 * is the page itself, so a later reader can go and see what it said.
 */
function captureProvenance(c: NormalizedCapture, operatorId: string) {
  return {
    evidenceStatus: 'REPORTED' as const,
    sourceName: 'Zillow listing (captured)',
    sourceUrlOrReference: c.url,
    observedAt: c.capturedAt,
    enteredBy: operatorId,
    notes: 'Captured from the Zillow listing page by the browser extension; a listing is a claim, not a verified fact.',
  };
}

/** The Property a capture describes, as if it were new. Also the input to enrichment. */
function captureToProperty(c: NormalizedCapture, operatorId: string): Property {
  const prov = captureProvenance(c, operatorId);
  const p = newProperty(operatorId, {
    address1: c.street,
    unit: c.unit,
    city: c.city,
    state: c.state,
    zip: c.zip,
    county: c.county,
    listingUrl: c.url,
    listingKind: c.listingKind === 'UNKNOWN' ? 'FOR_SALE' : c.listingKind,
    // A listing captured off a portal is on-market by definition, and `sourceKey('Zillow')`
    // resolves to the same channel — set explicitly so the record is coherent even before
    // the lead-source projection runs.
    source: c.sourceLabel,
    channel: 'ON_MARKET',
    latestLeadSource: c.sourceLabel,
    latestChannel: 'ON_MARKET',
    leadSourceCount: 1,
    // Owner-chosen landing stage (D-111): a listing is captured in order to phone the agent
    // about it, so it arrives call-ready rather than needing a triage click first.
    stage: 'READY_TO_CALL',
  });
  if (c.propertyType) p.propertyType = c.propertyType;
  // Coordinates are stored as well as noted, because a captured comp needs the subject's
  // position to report how far away it sold (D-115).
  if (c.latitude !== null) p.latitude = c.latitude;
  if (c.longitude !== null) p.longitude = c.longitude;
  if (c.priceCents !== null) p.askingPriceCents = sourced(c.priceCents, prov, 'USD cents');
  if (c.beds !== null) p.beds = sourced(c.beds, prov);
  if (c.baths !== null) p.baths = sourced(c.baths, prov);
  if (c.sqft !== null) p.sqft = sourced(c.sqft, prov, 'sqft');
  if (c.yearBuilt !== null) p.yearBuilt = sourced(c.yearBuilt, prov);
  if (c.lotSizeSqft !== null) p.lotSize = sourced(c.lotSizeSqft, prov, 'sqft');
  // For sale by owner is not modelled as a field; it is the single most important thing about
  // how you approach the call, so it goes on as a tag the property list can filter.
  if (c.forSaleByOwner === true) p.tags = ['FSBO'];
  const pr = mergePublicRecord(undefined, c.publicRecord, prov);
  if (pr.next) p.publicRecord = pr.next;
  p.normalizedAddressKey = normalizedAddressKey(p.address1, p.zip, p.unit);
  return p;
}

/**
 * Find the property this capture is already about, if any.
 *
 * Order is deliberate and runs strongest-first:
 *
 *   1. The portal's own listing id, recorded on a listing record. Exact: it identifies THIS
 *      listing of THIS house, and survives the address being edited by hand afterwards.
 *   2. The listing URL on the property or a listing record.
 *   3. The normalised address key — street + ZIP + unit, the importer's key.
 *
 * Archived records are matched too, and the result says so. Skipping them would hand back a
 * second copy of a property the operator deliberately put away, which is the one outcome the
 * importer calls always wrong.
 */
async function findExisting(c: NormalizedCapture): Promise<{ id: string; matchedOn: ExactMatch }> {
  const listings = await repos.listingRecords.getAll();

  if (c.sourceId) {
    const byId = listings.find((l) => l.mlsOrReferenceId.trim() === c.sourceId);
    if (byId) return { id: byId.propertyId, matchedOn: 'LISTING_ID' };
  }

  const properties = await repos.properties.getAll();
  const sameUrl = (a: string, b: string) => !!a && !!b && canonicalUrl(a) === canonicalUrl(b);
  const byUrlProperty = properties.find((p) => sameUrl(p.listingUrl, c.url));
  if (byUrlProperty) return { id: byUrlProperty.id, matchedOn: 'LISTING_URL' };
  const byUrlListing = listings.find((l) => sameUrl(l.listingUrl, c.url));
  if (byUrlListing) return { id: byUrlListing.propertyId, matchedOn: 'LISTING_URL' };

  const key = normalizedAddressKey(c.street, c.zip, c.unit);
  // An address key with no ZIP is a weak key — `123 main st||` would match that street in
  // every ZIP. The importer guards the same way by preferring the parcel number; here the
  // honest move is to create a new record and let the operator merge if it is the same house.
  if (c.zip) {
    const byAddress = properties.find((p) => p.normalizedAddressKey === key);
    if (byAddress) return { id: byAddress.id, matchedOn: 'ADDRESS' };
  }
  return { id: '', matchedOn: '' };
}

type ExactMatch = 'LISTING_ID' | 'LISTING_URL' | 'ADDRESS' | '';

/** How many "possible match" records the popup is offered. More is noise, not help. */
const MAX_POSSIBLE = 3;

/**
 * Records that are PROBABLY this house but did not match exactly (D-156) — same house number and
 * street name, spelled or completed differently. Never acted on here: the popup shows them and
 * the operator chooses. Archived records are included and flagged, as `findExisting` does.
 */
async function findPossibleMatches(c: NormalizedCapture, excludeId: string): Promise<Property[]> {
  const captured = { address1: c.street, unit: c.unit, city: c.city, zip: c.zip };
  return (await repos.properties.getAll())
    .filter((p) => p.id !== excludeId && likelySameAddress(captured, p))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_POSSIBLE);
}

/** One existing record, described the way the popup shows it (D-156). */
export interface CaptureMatchCandidate {
  propertyId: string;
  propertyPath: string;
  address: string;
  /** Where the lead came from most recently ("LeadZolo", "Zillow"); '' when unrecorded. */
  source: string;
  /** The seller on the record (primary first); '' when none is linked. */
  sellerName: string;
  stage: string;
  archived: boolean;
  /** The link the record already has; '' when none. */
  listingUrl: string;
  /** The record has a listing link and it is not the one being captured. */
  linkConflict: boolean;
  /** For a possible match: what differs from the page, in words ("no ZIP on the record"). */
  differences: string[];
}

export interface CaptureLookupResult {
  status: 'ok';
  /** EXACT: saving attaches to `candidates[0]` without asking. POSSIBLE: the operator decides. */
  match: 'EXACT' | 'POSSIBLE' | 'NONE';
  matchedOn: ExactMatch;
  candidates: CaptureMatchCandidate[];
  /** The address as WDW read it from the page, for the popup's heading. */
  address: string;
}

function addressLine(p: Property): string {
  const street = [p.address1, p.unit ? `Unit ${p.unit}` : ''].filter(Boolean).join(', ');
  const area = [p.city, [p.state, p.zip].filter(Boolean).join(' ')].filter((x) => x.trim()).join(', ');
  return [street, area].filter((x) => x.trim()).join(', ');
}

async function sellerNames(): Promise<Map<string, string>> {
  const roles = (await repos.propertyContactRoles.getAll())
    .filter((r) => r.role === 'SELLER' || r.role === 'CO_OWNER')
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  const out = new Map<string, string>();
  for (const r of roles) {
    if (out.has(r.propertyId)) continue;
    const ct = await repos.contacts.get(r.contactId);
    const name = ct ? [ct.firstName, ct.lastName].filter(Boolean).join(' ') || ct.company : '';
    if (name) out.set(r.propertyId, name);
  }
  return out;
}

function describeCandidate(
  p: Property, sellers: Map<string, string>, capture: NormalizedCapture | null,
): CaptureMatchCandidate {
  const linkConflict = !!capture && !!p.listingUrl && canonicalUrl(p.listingUrl) !== canonicalUrl(capture.url);
  return {
    propertyId: p.id,
    propertyPath: `#/properties/${p.id}`,
    address: addressLine(p),
    source: p.latestLeadSource || p.source || '',
    sellerName: sellers.get(p.id) ?? '',
    stage: STAGE_LABELS[p.stage] ?? p.stage,
    archived: !!p.archived,
    listingUrl: p.listingUrl,
    linkConflict,
    differences: capture ? addressDifferences(capture, p) : [],
  };
}

/** What a possible match states differently from the page, in the operator's words. */
function addressDifferences(c: NormalizedCapture, p: Property): string[] {
  const out: string[] = [];
  if (normalizeStreet(c.street) !== normalizeStreet(p.address1)) out.push(`street written "${p.address1}"`);
  const zc = normalizeZip(c.zip);
  const zp = normalizeZip(p.zip);
  if (!zp && zc) out.push('no ZIP on the record');
  else if (zp && zc && zp !== zc) out.push(`ZIP ${zp} on the record, ${zc} on Zillow`);
  if (!p.city.trim() && c.city) out.push('no city on the record');
  else if (p.city.trim() && c.city && p.city.trim().toLowerCase() !== c.city.toLowerCase()) out.push(`city "${p.city}"`);
  if (normalizeUnit(p.unit) !== normalizeUnit(c.unit)) out.push(p.unit ? `unit ${p.unit} on the record` : 'no unit on the record');
  return out;
}

/**
 * What saving this page WOULD do, without saving anything (D-156). The popup asks this as it
 * opens, so the operator sees "Already in WDW: … (LeadZolo, seller Jane Doe)" before choosing.
 */
export async function lookupListingCapture(raw: unknown): Promise<CaptureLookupResult> {
  const capture = normalizeListingCapture(raw);
  const address = captureAddressLine(capture);
  const sellers = await sellerNames();
  const { id, matchedOn } = await findExisting(capture);
  if (id) {
    const p = await repos.properties.get(id);
    if (p) return { status: 'ok', match: 'EXACT', matchedOn, candidates: [describeCandidate(p, sellers, capture)], address };
  }
  const possible = await findPossibleMatches(capture, '');
  return {
    status: 'ok',
    match: possible.length > 0 ? 'POSSIBLE' : 'NONE',
    matchedOn: '',
    candidates: possible.map((p) => describeCandidate(p, sellers, capture)),
    address,
  };
}

/**
 * Records whose address matches what the operator typed (D-156) — the popup's "pick it
 * yourself" search, for when the automatic match missed. Archived records are included last.
 * `captureUrl`, when given, marks which results already hold a different listing link.
 */
export async function searchCaptureTargets(query: unknown, captureUrl?: unknown): Promise<CaptureMatchCandidate[]> {
  const q = typeof query === 'string' ? query.trim().slice(0, 120) : '';
  if (q.replace(/\s/g, '').length < 2) return [];
  const url = typeof captureUrl === 'string' ? captureUrl : '';
  const sellers = await sellerNames();
  return (await repos.properties.getAll())
    .filter((p) => addressMatchesQuery(p, q))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 10)
    .map((p) => {
      const c = describeCandidate(p, sellers, null);
      return { ...c, linkConflict: !!url && !!p.listingUrl && canonicalUrl(p.listingUrl) !== canonicalUrl(url) };
    });
}

/** Compare listing links without being fooled by tracking parameters or a trailing slash. */
function canonicalUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.hostname.replace(/^www\./i, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

/**
 * The listing record for this capture — created, or brought up to date.
 *
 * This is the ONE place a repeat capture is allowed to change a value that already has one,
 * and only for facts that belong to the listing rather than to the deal: the current price,
 * the status, days on market. `originalPriceCents` is set once and never moved, and the price
 * history is appended to, never rewritten — the repository guard enforces that, and a capture
 * must not be the thing that trips it.
 */
async function upsertListingRecord(
  propertyId: string, c: NormalizedCapture, operatorId: string,
): Promise<{ record: ListingRecord; appendedPrices: number; isNew: boolean }> {
  const all = await repos.listingRecords.getAll();
  const existing = all.find((l) => l.propertyId === propertyId && (
    (!!c.sourceId && l.mlsOrReferenceId.trim() === c.sourceId) || canonicalUrl(l.listingUrl) === canonicalUrl(c.url)
  ));

  const capturedHistory: ListingPriceHistoryEntry[] = c.priceHistory.map((e) => ({
    priceCents: e.priceCents,
    date: e.date,
    note: [e.event, 'Zillow (captured)'].filter(Boolean).join(' — '),
  }));
  // A page with no history block still states today's price, and a listing record whose
  // history starts empty can never show that a price moved. Seed it with what we saw.
  if (capturedHistory.length === 0 && c.priceCents !== null) {
    capturedHistory.push({
      priceCents: c.priceCents,
      date: c.capturedAt.slice(0, 10),
      note: 'Price when captured — Zillow (captured)',
    });
  }

  if (!existing) {
    const record: ListingRecord = {
      id: uuid(),
      propertyId,
      listingUrl: c.url,
      listingSource: c.sourceLabel,
      mlsOrReferenceId: c.sourceId,
      listingAgentContactId: '',
      // With a price history, the oldest entry is the honest original asking price.
      originalPriceCents: oldestPrice(capturedHistory) ?? c.priceCents,
      currentPriceCents: c.priceCents,
      status: c.status,
      daysOnMarket: c.daysOnMarket,
      priceHistory: capturedHistory,
      remarks: c.description,
      ...(c.forSaleByOwner !== null ? { fsboObservations: [{ at: c.capturedAt, forSaleByOwner: c.forSaleByOwner }] } : {}),
      ...captureProvenance(c, operatorId),
      ...audit(operatorId),
    };
    await repos.listingRecords.put(record);
    return { record, appendedPrices: capturedHistory.length, isNew: true };
  }

  // Append only price points the record does not already hold. Matching on price+date keeps a
  // re-capture of the same history from stacking it, without ever editing what is there.
  const seen = new Set(existing.priceHistory.map((h) => `${h.priceCents}|${h.date.slice(0, 10)}`));
  const additions = capturedHistory.filter((h) => !seen.has(`${h.priceCents}|${h.date.slice(0, 10)}`));
  // A page with no history block still tells us today's price. Recorded as a new point only
  // when it actually differs from the latest one we hold.
  const latest = existing.priceHistory[existing.priceHistory.length - 1];
  if (additions.length === 0 && c.priceCents !== null && c.priceCents !== existing.currentPriceCents
      && (!latest || latest.priceCents !== c.priceCents)) {
    additions.push({
      priceCents: c.priceCents,
      date: c.capturedAt.slice(0, 10),
      note: 'Price on recapture — Zillow (captured)',
    });
  }

  const next: ListingRecord = touch({
    ...existing,
    // Listing-source facts refresh; the deal's own numbers live elsewhere and are untouched.
    currentPriceCents: c.priceCents ?? existing.currentPriceCents,
    status: c.status || existing.status,
    daysOnMarket: c.daysOnMarket ?? existing.daysOnMarket,
    originalPriceCents: existing.originalPriceCents ?? oldestPrice(capturedHistory) ?? c.priceCents,
    mlsOrReferenceId: existing.mlsOrReferenceId || c.sourceId,
    listingUrl: existing.listingUrl || c.url,
    remarks: existing.remarks || c.description,
    priceHistory: [...existing.priceHistory, ...additions],
    fsboObservations: appendFsboObservation(existing.fsboObservations, c),
  }, operatorId);
  if (!next.fsboObservations) delete next.fsboObservations;
  await repos.listingRecords.put(next);
  return { record: next, appendedPrices: additions.length, isNew: false };
}

/**
 * What this capture said about for-sale-by-owner, appended (D-150). A page that did not say adds
 * nothing — "did not say" is not "no". The same answer on the same day is one observation.
 */
function appendFsboObservation(
  existing: ListingRecord['fsboObservations'], c: NormalizedCapture,
): ListingRecord['fsboObservations'] {
  if (c.forSaleByOwner === null) return existing;
  const list = existing ?? [];
  const last = list[list.length - 1];
  if (last && last.forSaleByOwner === c.forSaleByOwner && last.at.slice(0, 10) === c.capturedAt.slice(0, 10)) return list;
  return [...list, { at: c.capturedAt, forSaleByOwner: c.forSaleByOwner }];
}

function oldestPrice(history: ListingPriceHistoryEntry[]): number | null {
  const dated = history.filter((h) => h.date);
  if (dated.length === 0) return history[0]?.priceCents ?? null;
  return [...dated].sort((a, b) => a.date.localeCompare(b.date))[0].priceCents;
}

/** Loose identity for a captured agent, so a recapture does not add them twice. */
function agentIdentity(name: string, brokerage: string): string {
  return `${name || brokerage}`.trim().toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

/**
 * Link the captured contact, or fill in the one already linked.
 *
 * Never replaces: a phone number the operator corrected after actually speaking to someone is
 * worth more than the one on the page, so the captured value only lands in a blank. And never
 * re-roles: a contact already on the property keeps whatever role it has — above all one the
 * operator confirmed — so the match runs across EVERY role, not only listing agents (D-150).
 *
 * A new contact's role comes from `capture.contactRole`: the listing agent, the seller (an
 * FSBO page that labels the owner, or the operator's own choice), or — when the page does not
 * say whose number it is — OTHER marked `ROLE_TO_REVIEW`, which keeps it out of the dial queue
 * until the operator says who it is rather than ringing an owner with the agent script.
 */
async function attachCapturedContact(
  propertyId: string, c: NormalizedCapture, operatorId: string,
): Promise<{ contactId: string; created: boolean; role: CaptureIngestResult['contactRole'] }> {
  const agent = c.agent;
  if (!agent || (!agent.name && !agent.brokerage && !agent.phone && !agent.email)) {
    return { contactId: '', created: false, role: '' };
  }
  const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === propertyId);
  const linked = (await Promise.all(roles.map(async (r) => ({ role: r, contact: await repos.contacts.get(r.contactId) }))))
    .filter((x): x is { role: typeof roles[number]; contact: Contact } => !!x.contact);
  const identity = agentIdentity(agent.name, agent.brokerage);
  const match = linked.find(({ contact: ct }) => (identity && agentIdentity(
    [ct.firstName, ct.lastName].filter(Boolean).join(' '), ct.company,
  ) === identity) || (!!agent.phone && ct.phones.some((p) => p.number.replace(/\D/g, '') === agent.phone)));

  if (match) {
    const ct = match.contact;
    const label = match.role.role === 'LISTING_AGENT' ? 'Listing' : 'Listing page';
    const phones = agent.phone && !ct.phones.some((p) => p.number.replace(/\D/g, '') === agent.phone)
      ? [...ct.phones, { label, number: agent.phone }]
      : ct.phones;
    const emails = agent.email && !ct.emails.some((e) => e.email.toLowerCase() === agent.email)
      ? [...ct.emails, { label, email: agent.email }]
      : ct.emails;
    if (phones !== ct.phones || emails !== ct.emails || (!ct.company && agent.brokerage)) {
      await repos.contacts.put(touch({
        ...ct, phones, emails, company: ct.company || agent.brokerage,
      }, operatorId));
    }
    const existingRole = match.role.role === 'LISTING_AGENT' ? 'LISTING_AGENT'
      : match.role.role === 'SELLER' || match.role.role === 'CO_OWNER' ? 'SELLER' : 'UNKNOWN';
    return { contactId: ct.id, created: false, role: existingRole };
  }

  const decided = c.contactRole.role;
  const role = decided === 'SELLER' ? 'SELLER' : decided === 'LISTING_AGENT' ? 'LISTING_AGENT' : 'OTHER';
  const phoneLabel = role === 'LISTING_AGENT' ? 'Listing' : role === 'SELLER' ? 'Listing (owner)' : 'Listing page';
  const [first, ...rest] = agent.name.split(/\s+/).filter(Boolean);
  const contact = newContact(operatorId, {
    firstName: first ?? '',
    lastName: rest.join(' '),
    company: agent.brokerage,
    phones: agent.phone ? [{ label: phoneLabel, number: agent.phone }] : [],
    emails: agent.email ? [{ label: phoneLabel, email: agent.email }] : [],
    preferredChannel: agent.phone ? 'PHONE' : 'UNKNOWN',
    provenance: captureProvenance(c, operatorId),
    notes: `Named on the captured Zillow page. ${c.contactRole.reason}`,
  });
  await linkContact({
    propertyId,
    contact,
    role,
    // Primary only when nobody holds that place yet: a seller found by other means stays the
    // person this property is about.
    isPrimary: roles.every((r) => !r.isPrimary),
    operatorId,
    roleDetails: role === 'OTHER'
      ? { ownershipOrDecisionStatus: ROLE_TO_REVIEW, notes: c.contactRole.reason }
      : c.contactRole.basis === 'OPERATOR' ? { notes: 'Role confirmed by the operator at capture.' } : {},
  });
  return { contactId: contact.id, created: true, role: decided };
}

/** Append this capture's provenance, unless the same source is already recorded. */
async function attachCaptureSource(
  propertyId: string, c: NormalizedCapture,
): Promise<PropertyLeadSource | null> {
  const already = await leadSourcesFor(propertyId);
  if (hasSameSource(already, {
    leadSource: c.sourceLabel, campaign: '', listName: CAPTURE_LIST_NAME,
  })) return null;
  const config = await getConfig();
  return recordLeadSource({
    propertyId,
    operatorId: config.currentOperatorId,
    channel: 'ON_MARKET',
    leadSource: c.sourceLabel,
    sourceDate: c.capturedAt.slice(0, 10),
    campaign: '',
    listName: CAPTURE_LIST_NAME,
    originalSourceFile: '',
    sourceRecordId: c.sourceId,
    sourceUrlOrReference: c.url,
    evidenceStatus: 'REPORTED',
    importBatchId: '',
    rawSourceData: Object.keys(c.extras).length > 0 ? c.extras : null,
    notes: `Captured from the listing page on ${c.capturedAt.slice(0, 10)}`
      + (c.extensionVersion ? ` by extension v${c.extensionVersion}` : '') + '.',
  });
}

/**
 * The entry point the extension bridge calls.
 *
 * Takes the raw, untrusted payload — validation is part of the job, not a precondition — and
 * returns what the operator needs to see: whether this was new, where it is, and what changed.
 */
export async function ingestListingCapture(raw: unknown): Promise<CaptureIngestResult> {
  const capture = normalizeListingCapture(raw);
  const root = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  // The operator's own choice of record (D-156): "attach to this" on a possible match, or a
  // record they searched for. It overrides the automatic match — they are looking at both.
  const attachTo = typeof root.attachTo === 'string' ? root.attachTo.slice(0, 80) : '';
  const replaceListingUrl = root.replaceListingUrl === true;
  const config = await getConfig();
  const operatorId = config.currentOperatorId;
  const address = captureAddressLine(capture);
  const incoming = captureToProperty(capture, operatorId);
  let existingId = '';
  let matchedOn: CaptureIngestResult['matchedOn'] = '';
  if (attachTo) {
    if (!(await repos.properties.get(attachTo))) {
      throw new CaptureValidationError('The WDW record you picked no longer exists. Look it up again.');
    }
    existingId = attachTo;
    matchedOn = 'OPERATOR';
  } else {
    ({ id: existingId, matchedOn } = await findExisting(capture));
  }

  if (!existingId) {
    const property = { ...incoming, updatedAt: nowIso(), updatedBy: operatorId };
    await repos.properties.put(property);
    await appendTimelineEvent({
      propertyId: property.id,
      operatorId,
      eventType: 'PROPERTY_CREATED',
      summary: `Captured from Zillow: ${address}`,
      linkedEntityType: 'property',
      linkedEntityId: property.id,
      metadata: { source: 'browser-extension', listingUrl: capture.url, zpid: capture.sourceId },
    });
    const listing = await upsertListingRecord(property.id, capture, operatorId);
    // The provider's seller first: on a new property they become the primary contact, the one
    // Calls rings, and a page contact with the same number folds into them instead of doubling.
    const pplSeller = await attachPplSeller(property.id, capture, operatorId);
    const agent = await attachCapturedContact(property.id, capture, operatorId);
    if (agent.contactId && agent.role === 'LISTING_AGENT' && listing.record.listingAgentContactId === '') {
      await repos.listingRecords.put(touch(
        { ...listing.record, listingAgentContactId: agent.contactId }, operatorId,
      ));
    }
    await attachCaptureSource(property.id, capture);
    const ppl = await attachCapturedPpl(property.id, capture, operatorId);
    return {
      status: 'created',
      propertyId: property.id,
      propertyPath: `#/properties/${property.id}`,
      address,
      filled: [],
      archived: false,
      matchedOn: '',
      listingLink: { status: 'new', previous: '' },
      textFallbackFields: capture.textFallbackFields,
      ppl,
      pplSeller,
      contactRole: agent.role,
      contactRoleReason: agent.contactId ? (agent.created ? capture.contactRole.reason : 'Already on the property — its role was left as it was.') : '',
    };
  }

  const existing = await repos.properties.get(existingId);
  if (!existing) {
    // The index said a property was there and it is not. Rather than silently creating a
    // second record, say so — this is a bug worth seeing, not a case worth papering over.
    throw new Error('The matching property could not be read. Reload WDW and try again.');
  }

  const { merged, filled } = enrichProperty(existing, incoming);
  // The listing link is the one plain field a capture is authoritative about, and the importer
  // already fills it when blank. Everything else stays exactly as `enrichProperty` left it.
  //
  // A DIFFERENT link already on the record is kept, and reported — unless the operator, shown
  // both in the popup, asked for this one (D-156). Either way the captured link is not lost: the
  // listing record below holds it.
  const previousLink = existing.listingUrl;
  let listingLink: CaptureIngestResult['listingLink'] = { status: 'same', previous: previousLink };
  if (!previousLink) listingLink = { status: 'filled', previous: '' };
  else if (canonicalUrl(previousLink) !== canonicalUrl(capture.url)) {
    if (replaceListingUrl) {
      merged.listingUrl = capture.url;
      filled.push('listingUrl (replaced)');
      listingLink = { status: 'replaced', previous: previousLink };
    } else {
      listingLink = { status: 'kept', previous: previousLink };
    }
  }
  // County-record facts: fill blanks, and let a strictly newer sale or tax year advance (D-156).
  const pr = mergePublicRecord(existing.publicRecord, capture.publicRecord, captureProvenance(capture, operatorId));
  if (pr.filled.length > 0 && pr.next) {
    merged.publicRecord = pr.next;
    filled.push(...pr.filled);
  }
  if (JSON.stringify(merged) !== JSON.stringify(existing)) {
    await repos.properties.put(touch(merged, operatorId));
  }
  const listing = await upsertListingRecord(existingId, capture, operatorId);
  const pplSeller = await attachPplSeller(existingId, capture, operatorId);
  const agent = await attachCapturedContact(existingId, capture, operatorId);
  if (agent.contactId && agent.role === 'LISTING_AGENT' && listing.record.listingAgentContactId === '') {
    await repos.listingRecords.put(touch(
      { ...listing.record, listingAgentContactId: agent.contactId }, operatorId,
    ));
  }
  const source = await attachCaptureSource(existingId, capture);
  const ppl = await attachCapturedPpl(existingId, capture, operatorId);

  const changes = [
    filled.length > 0 ? `filled ${filled.join(', ')}` : '',
    listing.appendedPrices > 0 ? `${listing.appendedPrices} price point${listing.appendedPrices === 1 ? '' : 's'} appended` : '',
    pplSeller?.status === 'added' ? 'PPL seller linked' : '',
    agent.created ? `contact linked (${agent.role === 'LISTING_AGENT' ? 'listing agent' : agent.role === 'SELLER' ? 'seller' : 'role to review'})` : '',
    source ? 'lead source recorded' : '',
    listingLink.status === 'kept' ? `kept the existing listing link ${previousLink}` : '',
    listingLink.status === 'replaced' ? `listing link replaced (was ${previousLink})` : '',
  ].filter(Boolean);
  await appendTimelineEvent({
    propertyId: existingId,
    operatorId,
    eventType: 'PROPERTY_UPDATED',
    summary: `Re-captured from Zillow (matched on ${matchedLabel(matchedOn)})`
      + (changes.length > 0 ? `; ${changes.join('; ')}` : '; nothing new to record'),
    linkedEntityType: 'property',
    linkedEntityId: existingId,
    metadata: { source: 'browser-extension', listingUrl: capture.url, matchedOn, listingLink: listingLink.status },
  });

  return {
    status: 'existing',
    propertyId: existingId,
    propertyPath: `#/properties/${existingId}`,
    address: address || `${existing.address1}, ${existing.city} ${existing.state}`,
    filled,
    archived: !!existing.archived,
    matchedOn,
    listingLink,
    textFallbackFields: capture.textFallbackFields,
    ppl,
    pplSeller,
    contactRole: agent.role,
    contactRoleReason: agent.contactId ? (agent.created ? capture.contactRole.reason : 'Already on the property — its role was left as it was.') : '',
  };
}

/**
 * "Also a PPL lead" (D-150), through the one shared service. Runs AFTER the property and its
 * Zillow source are saved, so a failure here never loses the capture — it comes back as a
 * `failed` result the popup can retry on its own.
 */
async function attachCapturedPpl(
  propertyId: string, c: NormalizedCapture, operatorId: string,
): Promise<AttributionResult | null> {
  if (!c.ppl) return null;
  return addPplSource({
    propertyId, provider: c.ppl.provider, providerRef: c.ppl.providerRef, receivedAt: c.ppl.receivedAt,
    seller: { name: c.ppl.sellerName, phone: c.ppl.sellerPhone },
    operatorId, origin: 'ZILLOW_CAPTURE',
  });
}

/** "Jane Doe" → a loose key, so "jane  doe" on a recapture is the same person. */
function personKey(name: string): string {
  return name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

/**
 * The seller as the PPL provider has them (D-151) — the person who filled in the lead form.
 *
 * This is the operator typing what the provider's screen says, so the WDW lead can be matched
 * back to the provider's: an assertion, not a page scrape. It still follows the capture rules:
 *
 *   - a contact already on the property with that number, or that name, IS the seller — the
 *     number lands in a blank, nothing is renamed and nobody is re-roled;
 *   - otherwise a new contact is linked as SELLER, with the provider as its source;
 *   - either way the seller becomes the PRIMARY contact, on a new property and an existing one
 *     alike (owner, 2026-10-03): the person who submitted the lead is the one to ring, and the
 *     operator has just said who that is. Any earlier primary stays linked, demoted, and the
 *     timeline records the move. This is the one thing a capture may change about an existing
 *     contact link, and only because the operator typed the seller in.
 *
 * Never throws: the property is already saved, and a failure here is reported, not fatal.
 */
async function attachPplSeller(
  propertyId: string, c: NormalizedCapture, operatorId: string,
): Promise<PplSellerResult | null> {
  if (!c.ppl || (!c.ppl.sellerName && !c.ppl.sellerPhone)) return null;
  const { sellerName, sellerPhone } = c.ppl;
  const provider = normalizeProvider(c.ppl.provider) || 'the PPL provider';
  try {
    const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === propertyId);
    const linked = (await Promise.all(roles.map(async (r) => ({ role: r, contact: await repos.contacts.get(r.contactId) }))))
      .filter((x): x is { role: typeof roles[number]; contact: Contact } => !!x.contact);
    const key = personKey(sellerName);
    const match = (sellerPhone ? linked.find(({ contact: ct }) => ct.phones.some((p) => p.number.replace(/\D/g, '') === sellerPhone)) : undefined)
      ?? (key ? linked.find(({ contact: ct }) => personKey([ct.firstName, ct.lastName].filter(Boolean).join(' ')) === key) : undefined);
    const phoneLabel = `${provider} lead form`;

    if (match) {
      const ct = match.contact;
      if (sellerPhone && !ct.phones.some((p) => p.number.replace(/\D/g, '') === sellerPhone)) {
        await repos.contacts.put(touch({ ...ct, phones: [...ct.phones, { label: phoneLabel, number: sellerPhone }] }, operatorId));
      }
      const who = [ct.firstName, ct.lastName].filter(Boolean).join(' ') || sellerName || formatDigits(sellerPhone);
      const promoted = await makePrimary(propertyId, match.role.id, who, operatorId);
      const ownerSide = match.role.role === 'SELLER' || match.role.role === 'CO_OWNER';
      return {
        status: 'matched', contactId: ct.id, isPrimary: true,
        message: (ownerSide
          ? `Seller ${who} was already on the property`
          : `${who} was already on the property as ${match.role.role.replace(/_/g, ' ').toLowerCase()} (role left as it was)`)
          + (promoted ? ' — now the primary contact.' : ' and is the primary contact.'),
      };
    }

    const [first, ...rest] = sellerName.split(/\s+/).filter(Boolean);
    const contact = newContact(operatorId, {
      firstName: first ?? '',
      lastName: rest.join(' '),
      phones: sellerPhone ? [{ label: phoneLabel, number: sellerPhone }] : [],
      preferredChannel: sellerPhone ? 'PHONE' : 'UNKNOWN',
      provenance: {
        evidenceStatus: 'REPORTED',
        sourceName: `${provider} (PPL lead)`,
        sourceUrlOrReference: c.ppl.providerRef,
        observedAt: c.capturedAt,
        enteredBy: operatorId,
        notes: `The seller as ${provider} has them, entered at the Zillow capture.`,
      },
      notes: `PPL seller from ${provider}${c.ppl.providerRef ? ` (lead ${c.ppl.providerRef})` : ''} — the person who submitted the lead.`,
    });
    // linkContact demotes whoever was primary, so exactly one primary remains.
    const demoted = roles.some((r) => r.isPrimary);
    await linkContact({
      propertyId, contact, role: 'SELLER', isPrimary: true, operatorId,
      roleDetails: { notes: `Seller per ${provider}; entered by the operator at capture.` },
    });
    const who = sellerName || formatDigits(sellerPhone);
    return {
      status: 'added', contactId: contact.id, isPrimary: true,
      message: `Seller ${who} linked as the primary contact${demoted ? ' (the previous primary is still on the property)' : ''}.`,
    };
  } catch (e) {
    return { status: 'failed', contactId: '', isPrimary: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Make one contact link the property's only primary. Returns false when it already was and
 * nothing changed — a recapture of the same seller writes nothing.
 */
async function makePrimary(propertyId: string, roleId: string, who: string, operatorId: string): Promise<boolean> {
  const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === propertyId);
  const target = roles.find((r) => r.id === roleId);
  if (!target) return false;
  const others = roles.filter((r) => r.id !== roleId && r.isPrimary);
  if (target.isPrimary && others.length === 0) return false;
  for (const r of others) await repos.propertyContactRoles.put(touch({ ...r, isPrimary: false }, operatorId));
  if (!target.isPrimary) await repos.propertyContactRoles.put(touch({ ...target, isPrimary: true }, operatorId));
  await appendTimelineEvent({
    propertyId, operatorId, eventType: 'PROPERTY_UPDATED',
    summary: `Primary contact: ${who} (the PPL seller, entered at capture)`,
    linkedEntityType: 'contact', linkedEntityId: target.contactId,
    metadata: { source: 'browser-extension', leadAttribution: 'PPL_SELLER_PRIMARY' },
  });
  return true;
}

function formatDigits(d: string): string {
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d;
}

/**
 * Retry only the PPL mark on a property a capture already saved (D-150). The payload is as
 * untrusted as the capture: a property id that does not exist, or a missing explicit
 * `isPpl: true`, is refused.
 */
export async function addPplToCapturedProperty(raw: unknown): Promise<AttributionResult> {
  const root = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const propertyId = typeof root.propertyId === 'string' ? root.propertyId.slice(0, 80) : '';
  const ppl = readCapturedPpl(root.ppl);
  if (!propertyId || !ppl) {
    return { propertyId, status: 'failed', sourceId: '', message: 'Nothing to mark: the request named no property or no PPL choice.' };
  }
  const config = await getConfig();
  return addPplSource({
    propertyId, provider: ppl.provider, providerRef: ppl.providerRef, receivedAt: ppl.receivedAt,
    seller: { name: ppl.sellerName, phone: ppl.sellerPhone },
    operatorId: config.currentOperatorId, origin: 'ZILLOW_CAPTURE',
  });
}

function matchedLabel(m: CaptureIngestResult['matchedOn']): string {
  if (m === 'LISTING_ID') return 'the Zillow listing id';
  if (m === 'LISTING_URL') return 'the listing link';
  if (m === 'ADDRESS') return 'the address';
  if (m === 'OPERATOR') return 'your choice in the extension';
  return 'nothing';
}
