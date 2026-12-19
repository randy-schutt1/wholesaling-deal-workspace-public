/**
 * The right-hand pane: everything about the selected buyer, in the order an operator reads it
 * before deciding what to send them.
 *
 *   Who they are and what to do → how to reach them → is this buyer worth the deal →
 *   what exactly do they buy / what will they accept / how do I reach them →
 *   what has happened → what matches right now → what they actually bought → my notes.
 *
 * This component composes; it does not fetch. Every card gets a slice of state and a
 * callback, so the page owns the data and the cards stay independently testable.
 */

import type { Buyer, BuyerActivity, BuyerContact, BuyerTransaction, Operator } from '../../../domain/types';
import type {
  BuyerListRow, BuyerPropertySummary, BuyerPurchaseSummary, BuyingCapacityReading,
} from '../../../domain/buyer';
import { BuyerProfileHeader, type BuyerProfileActions } from './BuyerProfileHeader';
import { BuyerContactCards } from './BuyerContactCards';
import { BuyerMetricCards } from './BuyerMetricCards';
import { BuyBoxCard, BuyerCommunicationCard, BuyerCriteriaCard } from './DetailCards';
import { BuyerActivityFeed } from './BuyerActivityFeed';
import { MatchedPropertiesCard } from './MatchedPropertiesCard';
import { PurchaseHistoryCard } from './PurchaseHistoryCard';
import { RecordedPurchasesCard, VerifiedActivityCard } from './IntelCards';
import { BuyerNotes } from './BuyerNotes';

export function BuyerProfile({
  buyer, row, contacts, reading, matched, purchases, transactions, activity, operators, actions,
  onOpenProperty, onSendDeal, onRecordResponse, onLinkProperty, onSaveNotes,
}: {
  buyer: Buyer;
  row: BuyerListRow;
  contacts: BuyerContact[];
  reading: BuyingCapacityReading;
  matched: BuyerPropertySummary[];
  purchases: BuyerPurchaseSummary[];
  /** Deed-backed purchases from the research pipeline; [] for a hand-entered buyer. */
  transactions: BuyerTransaction[];
  activity: BuyerActivity[];
  operators: Operator[];
  actions: BuyerProfileActions;
  onOpenProperty: (propertyId: string) => void;
  onSendDeal: (item: BuyerPropertySummary) => void;
  onRecordResponse: (item: BuyerPropertySummary) => void;
  onLinkProperty: () => void;
  onSaveNotes: (notes: string) => Promise<void>;
}) {
  const operatorName = (id: string) =>
    operators.find((o) => o.id === id)?.name ?? id ?? 'Unknown';

  // Addresses come from the matched list rather than a second lookup: an activity about a
  // property that no longer matches still shows the event, just without a link to click.
  const propertyLabel = (id: string) => (
    matched.find((m) => m.propertyId === id)?.address
    ?? purchases.find((p) => p.propertyId === id)?.address
    ?? ''
  );

  const blocked = buyer.status === 'DO_NOT_CONTACT';
  const canCall = contacts.some((c) => !!(c.mobilePhone || c.phone || c.officePhone));
  const canEmail = contacts.some((c) => !!(c.email || c.secondaryEmail)) || !!buyer.acquisitionsEmail;

  return (
    <div className="rl-profile">
      <BuyerProfileHeader
        buyer={buyer} canCall={canCall} canEmail={canEmail} actions={actions}
      />

      <BuyerContactCards
        buyer={buyer}
        contacts={contacts}
        onCallClicked={actions.onCall}
        onEmailClicked={actions.onEmail}
      />

      <BuyerMetricCards row={row} reading={reading} />

      {buyer.intel && <VerifiedActivityCard intel={buyer.intel} />}

      <div className="rl-grid-3">
        <BuyBoxCard buyer={buyer} />
        <BuyerCriteriaCard buyer={buyer} />
        <BuyerCommunicationCard buyer={buyer} contacts={contacts} />
      </div>

      <div className="rl-grid-3">
        <BuyerActivityFeed
          events={activity}
          operatorName={operatorName}
          propertyLabel={propertyLabel}
          onOpenProperty={onOpenProperty}
        />
        <MatchedPropertiesCard
          items={matched}
          blocked={blocked}
          onOpenProperty={onOpenProperty}
          onSendDeal={onSendDeal}
          onRecordResponse={onRecordResponse}
          onLink={onLinkProperty}
        />
        {/* Keyed on the buyer so walking to the next one remounts the box with a fresh
            autosave baseline. Without the key the hook compares the new buyer's notes against
            the previous buyer's snapshot, reads that as an edit, and reports "Saved" for a
            write that never had to happen — the one thing the status line must never do. */}
        <BuyerNotes
          key={buyer.id}
          buyerId={buyer.id}
          notes={buyer.notes}
          updatedAt={buyer.updatedAt}
          onSave={onSaveNotes}
        />
      </div>

      <PurchaseHistoryCard items={purchases} onOpenProperty={onOpenProperty} />

      {(buyer.intel || transactions.length > 0) && (
        <RecordedPurchasesCard items={transactions} />
      )}
    </div>
  );
}
