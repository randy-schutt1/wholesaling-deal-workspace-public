/**
 * Deal-score chip. Green for strong, amber for medium, grey for weak/unscored — matching
 * the emphasis the opportunities table is meant to carry. The tooltip explains the number
 * rather than leaving a bare score on screen, and a provisional score is marked with a
 * trailing dot so an incomplete record never reads as a confident ranking.
 */

import type { DealScore } from '../domain/dashboard';
import { SCORE_BAND_LABELS } from '../services/dealScoreService';

export function ScoreBadge({ score }: { score: DealScore }) {
  const explanation = [
    `${SCORE_BAND_LABELS[score.band]} — ${score.value}/100`,
    ...score.factors.map((f) => `• ${f.label}: ${f.detail}`),
    score.provisional ? '⚠ Provisional — some analysis inputs are missing.' : '',
  ].filter(Boolean).join('\n');

  return (
    <span className={`score-badge score-${score.band.toLowerCase()}`} title={explanation}>
      {score.value}
      {score.provisional && <span className="score-provisional" aria-hidden="true">•</span>}
      <span className="sr-only">
        {` out of 100, ${SCORE_BAND_LABELS[score.band]}${score.provisional ? ', provisional' : ''}`}
      </span>
    </span>
  );
}
