/**
 * What this buyer has ACTUALLY bought.
 *
 * The counterweight to the buy box. The buy box is what a buyer SAYS they buy; this card is
 * what they closed on. When the two disagree — a "SFR only, $90k–$300k" buyer with three
 * closed duplexes at $340k — the closed rows are the stronger evidence, and an operator
 * should be able to see that without leaving the profile.
 *
 * Nothing here is inferred. A row exists only when a relationship reached CLOSED, and a
 * missing price or fee renders as an em dash rather than a zero.
 */

import type { BuyerPurchaseSummary } from '../../../domain/buyer';
import { propertyTypeShortLabel } from '../../../domain/buyer';
import { formatCents } from '../../../domain/money';
import { formatDate } from '../../../utils/util';

export function PurchaseHistoryCard({ items, onOpenProperty }: {
  items: BuyerPurchaseSummary[];
  onOpenProperty: (propertyId: string) => void;
}) {
  return (
    <section className="rl-card">
      <div className="rl-card-head">
        <h3>Purchase History</h3>
        {items.length > 0 && (
          <span className="rl-card-note">
            {items.length} closed with us
          </span>
        )}
      </div>

      {items.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Nothing closed with this buyer yet. Once a deal reaches Closed it appears here — and
          what they actually bought is stronger evidence than what their buy box claims.
        </p>
      ) : (
        <div className="rl-related-scroll">
          <table className="rl-related">
            <thead>
              <tr>
                <th scope="col">Property</th>
                <th scope="col">Closed</th>
                <th scope="col">Price</th>
                <th scope="col">Our Fee</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.relationshipId}>
                  <td>
                    <button
                      type="button" className="rl-related-address"
                      onClick={() => onOpenProperty(item.propertyId)}
                      title="Open this property's Deal Workspace"
                    >
                      <strong>{item.address}</strong>
                      <small>
                        {item.locality}
                        {' · '}
                        {propertyTypeShortLabel(item.propertyType)}
                      </small>
                    </button>
                  </td>
                  <td className="small">
                    {item.closedAt ? formatDate(item.closedAt) : <span className="muted">—</span>}
                  </td>
                  <td className="rl-related-fee">
                    {item.purchasePriceCents === null
                      ? <span className="muted">—</span>
                      : formatCents(item.purchasePriceCents)}
                  </td>
                  <td className="rl-related-fee">
                    {item.assignmentFeeCents === null
                      ? <span className="muted">—</span>
                      : formatCents(item.assignmentFeeCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
