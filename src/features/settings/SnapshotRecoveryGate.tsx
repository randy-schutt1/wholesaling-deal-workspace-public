/**
 * Offered before first-use setup when the workspace is empty and a snapshot folder holds a
 * copy of it.
 *
 * This is the screen that should have existed on 2026-09-05: the operator opened the app,
 * found an empty workspace and a setup form, and had no way of knowing their work still
 * existed in a file. An empty workspace with a recoverable snapshot is not a new workspace,
 * and asking someone to "set up" at that moment is the app misreading its own state.
 *
 * Setting up fresh stays available, deliberately spelled out as discarding what the snapshot
 * holds — because on this screen that is what it means.
 */
import { useEffect, useState } from 'react';
import {
  checkSnapshotRecovery, reconnectSnapshotFolder, restoreFromSnapshot, type SnapshotRecovery,
} from '../../storage/snapshot';

export default function SnapshotRecoveryGate({ onSkip }: { onSkip: () => void }) {
  const [state, setState] = useState<SnapshotRecovery | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { void checkSnapshotRecovery().then(setState); }, []);

  if (!state) return null;
  if (!state.available && !state.needsPermission) return null;

  const counts = Object.entries(state.counts)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const reconnect = async () => {
    setBusy(true); setError('');
    try {
      await reconnectSnapshotFolder();
      setState(await checkSnapshotRecovery());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const restore = async () => {
    setBusy(true); setError('');
    try {
      await restoreFromSnapshot();
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div className="content" style={{ maxWidth: 640 }}>
      <div className="card">
        <h1>Your workspace is here — it just needs reconnecting</h1>
        <p>
          This browser has no workspace data, but the snapshot folder{' '}
          <strong>{state.folderName}</strong> holds a copy. That is what a browser eviction
          looks like: the data was never in the browser to begin with, it was in the file.
        </p>

        {state.needsPermission ? (
          <>
            <div className="notice info">
              The browser needs your permission again before it can read that folder. It asks
              once per session — this is the browser protecting the folder, not a problem with
              the snapshot.
            </div>
            <button className="btn primary" disabled={busy} onClick={() => void reconnect()}>
              {busy ? 'Asking…' : `Reconnect ${state.folderName}`}
            </button>
          </>
        ) : (
          <>
            <p className="small muted">
              Snapshot taken {new Date(state.exportedAt).toLocaleString()}
              {counts.length > 0 && ' · '}
              {counts.map(([k, n]) => `${n} ${k}`).join(' · ')}
            </p>
            <button className="btn primary" disabled={busy} onClick={() => void restore()}>
              {busy ? 'Restoring…' : 'Restore my workspace'}
            </button>
          </>
        )}

        {error && <div className="notice error" role="alert">{error}</div>}

        <p className="small muted" style={{ marginTop: 16 }}>
          <button className="link-btn" onClick={onSkip}>
            Start a new empty workspace instead
          </button>
          {' '}— the snapshot stays in the folder untouched, but this browser will not hold
          your previous work.
        </p>
      </div>
    </div>
  );
}
