// The ARV multiplier control: 0.60 → 0.80 in 0.01 steps.
//
// Presentational. It reports a basis-point value and nothing else; the MAO recalculation
// lives in the workspace's derivation, so the number under the slider and the number in the
// formula line can never drift apart.

import {
  MULTIPLIER_MAX_BP, MULTIPLIER_MIN_BP, MULTIPLIER_STEP_BP,
} from '../../../domain/dealMath';
import { formatBp } from '../../../domain/money';

export default function ARVMultiplierSlider({ valueBp, onChange, recommendedBp }: {
  valueBp: number;
  onChange: (bp: number) => void;
  /** The configured default, marked on the track so a deviation from it is visible. */
  recommendedBp?: number;
}) {
  const pct = ((valueBp - MULTIPLIER_MIN_BP) / (MULTIPLIER_MAX_BP - MULTIPLIER_MIN_BP)) * 100;
  return (
    <div className="slider-block">
      <input
        type="range"
        className="wk-slider"
        min={MULTIPLIER_MIN_BP}
        max={MULTIPLIER_MAX_BP}
        step={MULTIPLIER_STEP_BP}
        value={valueBp}
        aria-label="ARV multiplier"
        aria-valuetext={`${formatBp(valueBp)} times ARV`}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ ['--fill' as string]: `${pct}%` }}
      />
      {/* Derived from the range, not written out: hardcoded ticks silently lied about the
          track for as long as it took someone to notice the band had moved (D-040). */}
      <div className="slider-scale" aria-hidden="true">
        <span>{formatBp(MULTIPLIER_MIN_BP)}</span>
        <span>{formatBp((MULTIPLIER_MIN_BP + MULTIPLIER_MAX_BP) / 2)}</span>
        <span>{formatBp(MULTIPLIER_MAX_BP)}</span>
      </div>
      {recommendedBp !== undefined && recommendedBp !== valueBp && (
        <button type="button" className="link-btn small" onClick={() => onChange(recommendedBp)}>
          Reset to default {formatBp(recommendedBp)}
        </button>
      )}
    </div>
  );
}
