/**
 * The properties currently matching this buyer's box — the heart of the module.
 *
 * Each row is one side of a many-to-many pairing, not a `buyerId` copied onto a property: one
 * buyer appears here for dozens of properties, and one property appears on dozens of buyers'
 * cards with a DIFFERENT status on each. That is the whole point of
 * `BuyerPropertyRelationship`, and it is why Atlas can have passed on a house that Sunrise is
 * still walking through.
 *
 * Two kinds of row share this table and are visually distinguished:
 *   - **Suggestions** the matching engine produced, with a score. No relationship record
 *     exists yet; sending one creates it.
 *   - **Live pairs** an operator has already acted on, with a real status. These are pinned
 *     above the suggestions and never disappear because a buy box was edited afterwards.
 *
 * The Action column is a next step, not a status label: "Send Deal" when nothing has gone
 * out, "Sent" once it has, and a Record button to capture what the buyer said back. The
 * estimated fee is the same number the Properties table shows — it comes from the property
 * list service rather than being recomputed here, so the two cannot disagree.
 */

import type { BuyerPropertySummary } from '../../../domain/buyer';
import { STAGE_LABELS, STAGE_PHASE } from '../../../domain/stages';
import { formatCents } from '../../../domain/money';
import { Badge, DealStatusBadge, MatchScore, type Tone } from '../components/buyerBits';

/** Stage → badge tone, following the pipeline phase colours used on the board. */
const PHASE_TONE: Record<string, Tone> = {
  SOURCING: 'slate', CONTACT: 'amber', EVALUATION: 'blue', NEGOTIATION: 'purple',
  V2: 'slate', WON: 'green', LOST: 'red',
};

export function MatchedPropertiesCard({ items, onOpenProperty, onSendDeal, onRecordResponse, onLink, blocked }: {
  items: BuyerPropertySummary[];
  onOpenProperty: (propertyId: string) => void;
  /** Prepare and record a deal package for this pair. */
  onSendDeal: (item: BuyerPropertySummary) => void;
  /** Capture what the buyer said back — only offered once something has gone out. */
  onRecordResponse: (item: BuyerPropertySummary) => void;
  onLink: () => void;
  /** True for a do-not-contact buyer: sending is suppressed, viewing is not. */
  blocked: boolean;
}) {
  const suggestions = items.filter((i) => i.status === 'NOT_SENT').length;
  const live = items.length - suggestions;

  return (
    <section className="rl-card">
      <div className="rl-card-head">
        <h3>Matched Properties</h3>
        <button type="button" className="pp-link" onClick={onLink}>+ Add property</button>
      </div>

      {items.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          No properties match this buy box yet. Matching runs against every property in the
          workspace each time this screen loads — widen the box, add properties, or add one by
          hand.
        </p>
      ) : (
        <>
          <p className="small muted" style={{ margin: '0 0 8px' }}>
            {live > 0 && <>{live} in flight</>}
            {live > 0 && suggestions > 0 && ' · '}
            {suggestions > 0 && <>{suggestions} suggested by the buy box</>}
          </p>
          <div className="rl-related-scroll">
            <table className="rl-related">
              <thead>
                <tr>
                  <th scope="col">Address</th>
                  <th scope="col">Stage</th>
                  <th scope="col">Est. Fee</th>
                  <th scope="col">Match</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const sent = item.status !== 'NOT_SENT';
                  return (
                    <tr key={item.propertyId}>
                      <td>
                        <button
                          type="button" className="rl-related-address"
                          onClick={() => onOpenProperty(item.propertyId)}
                          title="Open this property's Deal Workspace"
                        >
                          <strong>{item.address}</strong>
                          <small>{item.locality}</small>
                        </button>
                      </td>
                      <td>
                        <Badge tone={PHASE_TONE[STAGE_PHASE[item.stage]] ?? 'slate'}>
                          {STAGE_LABELS[item.stage]}
                        </Badge>
                      </td>
                      <td className="rl-related-fee">
                        {/* Null is "not analysed yet", never $0 — a zero fee is a real and
                            very different claim about a deal. */}
                        {item.estimatedFeeCents === null
                          ? <span className="muted">—</span>
                          : formatCents(item.estimatedFeeCents)}
                      </td>
                      <td>
                        <MatchScore score={item.matchScore} manual={item.manual} />
                        {item.matchReasons.length > 0 && (
                          <span
                            className="rl-tile-hint" style={{ fontSize: 10 }}
                            title={item.matchReasons.join('\n')}
                          >
                            {item.matchReasons.length} reason{item.matchReasons.length === 1 ? '' : 's'}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="by-action-cell">
                          {sent ? (
                            <>
                              <button
                                type="button" className="rl-related-action update"
                                onClick={() => onRecordResponse(item)}
                                title="Record what the buyer said about this property"
                              >
                                Record response
                              </button>
                              <DealStatusBadge status={item.status} />
                            </>
                          ) : (
                            <button
                              type="button" className="rl-related-action send"
                              disabled={blocked}
                              onClick={() => onSendDeal(item)}
                              title={blocked
                                ? 'This buyer is marked do-not-contact — sending is suppressed'
                                : 'Prepare a deal package for this buyer'}
                            >
                              Send Deal
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
