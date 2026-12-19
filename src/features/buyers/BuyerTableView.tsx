/**
 * The List view mode.
 *
 * The same rows the split view filters, laid out as a table for the times the question is
 * "who have I got" rather than "tell me about this one". Clicking a row switches back to
 * Profile with that buyer selected, so the two modes are two views of one selection rather
 * than two screens.
 *
 * The columns are chosen for the disposition question: where they buy, at what price, whether
 * the money is real, and whether anything is matching them right now.
 */

import type { BuyerListRow } from '../../domain/buyer';
import { compactPriceRange, propertyTypeSummary, relativeTime } from '../../domain/buyer';
import { formatCents } from '../../domain/money';
import {
  BuyerLogo, BuyerStatusBadge, BuyerTypeBadge, ProofOfFundsBadge, capacityLabel,
} from './components/buyerBits';

export function BuyerTableView({ rows, selectedId, onSelect }: {
  rows: BuyerListRow[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  if (rows.length === 0) {
    return (
      <div className="rl-table-card">
        <div className="rl-empty">
          <h3>No buyers match these filters</h3>
          <p>Clear a filter, or add a buyer with + Add Buyer.</p>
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
              <th scope="col">Buyer</th>
              <th scope="col">Contact</th>
              <th scope="col">Markets</th>
              <th scope="col">Budget</th>
              <th scope="col">Types</th>
              <th scope="col">Buyer Type</th>
              <th scope="col">Status</th>
              <th scope="col">Proof of Funds</th>
              <th scope="col">Capacity</th>
              <th scope="col">Matches</th>
              <th scope="col">Closed</th>
              <th scope="col">Avg Fee</th>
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
                    <BuyerLogo name={row.displayName} logoUrl={row.logoUrl} />
                    <strong>{row.displayName}</strong>
                  </span>
                </td>
                <td>{row.primaryContactName || <span className="muted">—</span>}</td>
                <td>{row.markets.join(', ') || <span className="muted">—</span>}</td>
                <td>
                  {compactPriceRange(row.minPurchasePriceCents, row.maxPurchasePriceCents)
                    || <span className="muted">—</span>}
                </td>
                <td>{propertyTypeSummary(row.propertyTypes) || <span className="muted">—</span>}</td>
                <td>
                  {row.primaryBuyerType
                    ? <BuyerTypeBadge type={row.primaryBuyerType} />
                    : <span className="muted">—</span>}
                </td>
                <td><BuyerStatusBadge status={row.status} /></td>
                <td><ProofOfFundsBadge status={row.proofOfFundsStatus} /></td>
                <td>{capacityLabel(row.buyingCapacity)}</td>
                <td>{row.matchedPropertyCount}</td>
                <td>
                  {/* The recorded count when there is one; otherwise the count of closed
                      relationships, marked so it is never read as an operator's own figure. */}
                  {row.dealsClosed !== null
                    ? row.dealsClosed
                    : <span className="muted" title="Counted from closed deals in this workspace">{row.closedRelationshipCount}*</span>}
                </td>
                <td>
                  {row.averageAssignmentFeeCents === null
                    ? <span className="muted">—</span>
                    : formatCents(row.averageAssignmentFeeCents)}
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
