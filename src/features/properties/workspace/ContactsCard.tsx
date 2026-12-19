// Owner & Contacts — who to call, and the two buttons that start the call or the email.
//
// Built for information arriving late: an email address discovered halfway through a call is
// typed straight into the row and saved on blur, with provenance recorded as REPORTED by the
// person who gave it. There is no "edit mode" to enter first.

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Contact, PropertyContactRole } from '../../../domain/types';
import { contactFullName, touch } from '../../../domain/factories';
import { formatPhone } from '../../../domain/normalize';
import { repos } from '../../../storage/repositories/repos';
import { appendTimelineEvent } from '../../../services/timelineService';
import { nowIso } from '../../../utils/util';
import { EvidenceBadge } from '../../../components/ui';

export interface ContactEntry { role: PropertyContactRole; contact: Contact }

import { CONTACT_ROLES, CONTACT_ROLE_LABELS } from '../../../domain/propertyList';

// One vocabulary, from `domain/propertyList`. This card kept its own copy, so adding LENDER
// and VENDOR to the type (D-107) would have rendered them here as raw enum keys — the drift
// that copy existed to cause.
const ROLE_LABELS = CONTACT_ROLE_LABELS;

/** Owner-side roles first, then agents, then everyone else — call order, not alphabetical. */
const ROLE_ORDER: PropertyContactRole['role'][] = CONTACT_ROLES;

export function sortContactEntries(entries: ContactEntry[]): ContactEntry[] {
  return [...entries].sort((a, b) => {
    if (a.role.isPrimary !== b.role.isPrimary) return a.role.isPrimary ? -1 : 1;
    const ai = ROLE_ORDER.indexOf(a.role.role);
    const bi = ROLE_ORDER.indexOf(b.role.role);
    if (ai !== bi) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    return contactFullName(a.contact).localeCompare(contactFullName(b.contact));
  });
}

export default function ContactsCard({
  entries, operatorId, propertyDnc, onCall, onEmail, onEdit, onAdd, onFollowUp,
}: {
  entries: ContactEntry[];
  operatorId: string;
  propertyDnc: boolean;
  onCall: (entry: ContactEntry) => void;
  onEmail: (entry: ContactEntry, email: string) => void;
  onEdit: (entry: ContactEntry) => void;
  onAdd: () => void;
  onFollowUp: (entry: ContactEntry) => void;
}) {
  const ordered = sortContactEntries(entries);
  return (
    <section className="card contacts-card">
      <div className="row between card-head">
        <h2>Owner &amp; Contacts</h2>
        <button className="btn small" onClick={onAdd}>+ Add</button>
      </div>
      {ordered.length === 0 ? (
        <p className="muted small">
          No contacts linked yet. Add the owner or listing agent to enable the call and email
          actions.
        </p>
      ) : ordered.map((entry) => (
        <ContactRow key={entry.role.id} entry={entry} operatorId={operatorId}
          propertyDnc={propertyDnc} onCall={onCall} onEmail={onEmail} onEdit={onEdit} onFollowUp={onFollowUp} />
      ))}
    </section>
  );
}

function ContactRow({ entry, operatorId, propertyDnc, onCall, onEmail, onEdit, onFollowUp }: {
  entry: ContactEntry;
  operatorId: string;
  propertyDnc: boolean;
  onCall: (entry: ContactEntry) => void;
  onEmail: (entry: ContactEntry, email: string) => void;
  onEdit: (entry: ContactEntry) => void;
  onFollowUp: (entry: ContactEntry) => void;
}) {
  const navigate = useNavigate();
  const { contact, role } = entry;
  const phone = contact.phones[0]?.number ?? '';
  const email = contact.emails[0]?.email ?? '';
  const suppressed = propertyDnc || contact.doNotContact;
  const initials = contactFullName(contact).split(/\s+/).filter(Boolean)
    .slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '·';

  return (
    <div className="contact-row">
      {/* Name line first, with the four actions as a compact cluster on the right; the
          details below then get the card's full width (owner, 2026-09-07: the phone was
          being squeezed to two characters beside 34px buttons). */}
      <div className="contact-head">
        <span className="contact-avatar" aria-hidden="true">{initials}</span>
        <div className="contact-identity">
          <strong className="contact-name">{contactFullName(contact)}</strong>
          <div className="contact-badges">
            {role.isPrimary && <span className="badge stage">PRIMARY</span>}
            <span className="badge neutral">{ROLE_LABELS[role.role] ?? role.role}</span>
            {contact.doNotContact && <span className="badge dead">DNC</span>}
            {/* This person also has a relationship record. Without this the same agent was
                two people — one here, one on the Agents screen — with nothing saying so. */}
            {contact.realtorId && (
              <button
                type="button" className="badge verified contact-agent-link"
                aria-label={`Open the agent record for ${contactFullName(contact)}`}
                title={`Open the agent record for ${contactFullName(contact)}`}
                onClick={() => navigate(`/realtors?realtor=${encodeURIComponent(contact.realtorId!)}`)}
              >
                AGENT RECORD
              </button>
            )}
          </div>
        </div>
        <div className="contact-actions">
          <button className="btn small icon-btn" aria-label={`Call ${contactFullName(contact)}`}
            title={suppressed ? 'Suppressed: do-not-contact' : 'Start a call with this contact'}
            disabled={suppressed || !phone} onClick={() => onCall(entry)}>☎</button>
          <button className="btn small icon-btn" aria-label={`Email ${contactFullName(contact)}`}
            title={email ? `Draft an email to ${email}` : 'No email address on file yet'}
            disabled={suppressed || !email} onClick={() => onEmail(entry, email)}>✉</button>
          {/* A follow-up is not outreach on its own (it may be RESEARCH or WAIT_FOR_DOCS), so it
              stays available even when calls and emails are suppressed; the modal enforces the
              do-not-contact rule on outreach types. On the owner/co-owner it schedules a
              seller follow-up. */}
          <button className="btn small icon-btn" aria-label={`Schedule a follow-up with ${contactFullName(contact)}`}
            title={`Schedule a follow-up with ${contactFullName(contact)}`}
            onClick={() => onFollowUp(entry)}>🗓</button>
          <button className="btn small icon-btn" aria-label={`Edit ${contactFullName(contact)}`}
            title="Edit this contact" onClick={() => onEdit(entry)}>✎</button>
        </div>
      </div>
      <div className="contact-body">
        {contact.company && <div className="small muted contact-company">{contact.company}</div>}
        <InlineContactField kind="phone" contact={contact} propertyId={role.propertyId} operatorId={operatorId} />
        <InlineContactField kind="email" contact={contact} propertyId={role.propertyId} operatorId={operatorId} />
      </div>
      <div className="small muted contact-prov">
        <EvidenceBadge status={contact.provenance.evidenceStatus} />
        {contact.provenance.sourceName && <span> · {contact.provenance.sourceName}</span>}
      </div>
    </div>
  );
}

/**
 * Phone and email are editable in place because they are so often the thing the operator
 * learns on the call (owner, 2026-09-06: the phone too, not only the email). Saving records
 * the value as REPORTED with the contact as the source — a number read out over the phone
 * is a statement, not a verified fact. The same record backs the Contacts tab, so what is
 * typed here is what shows there.
 */
export function InlineContactField({ kind, contact, propertyId, operatorId }: {
  kind: 'phone' | 'email'; contact: Contact; propertyId: string; operatorId: string;
}) {
  const stored = kind === 'phone' ? (contact.phones[0]?.number ?? '') : (contact.emails[0]?.email ?? '');
  const [text, setText] = useState(stored);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Follow the record when it changes elsewhere — an edit on the Contacts tab, or a script
  // answer syncing the same field — unless the operator is mid-edit here.
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(stored); }, [stored, focused]);

  // Blur is not a guarantee. An operator who types a value and immediately hits Next
  // Property never blurs the field, and what they just got out of a seller would be gone.
  // These refs let the commit run from the unmount path too.
  const latest = useRef({ text, stored });
  latest.current = { text, stored };
  const committing = useRef(false);

  const commit = async (value = latest.current.text) => {
    const next = value.trim();
    if (next === latest.current.stored || committing.current) return;
    if (kind === 'email' && next && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)) {
      setError('That does not look like an email address — it has not been saved.');
      return;
    }
    if (kind === 'phone' && next && next.replace(/\D/g, '').length < 10) {
      setError('That does not look like a full phone number — it has not been saved.');
      return;
    }
    setError('');
    setSaving(true);
    committing.current = true;
    try {
      await saveContactField({ contact, kind, value: next, propertyId, operatorId });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setText(stored);
    } finally {
      committing.current = false;
      setSaving(false);
    }
  };

  // Leaving the property is a commit, not a discard.
  useEffect(() => () => { void commit(latest.current.text); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`contact-${kind}`}>
      <input
        className={kind === 'email' ? 'inline-email' : 'inline-phone'}
        type={kind === 'email' ? 'email' : 'tel'}
        inputMode={kind === 'email' ? 'email' : 'tel'}
        aria-label={`${kind === 'email' ? 'Email address' : 'Phone number'} for ${contactFullName(contact)}`}
        placeholder={kind === 'email' ? 'Add email…' : 'Add phone…'}
        value={focused || kind === 'email' ? text : (text ? formatPhone(text) : '')}
        onFocus={() => setFocused(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => { setFocused(false); void commit(); }}
        // Commit directly rather than relying on the blur that follows: one path, one
        // outcome, whether or not the browser moves focus.
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          void commit();
          (e.target as HTMLInputElement).blur();
        }}
      />
      {saving && <span className="small muted">Saving…</span>}
      {error && <div className="small notice error" role="alert">{error}</div>}
    </div>
  );
}

/**
 * Write one phone or email onto a contact as a REPORTED value, with a timeline line. Shared
 * by the inline fields above and by the call script, so a value captured in either place
 * lands on the same record the same way.
 */
export async function saveContactField(input: {
  contact: Contact; kind: 'phone' | 'email'; value: string; propertyId: string; operatorId: string;
  /** Where it came from, for provenance. Defaults to the contact's own statement. */
  sourceName?: string;
}): Promise<Contact> {
  const { contact, kind, propertyId, operatorId } = input;
  const next = input.value.trim();
  const fresh = (await repos.contacts.get(contact.id)) ?? contact;
  const phones = kind === 'phone'
    ? (next ? [{ label: fresh.phones[0]?.label ?? 'main', number: next }, ...fresh.phones.slice(1)] : fresh.phones.slice(1))
    : fresh.phones;
  const emails = kind === 'email'
    ? (next ? [{ label: fresh.emails[0]?.label ?? 'main', email: next }, ...fresh.emails.slice(1)] : fresh.emails.slice(1))
    : fresh.emails;
  const saved = touch({
    ...fresh,
    phones,
    emails,
    provenance: {
      ...fresh.provenance,
      evidenceStatus: 'REPORTED' as const,
      sourceName: input.sourceName || fresh.provenance.sourceName || 'Stated by contact',
      observedAt: nowIso(),
      enteredBy: operatorId,
    },
  }, operatorId);
  await repos.contacts.put(saved);
  await appendTimelineEvent({
    propertyId, operatorId, eventType: 'FIELD_VALUE_UPDATED',
    summary: `${kind === 'phone' ? 'Phone' : 'Email'} recorded for ${contactFullName(fresh)}: ${next || '(cleared)'} (REPORTED)`,
    linkedEntityType: 'contact', linkedEntityId: fresh.id,
  });
  return saved;
}
