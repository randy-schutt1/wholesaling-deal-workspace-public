/**
 * The List view mode.
 *
 * The same rows the split view filters, laid out as a table for the times the question is
 * "who have I got" rather than "tell me about this one". Clicking a row switches back to
 * Profile with that agent selected, so the two modes are two views of one selection rather
 * than two screens.
 */

import type { RealtorListRow } from '../../domain/realtor';
import { formatResponseMinutes, relativeTime, specialtySummary } from '../../domain/realtor';
import { AgentTypeBadge, RealtorAvatar, StatusBadge } from './components/realtorBits';
import { scoreLabel } from './components/realtorBits';

export function RealtorTableView({ rows, selectedId, onSelect }: {
  rows: RealtorListRow[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  if (rows.length === 0) {
    return (
      <div className="rl-table-card">
        <div className="rl-empty">
          <h3>No realtors match these filters</h3>
          <p>Clear a filter, or add an agent with + Add Realtor.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="rl-table-card">
      <div className="rl-table-scroll">
        <table className="rl-table">
          <thead>
            <tr>
              <th scope="col">Realtor</th>
              <th scope="col">Brokerage</th>
              <th scope="col">Markets</th>
              <th scope="col">Specialties</th>
              <th scope="col">Type</th>
              <th scope="col">Status</th>
              <th scope="col">Investor</th>
              <th scope="col">Deals</th>
              <th scope="col">Response</th>
              <th scope="col">Last Activity</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                aria-selected={row.id === selectedId}
                onClick={() => onSelect(row.id)}
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(row.id); } }}
              >
                <td>
                  <span className="rl-table-name">
                    <RealtorAvatar name={row.displayName} avatarUrl={row.avatarUrl} />
                    <strong>{row.displayName}</strong>
                  </span>
                </td>
                <td>{row.brokerageName || <span className="muted">—</span>}</td>
                <td>{row.markets.join(', ') || <span className="muted">—</span>}</td>
                <td>
                  {specialtySummary(row.specialties, row.propertyTypes) || <span className="muted">—</span>}
                </td>
                <td>{row.primaryAgentType ? <AgentTypeBadge type={row.primaryAgentType} /> : <span className="muted">—</span>}</td>
                <td><StatusBadge status={row.status} /></td>
                <td>{scoreLabel(row.investorFriendlyScore)}</td>
                <td>
                  {/* The recorded count when there is one; otherwise the link count, marked
                      so a linked-properties number is never read as a closed-deal number. */}
                  {row.dealsTogether !== null
                    ? row.dealsTogether
                    : <span className="muted" title="Properties linked — no deal count recorded">{row.relatedPropertyCount}*</span>}
                </td>
                <td>
                  {row.averageResponseMinutes === null
                    ? <span className="muted">—</span>
                    : formatResponseMinutes(row.averageResponseMinutes)}
                </td>
                <td>{relativeTime(row.lastActivityAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
