/**
 * The right-hand pane: everything about the selected agent, in the order an operator reads
 * it before picking up the phone.
 *
 *   Who they are and what to do → how to reach them → is this relationship worth it →
 *   where do they work / how do they work / how do I contact them → what has happened →
 *   what are we working together → my standing notes.
 *
 * This component composes; it does not fetch. Every card gets a slice of state and a
 * callback, so the page owns the data and the cards stay independently testable.
 */

import type { Operator, Realtor, RealtorActivity } from '../../../domain/types';
import type { InvestorFriendlyReading, RealtorListRow, RelatedPropertySummary } from '../../../domain/realtor';
import { RealtorProfileHeader, type RealtorProfileActions } from './RealtorProfileHeader';
import { RealtorContactCards } from './RealtorContactCards';
import { RealtorMetricCards } from './RealtorMetricCards';
import {
  CoverageSpecialtiesCard, RealtorCommunicationCard, WorkingPreferencesCard,
} from './DetailCards';
import { RealtorActivityFeed } from './RealtorActivityFeed';
import { RelatedPropertiesCard } from './RelatedPropertiesCard';
import { RealtorNotes } from './RealtorNotes';

export function RealtorProfile({
  realtor, row, reading, related, activity, operators, actions,
  onOpenProperty, onRelatedAction, onLinkProperty, onSaveNotes,
}: {
  realtor: Realtor;
  row: RealtorListRow;
  reading: InvestorFriendlyReading;
  related: RelatedPropertySummary[];
  activity: RealtorActivity[];
  operators: Operator[];
  actions: RealtorProfileActions;
  onOpenProperty: (propertyId: string) => void;
  onRelatedAction: (item: RelatedPropertySummary) => void;
  onLinkProperty: () => void;
  onSaveNotes: (notes: string) => Promise<void>;
}) {
  const operatorName = (id: string) =>
    operators.find((o) => o.id === id)?.name ?? id ?? 'Unknown';

  // Addresses come from the related list rather than a second lookup: an activity about a
  // property we are no longer linked to still shows the event, just without a link to click.
  const propertyLabel = (id: string) =>
    related.find((r) => r.propertyId === id)?.address ?? '';

  return (
    <div className="rl-profile">
      <RealtorProfileHeader realtor={realtor} actions={actions} />

      <RealtorContactCards
        realtor={realtor}
        onCallClicked={actions.onCall}
        onEmailClicked={actions.onEmail}
      />

      <RealtorMetricCards row={row} reading={reading} />

      <div className="rl-grid-3">
        <CoverageSpecialtiesCard realtor={realtor} />
        <WorkingPreferencesCard realtor={realtor} />
        <RealtorCommunicationCard realtor={realtor} />
      </div>

      <div className="rl-grid-3">
        <RealtorActivityFeed
          events={activity}
          operatorName={operatorName}
          propertyLabel={propertyLabel}
          onOpenProperty={onOpenProperty}
        />
        <RelatedPropertiesCard
          items={related}
          onOpenProperty={onOpenProperty}
          onAction={onRelatedAction}
          onLink={onLinkProperty}
        />
        {/* Keyed on the realtor so walking to the next agent remounts the box with a fresh
            autosave baseline. Without the key the hook compares the new agent's notes against
            the previous agent's snapshot, reads that as an edit, and reports "Saved" for a
            write that never had to happen — the one thing the status line must never do. */}
        <RealtorNotes
          key={realtor.id}
          realtorId={realtor.id}
          notes={realtor.notes}
          updatedAt={realtor.updatedAt}
          onSave={onSaveNotes}
        />
      </div>
    </div>
  );
}
