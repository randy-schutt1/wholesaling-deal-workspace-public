/**
 * Best Opportunities — the "which deals are most promising?" answer.
 *
 * Ranked by deal score. Every row routes to that property's Deal Workspace; the dashboard
 * deliberately holds no analysis form of its own. A missing value renders as an em dash
 * rather than a zero: unknown and zero are different facts about a deal.
 */

import { useNavigate } from 'react-router-dom';
import type { Opportunity } from '../../../domain/dashboard';
import { formatCents } from '../../../domain/money';
import { ScoreBadge } from '../../../components/ScoreBadge';
import { StatusBadge, toneForStage } from '../../../components/StatusBadge';
import { PropertyThumbnail } from '../../../components/PropertyThumbnail';

function money(cents: number | null): string {
  return cents === null ? '—' : formatCents(cents);
}

export function OpportunitiesTable({ opportunities, limit = 4 }: {
  opportunities: Opportunity[]; limit?: number;
}) {
  const navigate = useNavigate();
  const rows = opportunities.slice(0, limit);

  return (
    <section className="card opportunities-card" aria-labelledby="opportunities-heading">
      <div className="card-head">
        <h3 id="opportunities-heading">Best Opportunities</h3>
        <button type="button" className="link-btn" onClick={() => navigate('/properties')}>
          View all
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="card-empty">
          No scored opportunities yet. Add asking price, comps and a repair estimate to a
          property and it will rank here.
        </p>
      ) : (
        <div className="table-scroll">
          <table className="dash-table opportunities-table">
            <thead>
              <tr>
                <th scope="col" className="col-rank">Rank</th>
                <th scope="col">Property</th>
                <th scope="col">Stage</th>
                <th scope="col" className="num">Asking</th>
                <th scope="col" className="num">Est. Offer</th>
                <th scope="col" className="num">Pot. Fee</th>
                <th scope="col" className="num">Score</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr
                  key={o.propertyId}
                  className="clickable"
                  tabIndex={0}
                  role="link"
                  aria-label={`${o.address1}, ${o.cityState}. Rank ${o.rank}, score ${o.score.value}. Open deal workspace.`}
                  onClick={() => navigate(`/properties/${o.propertyId}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`/properties/${o.propertyId}`);
                    }
                  }}
                >
                  <td className="col-rank"><span className="rank-chip">{o.rank}</span></td>
                  <td>
                    <span className="opp-property">
                      <PropertyThumbnail src={o.thumbnailUrl} seed={o.address1} alt={o.address1} size="sm" />
                      <span className="opp-address">
                        <span className="opp-street">{o.address1}</span>
                        <span className="opp-city">{o.cityState}</span>
                      </span>
                    </span>
                  </td>
                  <td><StatusBadge label={o.stageLabel} tone={toneForStage(o.stage)} /></td>
                  <td className="num">{money(o.askingCents)}</td>
                  <td className="num">{money(o.estimatedOfferCents)}</td>
                  <td className={`num${o.potentialFeeCents !== null ? ' fee-positive' : ''}`}>
                    {money(o.potentialFeeCents)}
                  </td>
                  <td className="num"><ScoreBadge score={o.score} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
