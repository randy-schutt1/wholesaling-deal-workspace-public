/**
 * Who this buyer is, and the four things you do about them.
 *
 * Call and Email are the actions that start work, so they lead. Edit Buyer is the one amber
 * control — it is the action that changes the record — following the same one-accent-per-
 * screen rule the Properties page uses.
 *
 * Call and Email are disabled outright for a do-not-contact buyer. A greyed-out button with a
 * reason is a rule the operator can see; a button that opens a dialog and then refuses is a
 * rule they discover by tripping over it.
 */

import type { Buyer } from '../../../domain/types';
import { buyerDisplayName, readBuyBox } from '../../../domain/buyer';
import { Icon } from '../../../components/icons';
import { BuyerLogo, BuyerStatusBadge, BuyerTypeBadge } from '../components/buyerBits';

export interface BuyerProfileActions {
  onCall: () => void;
  onEmail: () => void;
  onAddNote: () => void;
  onEdit: () => void;
}

export function BuyerProfileHeader({ buyer, canCall, canEmail, actions }: {
  buyer: Buyer;
  canCall: boolean;
  canEmail: boolean;
  actions: BuyerProfileActions;
}) {
  const name = buyerDisplayName(buyer);
  const box = readBuyBox(buyer);
  const blocked = buyer.status === 'DO_NOT_CONTACT';
  const blockedReason = 'Suppressed: this buyer is marked do-not-contact.';

  return (
    <section className="rl-card">
      <div className="rl-profile-head">
        <div className="rl-identity">
          <BuyerLogo name={name} logoUrl={buyer.logoUrl} large />
          <div>
            <h2>
              {name}
              {buyer.buyerTypes.map((t) => <BuyerTypeBadge key={t} type={t} />)}
              <BuyerStatusBadge status={buyer.status} />
            </h2>
            <p className="rl-identity-markets">
              {box.markets.length > 0
                ? box.markets.join(', ')
                : 'No markets recorded yet'}
              {buyer.organizationName && buyer.organizationName !== name && (
                <> · <strong>{buyer.organizationName}</strong></>
              )}
            </p>
          </div>
        </div>

        <div className="rl-profile-actions">
          <button
            type="button" className="pp-btn"
            disabled={blocked || !canCall}
            title={blocked ? blockedReason : canCall ? 'Log a call with this buyer' : 'No phone number on file'}
            onClick={actions.onCall}
          >
            <Icon name="phone" size={15} />
            Call
          </button>
          <button
            type="button" className="pp-btn"
            disabled={blocked || !canEmail}
            title={blocked ? blockedReason : canEmail ? 'Compose an email to this buyer' : 'No email address on file'}
            onClick={actions.onEmail}
          >
            <Icon name="mail" size={15} />
            Email
          </button>
          <button type="button" className="pp-btn" onClick={actions.onAddNote}>
            <Icon name="script" size={15} />
            Add Note
          </button>
          <button type="button" className="pp-btn edit" onClick={actions.onEdit}>
            <span aria-hidden="true">✎</span>
            Edit Buyer
          </button>
        </div>
      </div>

      {blocked && (
        <p className="notice warn small" style={{ marginTop: 12, marginBottom: 0 }}>
          This buyer is marked <strong>Do Not Contact</strong>. Calls, emails, deal packages
          and outreach follow-ups are suppressed until the status is changed in Edit Buyer.
        </p>
      )}
    </section>
  );
}
