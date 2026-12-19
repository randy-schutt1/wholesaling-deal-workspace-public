// The one summary of what a lead is (D-150): PPL · provider · Zillow · FSBO · role to review,
// then every other source by its own name. Every screen that lists a lead uses this — Properties,
// the Calls queue, the add-leads picker, the backlog, the planned list, the active call and the
// source history — so a LeadZolo lead captured from Zillow never reads as "Zillow" on one screen
// and "PPL" on another.

import type { LeadIdentity } from '../domain/leadIdentity';

export function LeadIdentityBadges({ identity, max = 5, compact = false }: {
  identity: LeadIdentity | undefined;
  /** Badges shown before "+n". The PPL, Zillow, listing and role badges always come first. */
  max?: number;
  compact?: boolean;
}) {
  if (!identity || identity.labels.length === 0) return null;
  const shown = identity.labels.slice(0, max);
  const hidden = identity.labels.slice(max);
  return (
    <span className={`lead-badges${compact ? ' compact' : ''}`} data-testid="lead-badges">
      {shown.map((l) => (
        <span key={l.key} className={`lead-badge tone-${l.tone}`} title={l.title}>{l.text}</span>
      ))}
      {hidden.length > 0 && (
        <span className="lead-badge tone-slate" title={hidden.map((l) => l.text).join(' · ')}>+{hidden.length}</span>
      )}
    </span>
  );
}
