/**
 * What a lead IS, in the independent senses the operator works with (D-150).
 *
 * One lead can be "PPL · LeadZolo · Zillow · FSBO" all at once. Those answer different
 * questions and none implies another:
 *
 *   acquisition — how the lead was obtained (PPL, or unclassified);
 *   provider    — who supplied it (LeadZolo, another vendor, provider unknown);
 *   intake      — where its listing facts were collected (a Zillow capture);
 *   listing     — how it is listed (FSBO, agent-listed, unknown, conflicting);
 *   contact     — who the call goes to (seller, listing agent, role still to review).
 *
 * PPL is a business category, Zillow is a portal, FSBO is a listing fact. A PPL lead can be
 * on Zillow; "PPL" therefore never means "off-market" and never touches `channel`.
 *
 * Pure: everything is passed in, nothing is read from storage, so the same reading is proved
 * in a unit test and shown on every screen (Properties, Calls, the history card).
 */

import type {
  ISODate, Property, PropertyContactRole, PropertyLeadSource,
} from './types';
import { sourceKey, sourceLabel } from './propertyList';

/**
 * Providers whose own records ARE pay-per-lead records. Owner-confirmed 2026-10-03: the PPL
 * leads come from LeadZolo; iSpeedToLead and PropertyLeads named the same day (D-151). A source
 * named after one of these reads as PPL without anyone re-tagging history. Add a vendor here
 * when the owner names one — never guess from a URL, a phone number or a motivated-sounding note.
 */
export const PPL_PROVIDERS: readonly string[] = ['LeadZolo', 'iSpeedToLead', 'PropertyLeads'];

/** The owner's shorthand for each provider (D-151) — what the extension's buttons say. */
export const PPL_PROVIDER_SHORT: Readonly<Record<string, string>> = {
  LeadZolo: 'LZ', iSpeedToLead: 'iSL', PropertyLeads: 'PL',
};

/** `leadSource` written on a PPL record whose provider the operator did not know. */
export const UNKNOWN_PROVIDER_SOURCE = 'PPL — provider unknown';

/** `ownershipOrDecisionStatus` on a contact linked from a capture whose role is not evidenced. */
export const ROLE_TO_REVIEW = 'ROLE_TO_REVIEW';

/** A listing observation older than this is shown "as of" its date rather than as current. */
export const LISTING_STALE_DAYS = 60;

/** The vendor's canonical spelling when it is a known provider, else the trimmed name. */
export function normalizeProvider(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  const key = trimmed.toLowerCase();
  const known = PPL_PROVIDERS.find((p) => p.toLowerCase() === key
    || PPL_PROVIDER_SHORT[p]?.toLowerCase() === key);
  return known ?? trimmed;
}

/** Ids of records a later correction supersedes. */
function supersededIds(sources: readonly PropertyLeadSource[]): Set<string> {
  return new Set(sources.map((s) => s.supersedes).filter((id): id is string => !!id));
}

/**
 * The sources that still count: every record, minus retractions (which withdraw, and are not
 * sources themselves) and minus any record a later correction superseded. Nothing is deleted
 * or edited — the full list stays on the history card, struck through where superseded.
 */
export function effectiveLeadSources<T extends PropertyLeadSource>(sources: readonly T[]): T[] {
  const gone = supersededIds(sources);
  return sources.filter((s) => !s.retracted && !gone.has(s.id));
}

/** Whether this record (as written) says the lead was bought pay-per-lead. */
export function isPplSource(s: Pick<PropertyLeadSource, 'acquisitionType' | 'leadSource' | 'provider'>): boolean {
  if (s.acquisitionType === 'PPL') return true;
  const name = normalizeProvider(s.provider || s.leadSource || '');
  return PPL_PROVIDERS.includes(name);
}

/** The provider a PPL record names, '' when unknown. */
export function pplProviderOf(s: Pick<PropertyLeadSource, 'acquisitionType' | 'leadSource' | 'provider'>): string {
  if (s.provider !== undefined) return normalizeProvider(s.provider);
  const name = normalizeProvider(s.leadSource);
  if (name === UNKNOWN_PROVIDER_SOURCE) return '';
  return name;
}

export interface PplReading {
  isPpl: boolean;
  /** Named providers, in the order first recorded. */
  providers: string[];
  /** At least one PPL record whose provider was not known. */
  providerUnknown: boolean;
  /** Most recent REAL received date among PPL records; '' when none stated one. */
  latestReceivedAt: ISODate | '';
  /** The effective PPL records, oldest first. */
  sourceIds: string[];
}

/** PPL membership, from the effective sources only. */
export function readPpl(sources: readonly PropertyLeadSource[]): PplReading {
  const ppl = effectiveLeadSources(sources).filter(isPplSource);
  const providers: string[] = [];
  let providerUnknown = false;
  let latestReceivedAt = '';
  for (const s of ppl) {
    const provider = pplProviderOf(s);
    if (!provider) providerUnknown = true;
    else if (!providers.includes(provider)) providers.push(provider);
    if (s.sourceDate && s.sourceDate > latestReceivedAt) latestReceivedAt = s.sourceDate;
  }
  return {
    isPpl: ppl.length > 0, providers, providerUnknown, latestReceivedAt,
    sourceIds: ppl.map((s) => s.id),
  };
}

// ---------------------------------------------------------------------------
// Listing classification
// ---------------------------------------------------------------------------

export type ListingClass = 'FSBO' | 'AGENT_LISTED' | 'NOT_LISTED' | 'UNKNOWN' | 'CONFLICT';

export const LISTING_CLASS_LABELS: Record<ListingClass, string> = {
  FSBO: 'FSBO', AGENT_LISTED: 'Agent-listed', NOT_LISTED: 'Not listed',
  UNKNOWN: 'Listing unknown', CONFLICT: 'Listing: conflicting reports',
};

export interface ListingClassReading {
  value: ListingClass;
  /** What decided it. */
  basis: 'OVERRIDE' | 'OBSERVED' | 'TAG' | 'NONE';
  /** When the deciding evidence was recorded; '' for a tag or nothing. */
  asOf: string;
  /** The deciding observation is older than `LISTING_STALE_DAYS`. */
  stale: boolean;
}

export interface ListingObservationSet {
  listingId: string;
  observations: readonly { at: string; forSaleByOwner: boolean }[];
}

/**
 * How the property is listed, by a fixed rule:
 *
 *   1. the operator's override, until they clear it;
 *   2. otherwise the latest observation across the property's listing records — unless two
 *      listing records' own latest observations disagree, which is CONFLICT (two portals, two
 *      stories: somebody has to look);
 *   3. otherwise a legacy `FSBO` tag (an operator marking from before D-150);
 *   4. otherwise UNKNOWN. A page that did not say is never "agent-listed".
 */
export function readListingClassification(input: {
  override?: Property['listingClassification'];
  listings: readonly ListingObservationSet[];
  tags: readonly string[];
  today: string;
}): ListingClassReading {
  if (input.override) {
    return { value: input.override.value, basis: 'OVERRIDE', asOf: input.override.at, stale: false };
  }
  const latestPer = input.listings
    .map((l) => [...l.observations].sort((a, b) => a.at.localeCompare(b.at)).pop())
    .filter((o): o is { at: string; forSaleByOwner: boolean } => !!o);
  if (latestPer.length > 0) {
    const newest = [...latestPer].sort((a, b) => a.at.localeCompare(b.at)).pop()!;
    const disagree = latestPer.some((o) => o.forSaleByOwner !== newest.forSaleByOwner);
    const stale = daysBetween(newest.at.slice(0, 10), input.today) > LISTING_STALE_DAYS;
    return {
      value: disagree ? 'CONFLICT' : newest.forSaleByOwner ? 'FSBO' : 'AGENT_LISTED',
      basis: 'OBSERVED', asOf: newest.at, stale,
    };
  }
  if (input.tags.some((t) => t.trim().toUpperCase() === 'FSBO')) {
    return { value: 'FSBO', basis: 'TAG', asOf: '', stale: false };
  }
  return { value: 'UNKNOWN', basis: 'NONE', asOf: '', stale: false };
}

function daysBetween(fromDay: string, toDay: string): number {
  const a = Date.parse(`${fromDay}T12:00:00Z`);
  const b = Date.parse(`${toDay}T12:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : 0;
}

// ---------------------------------------------------------------------------
// The whole identity
// ---------------------------------------------------------------------------

export interface LeadLabel {
  key: string;
  text: string;
  tone: 'purple' | 'blue' | 'amber' | 'slate' | 'red';
  title: string;
}

export interface LeadIdentity {
  ppl: PplReading;
  /** A Zillow capture or Zillow-named source among the effective sources (or a legacy Zillow source string). */
  zillow: boolean;
  listing: ListingClassReading;
  /** A linked contact whose role is not evidenced and waits for the operator. */
  roleReview: boolean;
  /** Effective source names for display, original first, de-duplicated by label. */
  sourceNames: string[];
  /** The badges every screen shows, in a fixed order. */
  labels: LeadLabel[];
}

export const EMPTY_IDENTITY: LeadIdentity = {
  ppl: { isPpl: false, providers: [], providerUnknown: false, latestReceivedAt: '', sourceIds: [] },
  zillow: false,
  listing: { value: 'UNKNOWN', basis: 'NONE', asOf: '', stale: false },
  roleReview: false,
  sourceNames: [],
  labels: [],
};

/**
 * Read a lead's identity from its records. `sources` may be in any order and may include
 * corrections; `property.source` is consulted only for a legacy record with no sources.
 */
export function readLeadIdentity(input: {
  property: Pick<Property, 'source' | 'tags' | 'listingClassification'>;
  sources: readonly PropertyLeadSource[];
  listings: readonly ListingObservationSet[];
  roles: readonly Pick<PropertyContactRole, 'ownershipOrDecisionStatus'>[];
  today: string;
}): LeadIdentity {
  const effective = effectiveLeadSources(input.sources)
    .slice().sort((a, b) => (a.sourceDate || a.importedAt || a.createdAt).localeCompare(b.sourceDate || b.importedAt || b.createdAt)
      || a.createdAt.localeCompare(b.createdAt));
  const ppl = readPpl(effective);
  const legacy = effective.length === 0 && input.sources.length === 0 ? [input.property.source].filter(Boolean) : [];
  const zillow = effective.some((s) => sourceKey(s.leadSource) === 'ZILLOW')
    || legacy.some((n) => sourceKey(n) === 'ZILLOW');
  const listing = readListingClassification({
    override: input.property.listingClassification, listings: input.listings,
    tags: input.property.tags, today: input.today,
  });
  const roleReview = input.roles.some((r) => r.ownershipOrDecisionStatus === ROLE_TO_REVIEW);

  const sourceNames: string[] = [];
  for (const name of [...effective.map((s) => s.leadSource), ...legacy]) {
    const label = sourceLabel(name);
    if (label && !sourceNames.includes(label)) sourceNames.push(label);
  }

  const labels: LeadLabel[] = [];
  if (ppl.isPpl) {
    const who = [...ppl.providers, ...(ppl.providerUnknown ? ['provider unknown'] : [])];
    labels.push({
      key: 'ppl', tone: 'purple', text: `PPL · ${who.join(', ')}`,
      title: `Pay-per-lead${ppl.latestReceivedAt ? ` — received ${ppl.latestReceivedAt}` : ' — received date not recorded'}`,
    });
  }
  if (zillow) labels.push({ key: 'zillow', tone: 'blue', text: 'Zillow', title: 'Listing facts captured from Zillow' });
  if (listing.value === 'FSBO' || listing.value === 'AGENT_LISTED' || listing.value === 'CONFLICT' || listing.value === 'NOT_LISTED') {
    const asOf = listing.stale && listing.asOf ? ` (as of ${listing.asOf.slice(0, 10)})` : '';
    labels.push({
      key: 'listing', tone: listing.value === 'CONFLICT' ? 'red' : listing.value === 'FSBO' ? 'amber' : 'slate',
      text: `${LISTING_CLASS_LABELS[listing.value]}${asOf}`,
      title: listing.basis === 'OVERRIDE' ? 'Set by you' : listing.basis === 'TAG' ? 'From the FSBO tag'
        : listing.value === 'CONFLICT' ? 'Two listings report different things — set it on the property'
          : `Reported by the listing${listing.asOf ? ` on ${listing.asOf.slice(0, 10)}` : ''}`,
    });
  }
  if (roleReview) {
    labels.push({ key: 'role', tone: 'red', text: 'Role to review', title: 'Who is this contact — the owner or an agent? Confirm before calling.' });
  }
  // Every other source by its own name — a list or a campaign never stands in for a vendor.
  const shown = new Set([
    ...(ppl.isPpl ? [...ppl.providers, UNKNOWN_PROVIDER_SOURCE] : []),
    ...(zillow ? ['Zillow'] : []),
  ].map((n) => n.toLowerCase()));
  for (const name of sourceNames) {
    if (shown.has(name.toLowerCase())) continue;
    labels.push({ key: `src:${name}`, tone: 'slate', text: name, title: 'Lead source' });
  }
  return { ppl, zillow, listing, roleReview, sourceNames, labels };
}

/** Is the lead in a Calls view? Views overlap by design; this is a predicate, never a folder. */
export function matchesIdentityView(identity: LeadIdentity, view: 'PPL' | 'ZILLOW_FSBO' | 'PPL_ZILLOW_FSBO' | 'REVIEW'): boolean {
  const zillowFsbo = identity.zillow && identity.listing.value === 'FSBO';
  switch (view) {
    case 'PPL': return identity.ppl.isPpl;
    case 'ZILLOW_FSBO': return zillowFsbo;
    case 'PPL_ZILLOW_FSBO': return identity.ppl.isPpl || zillowFsbo;
    case 'REVIEW': return identity.roleReview || identity.listing.value === 'CONFLICT';
  }
}

/** Does the lead carry this provider ('' = provider unknown)? */
export function hasProvider(identity: LeadIdentity, provider: string): boolean {
  if (!identity.ppl.isPpl) return false;
  if (!provider) return identity.ppl.providerUnknown;
  return identity.ppl.providers.some((p) => p.toLowerCase() === normalizeProvider(provider).toLowerCase());
}

// ---------------------------------------------------------------------------
// The Properties "Lead type" filter (D-150) — the same membership Calls uses
// ---------------------------------------------------------------------------

export type LeadTypeFilter = 'PPL' | 'ZILLOW' | 'FSBO' | 'REVIEW';
export const LEAD_TYPE_FILTERS: readonly LeadTypeFilter[] = ['PPL', 'ZILLOW', 'FSBO', 'REVIEW'];
export const LEAD_TYPE_FILTER_LABELS: Record<LeadTypeFilter, string> = {
  PPL: 'PPL', ZILLOW: 'Zillow', FSBO: 'FSBO', REVIEW: 'Needs review',
};

export function matchesLeadType(identity: LeadIdentity | undefined, want: LeadTypeFilter): boolean {
  const id = identity ?? EMPTY_IDENTITY;
  switch (want) {
    case 'PPL': return id.ppl.isPpl;
    case 'ZILLOW': return id.zillow;
    case 'FSBO': return id.listing.value === 'FSBO';
    case 'REVIEW': return matchesIdentityView(id, 'REVIEW');
  }
}
