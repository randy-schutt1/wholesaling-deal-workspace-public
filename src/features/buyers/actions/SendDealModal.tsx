/**
 * Send Deal — preparing a deal package for one buyer, and recording that it went out.
 *
 * This is the hinge of the disposition flow and it is deliberately honest about what it does.
 * V1 never transmits anything: the package is assembled from what the property actually
 * knows and handed to the operator's own email client through `mailto:`. Nothing in this
 * dialog claims a delivery the app cannot make.
 *
 * Opening the mail client and sending are two different events, and this dialog keeps them
 * apart (D-071). Handing the draft over links the pair and records that a draft was opened;
 * the pair only reaches SENT when the operator says the mail actually went. A compose window
 * can be cancelled, and a pair marked SENT on that basis quietly drops the buyer off the list
 * of people still waiting to hear from us.
 *
 * Three guardrails that matter more than they look:
 *   - Facts the package cannot supply are shown as missing rather than filled in. A quoted
 *     ARV nobody established is how a buyer stops trusting the next twenty packages.
 *   - The buyer's own stated requirements ("only send analysed deals", "requires photos") are
 *     checked against the property, and unmet ones are named before sending. The operator can
 *     still send — it is their call — but not by accident.
 *   - Do-not-contact is enforced in the service on both the prepare and the send path, so it
 *     cannot be routed around by opening the mail client directly.
 */

import { useEffect, useState } from 'react';
import type { Buyer } from '../../../domain/types';
import type { BuyerPropertySummary } from '../../../domain/buyer';
import type { PropertyListRow } from '../../../domain/propertyList';
import { Field, Modal } from '../../../components/ui';
import { buildDealPackage, type DealPackage } from '../../../services/buyerDealPackage';
import {
  buildBuyerMailto, prepareDealForBuyer, recordBuyerEmailDraft, sendDealToBuyer,
} from '../../../services/buyerService';
import { DefRow } from '../components/buyerBits';

const CHANNELS = ['EMAIL', 'TEXT', 'CALL', 'IN_PERSON', 'OTHER'] as const;
const CHANNEL_LABELS: Record<(typeof CHANNELS)[number], string> = {
  EMAIL: 'Email', TEXT: 'Text', CALL: 'Phone call', IN_PERSON: 'In person', OTHER: 'Other',
};

export function SendDealModal({
  buyer, item, property, toEmail, operatorId, onClose, onDone,
}: {
  buyer: Buyer;
  item: BuyerPropertySummary;
  property: PropertyListRow | undefined;
  /** Best email on file. '' when there is none — the dialog still records a non-email send. */
  toEmail: string;
  operatorId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [pkg, setPkg] = useState<DealPackage | null>(null);
  const [channel, setChannel] = useState<(typeof CHANNELS)[number]>(toEmail ? 'EMAIL' : 'TEXT');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Set once the draft has gone to the mail client and we are waiting to hear it was sent. */
  const [handedOff, setHandedOff] = useState(false);

  const discloseFee = buyer.dealPreferences.includes('FEE_DISCLOSED_UP_FRONT');

  useEffect(() => {
    let cancelled = false;
    if (!property) return;
    void buildDealPackage({
      property,
      buyerName: buyer.displayName,
      dealPreferences: buyer.dealPreferences,
      discloseFee,
    }).then((built) => {
      if (cancelled) return;
      setPkg(built);
      setSubject(built.subject);
      setBody(built.body);
    });
    return () => { cancelled = true; };
  }, [property, buyer.displayName, buyer.dealPreferences, discloseFee]);

  /**
   * Hand the draft to the operator's mail client. This links the pair so the prepared work is
   * visible, and records that a draft was opened — but it does not mark the deal sent. The
   * operator has not sent anything yet; they have opened a window.
   */
  const handOffToClient = async () => {
    setBusy(true);
    setError('');
    try {
      await prepareDealForBuyer({
        buyerId: buyer.id,
        propertyId: item.propertyId,
        operatorId,
        matchScore: item.matchScore,
        matchReasons: item.matchReasons,
      });
      const draft = { to: toEmail, subject, body, propertyId: item.propertyId };
      await recordBuyerEmailDraft({ buyerId: buyer.id, draft, operatorId, status: 'DRAFT_PREPARED' });
      window.location.href = buildBuyerMailto(draft);
      await recordBuyerEmailDraft({
        buyerId: buyer.id, draft, operatorId, status: 'OPENED_IN_EMAIL_CLIENT',
      });
      setHandedOff(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** The operator's own word that the package went out. Only this marks the pair SENT. */
  const confirmSent = async () => {
    setBusy(true);
    setError('');
    try {
      await sendDealToBuyer({
        buyerId: buyer.id,
        propertyId: item.propertyId,
        operatorId,
        channel,
        packageSummary: pkg?.summary,
        note,
        matchScore: item.matchScore,
        matchReasons: item.matchReasons,
      });
      if (handedOff && toEmail) {
        await recordBuyerEmailDraft({
          buyerId: buyer.id,
          draft: { to: toEmail, subject, body, propertyId: item.propertyId },
          operatorId,
          status: 'SENT_EXTERNALLY_CONFIRMED',
        });
      }
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Send ${item.address} to ${buyer.displayName}`} onClose={onClose} wide>
      {error && <div className="notice error small" role="alert">{error}</div>}

      <p className="small muted" style={{ marginTop: 0 }}>
        This workspace never sends anything itself. It builds the package and hands it to your
        own email client. It marks the buyer as sent only when you confirm the message actually
        went — which is a claim it can stand behind.
      </p>

      {!property && (
        <div className="notice warn small">
          This property could not be loaded, so no package could be assembled. You can still
          record that a deal was sent.
        </div>
      )}

      {pkg && pkg.unmetRequirements.length > 0 && (
        <div className="notice warn small">
          <strong>{buyer.displayName} has asked for things this property cannot supply yet:</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {pkg.unmetRequirements.map((r) => <li key={r}>{r}</li>)}
          </ul>
        </div>
      )}

      {pkg && (
        <>
          <span className="pp-field-label">Package</span>
          <div className="by-package">
            <dl className="rl-defs">
              {pkg.lines.map((line) => (
                <DefRow
                  key={line.label}
                  label={line.label}
                  state={line.value === null ? 'unknown' : undefined}
                >
                  {line.value ?? (line.missingNote ?? 'Not recorded')}
                </DefRow>
              ))}
            </dl>
          </div>
          <p className="rl-form-hint">
            Anything not established is shown as missing and is left out of the message —
            never filled in with a plausible number.
          </p>
        </>
      )}

      <div className="grid2" style={{ marginTop: 10 }}>
        <Field label="Channel" hint="How this package is actually reaching them.">
          <select value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)}>
            {CHANNELS.map((c) => (
              <option key={c} value={c} disabled={c === 'EMAIL' && !toEmail}>
                {CHANNEL_LABELS[c]}{c === 'EMAIL' && !toEmail ? ' — no address on file' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note (optional)" hint="Recorded on the activity entry, not sent.">
          <input value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Told Maya the seller wants a 10-day close" />
        </Field>
      </div>

      {channel === 'EMAIL' && (
        <>
          <Field label="Subject">
            <input value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label="Message">
            <textarea rows={9} value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>
        </>
      )}

      {handedOff && (
        <div className="notice warn small" role="status" style={{ marginTop: 12 }}>
          <strong>Draft opened in your email client.</strong> {buyer.displayName} is not marked
          as sent yet. Confirm below once the message has actually gone — if you cancelled the
          draft, close this and nothing is recorded as sent.
        </div>
      )}

      <div className="row" style={{ marginTop: 14 }}>
        {channel === 'EMAIL' && !!toEmail && !handedOff && (
          <button className="btn primary" disabled={busy} onClick={() => void handOffToClient()}>
            Open in email client
          </button>
        )}
        <button
          className={`btn${(channel !== 'EMAIL' || !toEmail || handedOff) ? ' primary' : ''}`}
          disabled={busy} onClick={() => void confirmSent()}
        >
          {handedOff ? 'I sent it — mark as sent' : 'Record as sent'}
        </button>
        <button className="btn" onClick={onClose}>
          {handedOff ? 'Not sent yet' : 'Cancel'}
        </button>
      </div>
    </Modal>
  );
}
