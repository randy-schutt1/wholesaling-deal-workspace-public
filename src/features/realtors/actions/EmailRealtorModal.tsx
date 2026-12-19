/**
 * Composing an email to an agent.
 *
 * This app does not send email and does not pretend to. The draft is prepared here, handed to
 * the operator's own mail client through `mailto:`, and recorded at the status we can actually
 * stand behind — DRAFT_PREPARED, then OPENED_IN_EMAIL_CLIENT. Confirming it was really sent is
 * a separate, deliberate step the operator takes after they have actually sent it.
 *
 * Attachments (comp package, offer, proof of funds, contract) are named in the UI as what
 * they are: things to attach in your own client. Pretending we could attach them from a
 * local-first browser app would be a promise the app cannot keep.
 */

import { useState } from 'react';
import type { RelatedPropertySummary } from '../../../domain/realtor';
import { Field, Modal } from '../../../components/ui';
import {
  buildRealtorMailto, recordRealtorEmailDraft, type RealtorEmailDraft,
} from '../../../services/realtorService';

export interface EmailPrefill {
  propertyId?: string;
  subject?: string;
  body?: string;
}

/** Named attachment kinds the operator will add in their own client. */
const ATTACHMENT_HINTS = [
  'Comp package', 'Offer / LOI', 'Property package', 'Proof of funds', 'Contract',
];

export function EmailRealtorModal({
  realtorId, realtorName, addresses, related, operatorId, prefill, onClose, onDone,
}: {
  realtorId: string;
  realtorName: string;
  /** Every email address on the record, best first. */
  addresses: { label: string; email: string }[];
  related: RelatedPropertySummary[];
  operatorId: string;
  prefill?: EmailPrefill;
  onClose: () => void;
  onDone: () => void;
}) {
  const [to, setTo] = useState(addresses[0]?.email ?? '');
  const [propertyId, setPropertyId] = useState(prefill?.propertyId ?? '');
  const [subject, setSubject] = useState(prefill?.subject ?? '');
  const [body, setBody] = useState(prefill?.body ?? '');
  const [attachments, setAttachments] = useState<string[]>([]);
  const [handedOff, setHandedOff] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const draft = (): RealtorEmailDraft => ({
    to,
    subject,
    // The attachment note travels in the body so the operator sees it in their client at the
    // moment they need to attach something, not only here.
    body: attachments.length > 0
      ? `${body}\n\n[Attach before sending: ${attachments.join(', ')}]`
      : body,
    propertyId,
  });

  const openInClient = async () => {
    setBusy(true);
    setError('');
    try {
      const composed = draft();
      await recordRealtorEmailDraft({ realtorId, draft: composed, operatorId, status: 'DRAFT_PREPARED' });
      window.location.href = buildRealtorMailto(composed);
      await recordRealtorEmailDraft({ realtorId, draft: composed, operatorId, status: 'OPENED_IN_EMAIL_CLIENT' });
      setHandedOff(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const confirmSent = async () => {
    setBusy(true);
    try {
      await recordRealtorEmailDraft({
        realtorId, draft: draft(), operatorId, status: 'SENT_EXTERNALLY_CONFIRMED',
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleAttachment = (name: string) => setAttachments((prev) => (
    prev.includes(name) ? prev.filter((a) => a !== name) : [...prev, name]
  ));

  return (
    <Modal title={`Email ${realtorName}`} onClose={onClose} wide>
      {error && <div className="notice error small" role="alert">{error}</div>}

      <div className="grid2">
        <Field label="To">
          {addresses.length > 1
            ? (
              <select value={to} onChange={(e) => setTo(e.target.value)}>
                {addresses.map((a) => (
                  <option key={a.email} value={a.email}>{a.email} ({a.label})</option>
                ))}
              </select>
            )
            : <input value={to} onChange={(e) => setTo(e.target.value)} />}
        </Field>
        <Field label="Related property (optional)">
          <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
            <option value="">No property</option>
            {related.map((r) => (
              <option key={r.propertyId} value={r.propertyId}>{r.address} — {r.locality}</option>
            ))}
          </select>
        </Field>
      </div>

      <Field label="Subject">
        <input value={subject} onChange={(e) => setSubject(e.target.value)} />
      </Field>
      <Field label="Message">
        <textarea rows={9} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>

      <fieldset style={{ border: 0, padding: 0, margin: '10px 0 0' }}>
        <legend className="pp-field-label" style={{ padding: 0 }}>
          Attach in your mail client
        </legend>
        <div className="rl-chips">
          {ATTACHMENT_HINTS.map((name) => (
            <label key={name} className={`rl-chip${attachments.includes(name) ? ' on' : ''}`}>
              <input type="checkbox" checked={attachments.includes(name)}
                onChange={() => toggleAttachment(name)} />
              {name}
            </label>
          ))}
        </div>
        <p className="rl-form-hint">
          This workspace never sends email. Ticking these adds a reminder line to the message
          so you attach the right files in your own client.
        </p>
      </fieldset>

      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn primary" disabled={busy || !to.trim()} onClick={() => void openInClient()}>
          Open in email client
        </button>
        {handedOff && (
          <button className="btn" disabled={busy} onClick={() => void confirmSent()}>
            I sent it — record as sent
          </button>
        )}
        <button className="btn" onClick={onClose}>Close</button>
      </div>

      {handedOff && (
        <p className="notice info small" style={{ marginTop: 12, marginBottom: 0 }}>
          Recorded as <strong>opened in your email client</strong>. It is not recorded as sent
          until you confirm you actually sent it.
        </p>
      )}
    </Modal>
  );
}
