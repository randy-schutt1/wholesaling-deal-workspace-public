// Repair Estimate Summary — where Upgrade Needs evidence becomes a dollar figure.
//
// The card holds the relationship the brief is most specific about: Upgrade Needs *suggests*
// a rate, the operator may *override* it, and the override survives further upgrade edits
// until they press "Use recommended". Every move recalculates repairs and the MAO on the way
// past — there is no Save button between the slider and the offer.
//
// It also says which of the two repair figures the offer is built from (D-097). A stored
// `RepairEstimate` — possibly itemised — and this rate have always both existed; the rate
// reached the MAO and the estimate reached the property list, and nothing on screen said so.
// The basis is now stated, the disagreement is named when there is one, and the switch is the
// operator's. Neither figure edits the other.

import type { DealNumbers } from '../../../services/dealWorkspaceService';
import type { RepairBasis } from '../../../domain/types';
import { formatCents } from '../../../domain/money';
import RepairRateSlider from './RepairRateSlider';

export default function RepairEstimateCard({
  numbers, onRateChange, onUseRecommended, onOpenRepairs, onBasisChange,
}: {
  numbers: DealNumbers;
  onRateChange: (cents: number) => void;
  onUseRecommended: () => void;
  onOpenRepairs: () => void;
  onBasisChange: (basis: RepairBasis) => void;
}) {
  const {
    repairRateCentsPerSqft, recommendedRepairRateCentsPerSqft, standardRepairRateCentsPerSqft,
    repairRateOverridden, repairsCents, sqft, severity, repairBasis,
  } = numbers;
  const usingEstimate = repairBasis.kind === 'ESTIMATE' && repairBasis.estimateCents !== null;
  const matchesRecommendation = repairRateCentsPerSqft === recommendedRepairRateCentsPerSqft;
  // The standard rate is holding the number up: Upgrade Needs has not evidenced anything
  // worse (D-114). Worth saying out loud, because the figure looks like an assessment result
  // and is not one — it is what this workspace assumes until somebody looks.
  const heldAtStandard = !repairRateOverridden
    && recommendedRepairRateCentsPerSqft < standardRepairRateCentsPerSqft;

  return (
    <section className="card repair-card">
      <div className="row between card-head">
        <h2>Repair Estimate Summary</h2>
        <button className="link-btn" onClick={onOpenRepairs}>Itemised scope</button>
      </div>
      <RepairRateSlider
        valueCents={repairRateCentsPerSqft}
        recommendedCents={recommendedRepairRateCentsPerSqft}
        standardCents={standardRepairRateCentsPerSqft}
        onChange={onRateChange}
      />

      <div className="repair-recommendation">
        <span>
          Recommended based on Upgrade Needs:{' '}
          <strong>{formatCents(recommendedRepairRateCentsPerSqft)} / sqft</strong>
          <span className="small muted">
            {severity.assessed
              ? ` (${severity.label.toLowerCase()} profile, ${severity.checkedCount} of ${severity.totalCount} components)`
              : ' (nothing marked yet)'}
          </span>
        </span>
        {repairRateOverridden && !matchesRecommendation && (
          <span className="row" style={{ gap: 6 }}>
            <span className="badge estimated">Manual override</span>
            <button className="btn small" onClick={onUseRecommended}>Use Recommended</button>
          </span>
        )}
        {repairRateOverridden && matchesRecommendation && (
          <button className="btn small" onClick={onUseRecommended}>Follow recommendation</button>
        )}
      </div>

      {/* Which of the two repair figures this offer is actually built from (D-097).
          The rate and the stored estimate have always both existed — the rate reached the
          MAO, the estimate reached the property list — and nothing said which was which. */}
      {(repairBasis.estimateCents !== null || usingEstimate) && (
        <div className={`repair-basis${repairBasis.disagrees ? ' repair-basis-split' : ''}`}>
          <span className="repair-basis-line">
            <span className="small muted">This offer uses</span>{' '}
            <strong>{repairBasis.label}</strong>
            {usingEstimate && repairBasis.estimateMethod === 'ITEMIZED' && (
              <span className="small muted"> from the itemised scope</span>
            )}
          </span>
          {repairBasis.disagrees && (
            <span className="small repair-basis-other">
              The {usingEstimate ? 'rate' : 'stored estimate'} says{' '}
              <strong>
                {formatCents((usingEstimate ? repairBasis.rateCents : repairBasis.estimateCents)!)}
              </strong>
              {' '}— a difference of{' '}
              {formatCents(Math.abs(repairBasis.rateCents! - repairBasis.estimateCents!))}.
            </span>
          )}
          <button
            type="button" className="btn small"
            onClick={() => onBasisChange(usingEstimate ? 'RATE' : 'ESTIMATE')}
            disabled={!usingEstimate && repairBasis.estimateCents === null}
          >
            {usingEstimate ? 'Use the rate instead' : 'Use the stored estimate instead'}
          </button>
        </div>
      )}

      {/* One row: sqft × rate = total. The total used to wrap to a second line, which left
          a dangling "=" and a band of empty space beside it — the equation reads as an
          equation only while both sides of it are on the same line.

          On the estimate basis the equation is not the one being used, so it is not shown as
          one: sqft × rate = the stored total would be arithmetic that does not hold, which is
          precisely the kind of quietly-wrong screen this basis exists to end. */}
      <div className="repair-total">
        {usingEstimate ? (
          <Part
            className="repair-total-value"
            label={repairBasis.estimateMethod === 'ITEMIZED'
              ? 'Total Repair Estimate (itemised)'
              : 'Total Repair Estimate (stored)'}
            value={repairsCents !== null ? formatCents(repairsCents) : '—'}
          />
        ) : (
          <>
            <Part label="Sqft (Living)" value={sqft !== null ? sqft.toLocaleString() : '—'} />
            <span className="repair-op" aria-hidden="true">×</span>
            <Part label="Rate" value={`${formatCents(repairRateCentsPerSqft)} / sqft`} />
            <span className="repair-op" aria-hidden="true">=</span>
            <Part
              className="repair-total-value"
              label="Total Repair Estimate"
              value={repairsCents !== null ? formatCents(repairsCents) : '—'}
            />
          </>
        )}
      </div>

      {sqft === null && !usingEstimate && (
        <p className="small notice warn">
          No square footage is recorded, so a rate-based estimate cannot be produced. Capture
          it on the call or from the listing and the number appears immediately.
        </p>
      )}

      {/* Standing at the standard rate is not an assessment finding, and the card says so —
          otherwise a number produced by nobody looking reads exactly like one produced by
          looking carefully. It also says which way the assessment would move it (D-114). */}
      {heldAtStandard && sqft !== null && !usingEstimate && (
        <p className="small notice">
          Priced at the <strong>standard {formatCents(standardRepairRateCentsPerSqft)}/sqft</strong>
          {severity.assessed
            ? ` — Upgrade Needs puts this property at ${formatCents(recommendedRepairRateCentsPerSqft)}/sqft,`
              + ' which is lighter than standard, so the standard holds.'
            : ' — nothing has been marked in Upgrade Needs yet, so this is an assumption, not a finding.'}
          {' '}Marking what the property needs can only push it higher; drag the slider yourself
          if it is genuinely lighter than standard.
        </p>
      )}

      {/* A zero here is the one estimate that flatters the deal: no repair deduction means
          the highest MAO the formula can produce. The scale starts at $0 by design, so the
          card has to say out loud that this is an absence of evidence, not a finding. */}
      {sqft !== null && repairRateCentsPerSqft === 0 && !usingEstimate && (
        <p className="small notice warn">
          At $0/sqft this offer assumes <strong>no repair cost</strong> — the highest MAO the
          formula can return. Only a manual override reaches it; press
          {' '}<em>Follow recommendation</em> to go back to the standard
          {' '}{formatCents(standardRepairRateCentsPerSqft)}/sqft, or mark what the property
          needs in Upgrade Needs, before treating the number as an offer.
        </p>
      )}
    </section>
  );
}

function Part({ label, value, className = '' }: {
  label: string; value: string; className?: string;
}) {
  return (
    <span className={`repair-part ${className}`.trim()}>
      <span className="small muted">{label}</span>
      <strong>{value}</strong>
    </span>
  );
}
