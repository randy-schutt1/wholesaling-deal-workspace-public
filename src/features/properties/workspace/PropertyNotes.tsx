// Notes — the operator's ongoing working notes on the property.
//
// A textarea, not a display with an Edit button: mid-call there is no spare click. Typing
// saves after a short pause and again when the tab is hidden or the workspace unmounts, and
// the status line says exactly what happened, including when a save failed.
//
// Deliberately NOT where structured call answers go. Those belong to their Call Session; this
// field is the operator's own running commentary, and flooding it with transcript would
// destroy the thing that makes it useful.

import { useEffect, useRef, useState } from 'react';
import { useAutosave } from '../../../app/autosave';
import { AutosaveStatus } from '../../../components/AutosaveStatus';

export default function PropertyNotes({ propertyId, notes, onSave, onExpandChange }: {
  propertyId: string;
  notes: string;
  onSave: (notes: string) => Promise<void>;
  onExpandChange?: (expanded: boolean) => void;
}) {
  const [text, setText] = useState(notes);
  const [expanded, setExpanded] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  // Switching properties must not carry the previous record's notes into this one.
  const loadedFor = useRef(propertyId);
  useEffect(() => {
    if (loadedFor.current !== propertyId) {
      loadedFor.current = propertyId;
      setText(notes);
    }
  }, [propertyId, notes]);

  // An external change (a call summary appended from the drawer) must show up here, but only
  // while the operator is not mid-sentence in this box.
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current && notes !== text && loadedFor.current === propertyId) setText(notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  const save = useAutosave(text, async (value) => { await onSave(value); }, { delayMs: 900 });

  const toggle = () => {
    setExpanded((e) => {
      onExpandChange?.(!e);
      return !e;
    });
  };

  return (
    <section className={`card notes-card${expanded ? ' expanded' : ''}`}>
      <div className="row between card-head">
        <h2>
          Notes <span className="small muted notes-autosave-hint">Auto-saves</span>
        </h2>
        <div className="row" style={{ gap: 8 }}>
          <AutosaveStatus state={save} />
          <button className="link-btn" onClick={toggle} aria-expanded={expanded}>
            {expanded ? 'Collapse' : 'Expand'}
          </button>
        </div>
      </div>
      <textarea
        ref={areaRef}
        className="notes-area"
        aria-label="Property notes"
        placeholder="What you learned, what you promised, what to check before the next call…"
        value={text}
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; void save.flush(); }}
        onChange={(e) => setText(e.target.value)}
      />
      {save.status === 'ERROR' && (
        <div className="notice error small" role="alert">
          Save failed — {save.error}{' '}
          <button className="btn small" onClick={() => void save.flush()}>Retry</button>
        </div>
      )}
    </section>
  );
}
