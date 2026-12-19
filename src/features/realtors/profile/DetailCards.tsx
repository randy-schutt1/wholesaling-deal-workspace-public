/**
 * The three reference cards: Coverage & Specialties, Working Preferences, and Contact &
 * Communication.
 *
 * Every value is read from a structured field — markets, ZIPs, property types and deal types
 * are arrays, price range is two integer-cent bounds, and each working preference is its own
 * tri-state. None of it is parsed out of a notes blob, which is what makes any of it
 * filterable, and what will make it migratable to a real backend without a text-mining pass.
 *
 * Unrecorded values say "Not recorded"; an unanswered preference says "Unknown". Those are
 * different facts and the cards keep them different.
 */

import type { Realtor } from '../../../domain/types';
import {
  CONTACT_METHOD_LABELS, PREFERENCE_DEFS, REALTOR_DEAL_TYPE_LABELS,
  REALTOR_SPECIALTY_LABELS, propertyTypeShortLabel,
} from '../../../domain/realtor';
import { formatCents } from '../../../domain/money';
import { DefRow, TriValue } from '../components/realtorBits';
import { PhoneLink } from '../../../components/PhoneLink';

function listOrNothing(values: string[]): { text: string; unknown: boolean } {
  return values.length > 0
    ? { text: values.join(', '), unknown: false }
    : { text: 'Not recorded', unknown: true };
}

function priceRange(min: number | null, max: number | null): { text: string; unknown: boolean } {
  if (min === null && max === null) return { text: 'Not recorded', unknown: true };
  if (min !== null && max !== null) return { text: `${formatCents(min)} – ${formatCents(max)}`, unknown: false };
  if (min !== null) return { text: `${formatCents(min)} and up`, unknown: false };
  return { text: `Up to ${formatCents(max!)}`, unknown: false };
}

export function CoverageSpecialtiesCard({ realtor }: { realtor: Realtor }) {
  const markets = listOrNothing(realtor.markets);
  const zips = listOrNothing(realtor.zipCodes);
  const types = listOrNothing(realtor.propertyTypes.map(propertyTypeShortLabel));
  const deals = listOrNothing(realtor.dealTypes.map((d) => REALTOR_DEAL_TYPE_LABELS[d]));
  const specialties = listOrNothing(realtor.specialties.map((s) => REALTOR_SPECIALTY_LABELS[s]));
  const price = priceRange(realtor.minPriceCents, realtor.maxPriceCents);

  return (
    <section className="rl-card">
      <h3>Coverage &amp; Specialties</h3>
      <dl className="rl-defs">
        <DefRow label="Markets" state={markets.unknown ? 'unknown' : undefined}>{markets.text}</DefRow>
        <DefRow label="ZIPs" state={zips.unknown ? 'unknown' : undefined}>{zips.text}</DefRow>
        <DefRow label="Property Types" state={types.unknown ? 'unknown' : undefined}>{types.text}</DefRow>
        <DefRow label="Deal Types" state={deals.unknown ? 'unknown' : undefined}>{deals.text}</DefRow>
        <DefRow label="Price Range" state={price.unknown ? 'unknown' : undefined}>{price.text}</DefRow>
        <DefRow label="Specialties" state={specialties.unknown ? 'unknown' : undefined}>
          {specialties.text}
        </DefRow>
        <DefRow label="Notes" state={realtor.coverageNotes ? undefined : 'unknown'}>
          {realtor.coverageNotes || 'Not recorded'}
        </DefRow>
      </dl>
    </section>
  );
}

/**
 * The primary seven preferences. The other nine in `PREFERENCE_DEFS` are stored and editable
 * in the drawer but kept off this card — the card exists to be read at a glance during a
 * call, and sixteen rows is a table, not a glance.
 */
export function WorkingPreferencesCard({ realtor }: { realtor: Realtor }) {
  const respondsBy = realtor.respondsBestBy.map((m) => CONTACT_METHOD_LABELS[m]).join(' / ');
  const unanswered = PREFERENCE_DEFS
    .filter((d) => d.primary && realtor.preferences[d.key] === 'UNKNOWN').length;

  return (
    <section className="rl-card">
      <div className="rl-card-head">
        <h3>Working Preferences</h3>
        {unanswered > 0 && (
          <span className="rl-card-note">{unanswered} unknown</span>
        )}
      </div>
      <dl className="rl-defs">
        {PREFERENCE_DEFS.filter((d) => d.primary).map((def) => (
          <TriValue key={def.key} label={def.label} value={realtor.preferences[def.key]} />
        ))}
        <DefRow label="Responds Best By" state={respondsBy ? undefined : 'unknown'}>
          {respondsBy || 'Unknown'}
        </DefRow>
      </dl>
    </section>
  );
}

export function RealtorCommunicationCard({ realtor }: { realtor: Realtor }) {
  const preferred = realtor.preferredContactMethod.map((m) => CONTACT_METHOD_LABELS[m]).join(' / ');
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
        {row('Best Time to Call', realtor.bestTimeToCall)}
        {row('Assistant', realtor.assistantName)}
        <DefRow label="Office Email" state={realtor.officeEmail ? undefined : 'unknown'}>
          {realtor.officeEmail
            ? <a href={`mailto:${realtor.officeEmail}`}>{realtor.officeEmail}</a>
            : 'Not recorded'}
        </DefRow>
        {row('License #', realtor.licenseNumber)}
        {row('Brokerage', realtor.brokerageName)}
        <DefRow label="Office Phone" state={realtor.officePhone ? undefined : 'unknown'}>
          {realtor.officePhone
            ? <PhoneLink number={realtor.officePhone}>{realtor.officePhone}</PhoneLink>
            : 'Not recorded'}
        </DefRow>
        <DefRow label="Secondary Email" state={realtor.secondaryEmail ? undefined : 'unknown'}>
          {realtor.secondaryEmail
            ? <a href={`mailto:${realtor.secondaryEmail}`}>{realtor.secondaryEmail}</a>
            : 'Not recorded'}
        </DefRow>
        {row('Lead Source', realtor.leadSource)}
      </dl>
    </section>
  );
}
