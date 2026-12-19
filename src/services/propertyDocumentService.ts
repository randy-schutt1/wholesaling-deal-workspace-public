/**
 * Documents attached to a property — the paperwork a deal produces (D-101).
 *
 * D-100 gave the executed contract a record: dates, earnest money, the fee that landed. It did
 * not give the *document* anywhere to go, so the one artefact the whole deal rests on still
 * lived in a downloads folder. This module is where it lives instead.
 *
 * Two rules shape it, both borrowed from parts of the workspace that already work:
 *
 *   1. **The catalogue and the bodies are separate stores.** Listing a property's documents
 *      must never deserialise a stack of PDFs — the same split `Resource` / `ResourceFile`
 *      uses, for the same reason.
 *   2. **A document is evidence, so it carries provenance.** Same as a photograph of the roof.
 *      What it does not do is interrogate the operator about it at upload time: a file they
 *      chose off their own machine is REPORTED by them, stated plainly, and editable after.
 *
 * The file is stored locally in IndexedDB. With cloud sync on it is mirrored to the owner's
 * own private storage bucket by the same route photos take, and goes nowhere else.
 */

import type {
  PropertyDocument, PropertyDocumentCategory, Transaction,
} from '../domain/types';
import { audit, blankProvenance, touch } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import { appendTimelineEvent } from './timelineService';
import { nowIso, uuid } from '../utils/util';

export class PropertyDocumentError extends Error {}

/** A single document caps at 30 MB — the same ceiling the Resource Library uses. */
export const MAX_DOCUMENT_BYTES = 30 * 1024 * 1024;

/**
 * Accepted extensions. Deliberately the same list the Resource Library accepts, minus nothing:
 * a scanned contract arrives as a PDF, a photographed signature page as a JPEG, and an
 * addendum as a DOCX.
 */
const ACCEPTED_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'csv', 'xls', 'xlsx',
  'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'heic',
];

export const DOCUMENT_ACCEPT_ATTRIBUTE = ACCEPTED_EXTENSIONS.map((e) => `.${e}`).join(',');

export const DOCUMENT_CATEGORY_LABELS: Record<PropertyDocumentCategory, string> = {
  CONTRACT: 'Purchase contract',
  ASSIGNMENT: 'Assignment agreement',
  ADDENDUM: 'Addendum',
  TITLE: 'Title',
  INSPECTION: 'Inspection',
  DISCLOSURE: 'Disclosure',
  PROOF_OF_FUNDS: 'Proof of funds',
  CLOSING_STATEMENT: 'Closing statement',
  CORRESPONDENCE: 'Correspondence',
  OTHER: 'Other',
};

/** Category order for the picker: the order a deal actually produces them. */
export const DOCUMENT_CATEGORIES: PropertyDocumentCategory[] = [
  'CONTRACT', 'ASSIGNMENT', 'ADDENDUM', 'TITLE', 'INSPECTION', 'DISCLOSURE',
  'PROOF_OF_FUNDS', 'CLOSING_STATEMENT', 'CORRESPONDENCE', 'OTHER',
];

/** Categories that are contract paperwork, and so attach to the transaction when one exists. */
const CONTRACT_CATEGORIES = new Set<PropertyDocumentCategory>([
  'CONTRACT', 'ASSIGNMENT', 'ADDENDUM', 'CLOSING_STATEMENT',
]);

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot === -1 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/** Why this file cannot be attached, or null when it can. */
export function rejectionReason(file: { name: string; size: number }): string | null {
  const ext = extensionOf(file.name);
  if (!ACCEPTED_EXTENSIONS.includes(ext)) {
    return `${file.name}: .${ext || 'unknown'} files are not accepted. `
      + `Accepted: ${ACCEPTED_EXTENSIONS.join(', ')}.`;
  }
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > MAX_DOCUMENT_BYTES) {
    return `${file.name}: ${formatBytes(file.size)} exceeds the `
      + `${formatBytes(MAX_DOCUMENT_BYTES)} limit for a single document.`;
  }
  return null;
}

/**
 * Guess the category from the file name, so the common case needs no picking.
 *
 * A guess, and only ever a starting value the operator can change — never a claim. Anything
 * unrecognised stays OTHER rather than being forced into the nearest match.
 */
export function guessCategory(fileName: string): PropertyDocumentCategory {
  const n = fileName.toLowerCase();
  if (/assign/.test(n)) return 'ASSIGNMENT';
  if (/addend|amend/.test(n)) return 'ADDENDUM';
  if (/\bpof\b|proof.?of.?funds/.test(n)) return 'PROOF_OF_FUNDS';
  if (/title|commitment|lien|deed/.test(n)) return 'TITLE';
  if (/inspect|report/.test(n)) return 'INSPECTION';
  if (/disclos/.test(n)) return 'DISCLOSURE';
  if (/settle|closing.?statement|\balta\b|\bhud\b/.test(n)) return 'CLOSING_STATEMENT';
  if (/contract|purchase|agreement|\bpsa\b/.test(n)) return 'CONTRACT';
  return 'OTHER';
}

export async function documentsForProperty(propertyId: string): Promise<PropertyDocument[]> {
  return (await repos.propertyDocuments.getAll())
    .filter((d) => d.propertyId === propertyId && !d.archived)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Attach a file to a property.
 *
 * Contract paperwork is linked to the open transaction automatically when there is one, so the
 * Contract & Closing panel can show the signed agreement beside the dates it created without
 * the operator filing it twice.
 */
export async function attachDocument(input: {
  propertyId: string;
  file: File;
  category?: PropertyDocumentCategory;
  title?: string;
  transaction?: Transaction | null;
  operatorId: string;
}): Promise<PropertyDocument> {
  const rejection = rejectionReason(input.file);
  if (rejection) throw new PropertyDocumentError(rejection);

  const property = await repos.properties.get(input.propertyId);
  if (!property) throw new PropertyDocumentError('Property not found.');

  const category = input.category ?? guessCategory(input.file.name);
  const transactionId = CONTRACT_CATEGORIES.has(category) && input.transaction
    ? input.transaction.id
    : '';

  const document: PropertyDocument = {
    id: uuid(),
    propertyId: input.propertyId,
    transactionId,
    title: (input.title ?? input.file.name).trim() || input.file.name,
    category,
    fileName: input.file.name,
    mimeType: input.file.type,
    byteSize: input.file.size,
    archived: false,
    ...blankProvenance(input.operatorId),
    // The operator chose this file off their own machine. That is a real, stated source — it
    // is not a verified copy of a recorded instrument, and does not claim to be.
    evidenceStatus: 'REPORTED',
    sourceName: 'Uploaded by operator',
    observedAt: nowIso(),
    // One `notes` field, inherited from Provenance and serving as the operator's note on the
    // document. A second annotation field would be two places to write the same sentence.
    notes: '',
    ...audit(input.operatorId),
  };

  // Body first: a catalogue row whose file failed to write would list a document that cannot
  // be opened. The reverse — an orphan body — is invisible and harmless.
  await repos.propertyDocumentFiles.put({ id: document.id, blob: input.file });
  await repos.propertyDocuments.put(document);
  await appendTimelineEvent({
    propertyId: input.propertyId,
    eventType: 'OTHER',
    summary: `Document attached: ${document.title} (${DOCUMENT_CATEGORY_LABELS[category]})`,
    operatorId: input.operatorId,
    linkedEntityType: 'document',
    linkedEntityId: document.id,
  });
  return document;
}

/** Rename, recategorise or annotate a document. The file itself never changes. */
export async function updateDocument(
  id: string,
  changes: Pick<Partial<PropertyDocument>, 'title' | 'category' | 'notes' | 'evidenceStatus'>,
  operatorId: string,
): Promise<PropertyDocument> {
  const existing = await repos.propertyDocuments.get(id);
  if (!existing) throw new PropertyDocumentError('This document no longer exists.');
  const title = (changes.title ?? existing.title).trim();
  if (!title) throw new PropertyDocumentError('A document needs a title.');
  const next = touch({ ...existing, ...changes, title }, operatorId);
  await repos.propertyDocuments.put(next);
  return next;
}

/**
 * Archive a document.
 *
 * The body is kept. A signed contract is evidence, and evidence is not something an app should
 * shred because someone tidied a list — archiving hides it, and `restoreDocument` brings it
 * back whole. Deleting outright is a separate, deliberate act.
 */
export async function archiveDocument(id: string, operatorId: string): Promise<void> {
  const existing = await repos.propertyDocuments.get(id);
  if (!existing) return;
  await repos.propertyDocuments.put(touch({ ...existing, archived: true }, operatorId));
}

export async function restoreDocument(id: string, operatorId: string): Promise<void> {
  const existing = await repos.propertyDocuments.get(id);
  if (!existing) return;
  await repos.propertyDocuments.put(touch({ ...existing, archived: false }, operatorId));
}

/** Permanently remove a document and its body. */
export async function deleteDocument(id: string, operatorId: string): Promise<void> {
  const existing = await repos.propertyDocuments.get(id);
  if (!existing) return;
  await repos.propertyDocumentFiles.delete(id);
  await repos.propertyDocuments.delete(id);
  await appendTimelineEvent({
    propertyId: existing.propertyId,
    eventType: 'CORRECTION',
    summary: `Document deleted: ${existing.title}`,
    operatorId,
    linkedEntityType: 'document',
    linkedEntityId: id,
  });
}

/** The stored body, for opening or downloading. Null when the file is missing. */
export async function documentBlob(id: string): Promise<Blob | null> {
  return (await repos.propertyDocumentFiles.get(id))?.blob ?? null;
}
