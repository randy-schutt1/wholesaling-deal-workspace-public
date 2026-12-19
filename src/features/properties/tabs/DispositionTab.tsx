/**
 * Disposition — who buys this, at the number this deal actually works at (D-080).
 *
 * Matched buyers used to close the economics column inside the Call Workspace, deliberately:
 * the ARV, repairs and fee above are the exact figures each buy box is scored against, so
 * "what is it worth" and "who buys it at that" were read in one eye-line. That adjacency is
 * kept by `DealSummaryBar`, which is sticky above every mode (D-081) — this panel carried its
 * own copy of the figures for one commit, and no longer needs to.
 */

import type { Property } from '../../../domain/types';
import PropertyBuyersCard from '../workspace/PropertyBuyersCard';

export default function DispositionTab({ property, operatorId }: {
  property: Property;
  operatorId: string;
}) {
  return (
    <div className="disposition-tab">
      <PropertyBuyersCard propertyId={property.id} operatorId={operatorId} />
    </div>
  );
}
