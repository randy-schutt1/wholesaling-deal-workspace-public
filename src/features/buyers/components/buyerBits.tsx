/**
 * The small pieces the Buyers screen repeats: a logo, tone-coded badges, a match score.
 *
 * These live together because they are the visual grammar of the module — one definition of
 * what a buyer's status badge looks like means the list row, the profile header, the matched
 * properties table and the property workspace card can never drift apart.
 *
 * `Badge`, `DefRow` and the tone palette are imported from the realtor module rather than
 * re-declared. Buyers and Realtors are sibling screens of one product; a second definition of
 * "what a badge is" would be the first step toward them looking like two.
 */

import type { ReactNode } from 'react';
import type {
  BuyerDealStatus, BuyerStatus, BuyerType, BuyingCapacity, CriteriaAnswer, ProofOfFundsStatus,
} from '../../../domain/buyer';
import type { BuyerActiveStatus, BuyerIntelTier } from '../../../domain/types';
import {
  ACTIVE_STATUS_LABELS, ACTIVE_STATUS_TONE,
  BUYER_DEAL_STATUS_LABELS, BUYER_DEAL_STATUS_TONE, BUYER_STATUS_LABELS, BUYER_STATUS_TONE,
  BUYER_TIER_LABELS, BUYER_TIER_SHORT, BUYER_TIER_TONE,
  BUYER_TYPE_LABELS, BUYING_CAPACITY_LABELS, CRITERIA_ANSWER_LABELS, PROOF_OF_FUNDS_LABELS,
  buyerInitials,
} from '../../../domain/buyer';
import { Badge, DefRow, type Tone } from '../../realtors/components/realtorBits';

export { Badge, DefRow };
export type { Tone };

export function BuyerLogo({ name, logoUrl, large }: {
  name: string; logoUrl?: string; large?: boolean;
}) {
  return (
    <span className={`rl-avatar${large ? ' lg' : ''}`} aria-hidden="true">
      {logoUrl ? <img src={logoUrl} alt="" /> : buyerInitials(name)}
    </span>
  );
}

export function BuyerStatusBadge({ status }: { status: BuyerStatus }) {
  return (
    <Badge tone={BUYER_STATUS_TONE[status] as Tone}>{BUYER_STATUS_LABELS[status]}</Badge>
  );
}

/**
 * Buyer-type badges are blue for the operators who buy houses to work on, purple for the
 * specialists (land, commercial-scale), slate for the institutional end.
 */
const BUYER_TYPE_TONE: Record<BuyerType, Tone> = {
  CASH_BUYER: 'blue', FLIPPER: 'blue', LANDLORD: 'blue', WHOLETAILER: 'blue',
  DEVELOPER: 'purple', BUILDER: 'purple', LAND_BUYER: 'purple',
  INSTITUTIONAL: 'slate', FUND: 'slate', WHOLESALER: 'amber', OTHER: 'slate',
};

/** Verification tier from the research pipeline. Green only for a deed-verified buyer. */
export function BuyerTierBadge({ tier, compact }: { tier: BuyerIntelTier; compact?: boolean }) {
  return (
    <Badge tone={BUYER_TIER_TONE[tier] as Tone} title={BUYER_TIER_LABELS[tier]}>
      {compact ? BUYER_TIER_SHORT[tier] : BUYER_TIER_LABELS[tier]}
    </Badge>
  );
}

export function ActiveStatusBadge({ status }: { status: BuyerActiveStatus }) {
  return <Badge tone={ACTIVE_STATUS_TONE[status] as Tone}>{ACTIVE_STATUS_LABELS[status]}</Badge>;
}

export function BuyerTypeBadge({ type }: { type: BuyerType }) {
  return <Badge tone={BUYER_TYPE_TONE[type]}>{BUYER_TYPE_LABELS[type]}</Badge>;
}

export function DealStatusBadge({ status }: { status: BuyerDealStatus }) {
  return (
    <Badge tone={BUYER_DEAL_STATUS_TONE[status] as Tone}>
      {BUYER_DEAL_STATUS_LABELS[status]}
    </Badge>
  );
}

/** Proof of funds: only VERIFIED reads green. RECEIVED is a document nobody has checked. */
const POF_TONE: Record<ProofOfFundsStatus, Tone> = {
  NOT_REQUESTED: 'slate', REQUESTED: 'blue', RECEIVED: 'amber', VERIFIED: 'green',
  EXPIRED: 'red', REJECTED: 'red',
};

export function ProofOfFundsBadge({ status }: { status: ProofOfFundsStatus }) {
  return (
    <Badge
      tone={POF_TONE[status]}
      title={status === 'RECEIVED'
        ? 'A document is on file but nobody has verified it yet — that is not the same as proof.'
        : undefined}
    >
      {PROOF_OF_FUNDS_LABELS[status]}
    </Badge>
  );
}

export const CAPACITY_TONE: Record<BuyingCapacity, 'ok' | 'warn' | 'unknown'> = {
  HIGH: 'ok', MEDIUM: 'warn', LOW: 'unknown', UNKNOWN: 'unknown',
};

export function capacityLabel(capacity: BuyingCapacity): string {
  return BUYING_CAPACITY_LABELS[capacity];
}

/**
 * A criteria answer rendered with the right colour, and never as a blank.
 *
 * "Avoid" is amber and distinct from "No" on purpose: a buyer who will look at an HOA
 * property under protest is not the same as one who refuses outright, and an operator
 * deciding whether to send a condo needs to see which of the two they are dealing with.
 */
export function CriteriaValue({ label, value, icon }: {
  label: string; value: CriteriaAnswer; icon?: ReactNode;
}) {
  const cls = value === 'YES' ? 'yes' : value === 'NO' ? 'no'
    : value === 'AVOID' ? 'avoid' : 'unknown';
  return (
    <div className="by-criterion">
      <span className="by-criterion-icon" aria-hidden="true">{icon}</span>
      <span className="by-criterion-label">{label}</span>
      <span className={`by-criterion-value ${cls}`}>{CRITERIA_ANSWER_LABELS[value]}</span>
    </div>
  );
}

/**
 * The match score pill.
 *
 * A manual link says "Manual" rather than a percentage: the operator put this pair together
 * on their own judgement, and dressing that up as an algorithmic score would misrepresent
 * where it came from. An unscored automatic pair says "Not scored", never 0%.
 */
export function MatchScore({ score, manual }: { score: number | null; manual?: boolean }) {
  if (manual) {
    return (
      <span className="by-match-score manual" title="Linked by an operator, not by the matching engine">
        Manual
      </span>
    );
  }
  if (score === null) {
    return (
      <span className="by-match-score unknown" title="Too little is known about this property to score it against the buy box">
        Not scored
      </span>
    );
  }
  const tone = score >= 85 ? 'strong' : score >= 55 ? 'possible' : 'weak';
  return (
    <span className={`by-match-score ${tone}`} title="Proportion of the buy-box bounds this property could be checked against and met">
      {score}%
    </span>
  );
}
