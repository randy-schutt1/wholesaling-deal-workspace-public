// Reading untrusted web-page values, defensively.
//
// Shared by every capture gate (`listingCapture`, `compCapture`), because they all face the
// same caller: a browser extension relaying whatever a portal's markup happened to contain.
// One copy of these rules, so a value that is refused in one gate cannot be waved through by
// another.
//
// The governing habit: a value that fails its check is DROPPED, never coerced. A clamped
// number is a fabricated number, and this workspace's rule is that a blank means UNKNOWN.

import type { ISODate } from './types';
import { normalizePhone, parseDateLoose } from './normalize';

/** $500M. Not a market judgement — a guard against a mis-parsed figure becoming money. */
export const MAX_PRICE_CENTS = 50_000_000_000;

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/** A trimmed, length-capped string. Numbers are accepted — a page may state either. */
export function str(value: unknown, max: number): string {
  if (typeof value === 'string') return value.trim().replace(/\s+/g, ' ').slice(0, max);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** Same, but newlines survive — a listing description is paragraphs. */
export function text(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

/**
 * A finite number inside a stated range, or null.
 *
 * Strings are parsed because a page states "1,274" and "3 bds" as often as it states 1274.
 * Out of range is null, never clamped: a clamped value is a fabricated value, and this
 * workspace's rule is that a blank means UNKNOWN.
 */
export function num(value: unknown, min: number, max: number): number | null {
  let n: number | null = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string') {
    const cleaned = value.replace(/[$,\s]/g, '').replace(/[^\d.-].*$/, '');
    if (cleaned !== '' && cleaned !== '-' && cleaned !== '.') n = Number(cleaned);
  }
  if (n === null || !Number.isFinite(n)) return null;
  if (n < min || n > max) return null;
  return n;
}

export function int(value: unknown, min: number, max: number): number | null {
  const n = num(value, min, max);
  return n === null ? null : Math.round(n);
}

/** Dollars (as the page shows them) to integer cents. */
export function dollarsToCents(value: unknown): number | null {
  const dollars = num(value, 1, MAX_PRICE_CENTS / 100);
  return dollars === null ? null : Math.round(dollars * 100);
}

export function bool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

export function email(value: unknown): string {
  const raw = str(value, 160).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(raw) ? raw : '';
}

/** 10 digits or nothing. An 8-digit "phone" off a page is not a number anyone can dial. */
export function phone(value: unknown): string {
  const digits = normalizePhone(str(value, 40));
  return digits.length === 10 ? digits : '';
}

export function isoDate(value: unknown): ISODate | '' {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return parseDateLoose(value);
}
