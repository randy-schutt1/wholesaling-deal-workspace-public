/**
 * Card layout for the same page of rows.
 *
 * This is the phone-and-tablet answer, and an opt-in on desktop. It shows the four numbers
 * that decide whether a property is worth opening — asking, offer, fee, ARV — rather than a
 * shrunken copy of every column, because a card that tries to be the table is legible on
 * neither.
 */

import { useMemo } from 'react';
import type { PropertyListRow } from '../../../domain/propertyList';
import { useBlobUrls } from '../../../app/hooks';
import { CurrencyCell, DateTimeCell, StageCell } from './cells';
import { PropertyIdentity } from './PropertyTableRow';
import { RowActionsMenu, type RowAction } from './RowActionsMenu';
import { LeadIdentityBadges } from '../../../components/LeadIdentityBadges';
import { FavoriteStar } from '../../../components/FavoriteStar';

export function PropertyCardGrid({ rows, selected, onToggleSelect, onOpen, actions }: {
  rows: PropertyListRow[];
  selected: Set<string>;
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
  actions: RowAction[];
}) {
  const thumbs = useMemo(() => rows.map((r) => r.coverThumb), [rows]);
  const thumbUrls = useBlobUrls(thumbs);

  return (
    <div className="pp-cards">
      {rows.map((row, i) => (
        <div
          key={row.id}
          className={`pp-card${selected.has(row.id) ? ' selected' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => onOpen(row.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(row.id); }
          }}
        >
          <div className="pp-card-head">
            <input
              type="checkbox" className="pp-check" checked={selected.has(row.id)}
              aria-label={`Select ${row.fullAddress}`}
              onClick={(e) => e.stopPropagation()}
              onChange={() => onToggleSelect(row.id)}
            />
            <PropertyIdentity row={row} thumbUrl={thumbUrls[i] ?? ''} size="md" />
            <span onClick={(e) => e.stopPropagation()} role="presentation">
              <FavoriteStar propertyId={row.id} favorite={row.favorite} label={row.fullAddress} />
              <RowActionsMenu row={row} actions={actions} />
            </span>
          </div>

          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <StageCell stage={row.pipelineStage} />
            <LeadIdentityBadges identity={row.identity} max={4} compact />
          </div>

          <div className="pp-card-metrics">
            <span>
              <span className="pp-card-metric-label">Asking</span>
              <span className="pp-card-metric-value"><CurrencyCell cents={row.askingPriceCents} /></span>
            </span>
            <span>
              <span className="pp-card-metric-label">Est. Offer</span>
              <span className="pp-card-metric-value"><CurrencyCell cents={row.estimatedOfferCents} /></span>
            </span>
            <span>
              <span className="pp-card-metric-label">Est. Fee</span>
              <span className="pp-card-metric-value">
                <CurrencyCell cents={row.estimatedAssignmentFeeCents} tone="positive" />
              </span>
            </span>
          </div>

          <div className="pp-card-foot">
            <span>
              {row.beds ?? '—'} bd / {row.baths ?? '—'} ba
              {row.sqft !== null ? ` · ${row.sqft.toLocaleString('en-US')} sqft` : ''}
            </span>
            <DateTimeCell iso={row.updatedAt} />
          </div>
        </div>
      ))}
    </div>
  );
}
