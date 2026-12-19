import { useState } from 'react';
import type { Contact, ContactRole, Property, PropertyContactRole } from '../../../domain/types';
import { useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { newContact, contactFullName, touch } from '../../../domain/factories';
import { linkContact, unlinkContact } from '../../../services/propertyService';
import { ConfirmDialog, Field, Modal, EvidenceBadge } from '../../../components/ui';
import { formatPhone } from '../../../domain/normalize';

import { CONTACT_ROLES, CONTACT_ROLE_LABELS } from '../../../domain/propertyList';

export default function ContactsTab({ property, operatorId }: { property: Property; operatorId: string }) {
  const [modal, setModal] = useState<{ contact?: Contact; role?: PropertyContactRole } | null>(null);
  const [removing, setRemoving] = useState<{ contact: Contact; role: PropertyContactRole } | null>(null);
  const [error, setError] = useState('');
  const { data } = useQuery(async () => {
    const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === property.id);
    const contacts = await Promise.all(roles.map((r) => repos.contacts.get(r.contactId)));
    return roles.map((role, i) => ({ role, contact: contacts[i] }));
  }, [property.id], ['propertyContactRoles', 'contacts']);

  return (
    <div className="card">
      <div className="row between">
        <h2>Contacts & roles</h2>
        <button className="btn small primary" onClick={() => setModal({})}>+ Add contact</button>
      </div>
      <p className="small muted">A person's statements are recorded as REPORTED evidence, never as verified facts. Missing contact info stays blank.</p>
      {error && <div className="notice error" role="alert">{error}</div>}
      {(data ?? []).length === 0 ? <p className="muted">No contacts linked yet.</p> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Name</th><th>Role</th><th>Primary</th><th>Phones</th><th>Emails</th><th>Agency / representation</th><th>Provenance</th><th></th></tr></thead>
            <tbody>
              {(data ?? []).map(({ role, contact }) => contact && (
                <tr key={role.id}>
                  <td><strong>{contactFullName(contact)}</strong>{contact.company && <div className="small muted">{contact.company}</div>}
                    {contact.doNotContact && <span className="badge dead">DNC</span>}</td>
                  <td><span className="badge neutral">{role.role}</span>
                    {role.ownershipOrDecisionStatus && <div className="small muted">{role.ownershipOrDecisionStatus}</div>}</td>
                  <td>{role.isPrimary ? '★ primary' : ''}</td>
                  <td className="small">{contact.phones.map((p) => <div key={p.number}>{formatPhone(p.number)} <span className="muted">({p.label})</span></div>)}</td>
                  <td className="small">{contact.emails.map((e) => <div key={e.email}>{e.email}</div>)}</td>
                  <td className="small">
                    {role.agencyRepresentationStatus && <div>Representation: {role.agencyRepresentationStatus}</div>}
                    {role.buyerSideParticipationStatus && <div>Buyer-side: {role.buyerSideParticipationStatus}</div>}
                    {role.brokerApprovalStatus && <div>Broker approval: {role.brokerApprovalStatus}</div>}
                    {role.requiredDisclosures && <div>Disclosures: {role.requiredDisclosures}</div>}
                  </td>
                  <td><EvidenceBadge status={contact.provenance.evidenceStatus} /></td>
                  <td>
                    <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                      <button className="btn small" onClick={() => setModal({ contact, role })}>Edit</button>
                      <button className="btn small danger" aria-label={`Remove ${contactFullName(contact)}`}
                        onClick={() => setRemoving({ contact, role })}>Remove</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && (
        <ContactModal propertyId={property.id} operatorId={operatorId}
          existingContact={modal.contact} existingRole={modal.role} onClose={() => setModal(null)} />
      )}
      {removing && (
        <ConfirmDialog
          title="Remove contact"
          scope={`${contactFullName(removing.contact)} (${removing.role.role}) will be removed from this property. Calls, drafts and history already recorded with this person are kept. If they are linked to no other property, the contact record itself is removed too.`}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            try { await unlinkContact({ propertyId: property.id, roleId: removing.role.id, operatorId }); setError(''); }
            catch (e) { setError(e instanceof Error ? e.message : String(e)); }
            setRemoving(null);
          }}
        />
      )}
    </div>
  );
}

function ContactModal({ propertyId, operatorId, existingContact, existingRole, onClose }: {
  propertyId: string; operatorId: string; existingContact?: Contact; existingRole?: PropertyContactRole; onClose: () => void;
}) {
  const [c, setC] = useState<Contact>(existingContact ?? newContact(operatorId));
  const [role, setRole] = useState<ContactRole>(existingRole?.role ?? 'SELLER');
  const [isPrimary, setIsPrimary] = useState(existingRole?.isPrimary ?? false);
  const [roleDetails, setRoleDetails] = useState({
    ownershipOrDecisionStatus: existingRole?.ownershipOrDecisionStatus ?? '',
    agencyRepresentationStatus: existingRole?.agencyRepresentationStatus ?? '',
    buyerSideParticipationStatus: existingRole?.buyerSideParticipationStatus ?? '',
    brokerApprovalStatus: existingRole?.brokerApprovalStatus ?? '',
    requiredDisclosures: existingRole?.requiredDisclosures ?? '',
    notes: existingRole?.notes ?? '',
  });
  const [phone, setPhone] = useState(c.phones[0]?.number ?? '');
  const [email, setEmail] = useState(c.emails[0]?.email ?? '');
  const [error, setError] = useState('');

  const save = async () => {
    const contact: Contact = {
      ...c,
      phones: phone.trim() ? [{ label: c.phones[0]?.label ?? 'main', number: phone.trim() }, ...c.phones.slice(1)] : c.phones.slice(1),
      emails: email.trim() ? [{ label: c.emails[0]?.label ?? 'main', email: email.trim() }, ...c.emails.slice(1)] : c.emails.slice(1),
    };
    try {
      if (existingRole) {
        await repos.contacts.put(touch(contact, operatorId));
        await repos.propertyContactRoles.put(touch({ ...existingRole, role, isPrimary, ...roleDetails }, operatorId));
      } else {
        await linkContact({ propertyId, contact, role, isPrimary, operatorId, roleDetails });
      }
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <Modal title={existingContact ? 'Edit contact' : 'Add contact'} onClose={onClose} wide>
      {error && <div className="notice error">{error}</div>}
      <div className="grid3">
        <Field label="First name"><input value={c.firstName} onChange={(e) => setC({ ...c, firstName: e.target.value })} /></Field>
        <Field label="Last name"><input value={c.lastName} onChange={(e) => setC({ ...c, lastName: e.target.value })} /></Field>
        <Field label="Company"><input value={c.company} onChange={(e) => setC({ ...c, company: e.target.value })} /></Field>
        <Field label="Phone"><input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Email"><input value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Preferred channel">
          <select value={c.preferredChannel} onChange={(e) => setC({ ...c, preferredChannel: e.target.value as Contact['preferredChannel'] })}>
            <option value="UNKNOWN">Unknown</option><option value="PHONE">Phone</option>
            <option value="TEXT">Text</option><option value="EMAIL">Email</option>
          </select>
        </Field>
        <Field label="Role">
          <select value={role} onChange={(e) => setRole(e.target.value as ContactRole)}>
            {CONTACT_ROLES.map((r) => <option key={r} value={r}>{CONTACT_ROLE_LABELS[r]}</option>)}
          </select>
        </Field>
        <Field label="Primary contact">
          <label style={{ fontWeight: 400 }}>
            <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />
            Primary for this property
          </label>
        </Field>
        <Field label="Do not contact">
          <label style={{ fontWeight: 400 }}>
            <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={c.doNotContact} onChange={(e) => setC({ ...c, doNotContact: e.target.checked })} />
            Suppress outreach to this person
          </label>
        </Field>
      </div>
      <h3 style={{ marginTop: 10 }}>Agency / representation (recorded neutrally)</h3>
      <div className="grid2">
        <Field label="Ownership / decision-maker status"><input value={roleDetails.ownershipOrDecisionStatus} onChange={(e) => setRoleDetails({ ...roleDetails, ownershipOrDecisionStatus: e.target.value })} /></Field>
        <Field label="Agency representation status"><input value={roleDetails.agencyRepresentationStatus} onChange={(e) => setRoleDetails({ ...roleDetails, agencyRepresentationStatus: e.target.value })} /></Field>
        <Field label="Buyer-side participation status"><input value={roleDetails.buyerSideParticipationStatus} onChange={(e) => setRoleDetails({ ...roleDetails, buyerSideParticipationStatus: e.target.value })} /></Field>
        <Field label="Broker approval status"><input value={roleDetails.brokerApprovalStatus} onChange={(e) => setRoleDetails({ ...roleDetails, brokerApprovalStatus: e.target.value })} /></Field>
        <Field label="Required disclosures"><input value={roleDetails.requiredDisclosures} onChange={(e) => setRoleDetails({ ...roleDetails, requiredDisclosures: e.target.value })} /></Field>
        <Field label="Role notes"><input value={roleDetails.notes} onChange={(e) => setRoleDetails({ ...roleDetails, notes: e.target.value })} /></Field>
      </div>
      <Field label="Contact notes"><textarea value={c.notes} onChange={(e) => setC({ ...c, notes: e.target.value })} /></Field>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={save}>Save contact</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
