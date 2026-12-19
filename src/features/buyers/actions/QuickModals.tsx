/**
 * The three short dialogs: add a note, schedule a follow-up, add a property by hand.
 *
 * They are small on purpose. Each is one thing an operator does in the middle of something
 * else, and every extra field is a reason to skip recording it — which is how relationship
 * history stops being trustworthy.
 */

import { useState } from 'react';
import type { Operator } from '../../../domain/types';
import type { BuyerPropertySummary } from '../../../domain/buyer';
import type { PropertyListRow } from '../../../domain/propertyList';
import { Field, Modal } from '../../../components/ui';
import {
  addBuyerNote, linkBuyerToProperty, scheduleBuyerFollowUp,
} from '../../../services/buyerService';
import { todayIso } from '../../../utils/util';

/** Tomorrow at 9am — a sane default that is never in the past. */
function defaultDueAt(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------

/**
 * A quick timestamped note.
 *
 * Separate from the profile's Notes card by design: this is "Maya says they're raising the
 * Palm Beach budget to $350k next month" — a dated event that belongs in history. The Notes
 * card is the standing summary of the relationship, and appending call logs to it would
 * destroy that.
 */
export function AddBuyerNoteModal({ buyerId, buyerName, matched, operatorId, onClose, onDone }: {
  buyerId: string;
  buyerName: string;
  matched: BuyerPropertySummary[];
  operatorId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [text, setText] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await addBuyerNote({ buyerId, text, operatorId, propertyId: propertyId || undefined });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Add a note about ${buyerName}`} onClose={onClose}>
      {error && <div className="notice error small" role="alert">{error}</div>}
      <p className="small muted" style={{ marginTop: 0 }}>
        A timestamped entry in this buyer's history. It does not replace the profile's Notes
        card, which stays as your standing summary of the relationship.
      </p>
      <Field label="Note">
        <textarea rows={5} autoFocus value={text}
          placeholder="e.g. Maya says they're increasing the Palm Beach budget to $350k next month."
          onChange={(e) => setText(e.target.value)} />
      </Field>
      {matched.length > 0 && (
        <Field label="About a property (optional)">
          <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
            <option value="">No property</option>
            {matched.map((m) => (
              <option key={m.propertyId} value={m.propertyId}>{m.address} — {m.locality}</option>
            ))}
          </select>
        </Field>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy || !text.trim()} onClick={() => void save()}>
          Save note
        </button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

export function ScheduleBuyerFollowUpModal({
  buyerId, buyerName, matched, operators, operatorId, onClose, onDone,
}: {
  buyerId: string;
  buyerName: string;
  matched: BuyerPropertySummary[];
  operators: Operator[];
  operatorId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [type, setType] = useState<'CALL' | 'TEXT' | 'EMAIL' | 'RESEARCH' | 'OTHER'>('CALL');
  const [dueAt, setDueAt] = useState(defaultDueAt);
  const [owner, setOwner] = useState(operatorId);
  const [reason, setReason] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await scheduleBuyerFollowUp({
        buyerId,
        propertyId: propertyId || undefined,
        type, reason,
        dueAt: new Date(dueAt).toISOString(),
        assignedOperatorId: owner,
        operatorId,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Follow up with ${buyerName}`} onClose={onClose}>
      {error && <div className="notice error small" role="alert">{error}</div>}
      <p className="small muted" style={{ marginTop: 0 }}>
        This lands in the same Follow-Up queue as your property and realtor follow-ups, tagged
        as a buyer task.
      </p>
      <div className="grid2">
        <Field label="Type">
          <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="CALL">Call</option>
            <option value="TEXT">Text</option>
            <option value="EMAIL">Email</option>
            <option value="RESEARCH">Research</option>
            <option value="OTHER">Other</option>
          </select>
        </Field>
        <Field label="Due">
          <input type="datetime-local" value={dueAt} min={`${todayIso()}T00:00`}
            onChange={(e) => setDueAt(e.target.value)} />
        </Field>
        <Field label="Owner">
          <select value={owner} onChange={(e) => setOwner(e.target.value)}>
            {operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        <Field label="About a property (optional)">
          <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
            <option value="">No property</option>
            {matched.map((m) => (
              <option key={m.propertyId} value={m.propertyId}>{m.address}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Reason" hint="What you need from them — this is what the queue shows you.">
        <input value={reason} placeholder="e.g. Request an updated proof of funds"
          onChange={(e) => setReason(e.target.value)} />
      </Field>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy || !dueAt || !reason.trim()} onClick={() => void save()}>
          Schedule follow-up
        </button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

/**
 * Add a property to a buyer by hand.
 *
 * Deliberately unrestricted by the match score. An operator who knows this buyer will want a
 * house the engine scored at 40% can add it anyway — the algorithm proposes, it never gates.
 * The pair is recorded as MANUAL so a later review can tell operator judgement from engine
 * output.
 */
export function AddMatchModal({
  buyerId, buyerName, properties, alreadyLinked, operatorId, onClose, onDone,
}: {
  buyerId: string;
  buyerName: string;
  properties: PropertyListRow[];
  alreadyLinked: Set<string>;
  operatorId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [search, setSearch] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const q = search.trim().toLowerCase();
  const matches = properties
    .filter((p) => !q || p.searchIndex.includes(q))
    .slice(0, 60);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await linkBuyerToProperty({
        buyerId, propertyId, operatorId, matchBasis: 'MANUAL', notes,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Add a property for ${buyerName}`} onClose={onClose}>
      {error && <div className="notice error small" role="alert">{error}</div>}
      <p className="small muted" style={{ marginTop: 0 }}>
        Anything you add here appears on this buyer's Matched Properties card regardless of
        what the buy box says. Your judgement is not gated by the score.
      </p>
      <Field label="Find a property">
        <input autoFocus value={search} placeholder="Address, city, ZIP, owner…"
          onChange={(e) => setSearch(e.target.value)} />
      </Field>
      <Field label="Property" hint={`${matches.length} shown${properties.length > matches.length ? ' — narrow the search to see more' : ''}`}>
        <select value={propertyId} size={8} onChange={(e) => setPropertyId(e.target.value)}>
          <option value="">Select a property…</option>
          {matches.map((p) => (
            <option key={p.id} value={p.id} disabled={alreadyLinked.has(p.id)}>
              {p.fullAddress}{alreadyLinked.has(p.id) ? ' — already on the card' : ''}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Why (optional)">
        <input value={notes} placeholder="e.g. Told me on the phone they want this street"
          onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy || !propertyId} onClick={() => void save()}>
          Add property
        </button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
