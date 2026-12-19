/**
 * The three reference cards: Buy Box, Buyer Criteria, and Contact & Communication.
 *
 * Every value is read from a structured field — markets, ZIPs and property types are arrays,
 * the price and ARV bands are integer-cent bounds, rehab tolerance is an ordered pair, and
 * each criterion is its own four-way answer. None of it is parsed out of a notes blob, which
 * is what makes any of it matchable against a property, and what will make it migratable to a
 * real backend without a text-mining pass.
 *
 * Unrecorded values say "Not set"; an unanswered criterion says "Unknown". Those are
 * different facts and the cards keep them different.
 */

import type { Buyer, BuyerContact } from '../../../domain/types';
import {
  BUYER_STRATEGY_LABELS, CRITERIA_DEFS, PROOF_OF_FUNDS_LABELS, PURCHASE_METHOD_LABELS,
  buyBoxIsUsable, closeWindowLabel, propertyTypeShortLabel, readBuyBox, rehabRangeLabel,
} from '../../../domain/buyer';
import { CONTACT_METHOD_LABELS } from '../../../domain/realtor';
import { formatCents } from '../../../domain/money';
import { formatDate } from '../../../utils/util';
import { Icon, type IconName } from '../../../components/icons';
import { CriteriaValue, DefRow, ProofOfFundsBadge } from '../components/buyerBits';

function listOrNothing(values: string[]): { text: string; unknown: boolean } {
  return values.length > 0
    ? { text: values.join(', '), unknown: false }
    : { text: 'Not set', unknown: true };
}

function moneyRange(min: number | null, max: number | null): { text: string; unknown: boolean } {
  if (min === null && max === null) return { text: 'Not set', unknown: true };
  if (min !== null && max !== null) {
    return { text: `${formatCents(min)} – ${formatCents(max)}`, unknown: false };
  }
  if (min !== null) return { text: `${formatCents(min)} and up`, unknown: false };
  return { text: `Up to ${formatCents(max!)}`, unknown: false };
}

/**
 * The buy box: the left-hand side of every match.
 *
 * A box with no geography and no price band is called out, because such a buyer matches every
 * property in the database — which is the same as matching nothing useful, and is a signal
 * that this record needs a phone call rather than a deal.
 */
export function BuyBoxCard({ buyer }: { buyer: Buyer }) {
  const box = readBuyBox(buyer);
  const markets = listOrNothing(box.markets);
  const zips = listOrNothing(box.zipCodes);
  const types = listOrNothing(box.propertyTypes.map(propertyTypeShortLabel));
  const price = moneyRange(box.minPurchasePriceCents, box.maxPurchasePriceCents);
  const arv = moneyRange(box.minArvCents, box.maxArvCents);
  const beds = box.minBeds === null && box.minBaths === null
    ? { text: 'Not set', unknown: true }
    : { text: `${box.minBeds ?? '—'} bed / ${box.minBaths ?? '—'} bath`, unknown: false };
  const rehab = rehabRangeLabel(box.rehabToleranceMin, box.rehabToleranceMax);
  const closeIn = closeWindowLabel(box.preferredCloseDaysMin, box.preferredCloseDaysMax);
  const usable = buyBoxIsUsable(box);

  return (
    <section className="rl-card">
      <div className="rl-card-head">
        <h3>Buy Box</h3>
        {!usable && <span className="rl-card-note">Incomplete</span>}
      </div>
      <dl className="rl-defs by-box-defs">
        <DefRow label="Markets" state={markets.unknown ? 'unknown' : undefined}>{markets.text}</DefRow>
        <DefRow label="ZIPs" state={zips.unknown ? 'unknown' : undefined}>{zips.text}</DefRow>
        <DefRow label="Property Types" state={types.unknown ? 'unknown' : undefined}>{types.text}</DefRow>
        <DefRow label="Beds / Baths (Min)" state={beds.unknown ? 'unknown' : undefined}>{beds.text}</DefRow>
        <DefRow label="Price Range" state={price.unknown ? 'unknown' : undefined}>{price.text}</DefRow>
        <DefRow label="ARV Range" state={arv.unknown ? 'unknown' : undefined}>{arv.text}</DefRow>
        <DefRow label="Rehab Tolerance" state={rehab ? undefined : 'unknown'}>
          {rehab || 'Not set'}
        </DefRow>
        <DefRow label="Min Potential Fee" state={box.minimumAssignmentSpreadCents === null ? 'unknown' : undefined}>
          {box.minimumAssignmentSpreadCents === null
            ? 'Not set'
            : formatCents(box.minimumAssignmentSpreadCents)}
        </DefRow>
        <DefRow label="Close In" state={closeIn ? undefined : 'unknown'}>{closeIn || 'Not set'}</DefRow>
      </dl>
      {!usable && (
        <p className="by-pof-note">
          <Icon name="info" size={13} />
          <span>
            Without a market (or ZIPs) and a price band, this buyer matches every property —
            which is the same as matching none. Set both in Edit Buyer.
          </span>
        </p>
      )}
    </section>
  );
}

/** Icons per criterion, so the card scans as a checklist rather than a table of words. */
const CRITERIA_ICONS: Record<string, IconName> = {
  cashOnly: 'dollar',
  ownerOccupiedOkay: 'user',
  vacantOkay: 'home',
  hoa: 'briefcase',
  prefersThreeTwoPlus: 'grid',
  interestedInPriceDrops: 'arrow-down',
  wantsOffMarketFirstLook: 'flame',
};

/**
 * The seven headline criteria. The other fourteen in `CRITERIA_DEFS` are stored and editable
 * in the drawer but kept off this card — the card exists to be read at a glance while
 * deciding whether to send a house, and twenty-one rows is a table, not a glance.
 */
export function BuyerCriteriaCard({ buyer }: { buyer: Buyer }) {
  const primary = CRITERIA_DEFS.filter((d) => d.primary);
  const unanswered = primary.filter((d) => buyer.criteria[d.key] === 'UNKNOWN').length;

  return (
    <section className="rl-card">
      <div className="rl-card-head">
        <h3>Buyer Criteria</h3>
        {unanswered > 0 && <span className="rl-card-note">{unanswered} unknown</span>}
      </div>
      <div className="by-criteria">
        {primary.map((def) => (
          <CriteriaValue
            key={def.key}
            label={def.label}
            value={buyer.criteria[def.key]}
            icon={<Icon name={CRITERIA_ICONS[def.key] ?? 'circle'} size={14} />}
          />
        ))}
      </div>
      {buyer.strategies.length > 0 && (
        <dl className="rl-defs" style={{ marginTop: 8 }}>
          <DefRow label="Strategy">
            {buyer.strategies.map((s) => BUYER_STRATEGY_LABELS[s]).join(', ')}
          </DefRow>
        </dl>
      )}
    </section>
  );
}

export function BuyerCommunicationCard({ buyer, contacts }: {
  buyer: Buyer; contacts: BuyerContact[];
}) {
  const primary = contacts.find((c) => c.id === buyer.primaryContactId)
    ?? contacts.find((c) => c.isPrimary) ?? contacts[0];
  const preferred = buyer.preferredContactMethod.map((m) => CONTACT_METHOD_LABELS[m]).join(' / ');
  const pof = buyer.proofOfFunds;
  const row = (label: string, value: string) => (
    <DefRow key={label} label={label} state={value ? undefined : 'unknown'}>
      {value || 'Not recorded'}
    </DefRow>
  );

  return (
    <section className="rl-card">
      <h3>Contact &amp; Communication</h3>
      <dl className="rl-defs">
        {row('Preferred Contact', preferred)}
        {row('Best Time to Call', buyer.bestTimeToCall || primary?.bestTimeToCall || '')}
        {row('Assistant', buyer.assistantName)}
        <DefRow label="Acquisition Email" state={buyer.acquisitionsEmail ? undefined : 'unknown'}>
          {buyer.acquisitionsEmail
            ? <a href={`mailto:${buyer.acquisitionsEmail}`}>{buyer.acquisitionsEmail}</a>
            : 'Not recorded'}
        </DefRow>
        <DefRow label="Proof of Funds on File">
          <ProofOfFundsBadge status={pof.status} />
        </DefRow>
        {row('Attorney / Title', buyer.titleCompany || buyer.attorney)}
        <DefRow label="Funding" state={buyer.funding.purchaseMethods.length > 0 ? undefined : 'unknown'}>
          {buyer.funding.purchaseMethods.length > 0
            ? buyer.funding.purchaseMethods.map((m) => PURCHASE_METHOD_LABELS[m]).join(', ')
            : 'Not recorded'}
        </DefRow>
      </dl>

      {/* Proof of funds is the one field on this card where the difference between "they said
          so" and "we checked" decides whether a deal gets awarded, so the detail is spelled
          out rather than left to a badge. */}
      {pof.status !== 'NOT_REQUESTED' && (
        <p className="by-pof-note">
          <Icon name={pof.status === 'VERIFIED' ? 'check' : 'alert'} size={13} />
          <span>
            {pof.status === 'VERIFIED' && (
              <>
                {pof.verifiedAmountCents !== null
                  ? `${formatCents(pof.verifiedAmountCents)} verified`
                  : 'Verified (amount not recorded)'}
                {pof.verifiedAt ? ` on ${formatDate(pof.verifiedAt)}` : ''}
                {pof.expiresAt ? ` · expires ${formatDate(pof.expiresAt)}` : ''}
              </>
            )}
            {pof.status === 'RECEIVED' && 'A document is on file but nobody has verified it yet.'}
            {pof.status === 'REQUESTED' && 'Requested — nothing received yet.'}
            {pof.status === 'EXPIRED' && `Expired${pof.expiresAt ? ` ${formatDate(pof.expiresAt)}` : ''} — request an updated statement.`}
            {pof.status === 'REJECTED' && `Rejected as invalid. ${pof.notes}`}
            {pof.documentReference && pof.status !== 'REJECTED' && ` · ${pof.documentReference}`}
          </span>
        </p>
      )}
      {pof.status === 'NOT_REQUESTED' && (
        <p className="by-pof-note">
          <Icon name="info" size={13} />
          <span>
            {PROOF_OF_FUNDS_LABELS.NOT_REQUESTED} — "they say they pay cash" is not proof of
            funds. Request a statement before awarding them a deal.
          </span>
        </p>
      )}
    </section>
  );
}
