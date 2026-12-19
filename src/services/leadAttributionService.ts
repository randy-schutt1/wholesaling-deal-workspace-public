// Operator-asserted lead sources and their corrections (D-150).
//
// "Also a PPL lead" is the reason this exists: the owner often captures a LeadZolo lead from
// Zillow first, because that is faster than the provider's own export, and needs one click to
// say the lead was also bought. That assertion is a SOURCE record — append-only provenance like
// every list and capture — so it lands in the same store, is read by the same projection, and
// is mirrored by the same outbox.
//
// What makes it safe to click twice is that the DECISION and the write are one transaction
// (D-150 audit F9/F10). Membership ("is LeadZolo already effective here?"), correction eligibility
// and the "a lead keeps at least one source" rule are evaluated inside the same IndexedDB
// transaction that appends the source record, its timeline row, the property projection and the
// outbox entries. Two tabs, a double click or a retry after a half-finished attempt are therefore
// serialized: the second sees the first's record and is told "already". A provider is one
// membership — a second reference for the same provider is "already", sequentially or concurrently.
//
// Ids are DETERMINISTIC per logical assertion: `ppl:<property>:<provider>` for the first, and
// `…~2`, `…~3` for each re-assertion after a withdrawal or a correction away (so history is never
// reused and "already" is only ever said about an assertion that still counts). Two devices making
// the same assertion offline compute the same id and converge on one row in cloud sync. What a
// local transaction cannot do is enforce an invariant ACROSS devices — see
// docs/calls-audit-2026-10-03/CROSS_DEVICE_ATTRIBUTION.md for that policy and its reconciliation.
//
// A correction never edits the record it corrects. It appends a record that `supersedes` it —
// either `retracted` (the assertion was wrong) or a replacement (the provider is now known, the
// real received date was found). `domain/leadIdentity.effectiveLeadSources` is the one reader
// of that rule; the projection (`projectLeadSourcesInTransaction`) uses it.

import type { ISODate, LeadChannel, PropertyLeadSource, TimelineEvent } from '../domain/types';
import { audit } from '../domain/factories';
import {
  UNKNOWN_PROVIDER_SOURCE, effectiveLeadSources, isPplSource, normalizeProvider, pplProviderOf,
} from '../domain/leadIdentity';
import { channelKey } from '../domain/propertyList';
import { leadSourcesFor, orderLeadSources, projectLeadSourcesInTransaction } from './leadSourceService';
import { WorkflowRuleError } from './propertyService';
import { repos, repositoryTransaction } from '../storage/repositories/repos';
import { toSafeExternalUrl } from '../utils/url';

export type AttributionOrigin =
  | 'ZILLOW_CAPTURE' | 'PROPERTY_FORM' | 'CALLS' | 'PROPERTIES' | 'SOURCE_HISTORY' | 'BULK';

const ORIGIN_LABELS: Record<AttributionOrigin, string> = {
  ZILLOW_CAPTURE: 'the Zillow capture', PROPERTY_FORM: 'Add Property', CALLS: 'Calls',
  PROPERTIES: 'Properties', SOURCE_HISTORY: 'the source history', BULK: 'a bulk classification',
};

export interface AddPplInput {
  propertyId: string;
  /** Vendor name; '' = provider unknown. */
  provider: string;
  /** The provider's lead id, or a link to the lead. Optional. */
  providerRef?: string;
  /** The day the lead was actually received (YYYY-MM-DD). '' = not known — never guessed. */
  receivedAt?: string;
  /**
   * The seller as the provider has them (D-151), written into the record's note so the WDW lead
   * can be matched back to the provider's own. The contact itself is linked by the caller.
   */
  seller?: { name: string; phone: string };
  operatorId: string;
  origin: AttributionOrigin;
}

export interface AttributionResult {
  propertyId: string;
  status: 'added' | 'already' | 'failed';
  /** The record written, or the one that already said so. '' on failure. */
  sourceId: string;
  /** One sentence for the operator. */
  message: string;
}

/** Lower-case, collapsed, safe for an id segment. */
function slug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}

/**
 * The deterministic id of a PPL assertion: one membership per property per provider (the lead
 * reference is a detail ON the record, not part of who it is). Generation 2+ is a re-assertion
 * after the earlier one was withdrawn or corrected away. Records written before this rule may
 * carry a reference in their id; they are read like any other.
 */
export function pplSourceId(propertyId: string, provider: string, generation = 1): string {
  const who = slug(normalizeProvider(provider)) || 'unknown';
  return withGeneration(`ppl:${propertyId}:${who}`, generation);
}

function withGeneration(base: string, generation: number): string {
  return generation <= 1 ? base : `${base}~${generation}`;
}

/** The first id of this logical family not already in the history (history is never reused). */
function freeId(base: string, taken: ReadonlySet<string>): string {
  for (let g = 1; ; g++) {
    const id = withGeneration(base, g);
    if (!taken.has(id)) return id;
  }
}

/** Ids of one family: the base and its generations. */
function inFamily(id: string, base: string): boolean {
  return id === base || id.startsWith(`${base}~`);
}

/** A real calendar day, not in the future. '' passes (unknown). Throws with an operator message otherwise. */
export function validateReceivedDate(raw: string | undefined, today = localToday()): ISODate | '' {
  const value = (raw ?? '').trim();
  if (!value) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T12:00:00Z`))) {
    throw new WorkflowRuleError('The received date must be a real date (YYYY-MM-DD) — or leave it blank if you do not know it.');
  }
  if (value > today) throw new WorkflowRuleError('The received date cannot be in the future.');
  return value;
}

/** Today on the operator's own calendar — a lead received this evening is not "in the future". */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** " Seller per LeadZolo: Jane Doe, (561) 555-0142." — '' when no seller was given. */
function sellerNote(provider: string, seller: AddPplInput['seller']): string {
  const name = (seller?.name ?? '').trim().slice(0, 120);
  const d = (seller?.phone ?? '').replace(/\D/g, '');
  const phone = d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : '';
  const who = [name, phone].filter(Boolean).join(', ');
  return who ? ` Seller per ${provider || 'the provider'}: ${who}.` : '';
}

/** Split a pasted reference into the provider's record id or a link. */
function splitRef(raw: string | undefined): { sourceRecordId: string; sourceUrlOrReference: string } {
  const ref = (raw ?? '').trim().slice(0, 300);
  if (!ref) return { sourceRecordId: '', sourceUrlOrReference: '' };
  const url = /^https?:\/\//i.test(ref) ? toSafeExternalUrl(ref) : null;
  return url ? { sourceRecordId: '', sourceUrlOrReference: url } : { sourceRecordId: ref.slice(0, 120), sourceUrlOrReference: '' };
}

interface AttributionState {
  property: { id: string } | undefined;
  /** Every source record of this property, oldest first, corrections included. */
  sources: PropertyLeadSource[];
  /** The ones that still count. */
  effective: PropertyLeadSource[];
  /** Every id this property's history already uses. */
  ids: ReadonlySet<string>;
}

type Decision =
  | { kind: 'write'; record: PropertyLeadSource; event: TimelineEvent; result: AttributionResult }
  | { kind: 'none'; result: AttributionResult }
  | { kind: 'refuse'; error: Error };

/**
 * Decide and write one attribution action in ONE transaction: read the property's sources as
 * they are now, let `decide` (synchronous) choose, then append the record and its timeline row
 * and patch the projection — or, when nothing is to be written, still re-project, which heals a
 * projection an older build left behind. A refusal aborts with nothing written.
 */
async function attribute(propertyId: string, decide: (state: AttributionState) => Decision): Promise<AttributionResult> {
  return repositoryTransaction(['properties', 'propertyLeadSources', 'timelineEvents'], async (tx) => {
    const property = await repos.properties.inTransaction(tx).get(propertyId);
    const sources = orderLeadSources((await repos.propertyLeadSources.inTransaction(tx).getAll())
      .filter((r) => r.propertyId === propertyId));
    const decision = decide({ property, sources, effective: effectiveLeadSources(sources), ids: new Set(sources.map((r) => r.id)) });
    if (decision.kind === 'refuse') throw decision.error;
    if (decision.kind === 'write') {
      await repos.propertyLeadSources.inTransaction(tx).put(decision.record);
      const timeline = repos.timelineEvents.inTransaction(tx);
      if (!(await timeline.get(decision.event.id))) await timeline.put(decision.event);
    }
    if (property) await projectLeadSourcesInTransaction(tx, propertyId);
    return decision.result;
  });
}

function baseRecord(input: {
  id: string; propertyId: string; channel: LeadChannel; leadSource: string; sourceDate: ISODate | '';
  operatorId: string; notes: string; sourceRecordId?: string; sourceUrlOrReference?: string;
}): PropertyLeadSource {
  return {
    id: input.id,
    propertyId: input.propertyId,
    channel: channelKey(input.channel) || 'UNKNOWN',
    leadSource: input.leadSource,
    sourceDate: input.sourceDate,
    campaign: '',
    listName: '',
    originalSourceFile: '',
    sourceRecordId: input.sourceRecordId ?? '',
    sourceScore: '',
    sourceTier: '',
    sourceUrlOrReference: input.sourceUrlOrReference ?? '',
    evidenceStatus: 'REPORTED',
    importBatchId: '',
    importedAt: new Date().toISOString(),
    rawSourceData: null,
    notes: input.notes,
    ...audit(input.operatorId),
  };
}

/**
 * Record that a lead was bought pay-per-lead. Idempotent; never throws for a business reason —
 * the result says what happened, so a bulk run can report every lead.
 *
 * Rules:
 *   - a named provider already recorded as PPL (an operator assertion, or the provider's own
 *     record — a LeadZolo capture) → `already`, nothing written;
 *   - provider unknown when ANY PPL record exists → `already`;
 *   - a named provider when only an unknown-provider record exists → the unknown one is
 *     superseded by this one ("provider identified"), not stacked beside it.
 */
export async function addPplSource(input: AddPplInput): Promise<AttributionResult> {
  const { propertyId } = input;
  try {
    const receivedAt = validateReceivedDate(input.receivedAt);
    const provider = normalizeProvider(input.provider ?? '');
    const ref = splitRef(input.providerRef);
    return await attribute(propertyId, ({ property, effective, ids }) => {
      if (!property) return { kind: 'none', result: { propertyId, status: 'failed', sourceId: '', message: 'That property no longer exists.' } };
      const ppl = effective.filter(isPplSource);
      const sameProvider = provider ? ppl.find((s) => pplProviderOf(s).toLowerCase() === provider.toLowerCase()) : undefined;
      if (sameProvider) {
        return { kind: 'none', result: {
          propertyId, status: 'already', sourceId: sameProvider.id,
          message: `Already marked PPL — ${provider}${sameProvider.sourceDate ? `, received ${sameProvider.sourceDate}` : ''}.`,
        } };
      }
      if (!provider && ppl.length > 0) {
        return { kind: 'none', result: { propertyId, status: 'already', sourceId: ppl[0]!.id, message: 'Already marked PPL.' } };
      }
      const unknownToReplace = provider ? ppl.find((s) => !pplProviderOf(s)) : undefined;
      // A fresh generation when this assertion was made before and later withdrawn or corrected
      // away: the old row stays as history and the new one counts (audit F9).
      const id = freeId(unknownToReplace ? `corr:${unknownToReplace.id}` : pplSourceId(propertyId, provider), ids);
      const leadSource = provider || UNKNOWN_PROVIDER_SOURCE;
      const record: PropertyLeadSource = {
        ...baseRecord({
          id, propertyId, channel: 'UNKNOWN', leadSource, sourceDate: receivedAt || unknownToReplace?.sourceDate || '',
          operatorId: input.operatorId, ...ref,
          notes: `Marked as a PPL lead from ${ORIGIN_LABELS[input.origin]}.`
            + (receivedAt ? '' : ' Received date not recorded.')
            + sellerNote(provider, input.seller),
        }),
        acquisitionType: 'PPL',
        provider,
        assertion: 'OPERATOR_REPORTED',
        ...(unknownToReplace ? { supersedes: unknownToReplace.id, correctionReason: `Provider identified as ${provider}` } : {}),
      };
      const event: TimelineEvent = {
        id: `tl:${id}`,
        propertyId,
        eventType: unknownToReplace ? 'CORRECTION' : 'OTHER',
        occurredAt: record.createdAt,
        operatorId: input.operatorId,
        summary: unknownToReplace
          ? `PPL provider identified: ${provider}`
          : `Marked as a PPL lead — ${provider || 'provider unknown'}${receivedAt ? `, received ${receivedAt}` : ''}`,
        linkedEntityType: 'propertyLeadSource',
        linkedEntityId: id,
        metadata: { leadAttribution: unknownToReplace ? 'PPL_PROVIDER_IDENTIFIED' : 'PPL_ADDED', origin: input.origin, provider },
      };
      return { kind: 'write', record, event, result: { propertyId, status: 'added', sourceId: id, message: `Marked PPL — ${provider || 'provider unknown'}.` } };
    });
  } catch (e) {
    return { propertyId, status: 'failed', sourceId: '', message: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Mark several leads PPL. One record per property, each reported; a failure on one never stops
 * the rest, and re-running the same selection is safe (the done ones answer `already`).
 */
export async function addPplSourceBulk(
  propertyIds: string[], input: Omit<AddPplInput, 'propertyId' | 'origin'>,
): Promise<AttributionResult[]> {
  const results: AttributionResult[] = [];
  for (const propertyId of [...new Set(propertyIds)]) {
    results.push(await addPplSource({ ...input, propertyId, origin: 'BULK' }));
  }
  return results;
}

/** What a bulk preview shows before anything is written. */
export async function previewPplBulk(propertyIds: string[], provider: string): Promise<{
  propertyId: string; address: string; action: 'add' | 'already' | 'identify-provider' | 'missing';
}[]> {
  const wanted = normalizeProvider(provider);
  const out = [];
  for (const propertyId of [...new Set(propertyIds)]) {
    const p = await repos.properties.get(propertyId);
    if (!p) { out.push({ propertyId, address: '', action: 'missing' as const }); continue; }
    const ppl = effectiveLeadSources(await leadSourcesFor(propertyId)).filter(isPplSource);
    const address = [p.address1, p.city].filter(Boolean).join(', ');
    const same = ppl.some((s) => wanted && pplProviderOf(s).toLowerCase() === wanted.toLowerCase());
    const action = same || (!wanted && ppl.length > 0) ? 'already'
      : wanted && ppl.some((s) => !pplProviderOf(s)) ? 'identify-provider' : 'add';
    out.push({ propertyId, address, action: action as 'add' | 'already' | 'identify-provider' });
  }
  return out;
}

export interface CorrectSourceInput {
  sourceId: string;
  operatorId: string;
  /** Why — required. Shown on the history card beside the struck-through record. */
  reason: string;
  /** Withdraw the record: it was wrong. */
  retract?: boolean;
  /** Replace with the provider now known (PPL records). '' = provider unknown. */
  provider?: string;
  /** Replace with the real received/observed date. '' = unknown. Never back-filled for effect. */
  sourceDate?: string;
  /** Replace the source name (non-PPL records), e.g. a typo on a manual entry. */
  leadSource?: string;
}

/**
 * Correct a source record by appending one that supersedes it. The corrected record is never
 * edited. To correct again, correct the correction — the chain is the audit trail. A lead keeps
 * at least one source: the last effective one can be replaced, not withdrawn. Every one of those
 * rules is checked inside the transaction that writes (audit F10): two tabs withdrawing the two
 * remaining sources at once cannot both succeed. Repeating the SAME correction (a retry) answers
 * "already"; a different one on a record already corrected is refused.
 */
export async function correctLeadSource(input: CorrectSourceInput): Promise<AttributionResult> {
  const reason = input.reason.trim();
  if (!reason) throw new WorkflowRuleError('Say why the source is being corrected.');
  const located = await repos.propertyLeadSources.get(input.sourceId);
  if (!located) throw new WorkflowRuleError('That source record no longer exists.');
  const propertyId = located.propertyId;
  const sourceDate = input.sourceDate !== undefined && !input.retract ? validateReceivedDate(input.sourceDate) : undefined;
  return attribute(propertyId, ({ sources, effective, ids }) => {
    const original = sources.find((r) => r.id === input.sourceId);
    if (!original) return { kind: 'refuse', error: new WorkflowRuleError('That source record no longer exists.') };
    if (original.retracted) return { kind: 'refuse', error: new WorkflowRuleError('A withdrawal cannot itself be corrected.') };
    const ppl = isPplSource(original);
    const provider = input.provider !== undefined ? normalizeProvider(input.provider) : (ppl ? pplProviderOf(original) : undefined);
    const date = sourceDate !== undefined ? sourceDate : original.sourceDate;
    const leadSource = ppl ? (provider || UNKNOWN_PROVIDER_SOURCE) : (input.leadSource?.trim() || original.leadSource);
    if (!effective.some((r) => r.id === original.id)) {
      const prior = sources.find((r) => r.supersedes === original.id);
      const same = !!prior && (input.retract
        ? !!prior.retracted
        : !prior.retracted && prior.leadSource === leadSource && prior.sourceDate === date);
      if (same) return { kind: 'none', result: { propertyId, status: 'already', sourceId: prior!.id, message: 'That correction is already recorded.' } };
      return { kind: 'refuse', error: new WorkflowRuleError('That record has already been corrected — correct the newer record instead.') };
    }
    const id = freeId(`corr:${original.id}`, ids);
    let record: PropertyLeadSource;
    let summary: string;
    if (input.retract) {
      if (effective.length <= 1) {
        return { kind: 'refuse', error: new WorkflowRuleError('This is the lead’s only source. Replace it with the right one instead of withdrawing it.') };
      }
      record = {
        ...baseRecord({
          id, propertyId, channel: original.channel, leadSource: original.leadSource, sourceDate: '',
          operatorId: input.operatorId, notes: `Withdraws an earlier source record: ${reason}`,
        }),
        supersedes: original.id, retracted: true, correctionReason: reason, assertion: 'OPERATOR_REPORTED',
      };
      summary = `Source withdrawn: ${original.leadSource} — ${reason}`;
    } else {
      if (leadSource === original.leadSource && date === original.sourceDate && provider === (ppl ? pplProviderOf(original) : undefined)) {
        return { kind: 'refuse', error: new WorkflowRuleError('Nothing would change — edit the provider, the date or the name.') };
      }
      record = {
        ...original,
        ...audit(input.operatorId),
        id,
        leadSource,
        sourceDate: date,
        importedAt: new Date().toISOString(),
        notes: `Corrects an earlier source record: ${reason}`,
        supersedes: original.id,
        correctionReason: reason,
        assertion: 'OPERATOR_REPORTED',
        ...(ppl ? { acquisitionType: 'PPL' as const, provider: provider ?? '' } : {}),
      };
      delete record.retracted;
      summary = `Source corrected: ${original.leadSource}${original.sourceDate ? ` (${original.sourceDate})` : ''} → ${leadSource}${date ? ` (${date})` : ''} — ${reason}`;
    }
    const event: TimelineEvent = {
      id: `tl:${id}`, propertyId, eventType: 'CORRECTION', occurredAt: record.createdAt,
      operatorId: input.operatorId, summary, linkedEntityType: 'propertyLeadSource', linkedEntityId: id,
      metadata: { leadAttribution: input.retract ? 'SOURCE_WITHDRAWN' : 'SOURCE_CORRECTED', supersedes: original.id },
    };
    return { kind: 'write', record, event, result: { propertyId, status: 'added', sourceId: id, message: input.retract ? 'Source withdrawn.' : 'Source corrected.' } };
  });
}

/**
 * Add an ordinary (non-PPL) source the operator knows about — "I also found this on Craigslist".
 * Idempotent per property + source name.
 */
export async function addOperatorSource(input: {
  propertyId: string; leadSource: string; channel: LeadChannel; sourceDate?: string; reference?: string;
  operatorId: string; origin: AttributionOrigin;
}): Promise<AttributionResult> {
  const name = input.leadSource.trim().slice(0, 120);
  if (!name) throw new WorkflowRuleError('Name the source.');
  const sourceDate = validateReceivedDate(input.sourceDate);
  const base = `src:${input.propertyId}:${slug(name)}`;
  const ref = splitRef(input.reference);
  return attribute(input.propertyId, ({ property, effective, ids }) => {
    if (!property) return { kind: 'refuse', error: new WorkflowRuleError('That property no longer exists.') };
    const current = effective.find((r) => inFamily(r.id, base));
    if (current) return { kind: 'none', result: { propertyId: input.propertyId, status: 'already', sourceId: current.id, message: `${name} is already recorded.` } };
    const id = freeId(base, ids);
    const record = baseRecord({
      id, propertyId: input.propertyId, channel: input.channel, leadSource: name, sourceDate,
      operatorId: input.operatorId, notes: `Added by the operator from ${ORIGIN_LABELS[input.origin]}.`, ...ref,
    });
    record.assertion = 'OPERATOR_REPORTED';
    const event: TimelineEvent = {
      id: `tl:${id}`, propertyId: input.propertyId, eventType: 'OTHER', occurredAt: record.createdAt,
      operatorId: input.operatorId, summary: `Lead source added: ${name}${sourceDate ? ` (${sourceDate})` : ''}`,
      linkedEntityType: 'propertyLeadSource', linkedEntityId: id, metadata: { leadAttribution: 'SOURCE_ADDED', origin: input.origin },
    };
    return { kind: 'write', record, event, result: { propertyId: input.propertyId, status: 'added', sourceId: id, message: `Source added: ${name}.` } };
  });
}
