// Debounced autosave with visible status.
//
// Distinct from `useFormDraft`, which mirrors unsaved modal state into localStorage as a
// crash net. This hook writes the real record: the operator types, stops, and the value is
// persisted — no Save button, and a status line that never claims "Saved" for something that
// failed to write.

import { useCallback, useEffect, useRef, useState } from 'react';

export type SaveStatus = 'IDLE' | 'DIRTY' | 'SAVING' | 'SAVED' | 'ERROR';

export interface AutosaveState {
  status: SaveStatus;
  /** ISO timestamp of the last successful write. '' until one happens. */
  savedAt: string;
  error: string;
  /** Write immediately, skipping the debounce. Safe to call when nothing is pending. */
  flush: () => Promise<void>;
}

export interface AutosaveOptions {
  /** Quiet period after the last change before writing. */
  delayMs?: number;
  /** When false the hook does nothing — used while a record is still loading. */
  enabled?: boolean;
}

const DEFAULT_DELAY_MS = 800;

/**
 * Persist `value` whenever it changes and then stays still for `delayMs`.
 *
 * The first render never writes: the value at mount came *from* storage, and saving it back
 * would stamp an edit onto every record the operator merely opened. Changes are detected by
 * JSON identity against the last known-saved snapshot, so callers can pass fresh objects
 * without triggering spurious writes.
 *
 * A pending change is flushed when the tab is hidden or torn down, so closing the laptop
 * mid-sentence keeps the sentence.
 */
export function useAutosave<T>(
  value: T,
  save: (value: T) => Promise<void>,
  options: AutosaveOptions = {},
): AutosaveState {
  const { delayMs = DEFAULT_DELAY_MS, enabled = true } = options;
  const [status, setStatus] = useState<SaveStatus>('IDLE');
  const [savedAt, setSavedAt] = useState('');
  const [error, setError] = useState('');

  const saveRef = useRef(save);
  saveRef.current = save;
  const valueRef = useRef(value);
  valueRef.current = value;
  /** Serialised form of the last value we know is in storage. */
  const savedSnapshot = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const write = useCallback(async () => {
    const snapshot = safeStringify(valueRef.current);
    if (snapshot === savedSnapshot.current) return;
    setStatus('SAVING');
    try {
      await saveRef.current(valueRef.current);
      savedSnapshot.current = snapshot;
      if (!alive.current) return;
      setSavedAt(new Date().toISOString());
      setError('');
      setStatus('SAVED');
    } catch (e) {
      if (!alive.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setStatus('ERROR');
    }
  }, []);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    await write();
  }, [write]);

  useEffect(() => {
    if (!enabled) return;
    const snapshot = safeStringify(value);
    // Adopt the mounted value as the baseline instead of writing it back.
    if (savedSnapshot.current === null) { savedSnapshot.current = snapshot; return; }
    if (snapshot === savedSnapshot.current) return;

    setStatus('DIRTY');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void write(); }, delayMs);

    const onHide = () => { if (document.visibilityState === 'hidden') void flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeStringify(value), enabled, delayMs, write, flush]);

  // A pending edit must not be lost by navigating to the next property.
  useEffect(() => () => { void flush(); }, [flush]);

  return { status, savedAt, error, flush };
}

/** Never let an unserialisable value (a Blob, a cycle) throw inside a render path. */
function safeStringify(value: unknown): string {
  try { return JSON.stringify(value) ?? ''; } catch { return String(value); }
}
