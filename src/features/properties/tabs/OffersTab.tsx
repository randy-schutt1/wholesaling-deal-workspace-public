import { useEffect, useState } from 'react';
import type {
  DealStructure, DealStructureKind, OfferChannel, OfferEvent, OfferKind, OfferTerms, Property,
} from '../../../domain/types';
import {
  DEAL_STRUCTURES, DEAL_STRUCTURE_LABELS, OFFER_CHANNEL_LABELS, OFFER_KIND_LABELS,
  isUncostedStructure,
} from '../../../domain/offerStructure';
import { useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { appendOfferEvent } from '../../../services/analysisService';
import { confirmSentExternally, markOpenedInClient, buildMailtoUrl, assertDraftCanContact } from '../../../services/commService';
import { blankOfferTerms, contactFullName } from '../../../domain/factories';
import { CurrencyInput, EmailBody, Field, Modal } from '../../../components/ui';
import { formatCents, parseCurrencyToCents } from '../../../domain/money';
import { loadSavedDealNumbers } from '../../../services/dealWorkspaceService';
import { formatDateTime } from '../../../utils/util';
import DraftEmailModal from '../../communications/DraftEmailModal';
import type { CommunicationDraft } from '../../../domain/types';

export default function OffersTab({ property, operatorId, onDraftEmail }: {
  property: Property; operatorId: string; onDraftEmail: () => void;
}) {
  const [resumeDraft,setResumeDraft]=useState<CommunicationDraft|null>(null);
  const [error,setError]=useState('');
  const [offerModal, setOfferModal] = useState(false);
  const { data: offers } = useQuery(async () =>
    (await repos.offerEvents.getAll()).filter((o) => o.propertyId === property.id)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)), [property.id], ['offerEvents']);
  const { data: drafts } = useQuery(async () =>
    (await repos.communicationDrafts.getAll()).filter((d) => d.propertyId === property.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [property.id], ['communicationDrafts']);
  const { data: contacts } = useQuery(() => repos.contacts.getAll(), [], ['contacts']);
  const { data: rec } = useQuery(async () => property.currentRecommendedOfferId
    ? repos.recommendedOffers.get(property.currentRecommendedOfferId) : undefined,
    [property.currentRecommendedOfferId], ['recommendedOffers']);

  const contactName = (id: string) => contactFullName(contacts?.find((c) => c.id === id));

  return (
    <div>
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="card">
        <div className="row between">
          <h2>Offer events (append-only)</h2>
          <button className="btn small primary" onClick={() => setOfferModal(true)}>+ Record offer / counter</button>
        </div>
        <p className="small muted">
          Calculated, recommended, verbal, counter and written amounts are separate records. An
          offer amount is never auto-updated when an analysis changes. Recording an offer here
          does not send anything.
        </p>
        {rec && <p className="small">Current recommendation: <strong>{formatCents(rec.recommendedAmountCents)}</strong> ({rec.reviewStatus})</p>}
        {(offers ?? []).length === 0 ? <p className="muted">No offers recorded.</p> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>When</th><th>Direction</th><th>Kind</th><th>Channel</th><th className="num">Amount</th><th>Terms</th><th>Contact</th><th>Status / response</th></tr></thead>
              <tbody>
                {(offers ?? []).map((o) => (
                  <tr key={o.id}>
                    <td className="small">{formatDateTime(o.occurredAt)}</td>
                    <td><span className={`badge ${o.direction === 'OUTBOUND' ? 'stage' : 'estimated'}`}>{o.direction}</span></td>
                    <td>{OFFER_KIND_LABELS[o.kind] ?? o.kind}</td>
                    <td>{OFFER_CHANNEL_LABELS[o.channel] ?? o.channel}</td>
                    <td className="num"><strong>{formatCents(o.amountCents)}</strong></td>
                    <td className="small">
                      {o.terms.earnestMoneyCents !== null && <div>EM: {formatCents(o.terms.earnestMoneyCents)}</div>}
                      {o.terms.dueDiligenceDays !== null && <div>DD: {o.terms.dueDiligenceDays}d</div>}
                      {o.terms.closingDate && <div>Close: {o.terms.closingDate}</div>}
                      {o.terms.closingTimeframeDays !== null && <div>Close in: {o.terms.closingTimeframeDays}d</div>}
                      {o.terms.financingType && <div>{o.terms.financingType}</div>}
                      {o.terms.closingCompany && <div>Title: {o.terms.closingCompany}</div>}
                      {o.terms.contingencies && <div>Conting.: {o.terms.contingencies}</div>}
                      {o.terms.additionalTerms && <div>{o.terms.additionalTerms}</div>}
                      {/* Absent on offers recorded before D-107 — shown as nothing, because
                          nobody was asked, rather than as an assignment. */}
                      {o.dealStructure && (
                        <div><strong>{DEAL_STRUCTURE_LABELS[o.dealStructure.kind]}</strong>
                          {o.dealStructure.terms ? ` — ${o.dealStructure.terms}` : ''}
                        </div>
                      )}
                    </td>
                    <td>{o.contactId ? contactName(o.contactId) : '—'}</td>
                    <td>{o.statusOrResponse || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="row between">
          <h2>Email drafts & communications</h2>
          <button className="btn small primary" disabled={property.doNotContact} onClick={onDraftEmail}>+ Draft email</button>
        </div>
        <p className="small muted">V1 never sends email. Statuses: draft prepared → opened in email client → sent (confirmed manually by you).</p>
        {(drafts ?? []).length === 0 ? <p className="muted">No drafts.</p> : (drafts ?? []).map((d) => (
          <details key={d.id} className="script-item">
            <summary>
              <strong>{d.renderedSubject || '(no subject)'}</strong> · to {d.recipientEmail || contactName(d.contactId)} ·{' '}
              <span className={`badge ${d.status === 'SENT_EXTERNALLY_CONFIRMED' ? 'verified' : d.status === 'OPENED_IN_EMAIL_CLIENT' ? 'reported' : 'estimated'}`}>
                {d.status.replace(/_/g, ' ')}
              </span>
              {d.unresolvedVariables.length > 0 && <span className="badge dead" style={{ marginLeft: 4 }}>{d.unresolvedVariables.length} unresolved</span>}
            </summary>
            <EmailBody text={d.renderedBody} />
            <div className="row" style={{ marginTop: 8 }}>
              {d.reviewed && d.status !== 'SENT_EXTERNALLY_CONFIRMED' && (
                <>
                  <button className="btn small" disabled={property.doNotContact} onClick={async()=>{
                    try { await assertDraftCanContact(d); window.location.href=buildMailtoUrl(d); await markOpenedInClient(d.id,'MAILTO',operatorId); }
                    catch(e){setError(String(e));}
                  }}>Open in email client</button>
                  <button className="btn small" onClick={async () => {
                    const note = window.prompt('Confirm this was sent. Optional note:');
                    if(note===null)return;
                    try{await confirmSentExternally(d.id, note, operatorId);}catch(e){setError(String(e));}
                  }}>I sent this externally — confirm</button>
                </>
              )}
              {d.status !== 'SENT_EXTERNALLY_CONFIRMED' && <button className="btn small" onClick={()=>setResumeDraft(d)}>Resume draft</button>}
            </div>
          </details>
        ))}
      </div>

      {resumeDraft && <DraftEmailModal property={property} operatorId={operatorId} initialDraft={resumeDraft} onClose={()=>setResumeDraft(null)} />}
      {offerModal && (
        <OfferModal property={property} operatorId={operatorId} onClose={() => setOfferModal(false)} />
      )}
    </div>
  );
}

export function OfferModal({ property, operatorId, onClose }: { property: Property; operatorId: string; onClose: () => void }) {
  const { data: pageNumbers } = useQuery(() => loadSavedDealNumbers(property, operatorId), [property], ['dealWorkspaceStates','properties','comps','valuationInputs','analysisRuns']);
  const { data: rec } = useQuery(async () => property.currentRecommendedOfferId
    ? repos.recommendedOffers.get(property.currentRecommendedOfferId) : undefined,
    [property.currentRecommendedOfferId], ['recommendedOffers']);
  const { data: roleData } = useQuery(async () => {
    const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === property.id);
    const contacts = await Promise.all(roles.map((r) => repos.contacts.get(r.contactId)));
    return roles.map((role, i) => ({ role, contact: contacts[i]! })).filter((x) => x.contact);
  }, [property.id], ['propertyContactRoles', 'contacts']);

  const [basis, setBasis] = useState<'RECOMMENDED' | 'MANUAL'>('RECOMMENDED');
  const [direction, setDirection] = useState<'OUTBOUND' | 'INBOUND'>('OUTBOUND');
  const [kind, setKind] = useState<OfferKind>('OFFER');
  const [channel, setChannel] = useState<OfferChannel>('VERBAL');
  const [amountText, setAmountText] = useState('');
  const [contactId, setContactId] = useState('');
  const [statusOrResponse, setStatusOrResponse] = useState('');
  const [terms, setTerms] = useState<OfferTerms>(blankOfferTerms());
  // Opens on ASSIGNMENT because that is what most offers are; it is recorded either way, so
  // the default is a starting point rather than an assumption stored on an unasked question.
  const [structure, setStructure] = useState<DealStructure>({
    kind: 'ASSIGNMENT', fundingSourceContactId: '', terms: '',
  });
  const [error, setError] = useState('');
  const setTerm = (p: Partial<OfferTerms>) => setTerms((prev) => ({ ...prev, ...p }));

  /** The last outbound offer on this property — what a counter starts from (D-091). */
  const { data: previous } = useQuery(async () => {
    const offers = (await repos.offerEvents.getAll())
      .filter((o) => o.propertyId === property.id && o.direction === 'OUTBOUND')
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    return offers[0] ?? null;
  }, [property.id], ['offerEvents']);

  /**
   * Start the form from what the deal already knows (D-091).
   *
   * Every field here was established somewhere else — the MAO by the analysis, the closing
   * company and financing by the last offer on this property. Retyping them is how a counter
   * ends up quoting a number nobody re-derived and terms that quietly drift from the last
   * conversation. Seeded once, then left alone: this is a starting point the operator edits,
   * never a value that reasserts itself under them.
   */
  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (seeded) return;
    // Both reads have to have RESOLVED, not merely one of them. `previous` settles to null when
    // there is no prior offer, and an `&&` here let that count as ready: the effect then seeded
    // from a still-loading `pageNumbers`, found nothing, and marked itself done for good. The
    // hint is computed during render, so it appeared correct while the field stayed empty.
    if (pageNumbers === undefined || previous === undefined) return;
    const suggested = rec?.recommendedAmountCents ?? pageNumbers?.mao.maoCents ?? null;
    if (suggested !== null) setAmountText(String(Math.round(suggested / 100)));
    // Terms carry from the last offer, minus the parts that are about that offer rather than
    // about this deal: a closing date already agreed is not the date of the next one.
    if (previous) setTerms({ ...previous.terms, closingDate: '' });
    setSeeded(true);
  }, [seeded, pageNumbers, rec, previous]);

  // Named so the operator can tell a suggestion from a decision.
  const seededFrom = rec?.recommendedAmountCents != null
    ? 'the reviewed recommendation'
    : pageNumbers?.mao.maoCents != null ? 'this deal’s MAO' : null;

  return (
    <Modal title="Record offer event" onClose={onClose} wide>
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="grid4">
        <Field label="Starting point">
          <select value={basis} onChange={(e) => {
            const v = e.target.value as 'RECOMMENDED' | 'MANUAL';
            setBasis(v);
            if (v === 'RECOMMENDED' && rec) setAmountText(String(rec.recommendedAmountCents / 100));
          }}>
            <option value="RECOMMENDED" disabled={!rec}>Reviewed recommendation{rec ? ` (${formatCents(rec.recommendedAmountCents)})` : ' (none)'}</option>
            <option value="MANUAL">Manual / no recommendation</option>
          </select>
        </Field>
        <Field label="Direction">
          <select value={direction} onChange={(e) => setDirection(e.target.value as 'OUTBOUND' | 'INBOUND')}>
            <option value="OUTBOUND">Outbound (we offered)</option>
            <option value="INBOUND">Inbound (they countered/responded)</option>
          </select>
        </Field>
        <Field label="Kind">
          <select value={kind} onChange={(e) => setKind(e.target.value as OfferKind)}>
            <option value="OFFER">Offer</option><option value="COUNTER">Counter</option>
            <option value="ACCEPTANCE_VERBAL">Verbal acceptance (not a contract)</option>
            <option value="REJECTION">Rejection</option><option value="WITHDRAWAL">Withdrawal</option>
          </select>
        </Field>
        <Field label="Channel">
          <select value={channel} onChange={(e) => setChannel(e.target.value as OfferChannel)}>
            <option value="VERBAL">Verbal</option><option value="EMAIL">Email</option>
            <option value="LOI">LOI</option><option value="FORMAL_WRITTEN">Formal written</option>
          </select>
        </Field>
        <Field
          label="Amount"
          hint={seededFrom ? `Started from ${seededFrom} — change it if the call went differently.` : undefined}
        >
          <input inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
        </Field>
        <Field label="Contact">
          <select value={contactId} onChange={(e) => setContactId(e.target.value)}>
            <option value="">—</option>
            {(roleData ?? []).map((o) => <option key={o.role.id} value={o.contact.id}>{contactFullName(o.contact)} ({o.role.role})</option>)}
          </select>
        </Field>
        <Field label="Status / response"><input value={statusOrResponse} onChange={(e) => setStatusOrResponse(e.target.value)} placeholder="e.g. presented, seller considering" /></Field>
      </div>
      {pageNumbers?.mao.maoCents !== null && pageNumbers?.mao.maoCents !== undefined && pageNumbers.mao.maoCents > 0 && <p className="small"><button className="btn small" onClick={()=>{setBasis('MANUAL');setAmountText(String(pageNumbers.mao.maoCents!/100));setChannel('EMAIL');}}>Use page estimate: {formatCents(pageNumbers.mao.maoCents)}</button> · {pageNumbers.arv.label}{pageNumbers.arv.provisional?' — provisional; review before offering':''}</p>}
      {/* How the offer is structured — a recorded fact about THIS offer, separate from the
          pricing assumption on the deal (D-107). Only assignment and double close are costed
          by the MAO; the creative structures are recorded because they happen, not because the
          formula prices them. */}
      <h3 style={{ marginTop: 10 }}>Structure</h3>
      <div className="grid3">
        <Field label="Deal structure">
          <select value={structure.kind}
            onChange={(e) => setStructure({ ...structure, kind: e.target.value as DealStructureKind })}>
            {DEAL_STRUCTURES.map((k) => (
              <option key={k} value={k}>{DEAL_STRUCTURE_LABELS[k]}</option>
            ))}
          </select>
        </Field>
        <Field label="Funding source" hint="A lender contact on this property">
          <select value={structure.fundingSourceContactId}
            onChange={(e) => setStructure({ ...structure, fundingSourceContactId: e.target.value })}>
            <option value="">— our own funds / not recorded —</option>
            {(roleData ?? []).filter((o) => o.role.role === 'LENDER').map((o) => (
              <option key={o.role.id} value={o.contact.id}>{contactFullName(o.contact)}</option>
            ))}
          </select>
        </Field>
        <Field label="Money terms" hint="Free text — the workspace does not price these">
          <input value={structure.terms} onChange={(e) => setStructure({ ...structure, terms: e.target.value })}
            placeholder="12% interest-only, 3-year balloon" />
        </Field>
      </div>
      {isUncostedStructure(structure.kind) && (
        <p className="small notice info">
          Recorded, not priced. The MAO models an assignment and a double close; the economics
          of {DEAL_STRUCTURE_LABELS[structure.kind].toLowerCase()} turn on terms this workspace
          does not calculate, so the offer amount above is yours to decide.
        </p>
      )}

      <h3 style={{ marginTop: 10 }}>Terms (recorded independently of any calculation)</h3>
      <div className="grid4">
        <Field label="Earnest money"><CurrencyInput valueCents={terms.earnestMoneyCents} onChange={(v) => setTerm({ earnestMoneyCents: v })} /></Field>
        <Field label="Due-diligence days"><input inputMode="numeric" value={terms.dueDiligenceDays ?? ''} onChange={(e) => setTerm({ dueDiligenceDays: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Closing date"><input type="date" value={terms.closingDate} onChange={(e) => setTerm({ closingDate: e.target.value })} /></Field>
        <Field label="Closing timeframe (days)"><input inputMode="numeric" value={terms.closingTimeframeDays ?? ''} onChange={(e) => setTerm({ closingTimeframeDays: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Financing / cash representation"><input value={terms.financingType} onChange={(e) => setTerm({ financingType: e.target.value })} placeholder="e.g. cash (as represented)" /></Field>
        <Field label="Closing / title company"><input value={terms.closingCompany} onChange={(e) => setTerm({ closingCompany: e.target.value })} /></Field>
        <Field label="Contingencies"><input value={terms.contingencies} onChange={(e) => setTerm({ contingencies: e.target.value })} /></Field>
        <Field label="Additional terms"><input value={terms.additionalTerms} onChange={(e) => setTerm({ additionalTerms: e.target.value })} /></Field>
      </div>
      {previous && (
        <p className="small muted" style={{ marginTop: 8 }}>
          Terms carried from the offer of {formatDateTime(previous.occurredAt)} — the closing date
          is left blank, because a date already agreed is not the date of this one.
        </p>
      )}

      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" onClick={async () => {
          const amountCents = parseCurrencyToCents(amountText);
          if (amountCents === null || amountCents <= 0) { setError('Enter a positive offer amount.'); return; }
          try {
            await appendOfferEvent({
              propertyId: property.id, direction, channel, kind, amountCents, terms,
              analysisRunId: basis === 'RECOMMENDED' && rec ? rec.analysisRunId : '',
              recommendedOfferId: basis === 'RECOMMENDED' && rec ? rec.id : '',
              contactId, statusOrResponse, operatorId, dealStructure: structure,
            });
            onClose();
          } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        }}>Append offer event</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

export type { OfferEvent };
