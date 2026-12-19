/**
 * The contact strip: the four things you reach for when the phone is already in your hand.
 *
 * Phone and email are real `tel:` / `mailto:` links, not display text — one tap dials on a
 * phone and opens the mail client on a desktop. The website opens externally through the
 * same safety check the rest of the workspace uses, so a stored string can never become a
 * `javascript:` click target.
 *
 * A missing value renders as a plain tile saying it is not recorded, never as an empty link
 * that looks clickable and does nothing.
 */

import type { Realtor } from '../../../domain/types';
import { CONTACT_METHOD_LABELS } from '../../../domain/realtor';
import { Icon, type IconName } from '../../../components/icons';
import { toSafeExternalUrl } from '../../../utils/url';
import { PhoneLink } from '../../../components/PhoneLink';

type Tone = '' | 'tone-green' | 'tone-amber' | 'tone-purple' | 'tone-slate';

function Tile({ icon, tone = '', label, value, hint, href, external, phone, onRecord }: {
  icon: IconName;
  tone?: Tone;
  label: string;
  value: string;
  hint?: string;
  href?: string;
  external?: boolean;
  /** A phone number: rendered through the one phone boundary (D-150 audit F6), never a raw tel: link. */
  phone?: string;
  /** Called when the operator actually uses the link, so the interaction can be logged. */
  onRecord?: () => void;
}) {
  const body = (
    <>
      <span className={`rl-tile-icon ${tone}`.trim()} aria-hidden="true">
        <Icon name={icon} size={17} />
      </span>
      <span className="rl-tile-text">
        <span className="rl-tile-label">{label}</span>
        <span className={`rl-tile-value${value ? '' : ' unknown'}`}>{value || 'Not recorded'}</span>
        {hint && <span className="rl-tile-hint">{hint}</span>}
      </span>
    </>
  );
  if (phone && value) {
    return <PhoneLink className="rl-tile" number={phone} title={`${label}: ${value}`} onClick={onRecord}>{body}</PhoneLink>;
  }
  if (href && value) {
    return (
      <a
        className="rl-tile" href={href} onClick={onRecord}
        {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
        title={external ? href : `${label}: ${value}`}
      >
        {body}
      </a>
    );
  }
  return <div className="rl-tile">{body}</div>;
}

export function RealtorContactCards({ realtor, onEmailClicked, onCallClicked }: {
  realtor: Realtor;
  onEmailClicked: () => void;
  onCallClicked: () => void;
}) {
  const primaryContactName = [realtor.firstName, realtor.lastName].filter(Boolean).join(' ');
  const phone = realtor.mobilePhone || realtor.phone || realtor.officePhone;
  const phoneKind = realtor.mobilePhone ? 'Mobile' : realtor.phone ? 'Direct' : realtor.officePhone ? 'Office' : '';
  const email = realtor.email || realtor.officeEmail || realtor.secondaryEmail;
  const website = toSafeExternalUrl(realtor.website)
    // A site typed as "smitchellrealty.com" is a site, not a broken link — assume https
    // rather than rendering it as unclickable text.
    ?? toSafeExternalUrl(realtor.website ? `https://${realtor.website.replace(/^\/+/, '')}` : '');
  const preferred = realtor.preferredContactMethod.map((m) => CONTACT_METHOD_LABELS[m]).join(' / ');

  return (
    <div className="rl-strip">
      <Tile
        icon="user"
        label="Primary Contact"
        value={primaryContactName || realtor.displayName}
        hint={preferred ? `Prefers ${preferred}` : undefined}
      />
      <Tile
        icon="phone" tone="tone-green"
        label="Phone"
        value={phone}
        hint={phoneKind}
        phone={phone || undefined}
        onRecord={onCallClicked}
      />
      <Tile
        icon="mail" tone="tone-purple"
        label="Email"
        value={email}
        href={email ? `mailto:${email}` : undefined}
        onRecord={onEmailClicked}
      />
      <Tile
        icon="link" tone="tone-slate"
        label="Brokerage Website"
        value={realtor.website}
        href={website ?? undefined}
        external
      />
    </div>
  );
}
