// Bringing a workspace's seller script onto the D-152 shape without losing the owner's work.
//
// Before D-152 a revised seed was published over whatever script a workspace held as soon as no
// stored version matched it — so an owner who had reworded a line got the shipped wording back
// the next time the seed changed. This takes the CURRENT published script as the base instead
// and rearranges it: every item keeps the words, options, branch and binding it has now; only
// the new path lines come from the seed; nothing the owner wrote is deleted.
//
// Pure. `services/scriptService` decides when to call it and publishes what it returns.

import type { ScriptItem, ScriptSection } from './types';
import { hasConversationPaths } from './conversationPaths';

export type AdoptionStatus = 'ALREADY_ADOPTED' | 'ADOPTABLE' | 'CONFLICT';

export interface AdoptionReport {
  status: AdoptionStatus;
  /** The arrangement that would be published. Equal to the input when already adopted. */
  sections: ScriptSection[];
  /** New lines from the seed. */
  added: string[];
  /** Existing items that change section: id, from, to. */
  moved: { itemId: string; from: string; to: string }[];
  /** Items whose current wording differs from what the app shipped — kept as they are. */
  ownerWording: string[];
  /** Section titles the owner wrote — kept as they are. */
  ownerTitles: string[];
  /** Shipped items the owner had deleted — left deleted. */
  ownerDeleted: string[];
  /** Items and sections the app never shipped — kept, and where they went. */
  customKept: { id: string; where: string }[];
  /** Retired items (already hidden everywhere) that are not carried forward. */
  retiredDropped: string[];
  /** Sentences describing what could not be placed with certainty. Empty when adoptable. */
  conflicts: string[];
  /** Which revisions this would apply, in order (set by `planSellerAdoption`). */
  steps?: SellerRevision[];
  /** App lines changed in place: a binding added, or an app-written prompt brought up to date. */
  updated?: string[];
}

/** D-152 conversation paths; D-153 rental-income section; D-154 qualification up front. */
export type SellerRevision = 'CONVERSATION_PATHS' | 'RENTAL_INCOME' | 'QUALIFICATION';

export interface AdoptionInput {
  /** The D-152 seed. */
  shipped: readonly ScriptSection[];
  /** The seed every workspace was given before D-152 (D-147). */
  previous: readonly ScriptSection[];
  /** Item ids no screen shows any more. */
  retired: ReadonlySet<string>;
}

function clone<T>(v: T): T { return structuredClone(v); }

export function adoptConversationPaths(live: readonly ScriptSection[], input: AdoptionInput): AdoptionReport {
  const report: AdoptionReport = {
    status: 'ADOPTABLE', sections: [], added: [], moved: [], ownerWording: [], ownerTitles: [],
    ownerDeleted: [], customKept: [], retiredDropped: [], conflicts: [],
  };
  if (hasConversationPaths(live)) {
    return { ...report, status: 'ALREADY_ADOPTED', sections: clone([...live]) };
  }

  // Where things were and what they said when the app last shipped them.
  const previousSectionOf = new Map<string, string>();
  const previousPrompt = new Map<string, string>();
  const previousTitle = new Map<string, string>();
  const previousBinding = new Map<string, string | undefined>();
  for (const s of input.previous) {
    previousTitle.set(s.id, s.title);
    for (const i of s.items) {
      previousSectionOf.set(i.id, s.id); previousPrompt.set(i.id, i.prompt); previousBinding.set(i.id, i.fieldBinding);
    }
  }
  const shippedSectionOf = new Map<string, string>();
  const shippedPrompt = new Map<string, string>();
  const shippedSectionIds = new Set(input.shipped.map((s) => s.id));
  for (const s of input.shipped) for (const i of s.items) { shippedSectionOf.set(i.id, s.id); shippedPrompt.set(i.id, i.prompt); }

  // What the workspace holds now.
  const liveItem = new Map<string, { item: ScriptItem; sectionId: string }>();
  for (const s of live) {
    for (const i of s.items) {
      if (liveItem.has(i.id)) report.conflicts.push(`The item id "${i.id}" appears twice in the current script.`);
      else liveItem.set(i.id, { item: i, sectionId: s.id });
    }
  }
  const liveSection = new Map(live.map((s) => [s.id, s]));
  // A script already carrying the D-147 opening is one whose missing lines were removed on
  // purpose. An older script never had them, so they are added rather than presumed deleted.
  const d147Shaped = liveItem.has('s_still_selling');

  const out: ScriptSection[] = input.shipped.map((ss) => {
    const current = liveSection.get(ss.id);
    const shippedBefore = previousTitle.get(ss.id);
    const ownerTitled = !!current && shippedBefore !== undefined && current.title !== shippedBefore;
    if (ownerTitled) report.ownerTitles.push(ss.id);
    const items: ScriptItem[] = [];
    for (const si of ss.items) {
      const found = liveItem.get(si.id);
      if (found) {
        // A binding the app has since added (D-154's asking price) comes along when the line had
        // none when the app last shipped it, and has none now — so it was never the owner's choice.
        const kept = clone(found.item);
        if (!kept.fieldBinding && si.fieldBinding && !previousBinding.get(si.id)) kept.fieldBinding = si.fieldBinding;
        items.push(kept);
        if (found.item.prompt !== (previousPrompt.get(si.id) ?? shippedPrompt.get(si.id))) report.ownerWording.push(si.id);
        if (found.sectionId !== ss.id) {
          report.moved.push({ itemId: si.id, from: found.sectionId, to: ss.id });
          // The app moves an item from where IT put it. An item the owner had already moved
          // somewhere else is a structural choice of theirs this cannot second-guess silently.
          const homeBefore = previousSectionOf.get(si.id);
          if (homeBefore !== undefined && homeBefore !== found.sectionId) {
            report.conflicts.push(`"${found.item.prompt}" had been moved by hand to "${current?.title ?? found.sectionId}"; this would move it to "${ss.title}".`);
          }
        }
      } else if (previousSectionOf.has(si.id) && d147Shaped) {
        report.ownerDeleted.push(si.id);
      } else {
        items.push(clone(si));
        report.added.push(si.id);
      }
    }
    return { ...clone(ss), title: ownerTitled ? current!.title : ss.title, items };
  });
  const outById = new Map(out.map((s) => [s.id, s]));

  // Custom items stay with their section — after the item they followed, when it is still
  // there. A section this revision folds into another (e.g. Timeline into Motivation) sends
  // its custom items wherever its own shipped items went.
  const customSections: ScriptSection[] = [];
  for (const s of live) {
    const custom = s.items.filter((i) => !shippedSectionOf.has(i.id) && !input.retired.has(i.id));
    for (const i of s.items) if (input.retired.has(i.id) && !shippedSectionOf.has(i.id)) report.retiredDropped.push(i.id);

    let dest = outById.get(s.id);
    if (!dest && previousTitle.has(s.id)) {
      const known = input.previous.find((p) => p.id === s.id)!.items.map((i) => shippedSectionOf.get(i.id)).find(Boolean);
      dest = known ? outById.get(known) : undefined;
      // A title the owner wrote is their words too; folding the section away would lose it.
      if (s.title !== previousTitle.get(s.id)) {
        report.conflicts.push(`The section "${s.title}" is folded into "${dest?.title ?? 'another section'}", so its own title would not be kept.`);
      }
    }
    if (custom.length === 0) continue;
    if (dest) {
      for (const item of custom) {
        const idx = s.items.indexOf(item);
        const anchor = s.items.slice(0, idx).reverse().find((p) => dest!.items.some((d) => d.id === p.id));
        const at = anchor ? dest.items.findIndex((d) => d.id === anchor.id) + 1 : dest.items.length;
        dest.items.splice(at, 0, clone(item));
        report.customKept.push({ id: item.id, where: dest.title });
      }
    } else {
      // A section of the owner's own. Kept whole, after the shared opening — but whether it
      // belongs to both paths, one of them, or the close is theirs to say.
      customSections.push({ ...clone(s), items: custom.map(clone) });
      report.customKept.push({ id: s.id, where: 'after the Property section (shared)' });
      report.conflicts.push(`Your section "${s.title}" is not one this app ships. It is kept, shared by both paths, after the Property section — move it if it belongs elsewhere.`);
    }
  }

  if (customSections.length > 0) {
    // After Property, and ahead of the cash-or-monthly question that leads into the paths (D-154).
    const pref = out.findIndex((s) => s.id === 'seller_preference');
    const firstPath = pref >= 0 ? pref : out.findIndex((s) => s.path !== undefined);
    out.splice(firstPath < 0 ? out.length : firstPath, 0, ...customSections);
  }

  // Any shipped section left empty because the owner deleted every line of it stays out.
  report.sections = out.filter((s) => s.items.length > 0 || !shippedSectionIds.has(s.id));
  report.status = report.conflicts.length > 0 ? 'CONFLICT' : 'ADOPTABLE';
  return report;
}

/**
 * Everything that decides how a script behaves, in a fixed order — prompts, types, options,
 * requirement, binding, branch, path and wording status. Used for the seller script, where a
 * difference in any of these is a different script (the older fingerprint in scriptService
 * ignores branches and bindings, which is why it is not used here).
 */
export function structureFingerprint(sections: readonly ScriptSection[]): string {
  const cond = (c: ScriptItem['showWhen']) => (c ? [c.field, c.operator, c.value ?? null] : null);
  return JSON.stringify(sections.map((s) => [
    s.id, s.title, s.path ?? null, cond(s.showWhen),
    s.items.map((i) => [
      i.id, i.type, i.prompt, i.options ?? null, i.required ?? false, i.fieldBinding ?? null,
      cond(i.showWhen), i.wordingStatus ?? null,
    ]),
  ]));
}

/** The D-152 section the rental-income items leave, and the D-153 section they move to. */
const RUNNING_COSTS_SECTION = 'seller_sf_rent';
const INCOME_SECTION = 'seller_sf_income';

export interface IncomeAdoptionInput {
  /** The current (D-153) seed. */
  shipped: readonly ScriptSection[];
  /** The seed as D-152 shipped it. */
  previous: readonly ScriptSection[];
}

/**
 * D-153: give Seller Finance its own rental-income section — the rent it earns now and the rent it
 * could earn — split out of D-152's "Rent and running costs". Applied to a script that already has
 * the conversation paths (run `adoptConversationPaths` first for an older one).
 *
 * Same promises as the first step: every moved line keeps the words, branch and options it has
 * now; only the lines new in D-153 come from the seed; a line the owner deleted stays deleted, and
 * one they moved to another section stays where they put it. A section title is renumbered only
 * if it still reads as the app shipped it. Nothing here can be ambiguous enough to need the
 * owner's preview, so it never reports CONFLICT.
 */
export function addRentalIncomeSection(live: readonly ScriptSection[], input: IncomeAdoptionInput): AdoptionReport {
  const report: AdoptionReport = {
    status: 'ADOPTABLE', sections: [], added: [], moved: [], ownerWording: [], ownerTitles: [],
    ownerDeleted: [], customKept: [], retiredDropped: [], conflicts: [],
  };
  if (!hasConversationPaths(live) || live.some((s) => s.id === INCOME_SECTION)) {
    return { ...report, status: 'ALREADY_ADOPTED', sections: clone([...live]) };
  }
  const shippedIncome = input.shipped.find((s) => s.id === INCOME_SECTION)!;
  const previousIds = new Set(input.previous.flatMap((s) => s.items.map((i) => i.id)));
  const previousTitle = new Map(input.previous.map((s) => [s.id, s.title]));
  const previousPrompt = new Map(input.previous.flatMap((s) => s.items.map((i) => [i.id, i.prompt] as const)));
  const shippedTitle = new Map(input.shipped.map((s) => [s.id, s.title]));

  const out = clone([...live]);
  const costs = out.find((s) => s.id === RUNNING_COSTS_SECTION);

  const items: ScriptItem[] = [];
  for (const si of shippedIncome.items) {
    if (!previousIds.has(si.id)) {
      items.push(clone(si));
      report.added.push(si.id);
      continue;
    }
    // A line D-152 shipped: it moves only from where D-152 put it.
    const at = costs ? costs.items.findIndex((i) => i.id === si.id) : -1;
    if (at >= 0) {
      const [moved] = costs!.items.splice(at, 1);
      items.push(moved!);
      report.moved.push({ itemId: si.id, from: RUNNING_COSTS_SECTION, to: INCOME_SECTION });
      if (moved!.prompt !== previousPrompt.get(si.id)) report.ownerWording.push(si.id);
    } else if (out.some((s) => s.items.some((i) => i.id === si.id))) {
      report.customKept.push({ id: si.id, where: 'left where you put it' });
    } else {
      report.ownerDeleted.push(si.id);
    }
  }

  // Renumber titles still reading as the app shipped them; keep the owner's own.
  for (const section of out) {
    const before = previousTitle.get(section.id);
    const now = shippedTitle.get(section.id);
    if (before === undefined || now === undefined || now === before) continue;
    if (section.title === before) section.title = now;
    else report.ownerTitles.push(section.id);
  }

  // Before running costs, where D-152 kept them; failing that, after the last Seller Finance
  // section that comes before "Where they landed", or at the end of the path.
  const income: ScriptSection = { ...clone(shippedIncome), items };
  let at = costs ? out.indexOf(costs) : out.findIndex((s) => s.id === 'seller_sf_decision');
  if (at < 0) {
    const lastSf = out.map((s) => s.path).lastIndexOf('SELLER_FINANCE');
    at = lastSf < 0 ? out.length : lastSf + 1;
  }
  out.splice(at, 0, income);
  if (costs && costs.items.length === 0) out.splice(out.indexOf(costs), 1);
  report.sections = out;
  return report;
}

// ---- D-154: qualification up front -------------------------------------------------------

const PRICE_SECTION = 'seller_confirm_price';
const MOTIVATION_SECTION = 'seller_motivation';
const PROPERTY_SECTION = 'seller_condition';
const PREFERENCE_SECTION = 'seller_preference';
/** D-153's Seller Finance "What is owed on it" — superseded by the shared debt question. */
const SF_DEBT_SECTION = 'seller_sf_debt';
const PRICE_BINDING = 'property.askingPrice';
/** Lines D-154 moves out of Property, and where they go. */
const D154_MOVES: readonly { itemId: string; to: string }[] = [
  { itemId: 's_payoff', to: PRICE_SECTION },
  { itemId: 's_occupancy', to: MOTIVATION_SECTION },
];
/** App-written lines D-154 rewords, when they still read as D-153 shipped them. */
const D154_REWORDED: readonly string[] = ['s_sf_l_occupancy'];

export interface QualificationAdoptionInput {
  /** The current (D-154) seed. */
  shipped: readonly ScriptSection[];
  /** The seed as D-153 shipped it. */
  previous: readonly ScriptSection[];
}

/** Everything about one line that decides how it behaves. */
function itemShape(i: ScriptItem): string {
  const c = i.showWhen;
  return JSON.stringify([i.type, i.prompt, i.options ?? null, i.required ?? false, i.fieldBinding ?? null,
    c ? [c.field, c.operator, c.value ?? null] : null, i.wordingStatus ?? null]);
}

/**
 * Put `item` into `dest` after the nearest line that comes before it in the shipped section and
 * is already there — so new lines land in the shipped order around whatever the owner has.
 */
function placeInShippedOrder(dest: ScriptSection, shipped: ScriptSection | undefined, item: ScriptItem): void {
  const order = shipped?.items.map((i) => i.id) ?? [];
  const at = order.indexOf(item.id);
  const anchor = order.slice(0, Math.max(at, 0)).reverse().find((id) => dest.items.some((d) => d.id === id));
  const idx = anchor ? dest.items.findIndex((d) => d.id === anchor) + 1 : (at === 0 ? 0 : dest.items.length);
  dest.items.splice(idx, 0, item);
}

/**
 * D-154 (owner, 2026-10-03): qualify first. What is owed is asked right under the price as one
 * structured answer — which replaces Seller Finance's own debt section, so the two can never
 * disagree — occupancy moves up into Motivation, the seller's cash-or-monthly preference comes
 * last before the paths, and the price answer is bound to the property's asking price (applied
 * only through the completion confirmation, like every binding). Applied to a D-153 script.
 *
 * Same promises as the earlier steps: a line keeps the words the owner gave it; a line the owner
 * deleted stays deleted, one they moved stays where they put it, and a title they wrote is kept.
 * The superseded Seller Finance debt lines are dropped only while they still read exactly as the
 * app shipped them; one the owner reworded is kept where it is. A missing Confirm price section
 * is the one thing that needs the owner's preview.
 */
export function addQualification(live: readonly ScriptSection[], input: QualificationAdoptionInput): AdoptionReport {
  const report: AdoptionReport = {
    status: 'ADOPTABLE', sections: [], added: [], moved: [], ownerWording: [], ownerTitles: [],
    ownerDeleted: [], customKept: [], retiredDropped: [], conflicts: [], updated: [],
  };
  const previousItem = new Map(input.previous.flatMap((s) => s.items.map((i) => [i.id, i] as const)));
  const previousSectionOf = new Map(input.previous.flatMap((s) => s.items.map((i) => [i.id, s.id] as const)));
  const previousTitle = new Map(input.previous.map((s) => [s.id, s.title]));
  const shippedSection = new Map(input.shipped.map((s) => [s.id, s]));
  const shippedItem = new Map(input.shipped.flatMap((s) => s.items.map((i) => [i.id, i] as const)));
  const newIds = [...shippedItem.keys()].filter((id) => !previousItem.has(id));
  const liveIds = new Set(live.flatMap((s) => s.items.map((i) => i.id)));
  if (!hasConversationPaths(live) || live.some((s) => s.id === PREFERENCE_SECTION) || newIds.some((id) => liveIds.has(id))) {
    return { ...report, status: 'ALREADY_ADOPTED', sections: clone([...live]) };
  }

  const out = clone([...live]);
  const locate = (id: string) => {
    for (const section of out) {
      const index = section.items.findIndex((i) => i.id === id);
      if (index >= 0) return { section, index };
    }
    return null;
  };

  // The price section — where the debt questions go. Recreated from the seed (new lines only)
  // if the owner removed it, which is worth their eye before it is published.
  let price = out.find((s) => s.id === PRICE_SECTION);
  if (!price) {
    const shippedPrice = shippedSection.get(PRICE_SECTION)!;
    price = { ...clone(shippedPrice), items: [] };
    const before = out.findIndex((s) => s.id === MOTIVATION_SECTION || s.id === PROPERTY_SECTION || s.path !== undefined);
    out.splice(before < 0 ? out.length : before, 0, price);
    report.conflicts.push(`There is no "${previousTitle.get(PRICE_SECTION) ?? 'Confirm price'}" section, so the debt questions would go in a new "${shippedPrice.title}" section before Motivation.`);
  }

  // The seller's price feeds the property's asking price, through the completion confirmation.
  const priceItem = locate('s_price');
  if (priceItem && !priceItem.section.items[priceItem.index]!.fieldBinding) {
    priceItem.section.items[priceItem.index]!.fieldBinding = PRICE_BINDING;
    report.updated!.push('s_price: offered as the property\'s asking price when the call is completed');
  }

  // New lines, in the shipped order around what is there.
  for (const shipped of input.shipped) {
    if (shipped.id === PREFERENCE_SECTION) continue;
    const dest = out.find((s) => s.id === shipped.id);
    for (const si of shipped.items) {
      if (previousItem.has(si.id)) continue;
      if (!dest) { report.conflicts.push(`"${si.prompt}" belongs in "${shipped.title}", which is not in your script.`); continue; }
      placeInShippedOrder(dest, shipped, clone(si));
      report.added.push(si.id);
    }
  }

  // Lines that move: only from where D-153 put them. After the new lines, so each lands beside
  // its shipped neighbour (the payoff notes after the payoff question).
  for (const { itemId, to } of D154_MOVES) {
    const found = locate(itemId);
    if (!found) { report.ownerDeleted.push(itemId); continue; }
    if (found.section.id !== previousSectionOf.get(itemId)) {
      report.customKept.push({ id: itemId, where: 'left where you put it' });
      continue;
    }
    const dest = out.find((s) => s.id === to);
    if (!dest) { report.customKept.push({ id: itemId, where: `left in "${found.section.title}"` }); continue; }
    const [item] = found.section.items.splice(found.index, 1);
    placeInShippedOrder(dest, shippedSection.get(to), item!);
    report.moved.push({ itemId, from: found.section.id, to });
    if (item!.prompt !== previousItem.get(itemId)?.prompt) report.ownerWording.push(itemId);
  }

  // The preference question, last before the paths.
  const preference = shippedSection.get(PREFERENCE_SECTION)!;
  const firstPath = out.findIndex((s) => s.path !== undefined);
  out.splice(firstPath < 0 ? out.length : firstPath, 0, clone(preference));
  report.added.push(...preference.items.map((i) => i.id));

  // Seller Finance's own debt lines, superseded by the shared answer.
  const sfDebt = out.find((s) => s.id === SF_DEBT_SECTION);
  if (sfDebt) {
    sfDebt.items = sfDebt.items.filter((item) => {
      const shipped = previousItem.get(item.id);
      if (!shipped || previousSectionOf.get(item.id) !== SF_DEBT_SECTION) {
        report.customKept.push({ id: item.id, where: `kept in "${sfDebt.title}"` });
        return true;
      }
      if (itemShape(item) === itemShape(shipped)) { report.retiredDropped.push(item.id); return false; }
      report.ownerWording.push(item.id);
      report.customKept.push({ id: item.id, where: `kept in "${sfDebt.title}" — the debt question under Confirm price now asks this` });
      return true;
    });
    if (sfDebt.items.length === 0) out.splice(out.indexOf(sfDebt), 1);
  }

  // App-written lines that point at where a question used to be.
  for (const id of D154_REWORDED) {
    const found = locate(id);
    const item = found?.section.items[found.index];
    const before = previousItem.get(id);
    const now = shippedItem.get(id);
    if (!item || !before || !now) continue;
    if (itemShape(item) === itemShape(before)) {
      item.prompt = now.prompt;
      report.updated!.push(`${id}: points to the occupancy question's new place`);
    } else if (item.prompt !== now.prompt) {
      report.ownerWording.push(id);
    }
  }

  // Renumber titles still reading as the app shipped them; keep the owner's own.
  for (const section of out) {
    const before = previousTitle.get(section.id);
    const now = shippedSection.get(section.id)?.title;
    if (before === undefined || now === undefined || now === before || section.title === now) continue;
    if (section.title === before) section.title = now;
    else report.ownerTitles.push(section.id);
  }

  report.sections = out.filter((s) => s.items.length > 0 || !previousTitle.has(s.id));
  report.status = report.conflicts.length > 0 ? 'CONFLICT' : 'ADOPTABLE';
  return report;
}

/**
 * Every seller-script revision this app knows, in order, applied to the live script: the
 * conversation paths (D-152), the rental-income section (D-153), then qualification up front
 * (D-154). A script older than D-152 goes straight to the current shape in one publish (the first
 * step builds the current seed's arrangement); a D-152 script gets D-153 then D-154; a D-153 one
 * gets D-154 alone. A conflict stops the chain there — the owner decides from the preview.
 */
export function planSellerAdoption(
  live: readonly ScriptSection[],
  input: AdoptionInput & { previousD152: readonly ScriptSection[]; previousD153: readonly ScriptSection[] },
): AdoptionReport {
  const results: [SellerRevision, AdoptionReport][] = [];
  let base: readonly ScriptSection[] = live;
  const run = (step: SellerRevision, apply: (sections: readonly ScriptSection[]) => AdoptionReport): boolean => {
    const r = apply(base);
    if (r.status === 'ALREADY_ADOPTED') return true;
    results.push([step, r]);
    base = r.sections;
    return r.status !== 'CONFLICT';
  };
  // Each step reaches the shape its own revision shipped, so the next one starts from exactly
  // what it expects; the first builds the current shape outright for a pre-path script.
  const ok = run('CONVERSATION_PATHS', (s) => adoptConversationPaths(s, input))
    && run('RENTAL_INCOME', (s) => addRentalIncomeSection(s, { shipped: input.previousD153, previous: input.previousD152 }))
    && run('QUALIFICATION', (s) => addQualification(s, { shipped: input.shipped, previous: input.previousD153 }));
  if (results.length === 0) {
    return {
      status: 'ALREADY_ADOPTED', sections: clone([...live]), added: [], moved: [], ownerWording: [], ownerTitles: [],
      ownerDeleted: [], customKept: [], retiredDropped: [], conflicts: [], steps: [], updated: [],
    };
  }
  const merged: AdoptionReport = {
    status: ok ? 'ADOPTABLE' : 'CONFLICT', sections: clone([...base]), added: [], moved: [], ownerWording: [],
    ownerTitles: [], ownerDeleted: [], customKept: [], retiredDropped: [], conflicts: [], updated: [],
    steps: results.map(([step]) => step),
  };
  for (const [, r] of results) {
    for (const key of ['added', 'moved', 'ownerWording', 'ownerTitles', 'ownerDeleted', 'customKept', 'retiredDropped', 'conflicts', 'updated'] as const) {
      (merged[key] as unknown[]) = [...(merged[key] as unknown[]), ...((r[key] as unknown[] | undefined) ?? [])];
    }
  }
  return merged;
}
