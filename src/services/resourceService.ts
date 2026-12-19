// Resource Library — the operator's reference shelf.
//
// Scripts, contracts, offer sheets, guides, checklists, title-company info, saved research,
// and the web tools reached for during a session. A resource is a LINK (an outbound URL) or a
// FILE (a document stored LOCALLY as a Blob in this browser). Files never leave the device and
// are never deployed. Metadata lives in the light `resources` store; a file body lives in
// `resourceFiles`, keyed by the same id, read only when the operator opens it.

import type { Resource, ResourceCategory, ResourceKind } from '../domain/types';
import { audit } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import { uuid, nowIso } from '../utils/util';
import { toSafeExternalUrl } from '../utils/url';

export class ResourceError extends Error {}

/** A single local document caps at 30 MB — comfortably above a large training deck. */
export const MAX_FILE_BYTES = 30 * 1024 * 1024;

/** Accepted document extensions. The stored MIME is whatever the browser reported. */
const ACCEPTED_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'csv', 'xls', 'xlsx',
  'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'gif',
];
export const ACCEPT_ATTRIBUTE = ACCEPTED_EXTENSIONS.map((e) => `.${e}`).join(',');

export const CATEGORY_META: Record<ResourceCategory, { label: string; icon: string }> = {
  SCRIPT: { label: 'Scripts', icon: 'script' },
  CONTRACT: { label: 'Contracts', icon: 'clipboard-check' },
  OFFER_SHEET: { label: 'Offer Sheets', icon: 'dollar' },
  GUIDE: { label: 'Guides', icon: 'info' },
  CHECKLIST: { label: 'Checklists', icon: 'check' },
  TEMPLATE: { label: 'Templates', icon: 'mail' },
  TITLE_COMPANY: { label: 'Title Companies', icon: 'briefcase' },
  TOOL_WEBSITE: { label: 'Tools & Websites', icon: 'link' },
  TRAINING: { label: 'Training', icon: 'play' },
  RESEARCH: { label: 'Saved Research', icon: 'search' },
  OTHER: { label: 'Other', icon: 'tag' },
};

export const CATEGORY_ORDER: ResourceCategory[] = [
  'SCRIPT', 'CONTRACT', 'OFFER_SHEET', 'CHECKLIST', 'TEMPLATE', 'GUIDE',
  'TITLE_COMPANY', 'TOOL_WEBSITE', 'RESEARCH', 'TRAINING', 'OTHER',
];

/**
 * Workflow folders — the library's navigation. A resource keeps its fine-grained `category`,
 * but the shelf is organised around the MOMENT the operator reaches for it (a call, an offer,
 * a closing) rather than around file types. Each folder gathers the categories that belong to
 * that moment; the left rail is these folders, plus the virtual All and Favorites shelves.
 */
export interface ResourceFolder {
  key: string;
  label: string;
  icon: string;
  categories: ResourceCategory[];
}

export const RESOURCE_FOLDERS: ResourceFolder[] = [
  { key: 'CALLING', label: 'Calling & Scripts', icon: 'phone', categories: ['SCRIPT'] },
  { key: 'OFFERS', label: 'Offers & Contracts', icon: 'dollar', categories: ['OFFER_SHEET', 'CONTRACT', 'TEMPLATE'] },
  { key: 'GUIDES', label: 'Guides & Training', icon: 'info', categories: ['GUIDE', 'CHECKLIST', 'TRAINING', 'RESEARCH', 'OTHER'] },
  { key: 'TOOLS', label: 'Tools & Websites', icon: 'link', categories: ['TOOL_WEBSITE'] },
  { key: 'CLOSING', label: 'Title & Closing', icon: 'briefcase', categories: ['TITLE_COMPANY'] },
];

const FOLDER_BY_CATEGORY: Record<ResourceCategory, string> = (() => {
  const map = {} as Record<ResourceCategory, string>;
  for (const folder of RESOURCE_FOLDERS) for (const c of folder.categories) map[c] = folder.key;
  return map;
})();

/** The workflow folder a category belongs to. Unmapped categories fall to Guides & Training. */
export function folderKeyOf(category: ResourceCategory): string {
  return FOLDER_BY_CATEGORY[category] ?? 'GUIDES';
}

/** Human-readable byte size for storage disclosures. */
export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Validate a picked file before any storage work happens. */
export function validateFile(file: { name: string; size: number }): string | null {
  const ext = extensionOf(file.name);
  if (!ACCEPTED_EXTENSIONS.includes(ext)) {
    return `${file.name}: .${ext || 'unknown'} is not a supported document type.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `${file.name}: ${formatBytes(file.size)} exceeds the ${formatBytes(MAX_FILE_BYTES)} limit for a single file.`;
  }
  if (file.size === 0) return `${file.name}: the file is empty.`;
  return null;
}

export async function listResources(): Promise<Resource[]> {
  const all = await repos.resources.getAll();
  return all
    .filter((r) => !r.archived)
    .sort((a, b) =>
      Number(b.favorite) - Number(a.favorite)
      || a.title.localeCompare(b.title));
}

function blankResource(operatorId: string, kind: ResourceKind, partial: Partial<Resource>): Resource {
  return {
    id: uuid(),
    title: '', category: 'OTHER', kind,
    url: '', fileName: '', mimeType: '', byteSize: 0, hasFile: false,
    description: '', tags: [], source: '', favorite: false, archived: false,
    ...audit(operatorId),
    ...partial,
  };
}

/** Save (create or edit) a resource's metadata. */
export async function saveResource(resource: Resource, operatorId: string): Promise<Resource> {
  const next = { ...resource, updatedAt: nowIso(), updatedBy: operatorId };
  await repos.resources.put(next);
  return next;
}

export async function createLinkResource(
  input: { title: string; url: string; category: ResourceCategory; description?: string; tags?: string[]; source?: string },
  operatorId: string,
): Promise<Resource> {
  const safe = toSafeExternalUrl(input.url);
  if (!safe) throw new ResourceError('Enter a valid http(s) web address for a link resource.');
  const resource = blankResource(operatorId, 'LINK', {
    title: input.title.trim() || safe,
    url: safe,
    category: input.category,
    description: input.description?.trim() ?? '',
    tags: input.tags ?? [],
    source: input.source?.trim() ?? '',
  });
  await repos.resources.put(resource);
  return resource;
}

/** Store a picked file as the body of a resource (new or existing placeholder). */
export async function attachFile(resourceId: string, file: File): Promise<Resource> {
  const problem = validateFile(file);
  if (problem) throw new ResourceError(problem);
  const resource = await repos.resources.getOrThrow(resourceId);
  // Read into a fresh Blob so the stored body does not retain a live File handle.
  const blob = new Blob([await file.arrayBuffer()], { type: file.type || 'application/octet-stream' });
  await repos.resourceFiles.put({ id: resourceId, blob });
  const next: Resource = {
    ...resource,
    kind: 'FILE',
    fileName: resource.fileName || file.name,
    mimeType: blob.type,
    byteSize: blob.size,
    hasFile: true,
    updatedAt: nowIso(),
  };
  await repos.resources.put(next);
  return next;
}

export async function createFileResource(
  file: File,
  input: { title?: string; category: ResourceCategory; description?: string; tags?: string[]; source?: string },
  operatorId: string,
): Promise<Resource> {
  const problem = validateFile(file);
  if (problem) throw new ResourceError(problem);
  const resource = blankResource(operatorId, 'FILE', {
    title: (input.title ?? '').trim() || titleFromFileName(file.name),
    fileName: file.name,
    category: input.category,
    description: input.description?.trim() ?? '',
    tags: input.tags ?? [],
    source: input.source?.trim() ?? '',
  });
  await repos.resources.put(resource);
  return attachFile(resource.id, file);
}

export async function getResourceFileBlob(id: string): Promise<Blob | undefined> {
  return (await repos.resourceFiles.get(id))?.blob;
}

/**
 * Open a resource: a LINK in a new tab, a FILE as a local object URL (the browser's own
 * viewer). Shared by the Library and the in-call favorites strip so the open behaviour is
 * defined once. Throws a ResourceError for a catalogued-but-unimported FILE.
 */
export async function openResource(resource: Resource): Promise<void> {
  if (resource.kind === 'LINK') {
    const safe = toSafeExternalUrl(resource.url);
    if (safe) window.open(safe, '_blank', 'noopener');
    return;
  }
  const blob = await getResourceFileBlob(resource.id);
  if (!blob) throw new ResourceError('This file is catalogued but not imported yet — open it in the Library to attach the file.');
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  // Give the new tab time to take the URL before it is revoked.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function listFavorites(): Promise<Resource[]> {
  return (await repos.resources.getAll())
    .filter((r) => r.favorite && !r.archived)
    .sort((a, b) => a.title.localeCompare(b.title));
}

export async function toggleFavorite(id: string, operatorId: string): Promise<void> {
  const resource = await repos.resources.getOrThrow(id);
  await saveResource({ ...resource, favorite: !resource.favorite }, operatorId);
}

export async function deleteResource(id: string): Promise<void> {
  await repos.resources.delete(id);
  if (await repos.resourceFiles.get(id)) await repos.resourceFiles.delete(id);
}

export async function resourceStorageTotals(): Promise<{ files: number; bytes: number }> {
  const all = await repos.resources.getAll();
  const withFiles = all.filter((r) => r.hasFile);
  return { files: withFiles.length, bytes: withFiles.reduce((sum, r) => sum + (r.byteSize || 0), 0) };
}

/** "Cold Calling Script for Wholesalers" from "Cold-Calling-Script-for-Wholesalers.pdf". */
function titleFromFileName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '');
  return base
    .replace(/[_-]+/g, ' ')
    .replace(/\b\d{6,}\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase()) || name;
}

/** Best-effort category from a file name, used when importing an unrecognised document. */
export function guessCategory(name: string): ResourceCategory {
  const n = name.toLowerCase();
  if (/(ndnca|nda|contract|assignment|agreement)/.test(n)) return 'CONTRACT';
  if (/(offer.?sheet|double.?dip)/.test(n)) return 'OFFER_SHEET';
  if (/(script|cold.?call|text)/.test(n)) return 'SCRIPT';
  if (/checklist/.test(n)) return 'CHECKLIST';
  if (/template/.test(n)) return 'TEMPLATE';
  if (/(guide|instructions|walkthrough|67.?ways)/.test(n)) return 'GUIDE';
  if (/(million|flipping|course|training|masterclass)/.test(n)) return 'TRAINING';
  return 'OTHER';
}

/**
 * The catalogue seeded on first use. Jerry's Resources are entered as FILE placeholders
 * (`hasFile: false`) organised by category — the operator imports the local copies once with
 * the "Import files" action, which matches by file name and fills each placeholder in. The
 * one seeded LINK is the tool named in the workflow brief.
 */
const SEED_FILES: { fileName: string; title: string; category: ResourceCategory; description: string }[] = [
  { fileName: 'Cold-Calling-Script-for-Wholesalers.pdf', title: 'Cold Calling Script for Wholesalers', category: 'SCRIPT', description: 'Phone-open framework for reaching sellers.' },
  { fileName: 'Motivated_Seller_Scripts_Slide_Deck_012220.pdf', title: 'Motivated Seller Scripts (Slide Deck)', category: 'SCRIPT', description: 'Slide deck of motivated-seller call scripts.' },
  { fileName: 'Off-Market_Cash_Offer_Text-ONLY_Scripts.pdf', title: 'Off-Market Cash Offer — Text-Only Scripts', category: 'SCRIPT', description: 'SMS scripts for off-market cash-offer outreach.' },
  { fileName: 'On-Market_Cash_Offer_Text-ONLY_Scripts.pdf', title: 'On-Market Cash Offer — Text-Only Scripts', category: 'SCRIPT', description: 'SMS scripts for on-market (agent) cash offers.' },
  { fileName: 'Zillow_FSBO_Cash_Offer_Text-ONLY_Scripts.pdf', title: 'Zillow FSBO Cash Offer — Text-Only Scripts', category: 'SCRIPT', description: 'SMS scripts for Zillow FSBO leads.' },
  { fileName: 'NDNCA.pdf', title: 'Non-Disclosure / Non-Circumvention Agreement', category: 'CONTRACT', description: 'NDNCA to protect a deal before sharing details.' },
  { fileName: 'double-dip-offer-sheets.pdf', title: 'Double-Dip Offer Sheets', category: 'OFFER_SHEET', description: 'Offer-sheet formats for double-close deals.' },
  { fileName: '67-ways-guide.pdf', title: '67 Ways Guide', category: 'GUIDE', description: 'Reference guide of lead / deal tactics.' },
  { fileName: 'SellerInstructions.pdf', title: 'Seller Instructions', category: 'GUIDE', description: 'What to send a seller once under contract.' },
  { fileName: 'VirtualWalkthroughGuide.pdf', title: 'Virtual Walkthrough Guide', category: 'GUIDE', description: 'How to run a remote property walkthrough.' },
  { fileName: 'Make_a_Million_Dollars_A_Year_Flipping_Houses.pdf', title: 'Make a Million Dollars a Year Flipping Houses', category: 'TRAINING', description: 'Long-form training material.' },
];

const SEED_LINKS: { title: string; url: string; category: ResourceCategory; description: string }[] = [
  { title: 'DoubleClose.com', url: 'https://doubleclose.com', category: 'TOOL_WEBSITE', description: 'Transactional / same-day funding for double closings.' },
];

/**
 * Seed the library once. Idempotent: it checks for existing resources and does nothing when
 * any are present, so it is safe to run on every load like the script/template seeder.
 */
export async function seedResourceLibrary(operatorId: string): Promise<void> {
  const existing = await repos.resources.getAll();
  if (existing.length > 0) return;
  for (const f of SEED_FILES) {
    await repos.resources.put(blankResource(operatorId, 'FILE', {
      title: f.title, category: f.category, description: f.description,
      fileName: f.fileName, source: "Jerry's Resources", hasFile: false,
    }));
  }
  for (const l of SEED_LINKS) {
    await repos.resources.put(blankResource(operatorId, 'LINK', {
      title: l.title, url: l.url, category: l.category, description: l.description, source: "Jerry's Resources",
    }));
  }
}

export interface ImportResult { attached: number; created: number; errors: string[] }

/**
 * Import picked files into the library. A file whose name matches a catalogued placeholder
 * fills that placeholder in; anything else becomes a new FILE resource with a guessed
 * category. Each file is saved as it finishes, so a failure partway through keeps the rest.
 */
export async function importFiles(files: File[], operatorId: string): Promise<ImportResult> {
  const catalog = await repos.resources.getAll();
  const placeholderByName = new Map(
    catalog.filter((r) => r.kind === 'FILE' && !r.hasFile && r.fileName)
      .map((r) => [r.fileName.toLowerCase(), r]),
  );
  const result: ImportResult = { attached: 0, created: 0, errors: [] };
  for (const file of files) {
    try {
      const placeholder = placeholderByName.get(file.name.toLowerCase());
      if (placeholder) {
        await attachFile(placeholder.id, file);
        placeholderByName.delete(file.name.toLowerCase());
        result.attached += 1;
      } else {
        await createFileResource(file, { category: guessCategory(file.name), source: 'Imported' }, operatorId);
        result.created += 1;
      }
    } catch (error) {
      result.errors.push(error instanceof ResourceError ? error.message : `${file.name}: ${String(error)}`);
    }
  }
  return result;
}
