/**
 * One realtor in the sidebar list.
 *
 * Four lines of identity — who, where, what they work, and how the relationship stands —
 * because those are the four things that decide whether this is the agent to open. Rows stay
 * compact enough to scan a dozen at a time without scrolling.
 */

import type { RealtorListRow } from '../../../domain/realtor';
import { specialtySummary } from '../../../domain/realtor';
import { Icon } from '../../../components/icons';
import { AgentTypeBadge, RealtorAvatar, StatusBadge } from './realtorBits';

export function RealtorListItem({ row, selected, onSelect }: {
  row: RealtorListRow;
  selected: boolean;
  onSelect: () => void;
}) {
  const markets = row.markets.join(', ');
  const specialties = specialtySummary(row.specialties, row.propertyTypes);

  return (
    <button
      type="button"
      className="rl-row"
      role="option"
      aria-selected={selected}
      // `aria-current` drives the amber selection styling; `aria-selected` is what the
      // listbox role needs. Both say the same thing, to two different audiences.
      aria-current={selected}
      data-realtor-id={row.id}
      onClick={onSelect}
    >
      <RealtorAvatar name={row.displayName} avatarUrl={row.avatarUrl} />

      <span className="rl-row-text">
        <span className="rl-row-name">{row.displayName}</span>
        <span className="rl-row-sub" title={markets}>{markets || 'No market recorded'}</span>
        <span className="rl-row-sub" title={specialties}>
          {specialties || 'No specialties recorded'}
        </span>
      </span>

      <span className="rl-row-badges">
        {row.primaryAgentType && <AgentTypeBadge type={row.primaryAgentType} />}
        <StatusBadge status={row.status} />
      </span>

      <span className="rl-row-chevron" aria-hidden="true">
        <Icon name="chevron-right" size={15} />
      </span>
    </button>
  );
}
