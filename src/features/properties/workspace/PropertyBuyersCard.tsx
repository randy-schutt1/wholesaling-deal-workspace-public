/**
 * Matched Buyers — who wants THIS property.
 *
 * The disposition half of the marketplace, and the mirror image of the Matched Properties
 * card on a buyer's profile. It sits at the foot of the economics column on purpose: the
 * numbers above it — ARV, repairs, MAO, the estimated fee — are exactly what each buyer's box
 * is scored against, so "what is this worth" and "who buys it at that number" are read in one
 * eye-line rather than on two screens.
 *
 * Every status here belongs to the buyer/property PAIR, never to the property. Atlas passing
 * says nothing about what Sunrise thinks, and both positions survive side by side — that is
 * the whole reason `BuyerPropertyRelationship` exists rather than a `property.buyerId`.
 *
 * These are references to canonical `Buyer` records, not copies. The name, box and status
 * shown here are whatever the Buyers screen last saved; there is no second copy on the
 * property to go stale.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import '../../buyers/buyers.css';
import '../../realtors/realtors.css';
import type { Buyer, BuyerPropertyRelationship } from '../../../domain/types';
import type { BuyerPropertySummary } from '../../../domain/buyer';
import { buyerDisplayName, compactPriceRange } from '../../../domain/buyer';
import { AUTO_MATCH_THRESHOLD, type MatchResult } from '../../../domain/buyerMatch';
import type { PropertyListRow } from '../../../domain/propertyList';
import { useQuery } from '../../../app/hooks';
import { loadMatchedBuyersForProperty, type PropertyBuyerMatch } from '../../../services/buyerListService';
import {
  BuyerLogo, BuyerTierBadge, BuyerStatusBadge, DealStatusBadge, MatchScore,
} from '../../buyers/components/buyerBits';
import { SendDealModal } from '../../buyers/actions/SendDealModal';
import { RecordResponseModal } from '../../buyers/actions/RecordResponseModal';

/**
 * The shape both dialogs already speak, built from this side of the join.
 *
 * The buyer's own card builds the same object from the buyer's point of view; assembling it
 * here rather than giving the dialogs a second input shape is what keeps Send Deal behaving
 * identically whichever screen it is opened from.
 */
function toSummary(
  property: PropertyListRow, match: MatchResult, relationship: BuyerPropertyRelationship | undefined,
): BuyerPropertySummary {
  return {
    relationshipId: relationship?.id ?? '',
    propertyId: property.id,
    address: property.address1 || property.fullAddress || '(no address)',
    locality: [property.city, property.state].filter(Boolean).join(', ')
      + (property.zip ? ` ${property.zip}` : ''),
    stage: property.pipelineStage,
    estimatedFeeCents: property.estimatedAssignmentFeeCents,
    askingPriceCents: property.askingPriceCents,
    arvCents: property.arvCents,
    status: relationship?.status ?? 'NOT_SENT',
    // A stored relationship keeps the score it was acted on with, including a manual link's
    // null. Only a fresh suggestion shows today's number.
    matchScore: relationship ? relationship.matchScore : match.score,
    matchReasons: relationship && relationship.matchReasons.length > 0
      ? relationship.matchReasons
      : match.reasons,
    matchBasis: relationship?.matchBasis ?? 'AUTOMATIC',
    manual: relationship?.matchBasis === 'MANUAL',
    sentAt: relationship?.sentAt ?? '',
    respondedAt: relationship?.respondedAt ?? '',
    passedReason: relationship?.passedReason ?? '',
    updatedAt: relationship?.updatedAt ?? property.updatedAt,
  };
}

type Dialog =
  | { kind: 'NONE' }
  | { kind: 'SEND'; buyer: Buyer; item: BuyerPropertySummary; email: string }
  | { kind: 'RECORD'; buyer: Buyer; item: BuyerPropertySummary };

export default function PropertyBuyersCard({ propertyId, operatorId }: {
  propertyId: string;
  operatorId: string;
}) {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog>({ kind: 'NONE' });

  const { data, loading } = useQuery(
    () => loadMatchedBuyersForProperty(propertyId),
    [propertyId],
    // Matching is recomputed on read, so it has to re-run when either side moves: the buy
    // boxes, the pairs, or the analysis that produces this property's ARV and fee.
    ['buyers', 'buyerContacts', 'buyerPropertyRelationships', 'properties',
      'recommendedOffers', 'analysisRuns', 'comps', 'repairEstimates', 'valuationInputs'],
  );

  const property = data?.property;
  const matches = data?.matches ?? [];
  const recommended = data?.recommended ?? [];
  const totalBuyers = data?.totalBuyers ?? 0;
  const live = matches.filter((m) => m.relationship && m.relationship.status !== 'NOT_SENT').length;

  const recommendedPosition = new Map(recommended.map((m, i) => [m.buyer.id, i + 1]));

  const row = ({ buyer, match, relationship, email, fit }: PropertyBuyerMatch) => {
    const name = buyerDisplayName(buyer);
    const summary = property ? toSummary(property, match, relationship) : null;
    const sent = !!relationship && relationship.status !== 'NOT_SENT';
    const blocked = buyer.status === 'DO_NOT_CONTACT';
    const band = compactPriceRange(
      buyer.buyBox?.minPurchasePriceCents ?? null,
      buyer.buyBox?.maxPurchasePriceCents ?? null,
    );
    const closed = buyer.dealsClosed ?? 0;
    const position = recommendedPosition.get(buyer.id);

    return (
      <div className={`by-property-row${position ? ' by-rec-row' : ''}`} key={buyer.id}
        data-recommended={position ? 'true' : undefined}>
        <span className="by-rec-position" aria-label={position ? `Contact first, #${position}` : undefined}>
          {position ?? ''}
        </span>
        <BuyerLogo name={name} logoUrl={buyer.logoUrl} />
        <span className="by-property-row-text">
          <button
            type="button" className="by-property-row-name"
            onClick={() => navigate(`/buyers?buyer=${encodeURIComponent(buyer.id)}`)}
            title="Open this buyer's profile"
          >
            {name}
          </button>
          <span className="by-property-row-sub">
            <MatchScore score={summary?.matchScore ?? match.score} manual={summary?.manual} />
            {buyer.intel && <BuyerTierBadge tier={buyer.intel.tier} compact />}
            {buyer.intel && buyer.intel.verifiedPurchases > 0 && (
              <span className="by-closed-note" title={`Deed-verified purchases in your target ZIPs${buyer.intel.latestVerifiedPurchaseAt ? `, latest ${buyer.intel.latestVerifiedPurchaseAt}` : ''}`}>
                · {buyer.intel.verifiedPurchases} verified {buyer.intel.verifiedPurchases === 1 ? 'purchase' : 'purchases'}
              </span>
            )}
            {fit === 'WEAKER' && (
              <span className="by-match-score weaker" title={match.score === null
                ? 'Their buy box only says where they buy — this property is there. Ask for the rest of their criteria.'
                : `Under the ${AUTO_MATCH_THRESHOLD}% auto-match line — a weaker fit`}>
                {match.score === null ? 'Area only' : 'Weaker fit'}
              </span>
            )}
            {closed > 0 && (
              <span className="by-closed-note" title="Deals recorded as closed with this buyer — this is what moves them up the list">
                · closed {closed} with you
              </span>
            )}
            {band && <> · {band}</>}
            {relationship?.status === 'PASSED' && relationship.passedReason && (
              <> · passed: {relationship.passedReason.replace(/_/g, ' ').toLowerCase()}</>
            )}
          </span>
        </span>

        {sent
          ? <DealStatusBadge status={relationship!.status} />
          : <BuyerStatusBadge status={buyer.status} />}

        {summary && (sent ? (
          <button
            type="button" className="rl-related-action update"
            onClick={() => setDialog({ kind: 'RECORD', buyer, item: summary })}
            title="Record what this buyer said about this property"
          >
            Record
          </button>
        ) : (
          <button
            type="button" className="rl-related-action send"
            disabled={blocked}
            onClick={() => setDialog({ kind: 'SEND', buyer, item: summary, email })}
            title={blocked
              ? 'This buyer is marked do-not-contact — sending is suppressed'
              : 'Prepare a deal package for this buyer'}
          >
            Send Deal
          </button>
        ))}
      </div>
    );
  };

  return (
    <section className="card rl-property-card">
      <div className="row between card-head">
        <h2>Matched Buyers</h2>
        <button type="button" className="link-btn" onClick={() => navigate('/buyers')}>
          Open Buyers
        </button>
      </div>

      {loading && matches.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>Matching buy boxes…</p>
      ) : matches.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          {totalBuyers === 0
            ? 'No buyers on file yet. Add cash buyers with their buy boxes and the ones who '
              + 'want this property will appear here automatically.'
            : `${totalBuyers === 1
              ? 'Your one buyer’s buy box does not fit'
              : `None of your ${totalBuyers} buyers’ buy boxes fit`} this property — wrong `
              + 'market, type, or outside their price band. Add this property to a buyer by '
              + 'hand from their profile if you know better than their box does.'}
        </p>
      ) : (
        <>
          <p className="small muted" style={{ margin: '0 0 8px' }}>
            {live > 0 && <>{live} sent · </>}
            {/* The noun agrees with the total, the verb with the matched count: "1 of 1 buyer
                matches", "3 of 12 buyers match". */}
            {matches.length} of {totalBuyers} buyer{totalBuyers === 1 ? '' : 's'}
            {matches.length === 1 ? ' matches' : ' match'} this property
            {recommended.length > 0 && (
              <> · <span className="by-rec-legend">green</span> = contact first, ranked by fit, then deals closed with you</>
            )}
          </p>
          {/* One list. The recommended rows lead it, highlighted; the rest follow. It scrolls
              inside a fixed height rather than growing the card, so the economics column
              above stays where the eye left it. */}
          <div className="by-property-scroll" data-testid="buyer-matches">
            {matches.map((m) => row(m))}
          </div>
        </>
      )}

      {dialog.kind === 'SEND' && property && (
        <SendDealModal
          buyer={dialog.buyer}
          item={dialog.item}
          property={property}
          toEmail={dialog.email}
          operatorId={operatorId}
          onClose={() => setDialog({ kind: 'NONE' })}
          onDone={() => setDialog({ kind: 'NONE' })}
        />
      )}
      {dialog.kind === 'RECORD' && (
        <RecordResponseModal
          buyerName={buyerDisplayName(dialog.buyer)}
          item={dialog.item}
          operatorId={operatorId}
          onClose={() => setDialog({ kind: 'NONE' })}
          onDone={() => setDialog({ kind: 'NONE' })}
        />
      )}
    </section>
  );
}
