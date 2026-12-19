/**
 * The decision, kept on screen (D-081).
 *
 * ARV, repairs, MAO and the offer actually made are what every mode is ultimately about, and
 * before this they lived inside one panel: reading comps, talking to a buyer or logging a
 * follow-up all meant losing sight of the number the work is for. The bar sticks under the top
 * bar so the decision travels with the operator through all five modes.
 *
 * Two rules it exists to keep:
 *   - Every figure says where it came from. A number with no stated basis is how a quote
 *     nobody can defend reaches a buyer.
 *   - Missing evidence stays visible as missing. A provisional ARV still drives the offer —
 *     that is precisely why it is called out rather than shown quietly alongside real ones.
 *
 * Read-only by design. Analysis owns these numbers; a second place to edit them is how two
 * screens start disagreeing about what the deal is.
 */

import type { Property } from '../../../domain/types';
import { useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { formatCents } from '../../../domain/money';
import { loadSavedDealNumbers } from '../../../services/dealWorkspaceService';
import { formatDate } from '../../../utils/util';

function Figure({ label, value, basis, flag }: {
  label: string; value: string; basis: string; flag?: boolean;
}) {
  return (
    <div className="wk-sum-figure">
      <span className="wk-sum-label">{label}</span>
      <span className="wk-sum-value">{value}</span>
      <span className={`wk-sum-basis${flag ? ' provisional' : ''}`}>{basis}</span>
    </div>
  );
}

export default function DealSummaryBar({ property, operatorId }: {
  property: Property;
  operatorId: string;
}) {
  // Keyed on `updatedAt`, not just the id: sqft and the asking price are property facts, and
  // the ARV falls back to the asking price when nothing better exists. An id-only key held the
  // first answer for the life of the record, so editing sqft left "No sqft on file" on screen
  // with the new value already in the database. `properties` is watched for the same reason —
  // the figures here are not drawn from the deal state alone.
  const { data: numbers } = useQuery(
    () => loadSavedDealNumbers(property, operatorId),
    [property.id, property.updatedAt, operatorId],
    ['properties', 'dealWorkspaceStates', 'comps', 'valuationInputs', 'analysisRuns'],
  );

  const { data: offer } = useQuery(async () => {
    const offers = (await repos.offerEvents.getAll())
      .filter((o) => o.propertyId === property.id && o.direction === 'OUTBOUND'
        && (o.kind === 'OFFER' || o.kind === 'COUNTER'))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    return offers[0] ?? null;
  }, [property.id], ['offerEvents']);

  if (!numbers) return null;

  return (
    <div className="wk-summary" aria-label="Deal summary">
      <Figure
        label="ARV"
        value={numbers.arv.cents === null ? '—' : formatCents(numbers.arv.cents)}
        basis={numbers.arv.provisional ? `Provisional — ${numbers.arv.label}` : numbers.arv.label}
        flag={numbers.arv.provisional || numbers.arv.cents === null}
      />
      <Figure
        label="Repairs"
        value={numbers.repairsCents === null ? '—' : formatCents(numbers.repairsCents)}
        basis={numbers.sqft === null
          ? 'No sqft on file'
          : `${formatCents(numbers.repairRateCentsPerSqft)}/sqft × ${numbers.sqft.toLocaleString()}`}
        flag={numbers.repairsCents === null}
      />
      <Figure
        label="MAO"
        value={numbers.mao.maoCents === null ? '—' : formatCents(numbers.mao.maoCents)}
        basis={numbers.mao.maoCents === null
          ? 'Needs ARV and repairs'
          : `Fee ${formatCents(numbers.assignmentFeeCents)}`}
        flag={numbers.mao.maoCents === null}
      />
      <Figure
        label="Offer made"
        value={offer?.amountCents == null ? '—' : formatCents(offer.amountCents)}
        basis={offer ? `${offer.kind === 'COUNTER' ? 'Counter' : 'Offer'} ${formatDate(offer.occurredAt)}` : 'None recorded'}
      />
    </div>
  );
}
