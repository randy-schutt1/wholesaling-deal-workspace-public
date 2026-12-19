import { useState } from 'react';
import { CONTACT_ROLES, CONTACT_ROLE_LABELS } from '../../domain/propertyList';
import type { ContactRole, Property, CallSession } from '../../domain/types';
import { useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import { contactFullName } from '../../domain/factories';
import { startCall } from '../../services/callService';
import { recordDialLifecycle } from '../../services/callWorkspaceService';
import { activeProvider } from '../../services/telephony';
import { Field, Modal } from '../../components/ui';

export default function StartCallModal({ property, operatorId, onClose, onStarted }: {
  property: Property; operatorId: string; onClose: () => void;
  /**
   * `dialed` says the system dialer was launched, which is what makes a later return to this
   * window meaningful. A session started without dialling (inbound, or dialling by hand from
   * another device) has no handoff to come back from.
   */
  onStarted: (s: CallSession, meta?: { dialed?: boolean }) => void;
}) {
  const { data } = useQuery(async () => {
    const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === property.id);
    const contacts = await Promise.all(roles.map((r) => repos.contacts.get(r.contactId)));
    return roles.map((role, i) => ({ role, contact: contacts[i]! })).filter((x) => x.contact);
  }, [property.id], ['propertyContactRoles', 'contacts']);
  const [contactId, setContactId] = useState('');
  const [role, setRole] = useState<ContactRole>('SELLER');
  const [direction, setDirection] = useState<'OUTBOUND' | 'INBOUND'>('OUTBOUND');
  const [phone, setPhone] = useState('');
  const [audio, setAudio] = useState<'IPHONE' | 'MAC'>('IPHONE');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const options = data ?? [];
  const selectContact = (id: string) => {
    setContactId(id);
    const found = options.find((o) => o.contact.id === id);
    if (found) { setRole(found.role.role); setPhone(found.contact.phones[0]?.number ?? ''); }
  };

  return (
    <Modal title="Start call" onClose={onClose}>
      <p className="small muted">A call session requires the contact and their role. The matching published script version opens in the drawer and is snapshotted on the session.</p>
      {error && <div className="notice error" role="alert">{error}</div>}
      {options.length === 0 ? (
        <div className="notice warn">No contacts are linked to this property yet. Add one on the Contacts tab first.</div>
      ) : (
        <>
          <Field label="Contact (required)">
            <select value={contactId} onChange={(e) => selectContact(e.target.value)}>
              <option value="">— choose contact —</option>
              {options.map((o) => (
                <option key={o.role.id} value={o.contact.id} disabled={o.contact.doNotContact}>
                  {contactFullName(o.contact)} ({o.role.role}){o.contact.doNotContact ? ' — DNC' : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Contact role on this call (required)">
            <select value={role} onChange={(e) => setRole(e.target.value as ContactRole)}>
              {CONTACT_ROLES.map((r) => (
                <option key={r} value={r}>{CONTACT_ROLE_LABELS[r]}</option>
              ))}
            </select>
          </Field>
          <Field label="Direction">
            <select value={direction} onChange={(e) => setDirection(e.target.value as 'OUTBOUND' | 'INBOUND')}>
              <option value="OUTBOUND">Outbound (we called)</option>
              <option value="INBOUND">Inbound (they called)</option>
            </select>
          </Field>
          {direction === 'OUTBOUND' && <>
            <Field label="Phone number"><select value={phone} onChange={(e) => setPhone(e.target.value)}><option value="">— select number —</option>{(options.find(o => o.contact.id === contactId)?.contact.phones ?? []).map((p,i) => <option key={i} value={p.number}>{p.label}: {p.number}</option>)}</select></Field>
            <Field label="Preferred call audio"><select value={audio} onChange={e=>setAudio(e.target.value as 'IPHONE'|'MAC')}><option value="IPHONE">iPhone</option><option value="MAC">Mac microphone & speakers</option></select></Field>
            <p className="small muted">{audio==='MAC'?'Enable Calls on Other Devices on your iPhone and allow calls on this Mac. Accept the call in Apple’s calling app to use your Mac microphone and speakers.':'Apple’s calling app opens on this device. To speak on your iPhone, use the audio/device control in Apple’s calling interface.'} Audio routing is controlled by Apple. A started session earns no points until you save an actual call outcome.</p>
          </>}
          <div className="row" style={{ marginTop: 10 }}>
            {direction==='OUTBOUND' && <button className="btn primary" disabled={!contactId||!phone||busy||property.doNotContact} onClick={async()=>{
              setBusy(true);setError('');
              try {
                const s=await startCall({propertyId:property.id,contactId,contactRole:role,operatorId,direction,phoneNumber:phone});
                // Through the active phone (D-150 audit F6): the system phone in the real workspace, the
                // simulated one in practice — never a tel: link of its own. The hand-off is stamped (F11).
                const provider=activeProvider();
                const who=options.find((o)=>o.contact.id===contactId)?.contact;
                const result=await provider.dial({number:phone,attemptId:s.id,displayName:who?contactFullName(who):''});
                if(!result.handedOff){ setError(result.error||'That number cannot be dialled. Check it on the contact.'); onStarted(s); return; }
                await recordDialLifecycle(s.id,{providerId:provider.id,handedOffAt:new Date().toISOString()},operatorId).catch(()=>{});
                onStarted(s, { dialed: true });
              }
              catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
            }}>☎ Call via iPhone / Mac</button>}

            <button className="btn primary" disabled={!contactId || busy || property.doNotContact} onClick={async () => {
              setBusy(true);
              try {
                const s = await startCall({ propertyId: property.id, contactId, contactRole: role, operatorId, direction });
                onStarted(s);
              } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
            }}>Start call session</button>
            <button className="btn" onClick={onClose}>Cancel</button>
          </div>
        </>
      )}
    </Modal>
  );
}
