/**
 * The three short dialogs: add a note, schedule a follow-up, link a property.
 *
 * They are small on purpose. Each is one thing an operator does in the middle of something
 * else, and every extra field is a reason to skip recording it — which is how relationship
 * history stops being trustworthy.
 */

import { useState } from 'react';
import type { Operator, RealtorPropertyRelationshipType } from '../../../domain/types';
import type { PropertyListRow } from '../../../domain/propertyList';
import { RELATIONSHIP_TYPES, RELATIONSHIP_TYPE_LABELS } from '../../../domain/realtor';
import { Field, Modal } from '../../../components/ui';
import type { RelatedPropertySummary } from '../../../domain/realtor';
import { addRealtorNote, linkRealtorToProperty, scheduleRealtorFollowUp } from '../../../services/realtorService';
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
 * Separate from the profile's Notes card by design: this is "Sarah called back, has another
 * fixer next week" — a dated event that belongs in history. The Notes card is the standing
 * summary of the relationship, and appending call logs to it would destroy that.
 */
export function AddRealtorNoteModal({ realtorId, realtorName, related, operatorId, onClose, onDone }: {
  realtorId: string;
  realtorName: string;
  related: RelatedPropertySummary[];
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
      await addRealtorNote({ realtorId, text, operatorId, propertyId: propertyId || undefined });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Add a note about ${realtorName}`} onClose={onClose}>
      {error && <div className="notice error small" role="alert">{error}</div>}
      <p className="small muted" style={{ marginTop: 0 }}>
        A timestamped entry in this agent's history. It does not replace the profile's Notes
        card, which stays as your standing summary of the relationship.
      </p>
      <Field label="Note">
        <textarea rows={5} autoFocus value={text}
          placeholder="e.g. Sarah called back. Has another fixer coming next week."
          onChange={(e) => setText(e.target.value)} />
      </Field>
      {related.length > 0 && (
        <Field label="About a property (optional)">
          <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
            <option value="">No property</option>
            {related.map((r) => (
              <option key={r.propertyId} value={r.propertyId}>{r.address} — {r.locality}</option>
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

export function ScheduleRealtorFollowUpModal({
  realtorId, realtorName, related, operators, operatorId, onClose, onDone,
}: {
  realtorId: string;
  realtorName: string;
  related: RelatedPropertySummary[];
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
      await scheduleRealtorFollowUp({
        realtorId,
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
    <Modal title={`Follow up with ${realtorName}`} onClose={onClose}>
      {error && <div className="notice error small" role="alert">{error}</div>}
      <p className="small muted" style={{ marginTop: 0 }}>
        This lands in the same Follow-Up queue as your property follow-ups, tagged as a
        realtor task.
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
            {related.map((r) => (
              <option key={r.propertyId} value={r.propertyId}>{r.address}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Reason" hint="What you need from them — this is what the queue shows you.">
        <input value={reason} placeholder="e.g. Ask about the 33461 fixer listing"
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
 * Connect an agent to a property.
 *
 * The relationship type is required and has no default beyond Listing Agent, because the
 * type is the whole point: "listing agent on this house" and "sent me this off-market" lead
 * to completely different next moves.
 */
export function LinkPropertyModal({
  realtorId, realtorName, properties, alreadyLinked, operatorId, onClose, onDone,
}: {
  realtorId: string;
  realtorName: string;
  properties: PropertyListRow[];
  alreadyLinked: Set<string>;
  operatorId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [search, setSearch] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [relationshipType, setRelationshipType] = useState<RealtorPropertyRelationshipType>('LISTING_AGENT');
  const [isPrimary, setIsPrimary] = useState(false);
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
      await linkRealtorToProperty({
        realtorId, propertyId, relationshipType, isPrimary, notes, operatorId,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Link a property to ${realtorName}`} onClose={onClose}>
      {error && <div className="notice error small" role="alert">{error}</div>}
      <Field label="Find a property">
        <input autoFocus value={search} placeholder="Address, city, ZIP, owner…"
          onChange={(e) => setSearch(e.target.value)} />
      </Field>
      <Field label="Property" hint={`${matches.length} shown${properties.length > matches.length ? ' — narrow the search to see more' : ''}`}>
        <select value={propertyId} size={8} onChange={(e) => setPropertyId(e.target.value)}>
          <option value="">Select a property…</option>
          {matches.map((p) => (
            <option key={p.id} value={p.id} disabled={alreadyLinked.has(p.id)}>
              {p.fullAddress}{alreadyLinked.has(p.id) ? ' — already linked' : ''}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid2">
        <Field label="Relationship" hint="Why this agent is connected to this property.">
          <select value={relationshipType}
            onChange={(e) => setRelationshipType(e.target.value as RealtorPropertyRelationshipType)}>
            {RELATIONSHIP_TYPES.map((t) => (
              <option key={t} value={t}>{RELATIONSHIP_TYPE_LABELS[t]}</option>
            ))}
          </select>
        </Field>
        <Field label="Primary agent" hint="The agent to call first about this property.">
          <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 7, minHeight: 38 }}>
            <input type="checkbox" style={{ width: 'auto', minHeight: 0, margin: 0 }}
              checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />
            Make primary for this property
          </label>
        </Field>
      </div>
      <Field label="Notes (optional)">
        <input value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy || !propertyId} onClick={() => void save()}>
          Link property
        </button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
