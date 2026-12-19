/**
 * Recording what a buyer said about one property.
 *
 * The status written here belongs to the PAIR, not to the property: Atlas passing on 1001
 * Example Ave says nothing about what Sunrise thinks of it, and the disposition view depends
 * on both answers surviving.
 *
 * A pass requires a reason. That is the one field this dialog insists on, because the reason
 * is the only thing that later tells you whether a buy box has moved — a wall of "Passed"
 * rows with no reasons is a wall nobody can learn anything from. What the platform does NOT
 * do is edit the buy box off the back of it: that stays an operator decision.
 */

import { useState } from 'react';
import type { BuyerDealStatus, BuyerPropertySummary, PassedReason } from '../../../domain/buyer';
import {
  BUYER_DEAL_STATUSES, BUYER_DEAL_STATUS_LABELS, PASSED_REASONS, PASSED_REASON_LABELS,
} from '../../../domain/buyer';
import { Field, Modal } from '../../../components/ui';
import { parseCurrencyToCents } from '../../../domain/money';
import { recordBuyerResponse } from '../../../services/buyerService';

/** Statuses an operator records by hand. NOT_SENT is not one of them — that is the start. */
const RECORDABLE = BUYER_DEAL_STATUSES.filter((s) => s !== 'NOT_SENT');

export function RecordResponseModal({ buyerName, item, operatorId, onClose, onDone }: {
  buyerName: string;
  item: BuyerPropertySummary;
  operatorId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [status, setStatus] = useState<BuyerDealStatus>(
    item.status === 'SENT' ? 'INTERESTED' : item.status,
  );
  const [passedReason, setPassedReason] = useState<PassedReason | ''>(item.passedReason);
  const [passedNote, setPassedNote] = useState('');
  const [offer, setOffer] = useState('');
  const [emd, setEmd] = useState('');
  const [walkthroughAt, setWalkthroughAt] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [fee, setFee] = useState('');
  const [buyerNotes, setBuyerNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const needsReason = status === 'PASSED' && !passedReason;

  const save = async () => {
    if (!item.relationshipId) {
      setError('This property has not been sent to the buyer yet, so there is nothing to record against.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await recordBuyerResponse({
        relationshipId: item.relationshipId,
        status,
        operatorId,
        offerAmountCents: offer.trim() ? parseCurrencyToCents(offer) : undefined,
        emdAmountCents: emd.trim() ? parseCurrencyToCents(emd) : undefined,
        walkthroughAt: walkthroughAt ? new Date(walkthroughAt).toISOString() : undefined,
        passedReason: status === 'PASSED' ? passedReason : undefined,
        passedNote: status === 'PASSED' ? passedNote : undefined,
        purchasePriceCents: purchasePrice.trim() ? parseCurrencyToCents(purchasePrice) : undefined,
        assignmentFeeCents: fee.trim() ? parseCurrencyToCents(fee) : undefined,
        buyerNotes: buyerNotes.trim() ? buyerNotes : undefined,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`${buyerName} — ${item.address}`} onClose={onClose}>
      {error && <div className="notice error small" role="alert">{error}</div>}

      <p className="small muted" style={{ marginTop: 0 }}>
        This status belongs to this buyer and this property only. Another buyer can hold a
        completely different position on the same house.
      </p>

      <Field label="What happened">
        <select value={status} onChange={(e) => setStatus(e.target.value as BuyerDealStatus)}>
          {RECORDABLE.map((s) => (
            <option key={s} value={s}>{BUYER_DEAL_STATUS_LABELS[s]}</option>
          ))}
        </select>
      </Field>

      {status === 'PASSED' && (
        <>
          <Field
            label="Why they passed"
            hint="Required. This is the feedback that tells you later whether their buy box has moved."
          >
            <select value={passedReason}
              onChange={(e) => setPassedReason(e.target.value as PassedReason | '')}>
              <option value="">Select a reason…</option>
              {PASSED_REASONS.map((r) => (
                <option key={r} value={r}>{PASSED_REASON_LABELS[r]}</option>
              ))}
            </select>
          </Field>
          <Field label="Detail (optional)">
            <input value={passedNote} onChange={(e) => setPassedNote(e.target.value)}
              placeholder="e.g. Wants it under $95k with the roof done" />
          </Field>
        </>
      )}

      {status === 'WALKTHROUGH_REQUESTED' && (
        <Field label="Walkthrough date/time">
          <input type="datetime-local" value={walkthroughAt}
            onChange={(e) => setWalkthroughAt(e.target.value)} />
        </Field>
      )}

      {(status === 'OFFER_RECEIVED' || status === 'COMMITTED' || status === 'BUYER_SELECTED') && (
        <div className="grid2">
          <Field label="Offer amount">
            <input inputMode="decimal" value={offer} placeholder="$89,000"
              onChange={(e) => setOffer(e.target.value)} />
          </Field>
          <Field label="EMD received (optional)">
            <input inputMode="decimal" value={emd} placeholder="$5,000"
              onChange={(e) => setEmd(e.target.value)} />
          </Field>
        </div>
      )}

      {status === 'CLOSED' && (
        <div className="grid2">
          <Field label="Purchase price" hint="What the buyer actually paid.">
            <input inputMode="decimal" value={purchasePrice} placeholder="$89,000"
              onChange={(e) => setPurchasePrice(e.target.value)} />
          </Field>
          <Field label="Our assignment fee" hint="Feeds the buyer's average fee metric.">
            <input inputMode="decimal" value={fee} placeholder="$16,500"
              onChange={(e) => setFee(e.target.value)} />
          </Field>
        </div>
      )}

      <Field label="Notes from the buyer (optional)">
        <textarea rows={3} value={buyerNotes} onChange={(e) => setBuyerNotes(e.target.value)}
          placeholder="e.g. Likes it but needs foundation photos. Could close in 10 days around $89k." />
      </Field>

      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy || needsReason} onClick={() => void save()}>
          Record response
        </button>
        {needsReason && <span className="small muted">A pass needs a reason.</span>}
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
