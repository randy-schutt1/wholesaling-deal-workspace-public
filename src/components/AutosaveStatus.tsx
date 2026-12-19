// The autosave status line. Small, but it carries a promise: it never says "Saved" for
// something that did not reach storage.

import type { AutosaveState } from '../app/autosave';

export function AutosaveStatus({ state, idleLabel = '' }: {
  state: Pick<AutosaveState, 'status' | 'savedAt' | 'error'>;
  /** Shown before the first edit. Empty renders nothing at all. */
  idleLabel?: string;
}) {
  if (state.status === 'IDLE') {
    return idleLabel ? <span className="save-status small muted">{idleLabel}</span> : null;
  }
  if (state.status === 'ERROR') {
    return (
      <span className="save-status small error" role="status">
        ⚠ Save failed — retry
      </span>
    );
  }
  if (state.status === 'SAVING' || state.status === 'DIRTY') {
    return <span className="save-status small muted" role="status">Saving…</span>;
  }
  return (
    <span className="save-status small saved" role="status">
      ✓ Saved {new Date(state.savedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
    </span>
  );
}
