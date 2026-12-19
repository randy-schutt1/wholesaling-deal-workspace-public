/**
 * The contact strip: the four things you reach for when the phone is already in your hand.
 *
 * Phone and email are real `tel:` / `mailto:` links, not display text — one tap dials on a
 * phone and opens the mail client on a desktop. The website opens externally through the same
 * safety check the rest of the workspace uses, so a stored string can never become a
 * `javascript:` click target.
 *
 * A missing value renders as a plain tile saying it is not recorded, never as an empty link
 * that looks clickable and does nothing.
 */

import type { Buyer, BuyerContact } from '../../../domain/types';
import { CONTACT_METHOD_LABELS } from '../../../domain/realtor';
import { buyerContactName } from '../../../domain/factories';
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

export function BuyerContactCards({ buyer, contacts, onEmailClicked, onCallClicked }: {
  buyer: Buyer;
  contacts: BuyerContact[];
  onEmailClicked: () => void;
  onCallClicked: () => void;
}) {
  const primary = contacts.find((c) => c.id === buyer.primaryContactId)
    ?? contacts.find((c) => c.isPrimary) ?? contacts[0];
  const contactName = buyerContactName(primary);
  const phone = primary ? (primary.mobilePhone || primary.phone || primary.officePhone) : '';
  const phoneKind = primary
    ? (primary.mobilePhone ? 'Mobile' : primary.phone ? 'Direct' : primary.officePhone ? 'Office' : '')
    : '';
  const email = (primary ? (primary.email || primary.secondaryEmail) : '') || buyer.acquisitionsEmail;
  const website = toSafeExternalUrl(buyer.website)
    // A site typed as "sunriseequity.com" is a site, not a broken link — assume https rather
    // than rendering it as unclickable text.
    ?? toSafeExternalUrl(buyer.website ? `https://${buyer.website.replace(/^\/+/, '')}` : '');
  const preferred = buyer.preferredContactMethod.map((m) => CONTACT_METHOD_LABELS[m]).join(' / ');
  // Extra contacts are stored and editable; the strip names how many rather than listing
  // them, so the primary contact stays the one thing this card is about.
  const otherContacts = contacts.length - (primary ? 1 : 0);

  return (
    <div className="rl-strip">
      <Tile
        icon="user"
        label="Primary Contact"
        value={contactName}
        hint={otherContacts > 0
          ? `+${otherContacts} more contact${otherContacts === 1 ? '' : 's'}${preferred ? ` · prefers ${preferred}` : ''}`
          : (preferred ? `Prefers ${preferred}` : (primary?.role || undefined))}
      />
      <Tile
        icon="phone" tone="tone-green"
        label={phoneKind ? `Phone` : 'Phone'}
        value={phone}
        hint={phoneKind}
        phone={phone || undefined}
        onRecord={onCallClicked}
      />
      <Tile
        icon="mail" tone="tone-purple"
        label="Email"
        value={email}
        hint={!primary?.email && buyer.acquisitionsEmail ? 'Acquisitions inbox' : undefined}
        href={email ? `mailto:${email}` : undefined}
        onRecord={onEmailClicked}
      />
      <Tile
        icon="link" tone="tone-slate"
        label="Website"
        value={buyer.website}
        href={website ?? undefined}
        external
      />
    </div>
  );
}
