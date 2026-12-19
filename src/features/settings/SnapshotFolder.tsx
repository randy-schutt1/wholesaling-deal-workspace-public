/**
 * Settings panel for the snapshot folder.
 *
 * Deliberately says what this is and is not. "Automatic backup" would overclaim: it is one
 * file, on one machine, written by one browser. What it genuinely buys is that a browser
 * eviction — the failure that actually happened — costs a click instead of the workspace.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  chooseSnapshotFolder, forgetSnapshotFolder, reconnectSnapshotFolder, snapshotStatus,
  writeSnapshotNow, type SnapshotStatus,
} from '../../storage/snapshot';

export default function SnapshotFolder() {
  const [status, setStatus] = useState<SnapshotStatus | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const refresh = useCallback(() => { void snapshotStatus().then(setStatus); }, []);
  useEffect(refresh, [refresh]);

  const run = async (label: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(label); setError(''); setNote('');
    try { await fn(); setNote(ok); } catch (e) {
      // An abort is the operator closing the picker, not a failure worth shouting about.
      const msg = e instanceof Error ? e.message : String(e);
      if (!/abort/i.test(msg)) setError(msg);
    } finally { setBusy(''); refresh(); }
  };

  if (!status) return null;

  if (!status.supported) {
    return (
      <div className="card">
        <h2>Snapshot folder</h2>
        <p className="small muted">
          This browser cannot write to a folder — the File System Access API is Chromium-only
          today. Export a backup from above instead; nothing else about the workspace changes.
        </p>
      </div>
    );
  }

  return (
    <div className="card">
      <h2>Snapshot folder</h2>
      <p className="small muted">
        Choose a folder once and the workspace writes itself there a few seconds after every
        change. If this browser ever loses its data, the app offers to restore from that file
        instead of showing you a setup form.
      </p>

      {status.connected ? (
        <>
          <p>
            Writing to <strong>{status.folderName}</strong>
            {status.lastWrittenAt
              ? ` · last snapshot ${new Date(status.lastWrittenAt).toLocaleTimeString()}`
              : ' · no snapshot written yet this session'}
          </p>
          {status.permission !== 'granted' && (
            <div className="notice warn">
              The browser needs permission again before it can write. It asks once per session.
              <button className="btn small" disabled={!!busy}
                onClick={() => void run('reconnect', reconnectSnapshotFolder, 'Reconnected.')}>
                {busy === 'reconnect' ? 'Asking…' : 'Reconnect'}
              </button>
            </div>
          )}
          <div className="row">
            <button className="btn" disabled={!!busy}
              onClick={() => void run('write', writeSnapshotNow, 'Snapshot written.')}>
              {busy === 'write' ? 'Writing…' : 'Write one now'}
            </button>
            <button className="btn" disabled={!!busy}
              onClick={() => void run('choose', chooseSnapshotFolder, 'Folder changed.')}>
              Change folder…
            </button>
            <button className="btn" disabled={!!busy}
              onClick={() => void run('forget', forgetSnapshotFolder, 'Stopped writing snapshots.')}>
              Stop
            </button>
          </div>
        </>
      ) : (
        <button className="btn primary" disabled={!!busy}
          onClick={() => void run('choose', chooseSnapshotFolder, 'Folder chosen — first snapshot written.')}>
          {busy === 'choose' ? 'Choosing…' : 'Choose a snapshot folder…'}
        </button>
      )}

      {note && <div className="notice info" role="status">{note}</div>}
      {error && <div className="notice error" role="alert">{error}</div>}
      {status.lastError && !error && (
        <div className="notice warn">Last snapshot failed: {status.lastError}</div>
      )}

      <p className="small muted" style={{ marginTop: 10 }}>
        One file, one machine — not sync. Pointing it at a Drive or Dropbox folder gets you
        off-machine copies, but two machines writing the same file will overwrite each other.
      </p>
    </div>
  );
}
