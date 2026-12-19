/**
 * Relationship notes — the operator's running commentary on this buyer.
 *
 * A textarea, not a display with an Edit button: mid-call there is no spare click. Typing
 * saves after a short pause and again when the tab is hidden or the profile unmounts, and the
 * status line says exactly what happened — including when a save failed, which is the case a
 * cheerful "Saved!" would lie about.
 *
 * Deliberately NOT where deal logs go. Those are timestamped `BuyerActivity` events with
 * their own history; flooding this box with them would destroy the thing that makes it
 * useful, which is that it is short enough to read before dialling.
 */

import { useEffect, useRef, useState } from 'react';
import { useAutosave } from '../../../app/autosave';
import { AutosaveStatus } from '../../../components/AutosaveStatus';
import { formatDate } from '../../../utils/util';

export function BuyerNotes({ buyerId, notes, updatedAt, onSave }: {
  buyerId: string;
  notes: string;
  updatedAt: string;
  onSave: (notes: string) => Promise<void>;
}) {
  const [text, setText] = useState(notes);

  // Switching buyers must not carry the previous record's notes into this one.
  const loadedFor = useRef(buyerId);
  useEffect(() => {
    if (loadedFor.current !== buyerId) {
      loadedFor.current = buyerId;
      setText(notes);
    }
  }, [buyerId, notes]);

  // An external change (an edit through the drawer) shows up here, but only while the
  // operator is not mid-sentence in this box.
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current && notes !== text && loadedFor.current === buyerId) setText(notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  const save = useAutosave(text, async (value) => { await onSave(value); }, { delayMs: 900 });

  return (
    <section className="rl-card">
      <div className="rl-card-head">
        <h3>Notes</h3>
        <span className="rl-card-note">
          {updatedAt ? `Last updated ${formatDate(updatedAt)}` : 'Never edited'}
        </span>
      </div>
      <textarea
        className="rl-notes-area"
        aria-label="Buyer relationship notes"
        placeholder="What this buyer is good for, what they have said about price and repairs, what they promised…"
        value={text}
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; void save.flush(); }}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="rl-notes-foot">
        <AutosaveStatus state={save} idleLabel="Auto-saves" />
      </div>
      {save.status === 'ERROR' && (
        <div className="notice error small" role="alert">
          Save failed — {save.error}{' '}
          <button className="btn small" onClick={() => void save.flush()}>Retry</button>
        </div>
      )}
    </section>
  );
}
