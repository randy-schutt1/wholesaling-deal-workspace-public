/**
 * One property row.
 *
 * The whole row is the click target for opening the Deal Workspace — the deep analysis
 * screen for a single property — because that is what an operator does with a row nine
 * times out of ten. The checkbox and the overflow menu stop propagation so selecting or
 * acting on a row never navigates away from the list by accident.
 */

import { memo } from 'react';
import type { ColumnDef, PropertyListRow } from '../../../domain/propertyList';
import {
  CHANNEL_LABELS, LISTING_KIND_LABELS, PROPERTY_TYPE_LABELS, sourceLabel,
} from '../../../domain/propertyList';
import { PropertyThumbnail } from '../../../components/PropertyThumbnail';
import { StatusBadge } from '../../../components/StatusBadge';
import { formatCents } from '../../../domain/money';
import {
  AssignmentStatusCell, AuctionCell, BedsBathsCell, Blank, CurrencyCell, DateTimeCell, DealScoreBadge,
  LeadTemperatureCell, MotivationCell, NumberCell, PercentCell, StageCell, TextCell,
} from './cells';
import { RowActionsMenu, type RowAction } from './RowActionsMenu';
import { FavoriteStar } from '../../../components/FavoriteStar';
import { LeadIdentityBadges } from '../../../components/LeadIdentityBadges';

/** The identity cell: thumbnail, address, locality, owner. Address is the strongest text. */
export function PropertyIdentity({ row, thumbUrl, size = 'sm' }: {
  row: PropertyListRow; thumbUrl: string; size?: 'sm' | 'md';
}) {
  return (
    <div className="pp-property">
      <PropertyThumbnail src={thumbUrl} seed={row.fullAddress || row.id}
        alt={`Photo of ${row.fullAddress}`} size={size} />
      <span className="pp-property-text">
        <span className="pp-address">
          {row.fullAddress || 'Untitled property'}
          {row.doNotContact && <span className="pp-dnc" title="Do not contact">DNC</span>}
        </span>
        <span className="pp-locality">
          {[row.city, [row.state, row.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '—'}
        </span>
        <span className="pp-owner">{row.ownerName ? `Owner: ${row.ownerName}` : 'Owner: —'}</span>
      </span>
    </div>
  );
}

export function renderCell(column: ColumnDef, row: PropertyListRow, thumbUrl: string) {
  switch (column.key) {
    case 'property': return <PropertyIdentity row={row} thumbUrl={thumbUrl} />;
    case 'owner': return <TextCell value={row.ownerName} />;
    case 'stage': return (
      <>
        <StageCell stage={row.pipelineStage} />
        {/* The lead's own verdict beside its stage (D-134): a list-rejected lead reads as such
            before anyone opens it. Workable and no-verdict rows stay quiet. */}
        {(row.leadVerdict?.state === 'NOT_A_LEAD' || row.leadVerdict?.state === 'VERIFY_FIRST' || row.leadVerdict?.state === 'KEPT') && (
          <span className={`badge ${row.leadVerdict.state === 'NOT_A_LEAD' ? 'dead' : row.leadVerdict.state === 'KEPT' ? 'verified' : 'estimated'}`}
            title={row.leadVerdict.reason} style={{ marginLeft: 6 }}>{row.leadVerdict.headline}</span>
        )}
      </>
    );
    case 'assignmentStatus': return <AssignmentStatusCell status={row.assignmentStatus} />;
    case 'source': return row.identity && row.identity.labels.length > 0
      // D-150: the shared summary — PPL · provider, Zillow, FSBO, then every other source by name.
      ? <LeadIdentityBadges identity={row.identity} max={3} compact />
      : (
        <TextCell value={row.leadSourceCount > 1
          // A multi-source property shows where it came from FIRST and how many sources it
          // has since accumulated — collapsing that to one name is the loss this exists to fix.
          ? `${sourceLabel(row.source)} +${row.leadSourceCount - 1}`
          : sourceLabel(row.source)} />
      );
    case 'channel': return <TextCell value={CHANNEL_LABELS[row.channel]} />;
    // Unknown reads as a dash rather than "Unknown": on a table it is an absent answer, and
    // spelling that out in every row of a mostly-for-sale list is noise.
    case 'listingKind': return <TextCell value={row.listingKind === 'UNKNOWN' ? '—' : LISTING_KIND_LABELS[row.listingKind]} />;
    case 'propertyType': return <>{PROPERTY_TYPE_LABELS[row.propertyType]}</>;
    case 'askingPrice': return <CurrencyCell cents={row.askingPriceCents} />;
    case 'estimatedOffer': return <CurrencyCell cents={row.estimatedOfferCents} />;
    case 'assignmentFee': return <CurrencyCell cents={row.estimatedAssignmentFeeCents} tone="positive" />;
    case 'arv': return <CurrencyCell cents={row.arvCents} />;
    case 'repairEstimate': return <CurrencyCell cents={row.repairEstimateCents} />;
    case 'repairPerSqft': return row.repairCostPerSqftCents === null
      ? <Blank />
      : <span className="pp-num">{formatCents(row.repairCostPerSqftCents, true)}</span>;
    case 'dealScore': return <DealScoreBadge score={row.dealScore} />;
    case 'sqft': return <NumberCell value={row.sqft} />;
    case 'bedsBaths': return <BedsBathsCell beds={row.beds} baths={row.baths} />;
    case 'beds': return <NumberCell value={row.beds} />;
    case 'baths': return <NumberCell value={row.baths} />;
    case 'yearBuilt': return row.yearBuilt === null ? <Blank /> : <span className="pp-num">{row.yearBuilt}</span>;
    case 'lotSize': return <NumberCell value={row.lotSize} />;
    case 'daysOnMarket': return <NumberCell value={row.daysOnMarket} />;
    case 'priceDrop': return <CurrencyCell cents={row.priceDropCents} tone="negative" />;
    case 'priceDropPercent': return <PercentCell value={row.priceDropPercent} />;
    case 'motivation': return <MotivationCell motivation={row.motivation} reasons={row.distressKinds} />;
    case 'leadTemperature': return <LeadTemperatureCell temperature={row.leadTemperature} />;
    case 'auction': return <AuctionCell urgency={row.foreclosureUrgency} daysToAuction={row.daysToAuction} auctionDate={row.auctionDate} />;
    case 'followUpDate': return <DateTimeCell iso={row.nextFollowUpAt} overdue={row.followUpOverdue} />;
    case 'lastContact': return <DateTimeCell iso={row.lastContactAt} />;
    case 'agent': return <TextCell value={row.agentName} />;
    case 'market': return <TextCell value={row.market} />;
    case 'zip': return <TextCell value={row.zip} />;
    case 'priority': return row.priority === 'NORMAL'
      ? <span className="pp-muted">Normal</span>
      : <StatusBadge label={row.priority.charAt(0) + row.priority.slice(1).toLowerCase()}
          tone={row.priority === 'URGENT' ? 'red' : row.priority === 'HIGH' ? 'amber' : 'slate'} />;
    case 'dateAdded': return <DateTimeCell iso={row.createdAt} />;
    case 'lastUpdated': return <DateTimeCell iso={row.updatedAt} />;
  }
}

export const PropertyTableRow = memo(function PropertyTableRow({
  row, columns, selected, onToggleSelect, onOpen, actions, thumbUrl,
}: {
  row: PropertyListRow;
  columns: ColumnDef[];
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
  actions: RowAction[];
  thumbUrl: string;
}) {
  return (
    <tr
      className={`clickable${selected ? ' selected' : ''}`}
      tabIndex={0}
      aria-selected={selected}
      onClick={() => onOpen(row.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.key === ' ') e.preventDefault();
          onOpen(row.id);
        }
      }}
    >
      <td className="pp-col-select" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox" className="pp-check" checked={selected}
          aria-label={`Select ${row.fullAddress}`}
          onChange={() => onToggleSelect(row.id)}
        />
      </td>
      <td className="pp-col-star" onClick={(e) => e.stopPropagation()}>
        <FavoriteStar propertyId={row.id} favorite={row.favorite} label={row.fullAddress} size={16} />
      </td>
      {columns.map((c) => (
        <td key={c.key} className={c.numeric ? 'num' : undefined}>{renderCell(c, row, thumbUrl)}</td>
      ))}
      <td className="pp-col-actions" onClick={(e) => e.stopPropagation()}>
        <RowActionsMenu row={row} actions={actions} />
      </td>
    </tr>
  );
});
