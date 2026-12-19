// Script library: draft/publish/archive with strict version immutability (spec §6.6, §8).

import type { ScriptAudience, ScriptDefinition, ScriptSection, ScriptVersion } from '../domain/types';
import {
  planSellerAdoption, structureFingerprint, type AdoptionInput, type AdoptionReport,
} from '../domain/sellerScriptAdoption';
import { audit, touch } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import { nowIso, uuid } from '../utils/util';

export async function createScriptDefinition(input: {
  audience: ScriptAudience; name: string; purpose: string; operatorId: string;
  sections?: ScriptSection[];
}): Promise<{ definition: ScriptDefinition; draft: ScriptVersion }> {
  const definition: ScriptDefinition = {
    id: uuid(), audience: input.audience, name: input.name, purpose: input.purpose,
    currentPublishedVersionId: '', ...audit(input.operatorId),
  };
  await repos.scriptDefinitions.put(definition);
  const draft = await createDraftVersion(definition.id, input.operatorId, input.sections ?? []);
  return { definition, draft };
}

export async function createDraftVersion(
  scriptDefinitionId: string,
  operatorId: string,
  sections?: ScriptSection[],
  fromVersionId?: string,
): Promise<ScriptVersion> {
  const versions = (await repos.scriptVersions.getAll()).filter((v) => v.scriptDefinitionId === scriptDefinitionId);
  const nextNumber = versions.reduce((m, v) => Math.max(m, v.version), 0) + 1;
  let baseSections: ScriptSection[] = sections ?? [];
  if (fromVersionId) {
    const from = await repos.scriptVersions.getOrThrow(fromVersionId);
    baseSections = structuredClone(from.sections);
  }
  const draft: ScriptVersion = {
    id: uuid(), scriptDefinitionId, version: nextNumber, status: 'DRAFT',
    sections: baseSections,
    approvalNote: 'DRAFT — pending owner and local professional review',
    publishedAt: '', ...audit(operatorId),
  };
  await repos.scriptVersions.put(draft);
  return draft;
}

export async function saveDraftSections(versionId: string, sections: ScriptSection[], operatorId: string): Promise<ScriptVersion> {
  const v = await repos.scriptVersions.getOrThrow(versionId);
  if (v.status !== 'DRAFT') throw new Error('Only draft versions can be edited; published versions are immutable.');
  const next = touch({ ...v, sections }, operatorId);
  await repos.scriptVersions.put(next);
  return next;
}

export async function publishVersion(versionId: string, operatorId: string, approvalNote: string): Promise<ScriptVersion> {
  const v = await repos.scriptVersions.getOrThrow(versionId);
  if (v.status !== 'DRAFT') throw new Error('Only a draft version can be published.');
  const def = await repos.scriptDefinitions.getOrThrow(v.scriptDefinitionId);
  // Archive the previously published version (content untouched).
  if (def.currentPublishedVersionId) {
    const prev = await repos.scriptVersions.get(def.currentPublishedVersionId);
    if (prev && prev.status === 'PUBLISHED') {
      await repos.scriptVersions.put({ ...prev, status: 'ARCHIVED' });
    }
  }
  const published: ScriptVersion = touch({ ...v, status: 'PUBLISHED', publishedAt: nowIso(), approvalNote }, operatorId);
  await repos.scriptVersions.put(published);
  await repos.scriptDefinitions.put(touch({ ...def, currentPublishedVersionId: published.id }, operatorId));
  return published;
}

export async function publishedVersionForAudience(audience: ScriptAudience): Promise<{ definition: ScriptDefinition; version: ScriptVersion } | null> {
  const defs = (await repos.scriptDefinitions.getAll()).filter((d) => d.audience === audience);
  for (const definition of defs) {
    if (definition.currentPublishedVersionId) {
      const version = await repos.scriptVersions.get(definition.currentPublishedVersionId);
      if (version && version.status === 'PUBLISHED') return { definition, version };
    }
  }
  return null;
}

/** The wording this app ships for an audience, or null if it ships none. */
export async function loadShippedFramework(audience: ScriptAudience): Promise<ScriptSection[] | null> {
  const { AGENT_CALL_FRAMEWORK_SECTIONS, OBJECTION_FRAMEWORK_SECTIONS } =
    await import('../seed/agentCallFramework');
  const { SELLER_SCRIPT_SECTIONS, LANDLORD_SCRIPT_SECTIONS } = await import('../seed/seedScripts');
  if (audience === 'LISTING_AGENT') return structuredClone(AGENT_CALL_FRAMEWORK_SECTIONS);
  if (audience === 'OBJECTIONS') return structuredClone(OBJECTION_FRAMEWORK_SECTIONS);
  if (audience === 'SELLER') return structuredClone(SELLER_SCRIPT_SECTIONS);
  if (audience === 'LANDLORD') return structuredClone(LANDLORD_SCRIPT_SECTIONS);
  return null;
}

/**
 * Replace the words in a script without touching anything else.
 *
 * Types, options, branching, field bindings and ids all survive untouched, because rewording
 * a line is the common edit and none of that is what the operator is changing. An id the
 * overrides do not mention keeps its current text, and a blank override is ignored rather
 * than applied — an empty box is a slip, not an instruction to delete the line. A section's
 * conversation path survives the same way; a PROPOSED line that is reworded loses the mark,
 * because the words are now the owner's (D-152).
 */
export function applyWording(
  sections: ScriptSection[],
  prompts: Record<string, string>,
  titles: Record<string, string> = {},
): ScriptSection[] {
  return sections.map((section) => ({
    ...section,
    title: titles[section.id]?.trim() || section.title,
    items: section.items.map((item) => {
      const prompt = prompts[item.id]?.trim() || item.prompt;
      if (prompt === item.prompt || !item.wordingStatus) return { ...item, prompt };
      // Reworded: the words are now the owner's, so they are no longer the app's proposal.
      const { wordingStatus: _proposed, ...rest } = item;
      return { ...rest, prompt };
    }),
  }));
}

/**
 * Publish reworded sections as a new version, in one step.
 *
 * The draft-then-publish dance is real and stays — a published version is immutable, and a
 * call in progress keeps the exact version it started with — but it is bookkeeping, not a
 * decision the operator needs to make to fix a typo. Nine clicks through the full builder is
 * why wording changes were reaching a developer instead of being made.
 */
export async function publishWordingEdit(input: {
  definitionId: string;
  sections: ScriptSection[];
  operatorId: string;
  note?: string;
}): Promise<ScriptVersion> {
  const draft = await createDraftVersion(
    input.definitionId, input.operatorId, structuredClone(input.sections),
  );
  return publishVersion(
    draft.id, input.operatorId,
    input.note ?? 'Wording edited by the owner. Pending local professional review.',
  );
}

/**
 * The parts of a framework that decide whether it is the one we ship.
 *
 * Titles and prompts included, order significant — a reordered script is a different script
 * to read from. This IS the version: change the seed and it republishes, with nothing to
 * remember to bump.
 *
 * It replaced a scheme that recognised an install by the presence of a marker item id, which
 * failed twice in one afternoon and failed silently both times: leave the marker pointing at
 * an id the previous version also carried and the revision reaches only people who have
 * never opened the app — the seed changes, every existing workspace keeps the old script,
 * and nothing reports it. A revision that only reorders or deletes items introduces no new
 * id at all, so that scheme could not express one.
 */
function frameworkFingerprint(sections: ScriptSection[]): string {
  return JSON.stringify(sections.map((s) => [
    s.id, s.title,
    s.items.map((i) => [i.id, i.type, i.prompt, i.options ?? null, i.required ?? false]),
  ]));
}

/**
 * Make the owner's supplied frameworks the published scripts.
 *
 * A published version is immutable, so a revision is never an edit: this creates a new
 * version and publishes it, which archives the previous one. Safe to call on every app
 * start, and it does nothing in the common case.
 *
 * The match is against EVERY version this workspace holds, not just the live one, which is
 * what protects a script the operator has since edited themselves: the version we shipped is
 * still there, archived under their own, so we recognise it and publish nothing.
 */
export async function ensureOwnerFrameworksPublished(operatorId: string): Promise<void> {
  const { AGENT_CALL_FRAMEWORK_SECTIONS, OBJECTION_FRAMEWORK_SECTIONS, AGENT_FRAMEWORK_DRAFT_NOTE } =
    await import('../seed/agentCallFramework');
  const { SELLER_SCRIPT_SECTIONS, LANDLORD_SCRIPT_SECTIONS } = await import('../seed/seedScripts');

  const targets: {
    audience: ScriptAudience; sections: ScriptSection[]; name: string; purpose: string;
  }[] = [
    { audience: 'LISTING_AGENT', sections: AGENT_CALL_FRAMEWORK_SECTIONS, name: 'Listing Agent Call Script', purpose: 'Qualify listed houses through the listing agent' },
    { audience: 'OBJECTIONS', sections: OBJECTION_FRAMEWORK_SECTIONS, name: 'Objection / Response Library', purpose: 'Approved objection responses' },
    { audience: 'SELLER', sections: SELLER_SCRIPT_SECTIONS, name: 'Direct Seller Call Script', purpose: 'Qualify off-market sellers (MCTP)' },
    { audience: 'LANDLORD', sections: LANDLORD_SCRIPT_SECTIONS, name: 'Landlord Call Script', purpose: 'Qualify rental listings — would they sell rather than re-tenant' },
  ];

  for (const target of targets) {
    const definitions = (await repos.scriptDefinitions.getAll()).filter((d) => d.audience === target.audience);
    let definition = definitions[0];
    // A workspace that predates an audience has no definition for it, and the seed only runs
    // on an empty one — so skipping here is how a new script reaches new workspaces and never
    // reaches anybody already using the app (D-087). Create it, then publish as normal.
    if (!definition) {
      const created = await createScriptDefinition({
        audience: target.audience, name: target.name, purpose: target.purpose,
        operatorId, sections: structuredClone(target.sections),
      });
      await publishVersion(created.draft.id, operatorId, AGENT_FRAMEWORK_DRAFT_NOTE);
      definition = created.definition;
      continue;
    }

    const wanted = frameworkFingerprint(target.sections);
    const versions = (await repos.scriptVersions.getAll())
      .filter((v) => v.scriptDefinitionId === definition.id);
    if (target.audience === 'SELLER') {
      // The seller script is never replaced by the seed again (D-152): it is ADOPTED from what
      // the workspace holds, so the owner's own wording survives the revision.
      const shippedShape = structureFingerprint(target.sections);
      if (versions.some((v) => structureFingerprint(v.sections) === shippedShape)) continue;
      await adoptSellerScript(definition, operatorId, { onlyWhenClean: true });
      continue;
    }
    if (versions.some((v) => frameworkFingerprint(v.sections) === wanted)) continue;

    const draft = await createDraftVersion(definition.id, operatorId, structuredClone(target.sections));
    await publishVersion(draft.id, operatorId, AGENT_FRAMEWORK_DRAFT_NOTE);
  }
}

export const SELLER_ADOPTION_NOTE =
  'Seller script updated to the shipped structure: shared opening with Cash Offer / Seller Finance paths (D-152), '
  + 'a Seller Finance rental-income section (D-153), and price, what is owed, occupancy and the seller\'s cash-or-monthly '
  + 'preference asked up front (D-154). Existing wording kept as it was; new lines are PROPOSED wording, pending owner '
  + 'and local professional review.';

async function sellerAdoptionInput(): Promise<AdoptionInput & {
  previousD152: readonly ScriptSection[]; previousD153: readonly ScriptSection[];
}> {
  const { SELLER_SCRIPT_SECTIONS } = await import('../seed/seedScripts');
  const { SELLER_SCRIPT_SECTIONS_D147 } = await import('../seed/sellerScriptD147');
  const { SELLER_SCRIPT_SECTIONS_D152 } = await import('../seed/sellerScriptD152');
  const { SELLER_SCRIPT_SECTIONS_D153 } = await import('../seed/sellerScriptD153');
  const { RETIRED_SCRIPT_ITEM_IDS } = await import('../seed/agentCallFramework');
  return {
    shipped: SELLER_SCRIPT_SECTIONS, previous: SELLER_SCRIPT_SECTIONS_D147,
    previousD152: SELLER_SCRIPT_SECTIONS_D152, previousD153: SELLER_SCRIPT_SECTIONS_D153,
    retired: RETIRED_SCRIPT_ITEM_IDS,
  };
}

/**
 * What adopting the D-152 seller structure would do to this workspace's live seller script,
 * without writing anything. Null when there is no seller script at all.
 */
export async function previewSellerAdoption(): Promise<{
  definition: ScriptDefinition; version: ScriptVersion; report: AdoptionReport;
} | null> {
  const live = await publishedVersionForAudience('SELLER');
  if (!live) return null;
  return { ...live, report: planSellerAdoption(live.version.sections, await sellerAdoptionInput()) };
}

/**
 * Publish the adopted seller script as a new version (the previous one is archived, never
 * edited). `onlyWhenClean` is the startup rule: anything the adoption could not place with
 * certainty waits for the owner's preview instead. `expectedVersionId` is the version the
 * owner previewed — if another tab published since, nothing is written.
 */
export async function adoptSellerScript(
  definition: ScriptDefinition,
  operatorId: string,
  options: { onlyWhenClean?: boolean; expectedVersionId?: string } = {},
): Promise<{ published: ScriptVersion | null; report: AdoptionReport | null }> {
  const input = await sellerAdoptionInput();
  const fresh = await repos.scriptDefinitions.getOrThrow(definition.id);
  const current = fresh.currentPublishedVersionId
    ? await repos.scriptVersions.get(fresh.currentPublishedVersionId) : undefined;
  if (options.expectedVersionId && current?.id !== options.expectedVersionId) {
    throw new Error('The seller script changed since this preview was opened. Open the preview again.');
  }
  // Nothing published to protect: the seed is the script.
  if (!current || current.status !== 'PUBLISHED') {
    const draft = await createDraftVersion(fresh.id, operatorId, structuredClone(input.shipped as ScriptSection[]));
    return { published: await publishVersion(draft.id, operatorId, SELLER_ADOPTION_NOTE), report: null };
  }
  const report = planSellerAdoption(current.sections, input);
  if (report.status === 'ALREADY_ADOPTED') return { published: null, report };
  if (report.status === 'CONFLICT' && options.onlyWhenClean) return { published: null, report };
  const draft = await createDraftVersion(fresh.id, operatorId, report.sections);
  return { published: await publishVersion(draft.id, operatorId, SELLER_ADOPTION_NOTE), report };
}
