/**
 * The properties this agent is connected to — the heart of the module.
 *
 * Each row is a many-to-many `RealtorPropertyRelationship`, not a `realtorId` copied onto a
 * property: one agent appears here for dozens of properties, and one property can list
 * several agents in different roles. The relationship type is shown because "listing agent"
 * and "sent me this off-market" are different reasons to be calling.
 *
 * The Action column is a next step, not a status label. "Send Deal" is what to do when we
 * have not spoken to this agent about this address yet; once we have, it becomes "Share
 * Update". The estimated fee is the same number the Properties table shows — it comes from
 * the property list service rather than being recomputed here, so the two cannot disagree.
 */

import type { RelatedPropertySummary } from '../../../domain/realtor';
import { RELATIONSHIP_TYPE_LABELS } from '../../../domain/realtor';
import { STAGE_LABELS, STAGE_PHASE } from '../../../domain/stages';
import { formatCents } from '../../../domain/money';
import { Badge, type Tone } from '../components/realtorBits';

/** Stage → badge tone, following the pipeline phase colours used on the board. */
const PHASE_TONE: Record<string, Tone> = {
  SOURCING: 'slate', CONTACT: 'amber', EVALUATION: 'blue', NEGOTIATION: 'purple',
  V2: 'slate', WON: 'green', LOST: 'red',
};

export function RelatedPropertiesCard({ items, onOpenProperty, onAction, onLink }: {
  items: RelatedPropertySummary[];
  onOpenProperty: (propertyId: string) => void;
  /** Starts the next step for this property — an email about it, prefilled. */
  onAction: (item: RelatedPropertySummary) => void;
  onLink: () => void;
}) {
  return (
    <section className="rl-card">
      <div className="rl-card-head">
        <h3>Related Properties</h3>
        <button type="button" className="pp-link" onClick={onLink}>+ Link property</button>
      </div>

      {items.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          No properties linked to this agent yet. Link one to track what you have discussed
          and what it is worth.
        </p>
      ) : (
        <div className="rl-related-scroll">
          <table className="rl-related">
            <thead>
              <tr>
                <th scope="col">Address</th>
                <th scope="col">Stage</th>
                <th scope="col">Est. Fee</th>
                <th scope="col">Action</th>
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
                        {RELATIONSHIP_TYPE_LABELS[item.relationshipType]}
                        {item.isPrimary ? ' · Primary' : ''}
                      </small>
                    </button>
                  </td>
                  <td>
                    <Badge tone={PHASE_TONE[STAGE_PHASE[item.stage]] ?? 'slate'}>
                      {STAGE_LABELS[item.stage]}
                    </Badge>
                  </td>
                  <td className="rl-related-fee">
                    {/* Null is "not analysed yet", never $0 — a zero fee is a real and very
                        different claim about a deal. */}
                    {item.estimatedFeeCents === null
                      ? <span className="muted">—</span>
                      : formatCents(item.estimatedFeeCents)}
                  </td>
                  <td>
                    <button
                      type="button"
                      className={`rl-related-action ${item.contacted ? 'update' : 'send'}`}
                      onClick={() => onAction(item)}
                      title={item.contacted
                        ? 'You have already discussed this property with this agent — send an update'
                        : 'Not yet discussed with this agent — send the deal'}
                    >
                      {item.contacted ? 'Share Update' : 'Send Deal'}
                    </button>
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
