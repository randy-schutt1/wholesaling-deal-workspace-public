import { useState } from 'react';
import type { ContactRole, ListingKind, Property, PropertyType } from '../../domain/types';
import { LISTING_KINDS, LISTING_KIND_LABELS } from '../../domain/propertyList';
import { newContact, newProperty, splitFullName } from '../../domain/factories';
import { linkContact, saveProperty } from '../../services/propertyService';
import { recordLeadSource } from '../../services/leadSourceService';
import { addPplSource, type AttributionResult } from '../../services/leadAttributionService';
import { resolveChannel, sourceKey, SOURCE_IMPLIED_CHANNEL } from '../../domain/propertyList';
import { LeadSourceDialog, PplFields } from '../../components/LeadSourceActions';
import { blankPplChoice, type PplChoice } from '../../components/pplChoice';
import { AutosaveIndicator, DraftRestoredNotice, Field, Modal, SourcedNumberEditor } from '../../components/ui';
import { useConfig } from '../../app/hooks';
import { toSafeExternalUrl } from '../../utils/url';
import { useFormDraft } from '../../app/formDraft';
import {
  autofillFromText, autofillFromUrl, parseListingText, parseListingUrl, type ParsedAgent,
} from '../../domain/listingAutofill';

/**
 * A contact typed (or pasted) on the new-property form. Two slots (owner, 2026-09-07): the
 * listing agent and a second agent or co-lister — enough for how listings are actually
 * staffed, without turning the form into a contacts editor. Each filled slot becomes a
 * linked contact on save, so the Call button, the Owner & Contacts card and the script's
 * agent-name check see them immediately. Blank slots create nothing.
 */
export interface FormContact {
  firstName: string; lastName: string; company: string; phone: string; email: string;
  role: ContactRole;
  /** Where the details came from, for provenance. */
  source: 'TYPED' | 'PASTED';
}
const CONTACT_ROLES: { v: ContactRole; label: string }[] = [
  { v: 'LISTING_AGENT', label: 'Listing agent' }, { v: 'BROKER', label: 'Broker' },
  { v: 'SELLER', label: 'Owner / seller' }, { v: 'CO_OWNER', label: 'Co-owner' },
  { v: 'ATTORNEY', label: 'Attorney' }, { v: 'OTHER', label: 'Other' },
];
export const blankFormContact = (role: ContactRole = 'LISTING_AGENT'): FormContact =>
  ({ firstName: '', lastName: '', company: '', phone: '', email: '', role, source: 'TYPED' });
export const formContactHasContent = (c: FormContact) =>
  !!(c.firstName.trim() || c.lastName.trim() || c.phone.trim() || c.email.trim() || c.company.trim());

/** Pasted agents into blank slots only; a slot the operator filled is left alone. */
export function fillContactSlots(slots: FormContact[], agents: ParsedAgent[]): { slots: FormContact[]; filled: number } {
  const next = slots.map((s) => ({ ...s }));
  let filled = 0;
  for (const agent of agents) {
    const slot = next.find((s) => !formContactHasContent(s));
    if (!slot) break;
    const { firstName, lastName } = splitFullName(agent.name);
    Object.assign(slot, { firstName, lastName, company: agent.brokerage, phone: agent.phone, email: agent.email, source: 'PASTED' as const });
    filled++;
  }
  return { slots: next, filled };
}

const PROPERTY_TYPES: { v: PropertyType; label: string }[] = [
  { v: 'SINGLE_FAMILY', label: 'Single family' }, { v: 'MULTI_FAMILY', label: 'Multi-family' },
  { v: 'CONDO', label: 'Condo' }, { v: 'TOWNHOUSE', label: 'Townhouse' },
  { v: 'MOBILE_HOME', label: 'Mobile home' }, { v: 'LAND', label: 'Land (house analysis blocked)' },
  { v: 'OTHER', label: 'Other' },
];

/** "Zillow" for a Zillow link, and so on — the portal the facts were collected from. '' otherwise. */
function listingPortal(url: string | undefined): string {
  const parsed = parseListingUrl(url ?? '');
  if (!parsed) return '';
  try {
    const host = new URL(toSafeExternalUrl(url) ?? '').hostname.replace(/^www\./i, '').toLowerCase();
    if (host.endsWith('zillow.com')) return 'Zillow';
    if (host.endsWith('redfin.com')) return 'Redfin';
    if (host.endsWith('realtor.com')) return 'Realtor.com';
    if (host.endsWith('propwire.com')) return 'PropWire';
  } catch { /* not a URL */ }
  return '';
}

/** A property draft worth offering back: something typed, not just an empty record. */
export function propertyDraftHasContent(p: Property): boolean {
  const text = [p.address1, p.unit, p.city, p.state, p.zip, p.county, p.apn, p.listingUrl, p.market, p.campaign, p.source, p.notes];
  if (text.some((t) => (t ?? '').trim())) return true;
  const facts = [p.askingPriceCents, p.sqft, p.beds, p.baths, p.yearBuilt, p.lotSize];
  return facts.some((f) => f && f.value !== null);
}

export default function PropertyForm({ existing, onClose, onSaved }: {
  existing?: Property; onClose: () => void; onSaved?: (p: Property) => void;
}) {
  const cfg = useConfig();
  const op = cfg?.currentOperatorId ?? 'op-owner';
  /**
   * A property typed in by hand starts as FOR_SALE (owner, 2026-09-09).
   *
   * `UNKNOWN` is the right reading for a record that never had the field — that is D-087's
   * rule and it still holds — but it is the wrong thing to ask of someone who is adding a
   * property they are looking at. Almost every one is a listing for sale, and Unknown made
   * that the one fact you had to set by hand every time.
   *
   * Deliberately set HERE and not in `newProperty`: the importer only writes a listing kind
   * when the sheet maps one, so a default in the factory would mark every row of an unmapped
   * rental sheet "for sale" and contradict the warning the importer prints (D-088).
   */
  const [p, setP] = useState<Property>(existing ?? newProperty(op, { listingKind: 'FOR_SALE' }));
  const [error, setError] = useState('');
  const [autofillNote, setAutofillNote] = useState('');
  const [pasted, setPasted] = useState('');
  const [contacts, setContacts] = useState<FormContact[]>(() => [blankFormContact('LISTING_AGENT'), blankFormContact('LISTING_AGENT')]);
  // "Also a PPL lead" (D-150): off every time the form opens, so a lead is PPL only when said so.
  const [alsoPpl, setAlsoPpl] = useState(false);
  const [ppl, setPpl] = useState<PplChoice>(blankPplChoice);
  const [sourceDialog, setSourceDialog] = useState(false);
  const [sourceNotice, setSourceNotice] = useState('');
  /** Set once the property exists but its PPL mark did not save — the form stays open to retry it. */
  const [pplFailed, setPplFailed] = useState<{ saved: Property; result: AttributionResult } | null>(null);
  const setContact = (i: number, patch: Partial<FormContact>) =>
    setContacts((prev) => prev.map((c, j) => (j === i ? { ...c, ...patch, source: 'TYPED' } : c)));
  const set = (patch: Partial<Property>) => setP((prev) => ({ ...prev, ...patch }));

  const describe = (what: string, filled: string[], skipped: string[]) => {
    if (filled.length === 0 && skipped.length === 0) return `Nothing recognisable in the ${what}.`;
    const parts = [];
    if (filled.length) parts.push(`Filled ${filled.join(', ')} from the ${what}.`);
    if (skipped.length) parts.push(`Left ${skipped.join(', ')} as you entered ${skipped.length === 1 ? 'it' : 'them'}.`);
    return parts.join(' ');
  };

  // The link carries the address (owner, 2026-09-06): read it off the URL, no request made.
  const fillFromUrl = () => {
    const parsed = parseListingUrl(p.listingUrl ?? '');
    if (!parsed) return;
    const r = autofillFromUrl(p, parsed);
    if (Object.keys(r.patch).length) set(r.patch);
    // Blur re-runs this after Enter already did the work; a run that changes nothing keeps
    // the note that says what the earlier one filled.
    if (r.filled.length || r.skipped.length) setAutofillNote(describe('link', r.filled, r.skipped));
  };

  // The page text the operator copied. Parsed here; nothing is fetched.
  const fillFromPasted = () => {
    const parsed = parseListingText(pasted);
    const r = autofillFromText(p, parsed, op, (p.listingUrl ?? '').trim());
    if (Object.keys(r.patch).length) set(r.patch);
    const filled = [...r.filled];
    if (!existing && parsed.agents.length) {
      const c = fillContactSlots(contacts, parsed.agents);
      if (c.filled) { setContacts(c.slots); filled.push(c.filled === 1 ? 'agent contact' : `${c.filled} agent contacts`); }
    }
    setAutofillNote(describe('pasted listing text', filled, r.skipped));
    if (filled.length) setPasted('');
  };

  // Autosave: keyed by the record being edited, so an edit draft and a new-property draft
  // never collide, and two different properties keep separate drafts.
  const draft = useFormDraft(`property:${existing?.id ?? 'new'}`, p, setP, propertyDraftHasContent);

  const save = async () => {
    if (!p.address1.trim()) { setError('Street address is required.'); return; }
    if (!p.zip.trim()) { setError('ZIP is required.'); return; }
    if (!existing && alsoPpl && ppl.receivedAt && ppl.receivedAt > new Date().toISOString().slice(0, 10)) {
      setError('The PPL received date cannot be in the future.'); return;
    }
    try {
      // An edit never rewrites the source projection: sources are history, changed through
      // "Add source / mark PPL" and corrections on the source history (D-150).
      const toSave = existing ? { ...p, source: existing.source } : p;
      const saved = await saveProperty(toSave, op, !existing);
      if (!existing) {
        // The declared source becomes a real provenance record, so the projection, the filters and
        // the history card all agree from the first save (F08).
        const declared = p.source.trim() || listingPortal(p.listingUrl) || 'Manual Entry';
        const key = sourceKey(declared);
        await recordLeadSource({
          propertyId: saved.id, operatorId: op, leadSource: declared,
          channel: (key && SOURCE_IMPLIED_CHANNEL[key]) || resolveChannel({ ...saved, source: declared }),
          // Unknown, not today: the form cannot know when the lead was actually found.
          sourceDate: '',
          sourceUrlOrReference: (p.listingUrl ?? '').trim(),
          notes: 'Declared on Add Property.',
        });
      }
      // Contacts are linked after the property exists, and only for a new record: an edit
      // manages people on the Contacts tab.
      if (!existing) {
        for (const c of contacts.filter(formContactHasContent)) {
          const contact = newContact(op, {
            firstName: c.firstName.trim(), lastName: c.lastName.trim(), company: c.company.trim(),
            phones: c.phone.trim() ? [{ label: 'main', number: c.phone.trim() }] : [],
            emails: c.email.trim() ? [{ label: 'main', email: c.email.trim() }] : [],
            provenance: {
              evidenceStatus: 'REPORTED', enteredBy: op, observedAt: new Date().toISOString(),
              sourceName: c.source === 'PASTED' ? 'Listing page (pasted)' : 'Entered on the property form',
              sourceUrlOrReference: (p.listingUrl ?? '').trim(), notes: '',
            },
          });
          await linkContact({ propertyId: saved.id, contact, role: c.role, isPrimary: false, operatorId: op });
        }
      }
      if (!existing && alsoPpl) {
        const result = await addPplSource({ propertyId: saved.id, ...ppl, operatorId: op, origin: 'PROPERTY_FORM' });
        if (result.status === 'failed') {
          // The property is saved; only the PPL mark is missing. Stay open and offer exactly that.
          draft.clear();
          setPplFailed({ saved, result });
          return;
        }
      }
      draft.clear();
      onClose();
      onSaved?.(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (pplFailed) {
    return (
      <Modal title="Property created" onClose={() => { onClose(); onSaved?.(pplFailed.saved); }}>
        <p className="notice warn" role="alert">
          {pplFailed.saved.address1} was created, but the PPL mark did not save: {pplFailed.result.message}
        </p>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn primary" onClick={async () => {
            const result = await addPplSource({ propertyId: pplFailed.saved.id, ...ppl, operatorId: op, origin: 'PROPERTY_FORM' });
            if (result.status === 'failed') setPplFailed({ ...pplFailed, result });
            else { onClose(); onSaved?.(pplFailed.saved); }
          }}>Retry PPL mark</button>
          <button type="button" className="btn" onClick={() => { onClose(); onSaved?.(pplFailed.saved); }}>Close without it</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={existing ? 'Edit property' : 'Add property'} onClose={onClose} wide>
      {error && <div className="notice error" role="alert">{error}</div>}
      <DraftRestoredNotice state={draft} />
      <div className="grid3">
        <div style={{ gridColumn: '1 / -1' }}>
          <Field label="Street address *"><input value={p.address1} onChange={(e) => set({ address1: e.target.value })} /></Field>
        </div>
        <Field label="Unit / Apt"><input value={p.unit} onChange={(e) => set({ unit: e.target.value })} /></Field>
        <Field label="City"><input value={p.city} onChange={(e) => set({ city: e.target.value })} /></Field>
        <Field label="State"><input value={p.state} onChange={(e) => set({ state: e.target.value })} /></Field>
        <Field label="ZIP *" hint="Stored as text — leading zeros preserved">
          <input value={p.zip} onChange={(e) => set({ zip: e.target.value })} />
        </Field>
        <Field label="County"><input value={p.county} onChange={(e) => set({ county: e.target.value })} /></Field>
        <Field label="APN / Parcel ID"><input value={p.apn} onChange={(e) => set({ apn: e.target.value })} /></Field>
        <Field label="Property type">
          <select value={p.propertyType} onChange={(e) => set({ propertyType: e.target.value as PropertyType })}>
            {PROPERTY_TYPES.map((t) => <option key={t.v} value={t.v}>{t.label}</option>)}
          </select>
        </Field>
        {/* Beside the property type, because both describe what was found rather than what
            has happened since (D-087). Unknown is the honest default: plenty of leads arrive
            without saying which they were. */}
        <Field label="Sale or rent" hint="What the listing was offering when you found it.">
          <select
            value={p.listingKind ?? 'UNKNOWN'}
            onChange={(e) => set({ listingKind: e.target.value as ListingKind })}
          >
            {LISTING_KINDS.map((k) => (
              <option key={k} value={k}>{LISTING_KIND_LABELS[k]}</option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select value={p.priority} onChange={(e) => set({ priority: e.target.value as Property['priority'] })}>
            <option value="LOW">Low</option><option value="NORMAL">Normal</option>
            <option value="HIGH">High</option><option value="URGENT">Urgent</option>
          </select>
        </Field>
        <Field label="Assigned operator">
          <select value={p.assignedOperatorId} onChange={(e) => set({ assignedOperatorId: e.target.value })}>
            <option value="">— unassigned —</option>
            {cfg?.operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        <Field label="Market"><input value={p.market} onChange={(e) => set({ market: e.target.value })} list="markets" /></Field>
        <Field label="Campaign"><input value={p.campaign} onChange={(e) => set({ campaign: e.target.value })} list="campaigns" /></Field>
        {existing ? (
          <Field label="Lead source" hint="Sources are history — add one or correct one; the first stays the original.">
            <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="small">{existing.source || 'Not recorded'}{(existing.leadSourceCount ?? 0) > 1 ? ` +${(existing.leadSourceCount ?? 1) - 1}` : ''}</span>
              <button type="button" className="btn small" onClick={() => setSourceDialog(true)}>Add source / mark PPL…</button>
            </div>
          </Field>
        ) : (
          <Field label="Lead source" hint="Where you found it. Blank: the listing link's portal, else Manual Entry.">
            <input value={p.source} onChange={(e) => set({ source: e.target.value })} placeholder={listingPortal(p.listingUrl) || 'Manual Entry'} />
          </Field>
        )}
      </div>
      {sourceNotice && <p className="small notice ok" role="status">{sourceNotice}</p>}
      {sourceDialog && existing && (
        <LeadSourceDialog propertyIds={[existing.id]} operatorId={op} origin="PROPERTY_FORM"
          onClose={() => setSourceDialog(false)} onDone={setSourceNotice} />
      )}
      {!existing && (
        <fieldset className="card" style={{ marginTop: 10, padding: 10 }}>
          <label className="row" style={{ gap: 6, fontWeight: 600 }}>
            <input type="checkbox" checked={alsoPpl} onChange={(e) => setAlsoPpl(e.target.checked)} style={{ width: 'auto' }} />
            Also a PPL lead
          </label>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            Tick when you bought this lead (e.g. from LeadZolo) and are adding it from the listing because that is quicker.
            The listing stays its own source; PPL is added beside it.
          </p>
          {alsoPpl && <div style={{ marginTop: 8 }}><PplFields value={ppl} onChange={setPpl} idPrefix="property-form-ppl" /></div>}
        </fieldset>
      )}
      <Field label="Listing URL" hint="A Zillow or Redfin link fills the address for you">
        <input type="url" inputMode="url" value={p.listingUrl ?? ''}
          onChange={(e) => set({ listingUrl: e.target.value })}
          onBlur={fillFromUrl}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); fillFromUrl(); } }}
          placeholder="https://www.zillow.com/homedetails/… (Zillow, Redfin, Propwire, MLS portal)" />
      </Field>
      <details className="listing-paste">
        <summary className="small">Paste listing details to fill the facts below</summary>
        <p className="small muted" style={{ margin: '6px 0' }}>
          On the listing page press Cmd+A then Cmd+C, paste here, and the price, beds, baths,
          sqft, year built, lot size and property type are read out of the text. Fields you
          already filled are left alone; each value is marked as reported by the listing.
          Nothing is fetched from the portal.
        </p>
        <textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)}
          aria-label="Pasted listing text" placeholder="Paste the listing page text here…" />
        <button type="button" className="btn small" disabled={!pasted.trim()} onClick={fillFromPasted}
          style={{ marginTop: 6 }}>Fill from pasted text</button>
      </details>
      {(p.listingUrl ?? '').trim() && !toSafeExternalUrl(p.listingUrl) && (
        <p className="small notice warn" style={{ marginTop: 4 }}>
          Not a web address — this will be saved and shown as text, but will not be clickable.
          Use a full <span className="mono">https://</span> link to open the listing in one click.
        </p>
      )}
      <datalist id="markets">{cfg?.markets.map((m) => <option key={m} value={m} />)}</datalist>
      <datalist id="campaigns">{cfg?.campaigns.map((m) => <option key={m} value={m} />)}</datalist>
      {p.propertyType === 'LAND' && (
        <div className="notice warn" style={{ marginTop: 10 }}>
          Land records cannot use the house repair/ARV offer analysis. A separate land
          feasibility workflow is a future release.
        </div>
      )}
      {!existing && (
        <>
          <h3 style={{ marginTop: 14 }}>Agent &amp; contacts</h3>
          <p className="small muted">
            Who to call. Filled from the pasted listing when it names the agent; two slots for a
            listing agent and a co-lister. Each becomes a linked contact when the property is
            created, so Call and Owner &amp; Contacts see them straight away.
          </p>
          {contacts.map((c, i) => (
            <div className="grid3 form-contact" key={i} data-testid={`form-contact-${i}`}>
              <Field label={i === 0 ? 'First name' : 'Second contact first name'}><input value={c.firstName} onChange={(e) => setContact(i, { firstName: e.target.value })} /></Field>
              <Field label={i === 0 ? 'Last name' : 'Second contact last name'}><input value={c.lastName} onChange={(e) => setContact(i, { lastName: e.target.value })} /></Field>
              <Field label={i === 0 ? 'Role' : 'Second contact role'}>
                <select value={c.role} onChange={(e) => setContact(i, { role: e.target.value as ContactRole })}>
                  {CONTACT_ROLES.map((r) => <option key={r.v} value={r.v}>{r.label}</option>)}
                </select>
              </Field>
              <Field label={i === 0 ? 'Phone' : 'Second contact phone'}><input type="tel" inputMode="tel" value={c.phone} onChange={(e) => setContact(i, { phone: e.target.value })} /></Field>
              <Field label={i === 0 ? 'Email' : 'Second contact email'}><input type="email" inputMode="email" value={c.email} onChange={(e) => setContact(i, { email: e.target.value })} /></Field>
              <Field label={i === 0 ? 'Company / brokerage' : 'Second contact company'}><input value={c.company} onChange={(e) => setContact(i, { company: e.target.value })} /></Field>
            </div>
          ))}
        </>
      )}
      <h3 style={{ marginTop: 14 }}>Facts with evidence status</h3>
      <p className="small muted">Leave unknown values blank — the workspace never invents missing information.</p>
      <div className="grid2">
        <SourcedNumberEditor label="Asking price" currency sv={p.askingPriceCents} operatorId={op}
          onChange={(sv) => set({ askingPriceCents: sv })} />
        <SourcedNumberEditor label="Square footage" sv={p.sqft} operatorId={op}
          onChange={(sv) => set({ sqft: sv })} />
        <SourcedNumberEditor label="Beds" sv={p.beds} operatorId={op} onChange={(sv) => set({ beds: sv })} />
        <SourcedNumberEditor label="Baths" sv={p.baths} operatorId={op} onChange={(sv) => set({ baths: sv })} />
        <SourcedNumberEditor label="Year built" sv={p.yearBuilt} operatorId={op} onChange={(sv) => set({ yearBuilt: sv })} />
        <SourcedNumberEditor label="Lot size (sqft)" sv={p.lotSize} operatorId={op} onChange={(sv) => set({ lotSize: sv })} />
      </div>
      <Field label="Notes"><textarea value={p.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" onClick={save}>{existing ? 'Save changes' : 'Create property'}</button>
        <button className="btn" onClick={onClose}>Cancel</button>
        <AutosaveIndicator savedAt={draft.savedAt} />
      </div>
      {/* Below the buttons on purpose: a notice appearing above them would shift Create
          under a click that is already on its way down. */}
      {autofillNote && <p className="small notice info" role="status" style={{ marginTop: 8 }}>{autofillNote}</p>}
    </Modal>
  );
}
