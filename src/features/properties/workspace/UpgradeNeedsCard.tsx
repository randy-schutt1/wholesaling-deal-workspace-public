// Upgrade Needs — which major components the operator believes need work.
//
// The heading is deliberately "Upgrade Needs", not "Upgrade Needs Score": the primary act is
// identifying components, and the severity dial is a consequence of that, not an independent
// grade. The dial exists to show which way the repair profile is moving while the seller
// talks, and it feeds the recommended $/sqft — it never locks the repair slider.

import {
  SEVERITY_BANDS, UPGRADE_CATEGORIES, type UpgradeCategory,
} from '../../../domain/upgradeNeeds';
import type { UpgradeSeverity } from '../../../domain/upgradeNeeds';
import { formatCents } from '../../../domain/money';

export default function UpgradeNeedsCard({
  selection, sources, severity, recommendedRateCents, standardRateCents, onToggle,
}: {
  selection: Record<string, boolean>;
  sources: Record<string, string>;
  severity: UpgradeSeverity;
  recommendedRateCents: number;
  /** The standard rate that floors the recommendation (D-114). */
  standardRateCents: number;
  onToggle: (category: UpgradeCategory, needed: boolean) => void;
}) {
  const half = Math.ceil(UPGRADE_CATEGORIES.length / 2);
  const columns = [UPGRADE_CATEGORIES.slice(0, half), UPGRADE_CATEGORIES.slice(half)];

  return (
    <section className="card upgrade-card">
      <div className="row between card-head">
        <h2>Upgrade Needs</h2>
        <span className="small muted">{severity.checkedCount} of {severity.totalCount} marked</span>
      </div>
      <div className="upgrade-body">
        <RepairSeverityIndicator
          severity={severity}
          recommendedRateCents={recommendedRateCents}
          standardRateCents={standardRateCents}
        />
        <div className="upgrade-columns">
          {columns.map((column, i) => (
            <ul key={i} className="upgrade-list">
              {column.map((category) => (
                <UpgradeNeedItem
                  key={category.id}
                  category={category}
                  checked={!!selection[category.id]}
                  source={sources[category.id] ?? ''}
                  onToggle={(needed) => onToggle(category, needed)}
                />
              ))}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}

export function UpgradeNeedItem({ category, checked, source, onToggle }: {
  category: UpgradeCategory;
  checked: boolean;
  source: string;
  onToggle: (needed: boolean) => void;
}) {
  return (
    <li className={`upgrade-item${checked ? ' checked' : ''}`}>
      <label>
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked)}
          aria-describedby={`upg-w-${category.id}`}
        />
        <span className="upgrade-label">{category.label}</span>
      </label>
      <span id={`upg-w-${category.id}`} className="sr-only">
        Cost weight {category.weight}. {category.rationale}
      </span>
      {checked && source && <span className="upgrade-source small muted" title={source}>{source}</span>}
    </li>
  );
}

/**
 * The severity dial. The arc is the score; the words underneath are what the operator
 * actually reads. Both are derived from the ticks — nothing here is separately editable.
 */
export function RepairSeverityIndicator({ severity, recommendedRateCents, standardRateCents }: {
  severity: UpgradeSeverity;
  recommendedRateCents: number;
  /** The floor under the recommendation. Defaults to none, for callers with no deal state. */
  standardRateCents?: number;
}) {
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const filled = (severity.score / 100) * circumference;

  // Zero ticks is not a light rehab, it is an unexamined one. Labelling it "Very Light"
  // would read as a finding, and with the scale now starting at $0 that finding is worth
  // the whole repair line of the offer.
  const caption = severity.assessed ? severity.label : 'Not assessed';

  // The dial shows the rate the DEAL IS PRICED AT, not the raw recommendation, so this card
  // and the repair card can never show two different numbers for the same property. When the
  // standard is what is holding it up, the caption says so rather than letting an assumption
  // pass for an assessment result (D-114).
  const standard = standardRateCents ?? 0;
  const appliedRateCents = Math.max(standard, recommendedRateCents);
  const atStandard = standard > 0 && recommendedRateCents < standard;

  return (
    <div className={`severity-dial band-${severity.assessed ? severity.band : 'NONE'}`}>
      <svg viewBox="0 0 120 120" role="img"
        aria-label={severity.assessed
          ? `Repair severity ${severity.score} out of 100 — ${severity.label}`
          : 'Repair severity not assessed — nothing marked yet'}>
        <circle className="dial-track" cx="60" cy="60" r={radius} />
        <circle
          className="dial-fill"
          cx="60" cy="60" r={radius}
          strokeDasharray={`${filled} ${circumference - filled}`}
          strokeDashoffset={circumference / 4}
        />
        <text className="dial-score" x="60" y="58" textAnchor="middle">{severity.score}</text>
        <text className="dial-outof" x="60" y="76" textAnchor="middle">/100</text>
      </svg>
      <div className="severity-caption">
        <strong>{caption}</strong>
        <span className="small muted">repair level</span>
        <span
          className="small severity-rate"
          title={atStandard
            ? `This assessment implies ${formatCents(recommendedRateCents)}/sqft; the standard `
              + `${formatCents(standard)}/sqft is higher, so the deal is priced at the standard.`
            : undefined}
        >
          → {formatCents(appliedRateCents)} / sqft{atStandard ? ' standard' : ''}
        </span>
      </div>
      <ol className="severity-scale" aria-hidden="true">
        {SEVERITY_BANDS.map((b) => (
          <li key={b.band} className={severity.assessed && b.band === severity.band ? 'active' : ''}>
            {b.label}
          </li>
        ))}
      </ol>
    </div>
  );
}
