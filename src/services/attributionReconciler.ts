// Keeps the lead-provenance projection in line with the source records when they arrive from
// somewhere else (D-150 audit F10). Local writes project inside their own transaction; cloud sync
// and other tabs deliver records whose projection was computed without this device's sources. On
// any change to `propertyLeadSources` this re-derives, debounced, and writes only the properties
// whose stored projection disagrees with their records — none, in a consistent workspace.

import { subscribe } from '../storage/notify';
import { reconcileLeadSourceProjections } from './leadSourceService';

const DEBOUNCE_MS = 1_500;

let started = false;

export function startAttributionReconciler(): () => void {
  if (started) return () => {};
  started = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let again = false;
  const run = async () => {
    if (running) { again = true; return; }
    running = true;
    try {
      await reconcileLeadSourceProjections();
    } catch {
      // A projection is re-derivable; the next change tries again.
    } finally {
      running = false;
      if (again) { again = false; schedule(); }
    }
  };
  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void run(); }, DEBOUNCE_MS);
  };
  const unsubscribe = subscribe(['propertyLeadSources'], schedule);
  return () => {
    unsubscribe();
    if (timer !== null) clearTimeout(timer);
    started = false;
  };
}
