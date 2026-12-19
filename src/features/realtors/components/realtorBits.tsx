/**
 * The small pieces the Realtors screen repeats: an avatar, a tone-coded badge, and a
 * label/value row.
 *
 * These live together because they are the visual grammar of the module — one definition of
 * what an agent's badge looks like means the list row, the profile header, the table view
 * and the property workspace card can never drift apart.
 */

import type { ReactNode } from 'react';
import type { AgentType, InvestorFriendlyScore, RealtorStatus, TriState } from '../../../domain/realtor';
import {
  AGENT_TYPE_LABELS, INVESTOR_FRIENDLY_SCORE_LABELS, REALTOR_STATUS_LABELS,
  REALTOR_STATUS_TONE, TRI_STATE_LABELS, realtorInitials,
} from '../../../domain/realtor';

export type Tone = 'blue' | 'amber' | 'green' | 'purple' | 'slate' | 'red';

export function RealtorAvatar({ name, avatarUrl, large }: {
  name: string; avatarUrl?: string; large?: boolean;
}) {
  return (
    <span className={`rl-avatar${large ? ' lg' : ''}`} aria-hidden="true">
      {avatarUrl
        ? <img src={avatarUrl} alt="" />
        : realtorInitials(name)}
    </span>
  );
}

export function Badge({ tone, children, title }: {
  tone: Tone; children: ReactNode; title?: string;
}) {
  return <span className={`rl-badge tone-${tone}`} title={title}>{children}</span>;
}

export function StatusBadge({ status }: { status: RealtorStatus }) {
  return (
    <Badge tone={REALTOR_STATUS_TONE[status] as Tone}>
      {REALTOR_STATUS_LABELS[status]}
    </Badge>
  );
}

/** Agent-type badges are blue except the commercial/land specialists, which read purple. */
const AGENT_TYPE_TONE: Record<AgentType, Tone> = {
  LISTING_AGENT: 'blue', BUYER_AGENT: 'blue', INVESTOR_AGENT: 'blue',
  COMMERCIAL_AGENT: 'purple', LAND_AGENT: 'purple', BROKER: 'slate', TEAM_LEAD: 'slate',
  OTHER: 'slate',
};

export function AgentTypeBadge({ type }: { type: AgentType }) {
  return <Badge tone={AGENT_TYPE_TONE[type]}>{AGENT_TYPE_LABELS[type]}</Badge>;
}

/**
 * A label/value row.
 *
 * `unknown` is a distinct visual state, not an empty string: an operator scanning the
 * Working Preferences card must be able to tell "we asked and the answer was no" from "we
 * never asked", because only one of those is worth a phone call.
 */
export function DefRow({ label, children, state }: {
  label: string;
  children: ReactNode;
  state?: 'unknown' | 'yes' | 'no';
}) {
  return (
    <div className="rl-def">
      <dt>{label}</dt>
      <dd className={state ?? ''}>{children}</dd>
    </div>
  );
}

/** A tri-state value rendered with the right colour, and never as a blank. */
export function TriValue({ value, label }: { value: TriState; label: string }) {
  const state = value === 'YES' ? 'yes' : value === 'NO' ? 'no' : 'unknown';
  return (
    <DefRow label={label} state={state}>
      {TRI_STATE_LABELS[value]}
    </DefRow>
  );
}

export const SCORE_TONE: Record<InvestorFriendlyScore, 'ok' | 'warn' | 'unknown'> = {
  HIGH: 'ok', MEDIUM: 'warn', LOW: 'unknown', UNKNOWN: 'unknown',
};

export function scoreLabel(score: InvestorFriendlyScore): string {
  return INVESTOR_FRIENDLY_SCORE_LABELS[score];
}
