// The repair cost-per-square-foot control: $0 → $55 in $1 steps.
//
// Anchors are labelled rather than snapped to: the operator can sit at $50 between Standard
// and Heavy, which is the whole point of a continuous scale. The middle anchor is the
// configured standard rate (D-114), so the button and the price a deal opens at agree.

import {
  REPAIR_RATE_MAX_CENTS, REPAIR_RATE_MIN_CENTS, REPAIR_RATE_STEP_CENTS, repairRateAnchors,
} from '../../../domain/dealMath';
import { formatCents } from '../../../domain/money';

export default function RepairRateSlider({
  valueCents, onChange, recommendedCents, standardCents,
}: {
  valueCents: number;
  onChange: (cents: number) => void;
  /** Marked on the track so the distance from the Upgrade Needs recommendation is visible. */
  recommendedCents: number;
  /** The workspace's standard rate — the middle quick-jump, and the floor a deal opens at. */
  standardCents: number;
}) {
  const anchors = repairRateAnchors(standardCents);
  const span = REPAIR_RATE_MAX_CENTS - REPAIR_RATE_MIN_CENTS;
  const pct = ((valueCents - REPAIR_RATE_MIN_CENTS) / span) * 100;
  const recommendedPct = ((recommendedCents - REPAIR_RATE_MIN_CENTS) / span) * 100;

  return (
    <div className="slider-block rate-slider-block">
      <div className="rate-anchors" aria-hidden="true">
        {anchors.map((a) => (
          <button
            type="button"
            key={a.cents}
            tabIndex={-1}
            className={`rate-anchor${valueCents === a.cents ? ' active' : ''}`}
            onClick={() => onChange(a.cents)}
          >
            <span className="rate-anchor-amount">{formatCents(a.cents)}</span>
            <span className="rate-anchor-label">{a.label}</span>
            <span className="rate-anchor-rate">{formatCents(a.cents)} / sqft</span>
          </button>
        ))}
      </div>
      <div className="rate-track-wrap">
        <input
          type="range"
          className="wk-slider"
          min={REPAIR_RATE_MIN_CENTS}
          max={REPAIR_RATE_MAX_CENTS}
          step={REPAIR_RATE_STEP_CENTS}
          value={valueCents}
          aria-label="Repair cost per square foot"
          aria-valuetext={`${formatCents(valueCents)} per square foot`}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ ['--fill' as string]: `${pct}%` }}
        />
        <span
          className="rate-recommended-mark"
          style={{ left: `${recommendedPct}%` }}
          title={`Recommended by Upgrade Needs: ${formatCents(recommendedCents)}/sqft`}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
