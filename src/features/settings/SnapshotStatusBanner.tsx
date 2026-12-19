/**
 * App-wide banner for a snapshot folder that has stopped being written to.
 *
 * This exists because of the failure mode the snapshot feature would otherwise have: a
 * File System Access permission is granted per browser session, so after a restart the handle
 * survives and the grant does not. `writeSnapshotNow` correctly declines to write without
 * permission — and returned false in silence, from a background debounce nobody watches.
 *
 * The operator would have believed they were protected, seen a folder named in Settings, and
 * had no snapshot written since the last time they restarted the browser. That is worse than
 * no snapshot at all, because it is invisible.
 *
 * So the paused state is stated where the whole app can see it, with the single click that
 * fixes it. A folder that is writing shows nothing.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  chooseSnapshotFolder, reconnectSnapshotFolder, snapshotStatus, type SnapshotStatus,
} from '../../storage/snapshot';
import { storagePersistenceState, type PersistenceState } from '../../storage/persistence';

export function SnapshotStatusBanner() {
  const [status, setStatus] = useState<SnapshotStatus | null>(null);
  const [durability, setDurability] = useState<PersistenceState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(() => {
    void snapshotStatus().then(setStatus);
    void storagePersistenceState().then(setDurability);
  }, []);
  useEffect(() => {
    refresh();
    // The grant can lapse while the tab is open — a re-check when the operator comes back to
    // it costs nothing and catches that without polling.
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try {
      await fn();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Closing the folder picker is a decision, not a failure.
      if (!/abort/i.test(msg)) setError(msg);
    } finally { setBusy(false); refresh(); }
  };

  if (!status) return null;

  /*
   * Nothing is protecting this workspace: the browser has not granted persistent storage, so
   * it may evict the data without warning, and no folder holds a copy when it does. That is
   * the exact position the workspace was in on 2026-09-05, and it was invisible — reported
   * only in Settings, which nobody visits until after the loss.
   *
   * Not shown when a folder IS connected: best-effort storage is survivable once a copy is
   * being written outside the browser, which is the whole point of the folder.
   */
  if (!status.connected && durability === 'BEST_EFFORT' && status.supported) {
    return (
      <div className="notice warn snapshot-banner" role="alert">
        <span>
          <strong>Nothing is protecting this workspace.</strong> The browser has not granted
          durable storage, so it can clear this data without warning, and no folder holds a
          copy. Choosing one takes a click and it writes itself from then on.
          {error && ` ${error}`}
        </span>
        <span className="snapshot-banner-actions">
          <button className="btn small primary" disabled={busy}
            onClick={() => void run(chooseSnapshotFolder)}>
            {busy ? 'Choosing…' : 'Choose a snapshot folder'}
          </button>
        </span>
      </div>
    );
  }

  if (!status.supported || !status.connected) return null;
  if (status.permission === 'granted') return null;

  return (
    <div className="notice warn snapshot-banner" role="alert">
      <span>
        <strong>Snapshots are paused.</strong> The browser needs permission for
        {' '}<strong>{status.folderName}</strong> again — it asks once per session, so this is
        normal after restarting. Nothing has been written to that folder since.
        {error && ` ${error}`}
      </span>
      <span className="snapshot-banner-actions">
        <button className="btn small primary" disabled={busy}
          onClick={() => void run(reconnectSnapshotFolder)}>
          {busy ? 'Asking…' : 'Reconnect and resume'}
        </button>
      </span>
    </div>
  );
}
