// Call Notes — free text belonging to THIS call, not to the property.
//
// "Seller inherited the property from their mother." "Needs to close before moving to
// Georgia." "Roof approximately 20 years old." These are the things said out loud that no
// script question anticipated, and they belong to the conversation that produced them. They
// are stored on the CallSession, so a call from March and a call from September stay separate
// records rather than one ever-growing blob.

import { useEffect, useRef, useState } from 'react';
import { useAutosave } from '../../app/autosave';
import { AutosaveStatus } from '../../components/AutosaveStatus';

export default function CallSessionNotes({ sessionId, notes, onSave, disabled }: {
  sessionId: string;
  notes: string;
  onSave: (notes: string) => Promise<void>;
  /** True with no live call — the box is then a read-only view of the last session. */
  disabled?: boolean;
}) {
  const [text, setText] = useState(notes);

  // A new call session starts with a blank sheet, never the previous call's notes.
  const loadedFor = useRef(sessionId);
  useEffect(() => {
    if (loadedFor.current !== sessionId) {
      loadedFor.current = sessionId;
      setText(notes);
    }
  }, [sessionId, notes]);

  const save = useAutosave(text, async (value) => { await onSave(value); }, {
    delayMs: 700,
    enabled: !disabled,
  });

  return (
    <section className="call-notes">
      <div className="row between">
        <h3>
          Call Notes <span className="small muted">Auto-saved</span>
        </h3>
        <AutosaveStatus state={save} />
      </div>
      <textarea
        className="call-notes-area"
        aria-label="Call notes for this conversation"
        placeholder="What they actually said — motivation, timing, condition, who else decides…"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => { void save.flush(); }}
      />
      {save.status === 'ERROR' && (
        <div className="notice error small" role="alert">
          Save failed — {save.error}{' '}
          <button className="btn small" onClick={() => void save.flush()}>Retry</button>
        </div>
      )}
      <p className="small muted">
        Kept with this call session. It is never merged into the property&rsquo;s general Notes
        unless you choose to add a summary when the call ends.
      </p>
    </section>
  );
}
