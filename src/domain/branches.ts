// Declarative branch condition evaluation — spec §8.5. Only allowlisted operators.
// NEVER executes user-authored code.

import type { BranchCondition, BranchOperator } from './types';

export const ALLOWED_OPERATORS: BranchOperator[] = [
  'EQUALS', 'NOT_EQUALS', 'IN', 'IS_EMPTY', 'IS_NOT_EMPTY', 'GREATER_THAN', 'LESS_THAN',
];

export type AnswerValue = string | string[] | number | boolean | null | undefined;

function isEmpty(v: AnswerValue): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

function asNumber(v: AnswerValue): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) && v.trim() !== '' ? n : null;
  }
  return null;
}

function eq(a: AnswerValue, b: unknown): boolean {
  if (typeof a === 'boolean') return String(a).toUpperCase() === String(b).toUpperCase() || a === b;
  if (Array.isArray(a)) return a.length === 1 && eq(a[0], b);
  return String(a ?? '') === String(b ?? '');
}

/** Evaluate one condition against the answers map. Unknown operators are rejected. */
export function evaluateCondition(
  cond: BranchCondition,
  answers: Record<string, AnswerValue>,
): boolean {
  if (!ALLOWED_OPERATORS.includes(cond.operator)) return false;
  const actual = answers[cond.field];
  switch (cond.operator) {
    case 'EQUALS': return eq(actual, cond.value);
    case 'NOT_EQUALS': return !eq(actual, cond.value);
    case 'IN': {
      const list = Array.isArray(cond.value) ? cond.value : [];
      if (Array.isArray(actual)) return actual.some((a) => list.some((v) => eq(a, v)));
      return list.some((v) => eq(actual, v));
    }
    case 'IS_EMPTY': return isEmpty(actual);
    case 'IS_NOT_EMPTY': return !isEmpty(actual);
    case 'GREATER_THAN': {
      const a = asNumber(actual); const b = asNumber(cond.value as AnswerValue);
      return a !== null && b !== null && a > b;
    }
    case 'LESS_THAN': {
      const a = asNumber(actual); const b = asNumber(cond.value as AnswerValue);
      return a !== null && b !== null && a < b;
    }
    default: return false;
  }
}

/** Visibility helper: no condition ⇒ visible. */
export function isVisible(showWhen: BranchCondition | undefined, answers: Record<string, AnswerValue>): boolean {
  return showWhen === undefined ? true : evaluateCondition(showWhen, answers);
}
