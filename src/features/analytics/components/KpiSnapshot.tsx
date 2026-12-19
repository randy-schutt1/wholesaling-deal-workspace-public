/**
 * The 30-second read: eight tiles, each with its denominator underneath and its change
 * against the previous equivalent period.
 *
 * Tiles do not navigate. Every other KPI row in this workspace links to the records behind
 * the number, and that is right where the number is a queue — but a dial count is not a queue,
 * and a tile that jumped to a filtered list would be answering a question the operator did not
 * ask. Drilling down happens in the breakdown table, deliberately, one dimension at a time.
 */

import type { Kpi } from '../kpis';
import { count, delta, money, pct } from '../format';
import { Icon } from '../../../components/icons';

const TREND_ICON = { UP: 'arrow-up', DOWN: 'arrow-down', FLAT: 'minus' } as const;

function valueOf(kpi: Kpi): string {
  if (kpi.format === 'RATE') return pct(kpi.value);
  if (kpi.format === 'CURRENCY') return money(kpi.value);
  return count(kpi.value);
}

export function KpiSnapshot({ kpis, compare }: { kpis: Kpi[]; compare: boolean }) {
  return (
    <div className="kpi-row" role="list" aria-label="Headline metrics">
      {kpis.map((kpi) => {
        const d = delta(kpi.value, compare ? kpi.previous : null, kpi.format);
        return (
          <div className="card kpi-card" role="listitem" key={kpi.key} title={kpi.definition}>
            <span className="kpi-label">{kpi.label}</span>
            <span className="kpi-value">{valueOf(kpi)}</span>
            <span className="kpi-hint">{kpi.hint}</span>
            {compare && (
              <span className={`kpi-delta tone-${d.tone.toLowerCase()}`}>
                <Icon name={TREND_ICON[d.direction]} size={12} strokeWidth={2.1} />
                {d.label}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
