// Crash-safe autosave for in-progress forms.
//
// A modal's state lives only in React memory until the operator presses Save, so a browser
// crash, an accidental tab close, or the machine being switched off loses everything typed
// so far. Each keystroke is mirrored into localStorage under a stable key and offered back
// the next time the same form opens.
//
// localStorage, not IndexedDB, deliberately: these are unsaved scratch values, not records.
// They must never appear in a backup, a CSV export, or any query — only in the form that
// wrote them. Writes are synchronous, which is what makes them survive a hard kill.

import { useCallback, useEffect, useRef, useState } from 'react';

const PREFIX = 'wdw-draft:';
/** Drafts older than this are ignored — stale scratch data is more confusing than helpful. */
export const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const WRITE_DEBOUNCE_MS = 400;

interface StoredDraft<T> { savedAt: string; value: T }

function read<T>(key: string): StoredDraft<T> | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraft<T>;
    if (!parsed || typeof parsed.savedAt !== 'string') return null;
    if (Date.now() - new Date(parsed.savedAt).getTime() > DRAFT_MAX_AGE_MS) {
      localStorage.removeItem(PREFIX + key);
      return null;
    }
    return parsed;
  } catch {
    // A malformed or unreadable draft must never block the form from opening.
    return null;
  }
}

/**
 * Read a draft directly, for callers that switch subject while mounted and therefore cannot
 * use `useFormDraft` (which restores once per mount, by design). Same key space, same
 * staleness rule — one storage format, one prefix.
 */
export function readFormDraft<T>(key: string): T | null {
  return read<T>(key)?.value ?? null;
}

/** Write a draft directly. Counterpart to `readFormDraft`. */
export function writeFormDraft<T>(key: string, value: T): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ savedAt: new Date().toISOString(), value }));
  } catch {
    // Quota exceeded or storage disabled: autosave is a safety net, never a blocker.
  }
}

export function clearFormDraft(key: string): void {
  try { localStorage.removeItem(PREFIX + key); } catch { /* storage unavailable */ }
}

/** Every stored draft key, for the "unsaved work" notice on the dashboard. */
export function listFormDrafts(): { key: string; savedAt: string }[] {
  const out: { key: string; savedAt: string }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const storageKey = localStorage.key(i);
      if (!storageKey?.startsWith(PREFIX)) continue;
      const entry = read<unknown>(storageKey.slice(PREFIX.length));
      if (entry) out.push({ key: storageKey.slice(PREFIX.length), savedAt: entry.savedAt });
    }
  } catch { /* storage unavailable */ }
  return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export interface FormDraftState {
  /** True when the value in the form came back from a previous, unfinished session. */
  restored: boolean;
  savedAt: string;
  /** Drop the stored draft and keep whatever is currently on screen. */
  dismiss: () => void;
  /** Drop the stored draft — call after a successful save, so it is not offered again. */
  clear: () => void;
}

/**
 * Mirror `value` into localStorage under `key`, and restore it on mount.
 *
 * `key` must identify the form AND its subject (for example `comp:<propertyId>:<compId>`)
 * so two records never share a draft. Pass `null` to disable — used for forms holding data
 * that cannot be serialized, such as photo Blobs.
 */
export function useFormDraft<T>(
  key: string | null,
  value: T,
  restore: (value: T) => void,
  /**
   * Says whether a value holds anything worth restoring. A form opened and closed without a
   * keystroke used to leave a blank draft behind, which came back next time as "restored your
   * unsaved entries" over empty fields (owner, 2026-09-07). Without this, any stored draft is
   * offered.
   */
  hasContent?: (value: T) => boolean,
): FormDraftState {
  const [restored, setRestored] = useState(false);
  const [savedAt, setSavedAt] = useState('');
  const dismissed = useRef(false);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const hasContentRef = useRef(hasContent);
  hasContentRef.current = hasContent;

  // What the form opened with. Nothing is written until the value moves away from it, so
  // opening a form is never itself an "unsaved entry".
  const initial = useRef<string | null>(null);
  if (initial.current === null) initial.current = JSON.stringify(value);

  // Restore once, before the first autosave write can overwrite the stored copy.
  const loaded = useRef(false);
  useEffect(() => {
    if (!key || loaded.current) return;
    loaded.current = true;
    const stored = read<T>(key);
    if (!stored) return;
    if (hasContentRef.current && !hasContentRef.current(stored.value)) {
      clearFormDraft(key);
      return;
    }
    restoreRef.current(stored.value);
    setRestored(true);
    setSavedAt(stored.savedAt);
  }, [key]);

  useEffect(() => {
    if (!key || !loaded.current || dismissed.current) return;
    if (JSON.stringify(value) === initial.current) return;

    const write = () => {
      try {
        const savedAtIso = new Date().toISOString();
        localStorage.setItem(PREFIX + key, JSON.stringify({ savedAt: savedAtIso, value }));
        setSavedAt(savedAtIso);
      } catch {
        // Quota exceeded or storage disabled: autosave is a safety net, never a blocker.
      }
    };

    const timer = window.setTimeout(write, WRITE_DEBOUNCE_MS);
    // Debouncing leaves the last few keystrokes unwritten. Flush them the moment the page
    // is hidden or being torn down, so closing a tab or navigating away keeps everything
    // typed. (A hard power-off still loses at most the debounce window — unavoidable.)
    const flush = () => { window.clearTimeout(timer); write(); };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [key, value]);

  const clear = useCallback(() => {
    dismissed.current = true;
    if (key) clearFormDraft(key);
    setRestored(false);
  }, [key]);

  const dismiss = useCallback(() => {
    if (key) clearFormDraft(key);
    setRestored(false);
  }, [key]);

  return { restored, savedAt, dismiss, clear };
}
