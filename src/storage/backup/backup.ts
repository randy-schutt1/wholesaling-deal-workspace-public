// Backup / export / restore — spec §12.4, FR-022, NFR-009, NFR-013.
// Envelope is schema-versioned JSON with per-store arrays, counts and a checksum.
// Restore validates everything BEFORE any write and replaces data atomically; a failed
// restore leaves current data untouched.

import { DB_SCHEMA_VERSION, STORE_NAMES, idbGetAll, idbReplaceAll, type StoreName } from '../indexeddb/db';
import { notifyAll } from '../notify';

export const BACKUP_FILE_TYPE = 'wholesaling-deal-workspace-backup';

export interface BackupEnvelope {
  fileType: typeof BACKUP_FILE_TYPE;
  schemaVersion: number;
  exportedAt: string;
  counts: Record<string, number>;
  checksum: string;
  data: Partial<Record<StoreName, { id: string }[]>>;
}

/**
 * Stores that did not exist in every schema version, and the version that introduced them.
 * A backup taken before that version legitimately has no such key — it is treated as empty
 * rather than rejected, so backups written by an earlier build stay restorable.
 */
const STORE_INTRODUCED_IN: Partial<Record<StoreName, number>> = {
  propertyPhotos: 3,
  dealWorkspaceStates: 5,
  realtors: 6,
  brokerages: 6,
  realtorPropertyRelationships: 6,
  realtorActivities: 6,
  realtorCallSessions: 6,
  buyers: 7,
  buyerOrganizations: 7,
  buyerContacts: 7,
  buyerPropertyRelationships: 7,
  buyerActivities: 7,
  buyerCallSessions: 7,
  propertyLeadSources: 8,
  resources: 10,
  resourceFiles: 10,
  dayTasks: 11,
  buyerTransactions: 12,
  transactions: 13,
  propertyDocuments: 14,
  propertyDocumentFiles: 14,
  distressSignals: 15,
};

/** Blob-valued fields, by store. JSON cannot hold a Blob, so these are base64 in the file. */
const BLOB_FIELDS: Partial<Record<StoreName, string[]>> = {
  propertyPhotos: ['image', 'thumbnail'],
  resourceFiles: ['blob'],
  propertyDocumentFiles: ['blob'],
};

interface EncodedBlob { __blob: true; type: string; base64: string }

function isEncodedBlob(value: unknown): value is EncodedBlob {
  return typeof value === 'object' && value !== null && (value as EncodedBlob).__blob === true
    && typeof (value as EncodedBlob).base64 === 'string';
}

/** Chunked so a multi-megabyte image cannot blow the argument limit of String.fromCharCode. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function encodeBlobFields(store: StoreName, records: { id: string }[]): Promise<{ id: string }[]> {
  const fields = BLOB_FIELDS[store];
  if (!fields) return records;
  return Promise.all(records.map(async (record) => {
    const copy = { ...record } as Record<string, unknown>;
    for (const field of fields) {
      const value = copy[field];
      if (value instanceof Blob) {
        copy[field] = {
          __blob: true, type: value.type,
          base64: bytesToBase64(new Uint8Array(await value.arrayBuffer())),
        } satisfies EncodedBlob;
      }
    }
    return copy as { id: string };
  }));
}

function decodeBlobFields(store: StoreName, records: { id: string }[]): { id: string }[] {
  const fields = BLOB_FIELDS[store];
  if (!fields) return records;
  return records.map((record) => {
    const copy = { ...record } as Record<string, unknown>;
    for (const field of fields) {
      const value = copy[field];
      if (isEncodedBlob(value)) {
        copy[field] = new Blob([base64ToBytes(value.base64) as unknown as BlobPart], { type: value.type });
      }
    }
    return copy as { id: string };
  });
}

/** Portable representation used by both backup files and the per-record cloud mirror. */
export async function encodeRecordForTransport(
  store: StoreName,
  record: { id: string },
): Promise<{ id: string }> {
  return (await encodeBlobFields(store, [record]))[0]!;
}

/** Restore Blob-valued fields after a record crosses JSON/Storage. */
export function decodeRecordFromTransport(
  store: StoreName,
  record: { id: string },
): { id: string } {
  return decodeBlobFields(store, [record])[0]!;
}

/** FNV-1a 32-bit over the canonical JSON of `data` — deterministic integrity check. */
export function checksumOf(data: unknown): string {
  const s = JSON.stringify(data);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export async function createBackup(): Promise<BackupEnvelope> {
  const data: Partial<Record<StoreName, { id: string }[]>> = {};
  const counts: Record<string, number> = {};
  for (const store of STORE_NAMES) {
    const records = await idbGetAll<{ id: string }>(store);
    // Images become base64 in the file; counts stay record counts, not byte counts.
    data[store] = await encodeBlobFields(store, records);
    counts[store] = records.length;
  }
  return {
    fileType: BACKUP_FILE_TYPE,
    schemaVersion: DB_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    counts,
    checksum: checksumOf(data),
    data,
  };
}

export class RestoreValidationError extends Error {}

interface RefRule { store: StoreName; field: string; target: StoreName; optional: boolean }

/** Referential-integrity rules validated on restore. */
const REF_RULES: RefRule[] = [
  { store: 'followUpTasks', field: 'sourceDraftId', target: 'communicationDrafts', optional: true },
  { store: 'propertyContactRoles', field: 'propertyId', target: 'properties', optional: false },
  { store: 'propertyContactRoles', field: 'contactId', target: 'contacts', optional: false },
  { store: 'callSessions', field: 'propertyId', target: 'properties', optional: false },
  { store: 'comps', field: 'propertyId', target: 'properties', optional: false },
  { store: 'propertyPhotos', field: 'propertyId', target: 'properties', optional: false },
  { store: 'valuationInputs', field: 'propertyId', target: 'properties', optional: false },
  { store: 'repairEstimates', field: 'propertyId', target: 'properties', optional: false },
  { store: 'analysisRuns', field: 'propertyId', target: 'properties', optional: false },
  { store: 'recommendedOffers', field: 'propertyId', target: 'properties', optional: false },
  { store: 'offerEvents', field: 'propertyId', target: 'properties', optional: false },
  { store: 'strategyClassifications', field: 'propertyId', target: 'properties', optional: false },
  // Optional since realtor follow-ups ("ask Sarah about the 33461 fixer") have no address.
  // ENTITY_OWNER_RULES below still forbids a task that belongs to nothing at all.
  { store: 'followUpTasks', field: 'propertyId', target: 'properties', optional: true },
  { store: 'followUpTasks', field: 'realtorId', target: 'realtors', optional: true },
  { store: 'communicationDrafts', field: 'propertyId', target: 'properties', optional: false },
  { store: 'timelineEvents', field: 'propertyId', target: 'properties', optional: false },
  { store: 'scriptVersions', field: 'scriptDefinitionId', target: 'scriptDefinitions', optional: false },
  { store: 'emailTemplateVersions', field: 'templateId', target: 'emailTemplates', optional: false },
  { store: 'callSessions', field: 'scriptVersionId', target: 'scriptVersions', optional: true },
  { store: 'recommendedOffers', field: 'analysisRunId', target: 'analysisRuns', optional: true },
  { store: 'listingRecords', field: 'propertyId', target: 'properties', optional: false },
  { store: 'callSessions', field: 'contactId', target: 'contacts', optional: false },
  { store: 'callSessions', field: 'nextActionTaskId', target: 'followUpTasks', optional: true },
  { store: 'communicationDrafts', field: 'contactId', target: 'contacts', optional: false },
  { store: 'communicationDrafts', field: 'templateVersionId', target: 'emailTemplateVersions', optional: true },
  { store: 'communicationDrafts', field: 'offerEventId', target: 'offerEvents', optional: true },
  { store: 'offerEvents', field: 'contactId', target: 'contacts', optional: true },
  { store: 'offerEvents', field: 'analysisRunId', target: 'analysisRuns', optional: true },
  { store: 'offerEvents', field: 'recommendedOfferId', target: 'recommendedOffers', optional: true },
  { store: 'followUpTasks', field: 'contactId', target: 'contacts', optional: true },
  { store: 'followUpTasks', field: 'nextTaskId', target: 'followUpTasks', optional: true },
  { store: 'properties', field: 'currentStrategyClassificationId', target: 'strategyClassifications', optional: true },
  { store: 'properties', field: 'currentRecommendedOfferId', target: 'recommendedOffers', optional: true },
  { store: 'properties', field: 'importBatchId', target: 'importBatches', optional: true },
  { store: 'analysisRuns', field: 'recommendedOfferId', target: 'recommendedOffers', optional: true },
  { store: 'analysisRuns', field: 'arvValuationInputId', target: 'valuationInputs', optional: true },
  { store: 'scriptDefinitions', field: 'currentPublishedVersionId', target: 'scriptVersions', optional: true },
  { store: 'emailTemplates', field: 'currentPublishedVersionId', target: 'emailTemplateVersions', optional: true },
  { store: 'listingRecords', field: 'listingAgentContactId', target: 'contacts', optional: true },
  { store: 'communicationDrafts', field: 'templateId', target: 'emailTemplates', optional: true },
  { store: 'realtors', field: 'brokerageId', target: 'brokerages', optional: true },
  { store: 'realtorPropertyRelationships', field: 'realtorId', target: 'realtors', optional: false },
  { store: 'realtorPropertyRelationships', field: 'propertyId', target: 'properties', optional: false },
  { store: 'realtorActivities', field: 'realtorId', target: 'realtors', optional: false },
  { store: 'realtorActivities', field: 'propertyId', target: 'properties', optional: true },
  { store: 'realtorCallSessions', field: 'realtorId', target: 'realtors', optional: false },
  { store: 'realtorCallSessions', field: 'propertyId', target: 'properties', optional: true },
  { store: 'realtorCallSessions', field: 'nextActionTaskId', target: 'followUpTasks', optional: true },
  { store: 'followUpTasks', field: 'buyerId', target: 'buyers', optional: true },
  { store: 'buyers', field: 'organizationId', target: 'buyerOrganizations', optional: true },
  { store: 'buyers', field: 'primaryContactId', target: 'buyerContacts', optional: true },
  { store: 'buyerContacts', field: 'buyerId', target: 'buyers', optional: false },
  { store: 'buyerPropertyRelationships', field: 'buyerId', target: 'buyers', optional: false },
  { store: 'buyerPropertyRelationships', field: 'propertyId', target: 'properties', optional: false },
  { store: 'buyerActivities', field: 'buyerId', target: 'buyers', optional: false },
  { store: 'buyerActivities', field: 'propertyId', target: 'properties', optional: true },
  { store: 'buyerCallSessions', field: 'buyerId', target: 'buyers', optional: false },
  { store: 'buyerCallSessions', field: 'propertyId', target: 'properties', optional: true },
  { store: 'buyerCallSessions', field: 'contactId', target: 'buyerContacts', optional: true },
  { store: 'buyerCallSessions', field: 'nextActionTaskId', target: 'followUpTasks', optional: true },
  { store: 'buyerTransactions', field: 'buyerId', target: 'buyers', optional: false },
  { store: 'distressSignals', field: 'propertyId', target: 'properties', optional: false },
  { store: 'propertyDocuments', field: 'propertyId', target: 'properties', optional: false },
  { store: 'propertyDocuments', field: 'transactionId', target: 'transactions', optional: true },
  { store: 'propertyDocumentFiles', field: 'id', target: 'propertyDocuments', optional: false },
  { store: 'transactions', field: 'propertyId', target: 'properties', optional: false },
  { store: 'transactions', field: 'assignedBuyerId', target: 'buyers', optional: true },
  { store: 'transactions', field: 'closingContactId', target: 'contacts', optional: true },
  { store: 'propertyLeadSources', field: 'propertyId', target: 'properties', optional: false },
  { store: 'propertyLeadSources', field: 'importBatchId', target: 'importBatches', optional: true },
];

/**
 * Records that must belong to at least one owner.
 *
 * A follow-up task with neither a property nor a realtor is unreachable from every screen —
 * it would sit in the queue attached to nothing, which is exactly the silent lead-loss the
 * completion gate exists to prevent. One of the listed fields must be a non-empty id.
 */
const ENTITY_OWNER_RULES: { store: StoreName; fields: string[]; label: string }[] = [
  { store: 'followUpTasks', fields: ['propertyId', 'realtorId', 'buyerId'], label: 'a property, a realtor or a buyer' },
];

/**
 * Array-valued reference fields: every element must exist in the target store; when
 * sameProperty is set, each referenced record must belong to the referencing record's
 * property.
 */
const ARRAY_REF_RULES: { store: StoreName; field: string; target: StoreName; sameProperty?: boolean }[] = [
  { store: 'valuationInputs', field: 'compIds', target: 'comps', sameProperty: true },
  { store: 'importBatches', field: 'importedPropertyIds', target: 'properties' },
];

/**
 * Cross-record consistency: a pointer must reference a record of the SAME property.
 * [store, pointerField, target, comparison: target.propertyId must equal store record's...]
 */
const SAME_PROPERTY_RULES: { store: StoreName; field: string; target: StoreName }[] = [
  { store: 'followUpTasks', field: 'sourceDraftId', target: 'communicationDrafts' },
  { store: 'properties', field: 'currentRecommendedOfferId', target: 'recommendedOffers' },
  { store: 'properties', field: 'currentStrategyClassificationId', target: 'strategyClassifications' },
  { store: 'recommendedOffers', field: 'analysisRunId', target: 'analysisRuns' },
  { store: 'analysisRuns', field: 'recommendedOfferId', target: 'recommendedOffers' },
  { store: 'offerEvents', field: 'analysisRunId', target: 'analysisRuns' },
  { store: 'offerEvents', field: 'recommendedOfferId', target: 'recommendedOffers' },
  { store: 'followUpTasks', field: 'nextTaskId', target: 'followUpTasks' },
];

type FieldKind = 'string' | 'number' | 'numberOrNull' | 'boolean' | 'array' | 'object';

/** Structural entity checks for restore — critical fields per store (spec §12.4). */
const STORE_SCHEMAS: Partial<Record<StoreName, Record<string, FieldKind>>> = {
  properties: {
    address1: 'string', zip: 'string', stage: 'string', priority: 'string',
    propertyType: 'string', tags: 'array', doNotContact: 'boolean', archived: 'boolean',
    sqft: 'object', askingPriceCents: 'object', normalizedAddressKey: 'string',
  },
  contacts: { phones: 'array', emails: 'array', doNotContact: 'boolean', provenance: 'object' },
  propertyContactRoles: { role: 'string', isPrimary: 'boolean' },
  listingRecords: { priceHistory: 'array', evidenceStatus: 'string' },
  callSessions: { status: 'string', outcomes: 'array', answers: 'object', mctp: 'object', startedAt: 'string' },
  scriptDefinitions: { audience: 'string', name: 'string' },
  scriptVersions: { version: 'number', status: 'string', sections: 'array' },
  comps: { included: 'boolean', evidenceStatus: 'string', salePriceCents: 'numberOrNull' },
  propertyPhotos: { propertyId: 'string', sortOrder: 'number', isCover: 'boolean', mimeType: 'string', image: 'object' },
  valuationInputs: { compIds: 'array', evidenceStatus: 'string', arvLikelyCents: 'numberOrNull' },
  repairEstimates: { method: 'string', lineItems: 'array', totalCents: 'numberOrNull' },
  analysisRuns: {
    selectedArvCents: 'number', selectedSqft: 'number', cells: 'array',
    multiplierOptionsBp: 'array', repairRateOptionsCents: 'array', frozen: 'boolean',
    arvProvenance: 'object', sqftProvenance: 'object', runNumber: 'number',
  },
  recommendedOffers: { recommendedAmountCents: 'number', selectedFormulaOfferCents: 'numberOrNull', rationale: 'string', reviewStatus: 'string' },
  offerEvents: { amountCents: 'number', terms: 'object', direction: 'string', channel: 'string', kind: 'string', occurredAt: 'string' },
  strategyClassifications: { strategy: 'string', status: 'string', rationale: 'string', deadReasons: 'array', classifiedAt: 'string' },
  followUpTasks: { dueAt: 'string', status: 'string', sequenceNumber: 'number', type: 'string' },
  realtors: {
    status: 'string', agentTypes: 'array', specialties: 'array', markets: 'array',
    zipCodes: 'array', preferences: 'object', archived: 'boolean',
    dealsTogether: 'numberOrNull', averageResponseMinutes: 'numberOrNull',
  },
  brokerages: { name: 'string', markets: 'array' },
  realtorPropertyRelationships: { relationshipType: 'string', isPrimary: 'boolean' },
  realtorActivities: { activityType: 'string', occurredAt: 'string', summary: 'string', metadata: 'object' },
  realtorCallSessions: { status: 'string', outcomes: 'array', startedAt: 'string' },
  buyers: {
    status: 'string', buyerTypes: 'array', strategies: 'array', buyBox: 'object',
    criteria: 'object', funding: 'object', proofOfFunds: 'object', dealPreferences: 'array',
    archived: 'boolean', dealsClosed: 'numberOrNull',
    averageAssignmentFeeCents: 'numberOrNull',
  },
  buyerOrganizations: { name: 'string', markets: 'array' },
  buyerContacts: { buyerId: 'string', isPrimary: 'boolean', preferredContactMethod: 'array' },
  buyerPropertyRelationships: {
    status: 'string', matchScore: 'numberOrNull', matchReasons: 'array', matchBasis: 'string',
  },
  buyerActivities: { activityType: 'string', occurredAt: 'string', summary: 'string', metadata: 'object' },
  buyerCallSessions: { status: 'string', outcomes: 'array', startedAt: 'string' },
  buyerTransactions: { buyerId: 'string', address: 'string', purchaseDate: 'string', purchasePriceCents: 'numberOrNull', sourceUrls: 'array' },
  transactions: {
    propertyId: 'string', status: 'string', contractSignedAt: 'string',
    purchasePriceCents: 'numberOrNull', feeReceivedCents: 'numberOrNull',
  },
  distressSignals: {
    propertyId: 'string', kind: 'string', status: 'string', detail: 'string',
    derivedFrom: 'string',
  },
  propertyDocuments: {
    propertyId: 'string', title: 'string', category: 'string', fileName: 'string',
    byteSize: 'number', archived: 'boolean',
  },
  emailTemplates: { type: 'string', name: 'string' },
  emailTemplateVersions: { subject: 'string', body: 'string', status: 'string', version: 'number' },
  communicationDrafts: { status: 'string', unresolvedVariables: 'array', reviewed: 'boolean', renderedSubject: 'string', renderedBody: 'string' },
  timelineEvents: { eventType: 'string', occurredAt: 'string', summary: 'string', metadata: 'object' },
  importBatches: { mapping: 'object', importedPropertyIds: 'array', validationErrors: 'array', duplicateDecisions: 'array' },
  appConfig: { calculator: 'object', operators: 'array', schemaVersion: 'number' },
  savedViews: { name: 'string', filters: 'object' },
  propertyLeadSources: {
    propertyId: 'string', channel: 'string', leadSource: 'string', campaign: 'string',
    listName: 'string', importedAt: 'string',
  },
  resources: {
    title: 'string', category: 'string', kind: 'string', tags: 'array',
    favorite: 'boolean', archived: 'boolean', hasFile: 'boolean',
  },
  resourceFiles: { blob: 'object' },
  dayTasks: {
    operatorId: 'string', title: 'string', sortOrder: 'number', done: 'boolean',
  },
};

function checkKind(value: unknown, kind: FieldKind): boolean {
  switch (kind) {
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'numberOrNull': return value === null || (typeof value === 'number' && Number.isFinite(value));
    case 'boolean': return typeof value === 'boolean';
    case 'array': return Array.isArray(value);
    case 'object': return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}

export function validateBackup(parsed: unknown): BackupEnvelope {
  if (typeof parsed !== 'object' || parsed === null) {
    throw new RestoreValidationError('Not a valid backup file (not a JSON object).');
  }
  const env = parsed as Partial<BackupEnvelope>;
  if (env.fileType !== BACKUP_FILE_TYPE) {
    throw new RestoreValidationError('Not a Wholesaling Deal Workspace backup file (wrong fileType).');
  }
  if (typeof env.schemaVersion !== 'number' || env.schemaVersion < 1) {
    throw new RestoreValidationError('Backup is missing a valid schemaVersion.');
  }
  if (env.schemaVersion > DB_SCHEMA_VERSION) {
    throw new RestoreValidationError(
      `Backup schema version ${env.schemaVersion} is newer than this app supports (${DB_SCHEMA_VERSION}).`,
    );
  }
  if (typeof env.data !== 'object' || env.data === null) {
    throw new RestoreValidationError('Backup is missing its data section.');
  }
  if (typeof env.counts !== 'object' || env.counts === null) {
    throw new RestoreValidationError('Backup is missing its counts section.');
  }
  const data = env.data as Record<string, { id: string }[]>;
  for (const store of Object.keys(data)) {
    if (!(STORE_NAMES as readonly string[]).includes(store)) {
      throw new RestoreValidationError(`Backup contains unknown store "${store}".`);
    }
  }
  // Every store must be present — restore replaces the whole database, so a missing
  // store would silently erase its records.
  for (const store of STORE_NAMES) {
    const records = data[store];
    if (!Array.isArray(records)) {
      // A store introduced after this backup was written is legitimately absent.
      if ((STORE_INTRODUCED_IN[store] ?? 1) > (env.schemaVersion as number)) continue;
      throw new RestoreValidationError(`Backup is missing store "${store}" — a complete backup contains every store, even when empty.`);
    }
    const declared = (env.counts as Record<string, number>)[store];
    if (declared !== records.length) {
      throw new RestoreValidationError(
        `Count mismatch for "${store}": declared ${declared}, found ${records.length}.`,
      );
    }
    const seen = new Set<string>();
    for (const r of records) {
      if (typeof r !== 'object' || r === null || typeof r.id !== 'string' || r.id === '') {
        throw new RestoreValidationError(`Store "${store}" contains a record without a string id.`);
      }
      if (seen.has(r.id)) {
        throw new RestoreValidationError(`Store "${store}" contains duplicate id "${r.id}".`);
      }
      seen.add(r.id);
    }
  }
  if (env.checksum !== checksumOf(env.data)) {
    throw new RestoreValidationError('Checksum mismatch — the backup file appears corrupted or modified.');
  }
  // Referential integrity
  const idSets = new Map<StoreName, Set<string>>();
  for (const store of STORE_NAMES) {
    idSets.set(store, new Set((data[store] ?? []).map((r) => r.id)));
  }
  for (const rule of REF_RULES) {
    for (const record of data[rule.store] ?? []) {
      const value = (record as Record<string, unknown>)[rule.field];
      if (value === '' || value === null || value === undefined) {
        if (rule.optional) continue;
        throw new RestoreValidationError(
          `${rule.store} record ${record.id} is missing required reference "${rule.field}".`,
        );
      }
      // Reference fields must be string ids — a non-string value is structural corruption.
      if (typeof value !== 'string') {
        throw new RestoreValidationError(
          `${rule.store} record ${record.id} has a non-string reference "${rule.field}".`,
        );
      }
      if (!idSets.get(rule.target)!.has(value)) {
        throw new RestoreValidationError(
          `${rule.store} record ${record.id} references missing ${rule.target} id "${value}".`,
        );
      }
    }
  }
  // Ownership: a record whose owner references are all optional must still have one of them.
  for (const rule of ENTITY_OWNER_RULES) {
    for (const record of data[rule.store] ?? []) {
      const rec = record as Record<string, unknown>;
      const owned = rule.fields.some((f) => typeof rec[f] === 'string' && rec[f] !== '');
      if (!owned) {
        throw new RestoreValidationError(
          `${rule.store} record ${record.id} belongs to nothing — it must reference ${rule.label}.`,
        );
      }
    }
  }
  // Array-valued references
  const targetById = new Map<StoreName, Map<string, Record<string, unknown>>>();
  for (const rule of ARRAY_REF_RULES) {
    if (!targetById.has(rule.target)) {
      targetById.set(rule.target, new Map((data[rule.target] ?? []).map((r) => [r.id, r as Record<string, unknown>])));
    }
    for (const record of data[rule.store] ?? []) {
      const rec = record as Record<string, unknown>;
      const list = rec[rule.field];
      if (!Array.isArray(list)) continue; // shape enforced by STORE_SCHEMAS
      for (const value of list) {
        if (typeof value !== 'string' || !idSets.get(rule.target)!.has(value)) {
          throw new RestoreValidationError(
            `${rule.store} record ${record.id} "${rule.field}" references missing ${rule.target} id "${String(value)}".`,
          );
        }
        if (rule.sameProperty) {
          const target = targetById.get(rule.target)!.get(value);
          if (target && typeof target.propertyId === 'string' && target.propertyId !== rec.propertyId) {
            throw new RestoreValidationError(
              `${rule.store} record ${record.id} "${rule.field}" references a ${rule.target} record of a different property.`,
            );
          }
        }
      }
    }
  }
  // Structural entity checks
  for (const [storeName, schema] of Object.entries(STORE_SCHEMAS)) {
    for (const record of data[storeName] ?? []) {
      for (const [field, kind] of Object.entries(schema)) {
        const value = (record as Record<string, unknown>)[field];
        if (!checkKind(value, kind)) {
          throw new RestoreValidationError(
            `${storeName} record ${record.id} has invalid "${field}" (expected ${kind}).`,
          );
        }
      }
    }
  }
  // Additive progress fields remain optional for older backups, but cannot be malformed.
  const purposes = ['OFFER_SUMMARY','LOI_COVER','REQUEST_INFO','REQUEST_WALKTHROUGH','REQUEST_COUNTER','GENERAL_FOLLOW_UP','CONTRACT_COVER','GENERAL_EMAIL','COLD_SELLER_OUTREACH'];
  for (const r of [...(data.callSessions ?? []), ...(data.realtorCallSessions ?? [])]) {
    if ('qualityConversation' in r && typeof r.qualityConversation !== 'boolean') throw new RestoreValidationError('Invalid quality-conversation flag.');
  }
  for (const r of data.communicationDrafts ?? []) {
    if ('purpose' in r && !purposes.includes(String(r.purpose))) throw new RestoreValidationError('Invalid email purpose.');
  }
  for (const r of data.appConfig ?? []) {
    const progress = (r as Record<string, unknown>).progress as Record<string, unknown> | undefined;
    if (progress === undefined) continue;
    if (!progress || typeof progress !== 'object' || !['goals','points'].includes(String(progress.view))) throw new RestoreValidationError('Invalid progress preferences.');
    const goal = progress.goal as Record<string, unknown> | undefined;
    if (goal !== undefined && (!goal || !['leads','calls','quality','offers','contracts','closings'].includes(String(goal.metric)) || !['day','week','month'].includes(String(goal.period)) || !Number.isInteger(goal.target) || Number(goal.target) < 1 || Number(goal.target) > 100000)) throw new RestoreValidationError('Invalid progress goal.');
  }
  for (const r of data.timelineEvents ?? []) {
    const m = (r as Record<string, unknown>).metadata as Record<string, unknown>;
    if (!m || typeof m !== 'object') continue;
    if (m.progressKind !== undefined) {
      if (!['contracts','closings'].includes(String(m.progressKind)) || typeof m.actualDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(m.actualDate) || !Number.isFinite(Date.parse(m.actualDate)) || new Date(`${m.actualDate}T12:00:00Z`).toISOString().slice(0,10) !== m.actualDate || typeof m.reference !== 'string' || !m.reference.trim()) throw new RestoreValidationError('Invalid dated deal milestone.');
    }
    if (m.progressVoidKind !== undefined && m.progressVoidKind !== 'quality') throw new RestoreValidationError('Invalid progress correction kind.');
    if (m.progressVoidId !== undefined) {
      const source = [...(data.callSessions ?? []), ...(data.communicationDrafts ?? []), ...(data.timelineEvents ?? []), ...(data.realtorCallSessions ?? []), ...(data.buyerCallSessions ?? [])].find(x=>x.id===m.progressVoidId);
      if ((r as Record<string, unknown>).eventType !== 'CORRECTION' || !source || (source as Record<string, unknown>).propertyId !== (r as Record<string, unknown>).propertyId || typeof m.reason !== 'string' || !m.reason.trim()) throw new RestoreValidationError('Invalid progress correction reference.');
    }
  }
  // Same-property consistency between pointers and their targets
  const recordsById = new Map<StoreName, Map<string, Record<string, unknown>>>();
  for (const store of STORE_NAMES) {
    recordsById.set(store, new Map((data[store] ?? []).map((r) => [r.id, r as Record<string, unknown>])));
  }
  for (const rule of SAME_PROPERTY_RULES) {
    for (const record of data[rule.store] ?? []) {
      const rec = record as Record<string, unknown>;
      const pointer = rec[rule.field];
      if (typeof pointer !== 'string' || pointer === '') continue;
      const target = recordsById.get(rule.target)!.get(pointer);
      if (!target) continue; // existence already validated by REF_RULES where listed
      const ownProperty = rule.store === 'properties' ? rec.id : rec.propertyId;
      if (typeof target.propertyId === 'string' && target.propertyId !== ownProperty) {
        throw new RestoreValidationError(
          `${rule.store} record ${record.id} "${rule.field}" points to a ${rule.target} record of a different property.`,
        );
      }
    }
  }
  // MCTP capture must be structurally complete: the four categories are required
  // objects with typed fields, and every source contact must be a string id that exists.
  for (const record of data.callSessions ?? []) {
    const mctp = (record as Record<string, unknown>).mctp as Record<string, unknown>;
    // mctp itself is guaranteed an object by STORE_SCHEMAS
    for (const key of ['motivation', 'condition', 'timeframe', 'price']) {
      const cat = mctp[key];
      if (typeof cat !== 'object' || cat === null || Array.isArray(cat)) {
        throw new RestoreValidationError(
          `callSessions record ${record.id} MCTP is missing the "${key}" category.`,
        );
      }
      const c = cat as Record<string, unknown>;
      if (typeof c.summary !== 'string' || typeof c.details !== 'string'
        || typeof c.evidenceStatus !== 'string' || typeof c.unresolvedQuestions !== 'string') {
        throw new RestoreValidationError(
          `callSessions record ${record.id} MCTP "${key}" has invalid category fields.`,
        );
      }
      const src = c.sourceContactId;
      if (typeof src !== 'string') {
        throw new RestoreValidationError(
          `callSessions record ${record.id} MCTP "${key}" has a non-string sourceContactId.`,
        );
      }
      if (src !== '' && !idSets.get('contacts')!.has(src)) {
        throw new RestoreValidationError(
          `callSessions record ${record.id} MCTP ${key} references missing contact "${src}".`,
        );
      }
    }
    for (const field of ['authorityDecisionMakers', 'occupancy', 'payoffLiensKnown', 'titleProbateHoaClues', 'preferredContactMethod', 'bestNextStep']) {
      if (typeof mctp[field] !== 'string') {
        throw new RestoreValidationError(
          `callSessions record ${record.id} MCTP has invalid "${field}".`,
        );
      }
    }
  }
  return env as BackupEnvelope;
}

/**
 * Restore: validate → atomic replace. Callers are responsible for taking the automatic
 * pre-restore backup FIRST (see services/dataService.restoreFromText).
 */
/**
 * Restore writes records straight into the stores, so it bypasses the IndexedDB version
 * migrations. Fields added by a later schema version must be defaulted here too, or a
 * restored pre-v2 backup would carry properties/comps with no `listingUrl` at all.
 * Defaults only — no value present in the backup is ever changed.
 */
function withSchemaDefaults(data: Record<string, unknown[]>): Record<string, unknown[]> {
  const addStringDefault = (store: string, field: string, fallback = '') => {
    const rows = data[store];
    if (!Array.isArray(rows)) return;
    data[store] = rows.map((row) => {
      const record = row as Record<string, unknown>;
      return typeof record[field] === 'string' ? record : { ...record, [field]: fallback };
    });
  };
  addStringDefault('properties', 'listingUrl');
  addStringDefault('comps', 'listingUrl');
  addStringDefault('comps', 'compBasis', 'UNKNOWN');
  // A store added after this backup was written restores as empty, not as "missing".
  for (const store of Object.keys(STORE_INTRODUCED_IN)) {
    if (!Array.isArray(data[store])) data[store] = [];
  }
  return data;
}

export async function restoreBackup(
  envelope: BackupEnvelope,
  options: { queueSync?: boolean } = {},
): Promise<void> {
  const data = withSchemaDefaults({ ...envelope.data } as Record<string, unknown[]>);
  // Images travel through the file as base64 and must become Blobs again before they are
  // written back into IndexedDB.
  for (const store of Object.keys(BLOB_FIELDS) as StoreName[]) {
    if (Array.isArray(data[store])) {
      data[store] = decodeBlobFields(store, data[store] as { id: string }[]);
    }
  }
  await idbReplaceAll(data as typeof envelope.data, options);
  notifyAll();
}

export function serializeBackup(env: BackupEnvelope): string {
  return JSON.stringify(env, null, 2);
}
