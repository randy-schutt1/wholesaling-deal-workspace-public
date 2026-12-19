// Draft an email: template + contact + optional offer → preview with missing-variable
// highlighting → human review checkbox → mailto/copy handoff (spec §7.5).

import { useEffect, useMemo, useState } from 'react';
import type { CommunicationDraft, EmailTemplateType, Property } from '../../domain/types';
import { useConfig, useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import {
  buildGmailComposeUrl, buildMailtoUrl, buildTemplateValues, confirmSentExternally, mailtoMayTruncate,
  markOpenedInClient, markReviewed, prepareDraft, saveDraftEdits, assertDraftCanContact, currentProfileTemplateValues, refreshDraftFromProfile,
} from '../../services/commService';
import { renderTemplate, type TemplateVariable } from '../../domain/templates';
import { contactFullName } from '../../domain/factories';
import { formatCents } from '../../domain/money';
import { EmailBody, Field, Modal } from '../../components/ui';
import { EMAIL_TYPES, ensureProgressTemplates } from '../../services/emailTemplateService';
import { isOfferPurpose } from '../../domain/progress';
import { nextDayDue } from '../../services/progressService';
import { OfferModal } from '../properties/tabs/OffersTab';
import { appendOfferEvent } from '../../services/analysisService';
import { blankOfferTerms } from '../../domain/factories';
import { loadSavedDealNumbers } from '../../services/dealWorkspaceService';

export default function DraftEmailModal({ property, operatorId, onClose, initialContactId, initialEmail, initialDraft }: {
  property: Property; operatorId: string; onClose: () => void;
  /** Preselected recipient, when the operator reached this from a specific contact's ✉. */
  initialDraft?: CommunicationDraft;
  initialContactId?: string;
  initialEmail?: string;
}) {
  const cfg = useConfig();
  const [emailType, setEmailType] = useState<EmailTemplateType | ''>('');
  const [showOffer, setShowOffer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [due, setDue] = useState('');
  const { data: roleData } = useQuery(async () => {
    const roles = (await repos.propertyContactRoles.getAll()).filter((r) => r.propertyId === property.id);
    const contacts = await Promise.all(roles.map((r) => repos.contacts.get(r.contactId)));
    return roles.map((role, i) => ({ role, contact: contacts[i]! })).filter((x) => x.contact);
  }, [property.id], ['propertyContactRoles', 'contacts']);
  const { data: templates } = useQuery(async () => {
    const ts = await repos.emailTemplates.getAll();
    const versions = await repos.emailTemplateVersions.getAll();
    return ts.map((t) => ({ t, v: versions.find((v) => v.id === t.currentPublishedVersionId) })).filter((x) => x.v);
  }, [], ['emailTemplates', 'emailTemplateVersions']);
  const { data: offers } = useQuery(async () =>
    (await repos.offerEvents.getAll()).filter((o) => o.propertyId === property.id)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)), [property.id], ['offerEvents']);

  const [templateId, setTemplateId] = useState('');
  const [contactId, setContactId] = useState(initialContactId ?? '');
  const [offerSelection, setOfferEventId] = useState<string | undefined>(undefined);
  const offerEventId = offerSelection ?? offers?.find(o=>o.direction==='OUTBOUND' && ['OFFER','COUNTER'].includes(o.kind))?.id ?? '';
  const [draft, setDraft] = useState<CommunicationDraft | null>(initialDraft ?? null);
  const [subject, setSubject] = useState(initialDraft?.renderedSubject ?? '');
  const [body, setBody] = useState(initialDraft?.renderedBody ?? '');
  const [reviewChecked, setReviewChecked] = useState(false);
  const [chosenEmail, setChosenEmail] = useState(initialEmail ?? '');
  const [error, setError] = useState('');
  useEffect(() => { void ensureProgressTemplates(operatorId).catch(e=>setError(String(e))); }, [operatorId]);
  const [copied, setCopied] = useState(false);

  const chosen = templates?.find((x) => x.t.id === templateId) ?? templates?.find(x=>emailType && x.t.type===emailType);
  const contactEntry = roleData?.find((x) => x.contact.id === contactId);
  const offer = offers?.find((o) => o.id === offerEventId);
  const storedOperator = cfg?.operators.find((o) => o.id === operatorId);
  const operator = useMemo(() => storedOperator ? {...storedOperator, email:storedOperator.email || 'you@example.com'} : undefined, [storedOperator]);

  // The MAO is the offer (owner, 2026-09-06). With no offer event recorded yet, an offer
  // letter is written at the workspace's MAO, and creating the draft records that amount as
  // the outbound offer so history carries an explicit figure.
  const { data: maoCents } = useQuery(async () => (await loadSavedDealNumbers(property, operatorId))?.mao.maoCents ?? null,
    [property.id, operatorId], ['dealWorkspaceStates', 'properties', 'comps', 'valuationInputs', 'analysisRuns']);
  const maoAvailable = maoCents != null && maoCents > 0;

  const { data: savedValues } = useQuery<Partial<Record<TemplateVariable, string>>>(() => contactId ? currentProfileTemplateValues(property.id,contactId,offerEventId,operatorId) : Promise.resolve({}), [property.id,contactId,offerEventId,operatorId], ['properties','contacts','offerEvents','dealWorkspaceStates','comps','valuationInputs','analysisRuns','appConfig']);
  const values = useMemo(() => savedValues ?? (contactEntry ? buildTemplateValues({
    property, contact: contactEntry.contact, role: contactEntry.role, offer, operator,
  }) : {}), [savedValues, property, contactEntry, offer, operator]);

  const preview = useMemo(() => {
    if (!chosen?.v) return null;
    return {
      subject: renderTemplate(chosen.v.subject, values as Partial<Record<TemplateVariable, string>>),
      body: renderTemplate(chosen.v.body, values as Partial<Record<TemplateVariable, string>>),
      sourceFields: Object.entries(values).filter(([, v]) => v !== undefined),
    };
  }, [chosen, values]);

  // A contact can hold several addresses (work/personal); the operator picks which one
  // rather than always getting the first on file.
  const contactEmails = contactEntry?.contact.emails ?? [];
  const recipientEmail = chosenEmail || contactEmails[0]?.email || '';

  const createDraft = async () => {
    if (!chosen?.v || !contactEntry) { setError('Choose a template and a contact.'); return; }
    if (!recipientEmail) { setError('Add an email address to this contact first.'); return; }
    // The offer list is a query that catches up a moment after a write: an offer recorded from this
    // dialog a split second ago must count even before the list shows it. Read it from the records.
    const current = offer ?? (offerSelection ? undefined : (await repos.offerEvents.getAll())
      .filter((o) => o.propertyId === property.id && o.direction === 'OUTBOUND' && ['OFFER', 'COUNTER'].includes(o.kind))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0]);
    if (isOfferPurpose(chosen.t.type) && !current && !maoAvailable) { setError('No MAO is available for this property yet — set an ARV in the call workspace, or record an offer amount and terms first.'); return; }
    setError(''); setBusy(true);
    try {
      let linkedOfferId = current?.id ?? offerEventId;
      if (isOfferPurpose(chosen.t.type) && !current && maoAvailable) {
        const recorded = await appendOfferEvent({
          propertyId: property.id, direction: 'OUTBOUND', channel: 'EMAIL', kind: 'OFFER', amountCents: maoCents!,
          terms: blankOfferTerms(), analysisRunId: '', recommendedOfferId: '',
          contactId: contactEntry.contact.id, statusOrResponse: 'Offer letter at MAO', operatorId,
        });
        linkedOfferId = recorded.id;
        setOfferEventId(recorded.id);
      }
      const freshValues = await currentProfileTemplateValues(property.id, contactEntry.contact.id, linkedOfferId, operatorId);
      const d = await prepareDraft({ purpose: chosen.t.type,
        propertyId: property.id, contactId: contactEntry.contact.id, recipientEmail,
        templateVersion: chosen.v, offerEventId: linkedOfferId,
        values: {...freshValues,'contact.email':recipientEmail}, operatorId,
      });
      setDraft(d); setSubject(d.renderedSubject); setBody(d.renderedBody); setReviewChecked(false);
    } catch(e) { setError(String(e)); } finally { setBusy(false); }
  };

  const persistEdits = async (): Promise<CommunicationDraft | null> => {
    if (!draft) return null;
    const d = await saveDraftEdits(draft, subject, body, operatorId);
    setDraft(d);
    return d;
  };

  /** Save edits, record the review, and return the draft ready for handoff. */
  const reviewIfNeeded = async (): Promise<CommunicationDraft | null> => {
    try {
      const saved = await persistEdits();
      if (!saved) return null;
      if (saved.reviewed) return saved;
      const reviewed = await markReviewed(saved.id, operatorId);
      await assertDraftCanContact(reviewed);
      setDraft(reviewed);
      setError('');
      return reviewed;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setReviewChecked(false);
      return null;
    }
  };

  /**
   * Opens the operating system's mail app with the recipient, subject, and body already
   * populated. Opening is not sending — the timeline records only the handoff.
   */
  const openInEmailApp = async () => {
    if (draft?.status === 'SENT_EXTERNALLY_CONFIRMED') return;
    const ready = await reviewIfNeeded();
    if (!ready) return;
    window.location.href = buildMailtoUrl(ready);
    try {
      setDraft(await markOpenedInClient(ready.id, 'MAILTO', operatorId));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  /**
   * Gmail's compose window in the sending account, filled in. The tab is opened before the
   * review is saved: a window opened after an await is treated as a pop-up and blocked.
   */
  const senderEmail = operator?.email || 'you@example.com';
  const openInGmail = async () => {
    if (draft?.status === 'SENT_EXTERNALLY_CONFIRMED') return;
    const tab = window.open('', '_blank');
    const ready = await reviewIfNeeded();
    if (!ready) { tab?.close(); return; }
    const url = buildGmailComposeUrl(ready, senderEmail);
    if (tab) { tab.opener = null; tab.location.href = url; } else { window.location.href = url; }
    try {
      setDraft(await markOpenedInClient(ready.id, 'GMAIL', operatorId));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const copyReviewed = async () => {
    const ready = await reviewIfNeeded();
    if (!ready) return;
    try {
      await navigator.clipboard.writeText(`Subject: ${ready.renderedSubject}\n\n${ready.renderedBody}`);
    } catch {
      // Clipboard access can be denied by the browser. Nothing was handed off, so the
      // draft must not be recorded as copied.
      setError('The browser blocked clipboard access. Select the subject and body above and copy them manually.');
      return;
    }
    try {
      setDraft(await markOpenedInClient(ready.id, 'COPY', operatorId));
      setCopied(true);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const mailtoWarning = draft && mailtoMayTruncate({ ...draft, renderedSubject: subject, renderedBody: body })
    ? 'This message is long enough that some email apps truncate it when opened this way. Use “Copy instead” and paste into a new message if the body looks cut off.'
    : '';

  if (showOffer) return <OfferModal property={property} operatorId={operatorId} onClose={() => { setShowOffer(false); setOfferEventId(undefined); }} />;
  return (
    <Modal title="Draft email (human-reviewed — V1 never sends email)" onClose={onClose} wide>
      {error && <div className="notice error" role="alert">{error}</div>}
      <p className="small muted">Sends from {senderEmail}: <strong>Open in Gmail</strong> opens Gmail's compose window in that account with everything filled in. <strong>Open in email app</strong> uses your computer's default mail app and its default account instead. Templates use your latest saved profile details. <a href="/#/templates" target="_blank" rel="noreferrer">Edit templates</a></p>
      {!draft ? (
        <>
          <Field label="Email type"><select value={emailType} onChange={e=>{ const type=e.target.value as EmailTemplateType; setEmailType(type); setTemplateId(templates?.find(x=>x.t.type===type)?.t.id ?? ''); }}><option value="">— choose email type —</option>{EMAIL_TYPES.map(t=><option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
          {emailType === 'CONTRACT_COVER' && <p className="notice info small">This is a contract cover email. Add the correct contract attachment in Apple Mail before sending. Sending it does not count as a signed contract.</p>}
          <div className="grid3">
            <Field label="Template">
              <select value={chosen?.t.id ?? templateId} onChange={(e) => { setTemplateId(e.target.value); const t=templates?.find(x=>x.t.id===e.target.value); if(t)setEmailType(t.t.type); }}>
                <option value="">— choose —</option>
                {(templates ?? []).filter(x=>!emailType||x.t.type===emailType).map((x) => <option key={x.t.id} value={x.t.id}>{x.t.name} (v{x.v!.version})</option>)}
              </select>
            </Field>
            <Field label="Recipient contact">
              <select value={contactId} onChange={(e) => { setContactId(e.target.value); setChosenEmail(''); }}>
                <option value="">— choose —</option>
                {(roleData ?? []).map((o) => (
                  <option key={o.role.id} value={o.contact.id} disabled={o.contact.doNotContact}>
                    {contactFullName(o.contact)} ({o.role.role}){o.contact.emails[0] ? ` — ${o.contact.emails[0].email}` : ' — no email on file'}
                  </option>
                ))}
              </select>
            </Field>
            {contactEmails.length > 1 && (
              <Field label="Send to which address">
                <select value={recipientEmail} onChange={(e) => setChosenEmail(e.target.value)}>
                  {contactEmails.map((e) => <option key={e.email} value={e.email}>{e.label ? `${e.label}: ` : ''}{e.email}</option>)}
                </select>
              </Field>
            )}
            <Field label="Linked offer (for offer variables)">
              <select value={offerEventId} onChange={(e) => setOfferEventId(e.target.value)}>
                <option value="">{maoAvailable ? `— the MAO (${formatCents(maoCents!)}) —` : '— none —'}</option>
                {(offers ?? []).filter(o=>o.direction==='OUTBOUND' && ['OFFER','COUNTER'].includes(o.kind)).map((o) => <option key={o.id} value={o.id}>{o.kind} {formatCents(o.amountCents)} ({o.channel})</option>)}
              </select>
            </Field>
          </div>
          {isOfferPurpose(emailType) && (
            <p className="small muted" style={{ margin: '4px 0' }}>
              {maoAvailable && !offer
                ? <>The offer amount is the MAO, {formatCents(maoCents!)}. Creating the draft records it as the outbound offer. </>
                : null}
              <button className="btn small" onClick={()=>setShowOffer(true)}>+ Record a different amount or terms</button>
            </p>
          )}
          {chosen?.v?.approvalNote && <div className="notice warn small">{chosen.v.approvalNote}</div>}
          {preview && contactEntry && (
            <>
              <h3>Source fields that will populate this template</h3>
              <dl className="kv small">
                <dt>Recipient</dt><dd>{contactFullName(contactEntry.contact)} &lt;{recipientEmail || 'NO EMAIL ON FILE'}&gt; ({contactEntry.role.role})</dd>
                <dt>Property</dt><dd>{values['property.fullAddress']}</dd>
                <dt>Offer amount</dt><dd>{values['offer.amount'] || <mark className="missing-var">missing</mark>}</dd>
                <dt>Terms</dt><dd>{['offer.earnestMoney', 'offer.dueDiligenceDays', 'offer.closingDate', 'offer.financingType'].map((k) => `${k.split('.')[1]}: ${(values as Record<string, string>)[k] || '⟦missing⟧'}`).join(' · ')}</dd>
                <dt>Operator</dt><dd>{values['operator.name'] || '⟦missing⟧'} · {values['operator.phone'] || '⟦missing⟧'} · {values['operator.email'] || '⟦missing⟧'}</dd>
              </dl>
              <h3>Preview</h3>
              <p><strong>Subject:</strong> {preview.subject.text}</p>
              <EmailBody text={preview.body.text} />
              {(preview.body.unresolvedVariables.length > 0 || preview.subject.unresolvedVariables.length > 0) && (
                <div className="notice warn small" style={{ marginTop: 6 }}>
                  Missing variables are highlighted — they will never be filled with invented
                  content. You can resolve them by editing the draft in the next step.
                </div>
              )}
              <button className="btn primary" style={{ marginTop: 8 }} disabled={busy} onClick={createDraft}>Create draft for review</button>
            </>
          )}
        </>
      ) : (
        <>
          <div className="notice info small">
            Status: <strong>{draft.status.replace(/_/g, ' ')}</strong>
            {draft.reviewed ? ' · reviewed' : ' · not yet reviewed'}
            {draft.unresolvedVariables.length > 0 && ` · unresolved: ${draft.unresolvedVariables.join(', ')}`}
          </div>
          <Field label="To"><input readOnly value={draft.recipientEmail || '(no email on file — use copy handoff)'} /></Field>
          <Field label="Subject"><input readOnly={draft.status === 'SENT_EXTERNALLY_CONFIRMED'} value={subject} onChange={(e) => { setSubject(e.target.value); setReviewChecked(false); setDraft({...draft,reviewed:false}); }} /></Field>
          <Field label="Body (plain text)">
            <textarea readOnly={draft.status === 'SENT_EXTERNALLY_CONFIRMED'} rows={12} value={body} onChange={(e) => { setBody(e.target.value); setReviewChecked(false); setDraft({...draft,reviewed:false}); }} />
          </Field>
          {draft.status !== 'SENT_EXTERNALLY_CONFIRMED' && <button className="btn small" disabled={busy} onClick={async()=>{
            if (!window.confirm('Replace this draft’s wording with its template populated from the latest saved profile? Your custom edits will be replaced.')) return;
            setBusy(true);try{const d=await refreshDraftFromProfile(draft.id,operatorId);setDraft(d);setSubject(d.renderedSubject);setBody(d.renderedBody);setReviewChecked(false);}catch(e){setError(String(e));}finally{setBusy(false);}
          }}>Refresh from profile</button>}
          <EmailBody text={body} />
          {draft.status === 'SENT_EXTERNALLY_CONFIRMED' ? <p className="notice info" role="status">✓ Sent confirmation saved. Your goals, points and calendar have updated. Eligible offers have a linked follow-up; resends earn no extra credit. This letter is preserved in history.</p> : !draft.reviewed ? (
            <>
              <label style={{ fontWeight: 400, marginTop: 10 }}>
                <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={reviewChecked}
                  onChange={(e) => setReviewChecked(e.target.checked)} />
                I reviewed the recipient, amount, terms, role, and wording
              </label>
              {mailtoWarning && <div className="notice warn small" style={{ marginTop: 6 }}>{mailtoWarning}</div>}
              <div className="row" style={{ marginTop: 8 }}>
                {/* One action: confirm review, record the handoff, and open the mail app with
                    everything already filled in. The review tick is the required human gate
                    (spec 3.4); it must not also cost an extra click to act on. */}
                <button className="btn primary" disabled={!reviewChecked || !draft.recipientEmail}
                  title={draft.recipientEmail ? `Opens Gmail as ${senderEmail}` : 'No email address on file for this contact'}
                  onClick={openInGmail}>
                  ✉ Open in Gmail
                </button>
                <button className="btn" disabled={!reviewChecked || !draft.recipientEmail}
                  title={draft.recipientEmail ? '' : 'No email address on file for this contact'}
                  onClick={openInEmailApp}>
                  Open in email app
                </button>
                <button className="btn" disabled={!reviewChecked} onClick={copyReviewed}>Copy instead</button>
                <button className="btn" onClick={() => void persistEdits().catch(e=>setError(String(e)))}>Save draft edits</button>
              </div>
              <p className="small muted" style={{ marginTop: 6 }}>
                Gmail (or your email app) opens with the recipient, subject, and body already filled
                in. Edit it there if you want, then send it yourself — this app never sends.
              </p>
            </>
          ) : (
            <div className="row" style={{ marginTop: 10 }}>
              {draft.recipientEmail && (
                <>
                  <button className="btn primary" onClick={openInGmail}>✉ Open in Gmail</button>
                  <button className="btn" onClick={openInEmailApp}>Open in email app</button>
                </>
              )}
              <button className="btn" onClick={copyReviewed}>Copy reviewed draft</button>
              {copied && <span className="small muted">Copied to clipboard.</span>}
              {(
                <button className="btn" disabled={busy} onClick={async () => {
                  const note = window.prompt('Confirm that you sent this message. Optional note (when/from where):');
                  if (note === null) return;
                  setBusy(true); try { const d = await confirmSentExternally(draft.id, note, operatorId, due ? new Date(due).toISOString() : undefined); setDraft(d); }
                  catch(e){setError(String(e));}finally{setBusy(false);}
                }}>I sent this externally — confirm</button>
              )}
            </div>
          )}
          {draft.status !== 'SENT_EXTERNALLY_CONFIRMED' && isOfferPurpose(draft.purpose) && <Field label="Offer follow-up (default: next calendar day at 9 AM)"><input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)} /><span className="small muted">{due ? 'Custom date selected.' : `Default: ${new Date(nextDayDue(cfg?.timezone ?? 'America/New_York')).toLocaleString()} — leave blank to use it.`}</span></Field>}
          <p className="small muted" style={{ marginTop: 8 }}>
            Opening your email client or copying the draft is <strong>not</strong> sending. The
            timeline records “opened in email client”; only your manual confirmation records a send. If you change the message in Mail, copy the final wording back here and review it before confirming so history matches what you sent.
          </p>
        </>
      )}
    </Modal>
  );
}
