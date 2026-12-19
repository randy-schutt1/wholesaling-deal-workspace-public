/**
 * One buyer in the sidebar list.
 *
 * Four lines of demand — who, where they buy, what they buy at what price, and how the
 * relationship stands — because those are the four things that decide whether this is the
 * buyer to open. Rows stay compact enough to scan a dozen at a time without scrolling.
 *
 * The price band and property types share one line on purpose: "$90k–$300k · SFR,
 * Multifamily" is the sentence an operator is actually scanning for when they have a house in
 * hand and are looking for someone to send it to.
 */

import type { BuyerListRow } from '../../../domain/buyer';
import { compactPriceRange, propertyTypeSummary, relativeTime } from '../../../domain/buyer';
import { Icon } from '../../../components/icons';
import { BuyerLogo, BuyerStatusBadge, BuyerTierBadge, BuyerTypeBadge } from './buyerBits';

export function BuyerListItem({ row, selected, onSelect }: {
  row: BuyerListRow;
  selected: boolean;
  onSelect: () => void;
}) {
  const markets = row.markets.join(', ');
  const price = compactPriceRange(row.minPurchasePriceCents, row.maxPurchasePriceCents);
  const types = propertyTypeSummary(row.propertyTypes);
  // Both halves are optional and the separator only appears when there are two halves —
  // "$90k–$300k · " with nothing after it reads as a rendering bug.
  const demand = [price, types].filter(Boolean).join(' · ');

  return (
    <button
      type="button"
      className="rl-row"
      role="option"
      aria-selected={selected}
      // `aria-current` drives the amber selection styling; `aria-selected` is what the
      // listbox role needs. Both say the same thing, to two different audiences.
      aria-current={selected}
      data-buyer-id={row.id}
      onClick={onSelect}
    >
      <BuyerLogo name={row.displayName} logoUrl={row.logoUrl} />

      <span className="rl-row-text">
        <span className="rl-row-name">{row.displayName}</span>
        <span className="rl-row-sub" title={row.organizationName}>
          {row.organizationName || row.primaryContactName || 'No company recorded'}
        </span>
        <span className="rl-row-sub" title={markets}>{markets || 'No market recorded'}</span>
        <span className="rl-row-sub" title={demand}>
          {demand || 'Buy box not set yet'}
        </span>
      </span>

      <span className="rl-row-badges">
        <span className="rl-tile-hint" style={{ fontSize: 10.5 }}>
          {relativeTime(row.lastActivityAt)}
        </span>
        {row.intelTier && <BuyerTierBadge tier={row.intelTier} compact />}
        {row.primaryBuyerType && <BuyerTypeBadge type={row.primaryBuyerType} />}
        <BuyerStatusBadge status={row.status} />
      </span>

      <span className="rl-row-chevron" aria-hidden="true">
        <Icon name="chevron-right" size={15} />
      </span>
    </button>
  );
}
