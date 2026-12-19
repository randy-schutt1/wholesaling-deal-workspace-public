// The seller call's quick qualification (owner, 2026-10-03, D-154): what is owed, who lives there,
// and whether the seller wants a cash lump sum or monthly payments — read from the answers to say
// which conversation path to lead with, and whether Seller Finance is available at all.
//
// The rule that gates Seller Finance is the OWNER's operating rule, not a law and not a mentor's:
// any debt the seller will not pay off before closing rules it out. Most sellers will not pay off a
// mortgage; a small tax bill or lien often will be. So "owes something" alone decides nothing —
// whether they would pay it off does.
//
// This SUGGESTS. It never opens a path, records an answer or touches an offer, a stage, a follow-up
// or the MAO; the caller still chooses. Unknown is never read as free and clear: a blank debt answer
// keeps Seller Finance pending, and the drawer says which question is missing.
//
// Pure functions over a call's answers. No storage here.

import type { ConversationPath } from './types';
import type { AnswerValue } from './branches';
import { formatCents } from './money';
import { humanizeOption, isAnswered, readCents } from './conversationPaths';

type Answers = Record<string, AnswerValue>;

/**
 * Where the debt stands for Seller Finance.
 * - FREE_AND_CLEAR: the seller says nothing is owed.
 * - PAID_BEFORE_CLOSING: something is owed, and they say they would pay all of it off first.
 * - STAYS: something would still be owed at closing (they will not, or only partly, pay it off).
 * - PENDING: not asked yet, unsure, or owed with the payoff question unanswered.
 */
export type DebtStanding = 'FREE_AND_CLEAR' | 'PAID_BEFORE_CLOSING' | 'STAYS' | 'PENDING';

export type FinanceAvailability = 'AVAILABLE' | 'UNAVAILABLE' | 'PENDING';

export interface SellerQualification {
  debt: DebtStanding;
  /** One line for the recap: what was said about debt, labelled as the seller's statement. */
  debtSummary: string;
  financeAvailability: FinanceAvailability;
  /** Why Seller Finance is unavailable or pending; empty when it is available. */
  financeReason: string;
  /** The path worth leading with, when the answers point at one. Never chosen for the caller. */
  suggested: ConversationPath | null;
  /** Why — or, with no suggestion, what to ask next. */
  suggestionReason: string;
}

function text(answers: Answers, id: string): string {
  const v = answers[id];
  return isAnswered(v) ? String(Array.isArray(v) ? v[0] : v).trim() : '';
}

function list(answers: Answers, id: string): string[] {
  const v = answers[id];
  if (Array.isArray(v)) return v.filter((x) => String(x).trim() !== '').map(String);
  return isAnswered(v) ? [String(v)] : [];
}

const KIND_LABEL: Record<string, string> = {
  MORTGAGE: 'a mortgage', BACK_TAXES: 'back taxes', LIEN: 'a lien', HOA_OR_CODE_FINES: 'HOA or code fines', OTHER: 'something else',
};

function joinWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** "a mortgage and back taxes" — or "something" when the kinds were not recorded. */
function owedWords(answers: Answers): string {
  const kinds = list(answers, 's_debt_kinds').map((k) => KIND_LABEL[k] ?? humanizeOption(k).toLowerCase());
  return kinds.length > 0 ? joinWords(kinds) : 'something';
}

/**
 * The debt as the seller stated it. Reads the shared D-154 answers; a call on an older script
 * version (D-152/D-153, which asked inside Seller Finance) falls back to that path's own answer,
 * so an open call keeps working — a reported mortgage there is debt with the payoff unknown.
 */
export function readDebtStanding(answers: Answers): { debt: DebtStanding; summary: string } {
  const owes = text(answers, 's_owes');
  if (owes === 'FREE_AND_CLEAR') return { debt: 'FREE_AND_CLEAR', summary: 'Free and clear — as the seller reported it, not a title search' };
  if (owes === 'OWES_SOMETHING') {
    const balance = readCents(answers.s_debt_balance);
    const loan = text(answers, 's_loan_type');
    const parts = [`Owes ${owedWords(answers)}`];
    if (balance !== null) parts.push(`about ${formatCents(balance)} (their figure)`);
    else parts.push('amount not stated');
    if (loan && loan !== 'UNKNOWN') parts.push(`${humanizeOption(loan)} loan`);
    const payoff = text(answers, 's_debt_payoff');
    if (payoff === 'YES_ALL_OF_IT') return { debt: 'PAID_BEFORE_CLOSING', summary: [...parts, 'they would pay it all off before closing'].join(' · ') };
    if (payoff === 'NO') return { debt: 'STAYS', summary: [...parts, 'they would not pay it off before closing'].join(' · ') };
    if (payoff === 'ONLY_PART_OF_IT') return { debt: 'STAYS', summary: [...parts, 'they would pay off only part of it'].join(' · ') };
    return { debt: 'PENDING', summary: [...parts, payoff === 'UNSURE' ? 'unsure whether they would pay it off' : 'payoff before closing not asked yet'].join(' · ') };
  }
  if (owes === 'UNSURE') return { debt: 'PENDING', summary: 'Unsure whether anything is owed' };
  // Older script versions asked this inside Seller Finance.
  const legacy = text(answers, 's_sf_debt');
  if (legacy === 'FREE_AND_CLEAR_REPORTED') return { debt: 'FREE_AND_CLEAR', summary: 'Free and clear — as the seller reported it, not a title search' };
  if (legacy === 'MORTGAGE_OR_LIEN_REPORTED') {
    const balance = readCents(answers.s_sf_balance);
    return { debt: 'PENDING', summary: `Mortgage or lien reported${balance !== null ? ` · about ${formatCents(balance)} (their figure)` : ''} · payoff before closing not asked` };
  }
  return { debt: 'PENDING', summary: '' };
}

/**
 * Which path to lead with, and whether Seller Finance is open (D-154 routing table):
 *
 * | Known                                   | Suggestion                                  |
 * | debt that stays at closing              | Cash; Seller Finance unavailable, reason shown |
 * | debt unknown / payoff unanswered        | ask that; Seller Finance pending            |
 * | clear + wants a cash lump sum           | Cash (tenant or not)                        |
 * | clear + wants monthly payments          | Seller Finance                              |
 * | clear + tenant + either / unsure        | Seller Finance                              |
 * | clear + no tenant + either / unsure     | both fit — no suggestion                    |
 *
 * "Clear" includes debt the seller says they would pay off before closing. A tenant is a cue to
 * talk about payments, never evidence the seller wants them. Unavailable does not mean the lead is
 * dead or that cash cannot work.
 */
export function qualifySeller(answers: Answers): SellerQualification {
  const { debt, summary } = readDebtStanding(answers);
  const pref = text(answers, 's_pay_pref');
  const tenant = text(answers, 's_occupancy') === 'TENANT_OCCUPIED';
  const base = { debt, debtSummary: summary };

  if (debt === 'STAYS') {
    const partly = text(answers, 's_debt_payoff') === 'ONLY_PART_OF_IT';
    return {
      ...base,
      financeAvailability: 'UNAVAILABLE',
      financeReason: `They would still owe ${owedWords(answers)} at closing${partly ? ' (they would pay off only part of it)' : ''}. Seller Finance needs it paid off first — your rule.`,
      suggested: 'CASH_OFFER',
      suggestionReason: pref === 'MONTHLY_PAYMENTS'
        ? 'They would like monthly payments, but with debt staying on it, lead with Cash.'
        : 'Debt stays on it at closing, so lead with Cash.',
    };
  }

  if (debt === 'PENDING') {
    const owes = text(answers, 's_owes');
    const ask = owes === 'OWES_SOMETHING'
      ? 'Ask whether they would pay off what is owed before closing.'
      : owes === 'UNSURE' ? 'Find out whether anything is owed on it.' : 'Ask whether they owe anything on it.';
    return {
      ...base,
      financeAvailability: 'PENDING',
      financeReason: `Seller Finance depends on what is owed. ${ask}`,
      suggested: pref === 'CASH_LUMP_SUM' ? 'CASH_OFFER' : null,
      suggestionReason: pref === 'CASH_LUMP_SUM' ? 'They want a cash lump sum.' : ask,
    };
  }

  const clear = { ...base, financeAvailability: 'AVAILABLE' as const, financeReason: '' };
  if (pref === 'CASH_LUMP_SUM') return { ...clear, suggested: 'CASH_OFFER', suggestionReason: 'They want a cash lump sum.' };
  if (pref === 'MONTHLY_PAYMENTS') {
    return { ...clear, suggested: 'SELLER_FINANCE', suggestionReason: 'They would consider monthly payments, and nothing would be owed at closing.' };
  }
  if (pref === 'EITHER' || pref === 'UNSURE') {
    return tenant
      ? { ...clear, suggested: 'SELLER_FINANCE', suggestionReason: 'Nothing owed at closing and a tenant in place — worth leading with monthly payments.' }
      : { ...clear, suggested: null, suggestionReason: 'Both paths fit — your call.' };
  }
  return { ...clear, suggested: null, suggestionReason: 'Ask whether they want a cash lump sum or would consider monthly payments.' };
}
