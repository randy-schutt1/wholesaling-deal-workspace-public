/**
 * Bundled buyer packs — buyer records shipped with the app and merged on startup.
 *
 * Why this exists: the workspace lives in the operator's own browser profile, which no
 * script on disk can write to, and the only other route in — Restore — replaces the whole
 * workspace. A buyer list prepared outside the app therefore travels the same way the call
 * scripts and email templates do: bundled under `public/`, merged by the running app.
 *
 * Rules, each of which protects something the operator typed:
 *   1. A pack is applied ONCE. The applied ids live on the config record, so a bundled buyer
 *      the operator later deletes or archives stays that way on every future load.
 *   2. Within a pack, a record whose id already exists is never overwritten — an edit made
 *      in the app always wins over the shipped copy.
 *   3. Everything goes through the repositories, so the change notifies open screens and
 *      lands in the cloud-sync outbox like any hand-entered buyer.
 *   4. A missing manifest, an unreachable file or a malformed pack applies nothing and
 *      throws nothing — seeding must never stop the workspace loading.
 *
 * Packs are produced by `scripts/import-facebook-buyers.ts` (and successors): the same
 * services that build a buyer by hand build the records, and this module only copies them.
 */
import type {
  Buyer, BuyerActivity, BuyerContact, BuyerIntel, BuyerOrganization, BuyerStrategy,
  BuyerTransaction, BuyerType,
} from '../domain/types';
import { repos } from '../storage/repositories/repos';
import { getConfig, updateConfig } from '../services/configService';

export const BUYER_PACKS_MANIFEST_URL = '/buyer-packs/manifest.json';

export interface BuyerPackManifestEntry { id: string; label: string; file: string }

export interface BuyerPack {
  id: string;
  label: string;
  data: {
    buyerOrganizations?: BuyerOrganization[];
    buyers?: Buyer[];
    buyerContacts?: BuyerContact[];
    buyerActivities?: BuyerActivity[];
    /** Deed-backed purchases from the research pipeline (schema v12+). */
    buyerTransactions?: BuyerTransaction[];
    /**
     * Enrichment of buyers that ALREADY exist (matched by id by the pipeline's entity
     * resolution). Unlike inserts, a patch does touch an existing record — but only the
     * researched fields listed in `BuyerPatch`, never notes, status, buy-box bounds or
     * anything else the operator may have typed.
     */
    buyerPatches?: BuyerPatch[];
  };
}

/** The only fields an enrichment pack may change on an existing buyer. */
export interface BuyerPatch {
  buyerId: string;
  intel?: BuyerIntel;
  /** Unioned with what is there; never removes. */
  addTags?: string[];
  addBuyerTypes?: BuyerType[];
  addStrategies?: BuyerStrategy[];
  /** Filled only when the existing value is ''. */
  website?: string;
  logoUrl?: string;
  /**
   * Contacts to add to an existing buyer (researched phone/email). Inserted only when no
   * contact of that id exists; becomes the primary contact only if the buyer has none.
   */
  addContacts?: BuyerContact[];
}

export interface BuyerPackApplyResult {
  packId: string;
  /** Records written, by store. Zero across the board when every id was already present. */
  inserted: {
    buyerOrganizations: number; buyers: number; buyerContacts: number; buyerActivities: number;
    buyerTransactions: number;
  };
  /** Existing buyers enriched by `buyerPatches`. */
  patched: number;
}

/**
 * Insert every record whose id is not already stored. Never overwrites.
 *
 * Existing ids are read once per store rather than once per record: a research pack can carry
 * thousands of transactions, and one `getAll` beats thousands of point reads on first load.
 */
async function insertMissing<T extends { id: string }>(
  repo: { getAll(): Promise<T[]>; put(v: T): Promise<T> },
  records: T[] | undefined,
): Promise<number> {
  if (!records || records.length === 0) return 0;
  const existing = new Set((await repo.getAll()).map((r) => r.id));
  let n = 0;
  for (const record of records) {
    if (!record || typeof record.id !== 'string' || !record.id) continue;
    if (existing.has(record.id)) continue;
    await repo.put(record);
    existing.add(record.id);
    n++;
  }
  return n;
}

/**
 * Merge one pack. Exported on its own so a test (or a future "re-apply" button) can drive it
 * with an in-memory pack; the manifest fetch lives in `seedBundledBuyers`.
 *
 * Order matters for referential integrity on the way in: organizations before the buyers
 * that point at them, buyers before the contacts and activities that point back.
 */
export async function applyBuyerPack(pack: BuyerPack): Promise<BuyerPackApplyResult> {
  const inserted = {
    buyerOrganizations: await insertMissing(repos.buyerOrganizations, pack.data.buyerOrganizations),
    buyers: await insertMissing(repos.buyers, pack.data.buyers),
    buyerContacts: await insertMissing(repos.buyerContacts, pack.data.buyerContacts),
    buyerActivities: await insertMissing(repos.buyerActivities, pack.data.buyerActivities),
    buyerTransactions: await insertMissing(repos.buyerTransactions, pack.data.buyerTransactions),
  };
  const patched = await applyPatches(pack.data.buyerPatches);
  const cfg = await getConfig();
  const applied = cfg.appliedBuyerPacks ?? [];
  if (!applied.includes(pack.id)) {
    await updateConfig({ appliedBuyerPacks: [...applied, pack.id] });
  }
  return { packId: pack.id, inserted, patched };
}

const union = <T,>(a: T[] | undefined, b: T[] | undefined): T[] =>
  [...new Set([...(a ?? []), ...(b ?? [])])];

/**
 * Enrich buyers that already exist. Only the researched fields move; a buyer that is
 * missing (deleted by the operator) is skipped, not recreated.
 */
async function applyPatches(patches: BuyerPatch[] | undefined): Promise<number> {
  let n = 0;
  for (const patch of patches ?? []) {
    if (!patch || typeof patch.buyerId !== 'string') continue;
    const existing = await repos.buyers.get(patch.buyerId);
    if (!existing) continue;
    let primaryContactId = existing.primaryContactId;
    for (const contact of patch.addContacts ?? []) {
      if (!contact || typeof contact.id !== 'string' || contact.buyerId !== existing.id) continue;
      if (await repos.buyerContacts.get(contact.id)) continue;
      await repos.buyerContacts.put(contact);
      if (!primaryContactId) primaryContactId = contact.id;
    }
    const next: Buyer = {
      ...existing,
      primaryContactId,
      intel: patch.intel ?? existing.intel,
      tags: union(existing.tags, patch.addTags),
      buyerTypes: union(existing.buyerTypes, patch.addBuyerTypes),
      strategies: union(existing.strategies, patch.addStrategies),
      website: existing.website || patch.website || '',
      logoUrl: existing.logoUrl || patch.logoUrl || '',
      updatedAt: new Date().toISOString(),
    };
    await repos.buyers.put(next);
    n++;
  }
  return n;
}

function isPack(value: unknown): value is BuyerPack {
  const v = value as BuyerPack;
  return typeof v === 'object' && v !== null && typeof v.id === 'string' && v.id !== ''
    && typeof v.data === 'object' && v.data !== null;
}

/**
 * Apply every bundled pack this workspace has not applied yet. Runs on every load; a
 * workspace with nothing new to apply does one small fetch and no writes.
 */
export async function seedBundledBuyers(
  fetchJson: (url: string) => Promise<unknown> = defaultFetchJson,
): Promise<BuyerPackApplyResult[]> {
  const results: BuyerPackApplyResult[] = [];
  let manifest: { packs?: BuyerPackManifestEntry[] };
  try {
    manifest = (await fetchJson(BUYER_PACKS_MANIFEST_URL)) as { packs?: BuyerPackManifestEntry[] };
  } catch {
    return results;
  }
  const entries = Array.isArray(manifest?.packs) ? manifest.packs : [];
  if (entries.length === 0) return results;

  const applied = new Set((await getConfig()).appliedBuyerPacks ?? []);
  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string' || applied.has(entry.id)) continue;
    try {
      const pack = await fetchJson(`/buyer-packs/${entry.file}`);
      if (!isPack(pack) || pack.id !== entry.id) continue;
      results.push(await applyBuyerPack(pack));
    } catch {
      // A pack that cannot be read is skipped and retried on the next load; it is not
      // recorded as applied.
    }
  }
  return results;
}

async function defaultFetchJson(url: string): Promise<unknown> {
  if (typeof fetch !== 'function') throw new Error('fetch unavailable');
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}
