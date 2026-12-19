/** Display helpers shared by the Analytics cards. Presentation only — no derivation. */

import { formatCents } from '../../domain/money';
import type { SampleConfidence } from '../../domain/analytics';
import { CONFIDENCE_LABELS } from '../../domain/analytics';

/** A rate as a percentage. An undefined rate reads as an em-dash, never as 0%. */
export function pct(value: number | null | undefined, digits = 1): string {
  return value === null || value === undefined ? '—' : `${(value * 100).toFixed(digits)}%`;
}

export function count(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toLocaleString('en-US');
}

export function money(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '—' : formatCents(cents);
}

export type DeltaTone = 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';

export interface Delta { label: string; tone: DeltaTone; direction: 'UP' | 'DOWN' | 'FLAT' }

/**
 * Change against the previous equivalent period.
 *
 * A missing baseline is reported as "no comparison", not as a rise from zero: the first week a
 * workspace is used should not read as infinite growth. Every measure on the snapshot row is
 * one where more is better, so the tone follows the direction.
 */
export function delta(
  value: number | null, previous: number | null, format: 'COUNT' | 'RATE' | 'CURRENCY',
): Delta {
  if (value === null || previous === null) {
    return { label: 'No comparison', tone: 'NEUTRAL', direction: 'FLAT' };
  }
  const diff = value - previous;
  if (diff === 0) return { label: 'No change', tone: 'NEUTRAL', direction: 'FLAT' };
  const sign = diff > 0 ? '+' : '−';
  const magnitude = Math.abs(diff);
  const body = format === 'CURRENCY'
    ? formatCents(magnitude)
    : format === 'RATE'
      ? `${(magnitude * 100).toFixed(1)} pts`
      : magnitude.toLocaleString('en-US');
  return {
    label: `${sign}${body} vs previous`,
    tone: diff > 0 ? 'POSITIVE' : 'NEGATIVE',
    direction: diff > 0 ? 'UP' : 'DOWN',
  };
}

export const CONFIDENCE_MARK: Record<SampleConfidence, string> = {
  INSUFFICIENT: '○', EARLY: '◐', MEANINGFUL: '●',
};

export function confidenceTitle(c: SampleConfidence, denominator: number): string {
  return `${CONFIDENCE_LABELS[c]} — based on ${denominator.toLocaleString('en-US')}`;
}
