// The seller call's two conversation paths — Cash Offer and Seller Finance (D-152).
//
// A path is which half of the script is OPEN, nothing more. It is not an audience, a deal
// strategy, an offer or anything the seller said: choosing one records nothing about them. What
// was actually discussed is read from the answers — a path counts as discussed once one of its
// own questions holds an answer — so the evidence can never be manufactured by a click.
//
// Pure functions over a script version's sections and a call's answers. No storage here.

import type { ConversationPath, ScriptItem, ScriptSection } from './types';
import { isVisible, type AnswerValue } from './branches';
import { formatCents, parseCurrencyToCents } from './money';

export const CONVERSATION_PATHS: readonly { id: ConversationPath; label: string }[] = [
  { id: 'CASH_OFFER', label: 'Cash Offer' },
  { id: 'SELLER_FINANCE', label: 'Seller Finance' },
];

export function pathLabel(path: ConversationPath): string {
  return CONVERSATION_PATHS.find((p) => p.id === path)?.label ?? path;
}

export function isConversationPath(value: unknown): value is ConversationPath {
  return value === 'CASH_OFFER' || value === 'SELLER_FINANCE';
}

/** A script with path sections in it — the seller script from D-152 on. */
export function hasConversationPaths(sections: readonly ScriptSection[]): boolean {
  return sections.some((s) => s.path !== undefined);
}

type Answers = Record<string, AnswerValue>;

/** Something was recorded. A blank string, an empty list, null and undefined were not. */
export function isAnswered(value: AnswerValue): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function isQuestion(item: ScriptItem): boolean {
  return item.type !== 'INFORMATION_ONLY';
}

/** How many of a path's own questions hold an answer, visible or not. */
export function pathAnswerCount(sections: readonly ScriptSection[], answers: Answers, path: ConversationPath): number {
  let n = 0;
  for (const section of sections) {
    if (section.path !== path) continue;
    for (const item of section.items) if (isQuestion(item) && isAnswered(answers[item.id])) n++;
  }
  return n;
}

/** The paths with at least one answer of their own, in script order. */
export function discussedPaths(sections: readonly ScriptSection[], answers: Answers): ConversationPath[] {
  return CONVERSATION_PATHS.map((p) => p.id).filter((p) => pathAnswerCount(sections, answers, p) > 0);
}

/**
 * The sections in the order the drawer shows them: the shared sections before the first path
 * section, the open path's sections, then every shared section after that. With no path open
 * the middle is empty — the chooser stands there instead.
 */
export function arrangeSections(sections: readonly ScriptSection[], activePath: ConversationPath | undefined): {
  before: ScriptSection[]; path: ScriptSection[]; after: ScriptSection[]; hasPaths: boolean;
} {
  const first = sections.findIndex((s) => s.path !== undefined);
  if (first < 0) return { before: [...sections], path: [], after: [], hasPaths: false };
  return {
    before: sections.slice(0, first),
    path: activePath ? sections.filter((s) => s.path === activePath) : [],
    after: sections.slice(first).filter((s) => s.path === undefined),
    hasPaths: true,
  };
}

export interface RequiredGap { itemId: string; prompt: string; sectionTitle: string }

/**
 * Required questions still blank, among the ones that APPLY: shared sections plus the open
 * path, and only where the section and the question are visible on the current answers. A
 * Seller Finance question nobody opened never stands in the way of a Cash Offer call.
 *
 * With no path open only the shared questions apply. `skip` is for ids the drawer hides
 * (retired items).
 */
export function requiredScriptGaps(
  sections: readonly ScriptSection[],
  answers: Answers,
  activePath: ConversationPath | undefined,
  skip: ReadonlySet<string> = new Set(),
): RequiredGap[] {
  const gaps: RequiredGap[] = [];
  for (const section of sections) {
    if (section.path !== undefined && section.path !== activePath) continue;
    if (!isVisible(section.showWhen, answers)) continue;
    for (const item of section.items) {
      if (!item.required || !isQuestion(item) || skip.has(item.id)) continue;
      if (!isVisible(item.showWhen, answers)) continue;
      if (!isAnswered(answers[item.id])) gaps.push({ itemId: item.id, prompt: item.prompt, sectionTitle: section.title });
    }
  }
  return gaps;
}

/** Money typed on a call, in cents — null when blank or unreadable. A blank is never $0. */
export function readCents(value: AnswerValue): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) : null;
  if (typeof value !== 'string') return null;
  return parseCurrencyToCents(value);
}

/** Option words that are names, kept in capitals: "FHA", not "Fha". */
const ACRONYMS = new Set(['FHA', 'VA', 'HOA', 'HVAC', 'MLS', 'ARV', 'MAO', 'DNC']);

/** "OPEN_TO_IT" → "Open to it", "FHA" → "FHA". Free text is returned as typed. */
export function humanizeOption(value: string): string {
  if (!/^[A-Z0-9_]+$/.test(value)) return value;
  const words = value.split('_').filter(Boolean).map((w) => (ACRONYMS.has(w) ? w : w.toLowerCase())).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The answers that say where each path got to, in the order they are asked. */
export const PATH_KEY_ITEMS: Record<ConversationPath, readonly string[]> = {
  CASH_OFFER: [
    's_cash_flex', 's_prior_offers', 's_cash_net_needed', 's_cash_close_by', 's_cash_proposal',
    's_cash_proposed', 's_cash_response', 's_cash_counter',
  ],
  SELLER_FINANCE: [
    's_sf_interest', 's_sf_debt', 's_sf_balance', 's_sf_payment', 's_sf_cash_needed', 's_sf_price',
    's_sf_down', 's_sf_monthly', 's_sf_rate', 's_sf_repayment', 's_sf_amort_years', 's_sf_balloon',
    's_sf_proposal', 's_sf_rent_current', 's_sf_rent_market', 's_sf_rent_estimate', 's_sf_rent_projected',
    's_sf_decision',
  ],
};

export interface PathSummary {
  path: ConversationPath;
  label: string;
  /** Questions of this path with an answer. */
  answered: number;
  /** Key answers that were recorded, labelled by the script's own prompt. */
  lines: { itemId: string; label: string; value: string }[];
  /** Key questions on screen (visible) and left blank — "not recorded", never zero. */
  notRecorded: string[];
}

function formatAnswer(item: ScriptItem, value: AnswerValue): string {
  if (Array.isArray(value)) return value.map(humanizeOption).join(', ');
  if (item.type === 'CURRENCY') {
    const cents = readCents(value);
    return cents === null ? String(value) : formatCents(cents);
  }
  if (item.type === 'BOOLEAN') return value === 'true' || value === true ? 'Yes' : value === 'false' || value === false ? 'No' : String(value);
  if (item.type === 'NUMBER' && item.id === 's_sf_rate') return `${String(value).trim()}%`;
  return humanizeOption(String(value).trim());
}

/** What each DISCUSSED path recorded. A path with no answer of its own is not listed. */
export function qualificationSummary(sections: readonly ScriptSection[], answers: Answers): PathSummary[] {
  const items = new Map<string, { item: ScriptItem; section: ScriptSection }>();
  for (const section of sections) for (const item of section.items) items.set(item.id, { item, section });
  return discussedPaths(sections, answers).map((path) => {
    const lines: PathSummary['lines'] = [];
    const notRecorded: string[] = [];
    for (const id of PATH_KEY_ITEMS[path]) {
      const found = items.get(id);
      if (!found) continue;
      const { item, section } = found;
      if (isAnswered(answers[id])) {
        lines.push({ itemId: id, label: item.prompt, value: formatAnswer(item, answers[id]) });
      } else if (isVisible(section.showWhen, answers) && isVisible(item.showWhen, answers)) {
        notRecorded.push(item.prompt);
      }
    }
    return { path, label: pathLabel(path), answered: pathAnswerCount(sections, answers, path), lines, notRecorded };
  });
}

/** One line for a call summary: which paths were discussed and where each landed. */
export function pathsSummaryLine(sections: readonly ScriptSection[], answers: Answers): string {
  const summaries = qualificationSummary(sections, answers);
  if (summaries.length === 0) return '';
  const where = summaries.map((s) => {
    const landed = s.path === 'CASH_OFFER'
      ? s.lines.find((l) => l.itemId === 's_cash_response')
      : s.lines.find((l) => l.itemId === 's_sf_decision') ?? s.lines.find((l) => l.itemId === 's_sf_interest');
    return landed ? `${s.label} (${landed.value.toLowerCase()})` : s.label;
  });
  return `Paths discussed: ${where.join('; ')}`;
}
