// Choosing who to email.
//
// The header's Send Email button and each contact row's ✉ button both land here. With one
// stored address the picker is skipped entirely; with several the operator chooses, because
// emailing the listing agent instead of the seller is not a recoverable mistake.
//
// Nothing is sent from this app. The picker hands off to the existing draft flow, which ends
// at a reviewed draft and a mailto/copy handoff the operator completes in their own client.

import type { Contact, PropertyContactRole } from '../../../domain/types';
import { contactFullName } from '../../../domain/factories';
import { Modal } from '../../../components/ui';

export interface EmailRecipient {
  contact: Contact;
  role: PropertyContactRole;
  email: string;
  label: string;
}

export function recipientsFor(
  entries: { role: PropertyContactRole; contact: Contact }[],
): EmailRecipient[] {
  const out: EmailRecipient[] = [];
  for (const { role, contact } of entries) {
    if (contact.doNotContact) continue;
    for (const e of contact.emails) {
      if (!e.email.trim()) continue;
      out.push({ contact, role, email: e.email.trim(), label: e.label || 'main' });
    }
  }
  return out;
}

export default function EmailRecipientPicker({ recipients, onPick, onClose }: {
  recipients: EmailRecipient[];
  onPick: (r: EmailRecipient) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Who should this email go to?" onClose={onClose}>
      <p className="small muted">
        More than one address is stored for this property. Pick the recipient — the draft is
        prepared for review and never sent by this app.
      </p>
      <div className="stack">
        {recipients.map((r) => (
          <button
            key={`${r.contact.id}-${r.email}`}
            className="btn recipient-option"
            onClick={() => onPick(r)}
          >
            <span>
              <strong>{contactFullName(r.contact)}</strong>
              <span className="badge neutral" style={{ marginLeft: 6 }}>{r.role.role}</span>
            </span>
            <span className="small muted">{r.email}{r.label && r.label !== 'main' ? ` (${r.label})` : ''}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

/** Shown instead of the picker when no contact has an email address yet. */
export function NoEmailNotice({ onClose, onAddContact }: { onClose: () => void; onAddContact: () => void }) {
  return (
    <Modal title="No email address on file" onClose={onClose}>
      <p>
        None of this property&rsquo;s contacts has a stored email address. Addresses are often
        discovered mid-call — add one to the owner or listing agent and the email actions
        become available immediately.
      </p>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={onAddContact}>Open contacts</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
