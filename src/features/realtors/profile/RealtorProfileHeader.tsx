/**
 * Who this agent is, and the four things you do about them.
 *
 * Call and Email are the actions that start work, so they lead. Edit Realtor is the one
 * amber control — it is the action that changes the record — following the same
 * one-accent-per-screen rule the Properties page uses.
 *
 * Call and Email are disabled outright for a do-not-contact agent. A greyed-out button with
 * a reason is a rule the operator can see; a button that opens a dialog and then refuses is
 * a rule they discover by tripping over it.
 */

import type { Realtor } from '../../../domain/types';
import { AGENT_TYPE_LABELS, realtorDisplayName } from '../../../domain/realtor';
import { Icon } from '../../../components/icons';
import { AgentTypeBadge, RealtorAvatar, StatusBadge } from '../components/realtorBits';

export interface RealtorProfileActions {
  onCall: () => void;
  onEmail: () => void;
  onAddNote: () => void;
  onEdit: () => void;
}

export function RealtorProfileHeader({ realtor, actions }: {
  realtor: Realtor;
  actions: RealtorProfileActions;
}) {
  const name = realtorDisplayName(realtor);
  const blocked = realtor.status === 'DO_NOT_CONTACT';
  const blockedReason = 'Suppressed: this realtor is marked do-not-contact.';
  const canEmail = !!(realtor.email || realtor.officeEmail || realtor.secondaryEmail);
  const canCall = !!(realtor.mobilePhone || realtor.phone || realtor.officePhone);

  return (
    <section className="rl-card">
      <div className="rl-profile-head">
        <div className="rl-identity">
          <RealtorAvatar name={name} avatarUrl={realtor.avatarUrl} large />
          <div>
            <h2>
              {name}
              {realtor.agentTypes.map((t) => <AgentTypeBadge key={t} type={t} />)}
              <StatusBadge status={realtor.status} />
            </h2>
            <p className="rl-identity-markets">
              {realtor.markets.length > 0
                ? realtor.markets.join(', ')
                : 'No markets recorded yet'}
              {realtor.brokerageName && (
                <> · <strong>{realtor.brokerageName}</strong></>
              )}
            </p>
          </div>
        </div>

        <div className="rl-profile-actions">
          <button
            type="button" className="pp-btn"
            disabled={blocked || !canCall}
            title={blocked ? blockedReason : canCall ? 'Log a call with this realtor' : 'No phone number on file'}
            onClick={actions.onCall}
          >
            <Icon name="phone" size={15} />
            Call
          </button>
          <button
            type="button" className="pp-btn"
            disabled={blocked || !canEmail}
            title={blocked ? blockedReason : canEmail ? 'Compose an email to this realtor' : 'No email address on file'}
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
            Edit Realtor
          </button>
        </div>
      </div>

      {blocked && (
        <p className="notice warn small" style={{ marginTop: 12, marginBottom: 0 }}>
          This realtor is marked <strong>Do Not Contact</strong>. Calls, emails and outreach
          follow-ups are suppressed until the status is changed in Edit Realtor.
        </p>
      )}
      {realtor.agentTypes.length === 0 && (
        <p className="small muted" style={{ marginTop: 10, marginBottom: 0 }}>
          No agent type recorded yet — set one in Edit Realtor so this agent appears under
          {' '}{AGENT_TYPE_LABELS.LISTING_AGENT} and similar filters.
        </p>
      )}
    </section>
  );
}
