/**
 * Settings panel for live record sync plus retained point-in-time snapshots.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  cloudSignIn, cloudSignOut, cloudStatus, listCloudSnapshots, pushCloudSnapshot,
  restoreCloudSnapshot, type CloudSnapshotRow, type CloudStatus,
} from '../../storage/cloudSnapshot';
import {
  cloudRecordSyncStatus, resolveInitialCloudSync, subscribeCloudRecordSync,
  type CloudRecordSyncStatus,
} from '../../storage/cloudSync';
import { formatDateTime } from '../../utils/util';
import { ConfirmDialog } from '../../components/ui';

export default function CloudSnapshots() {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [rows, setRows] = useState<CloudSnapshotRow[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState<CloudSnapshotRow | null>(null);
  const [sync, setSync] = useState<CloudRecordSyncStatus>(() => cloudRecordSyncStatus());
  const [syncChoice, setSyncChoice] = useState<'LOCAL' | 'CLOUD' | null>(null);

  const refresh = useCallback(async () => {
    const s = await cloudStatus();
    setStatus(s);
    if (s.signedIn) {
      try { setRows(await listCloudSnapshots()); } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } else setRows([]);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => subscribeCloudRecordSync(setSync), []);

  const run = async (label: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(label); setError(''); setNote('');
    try { await fn(); setNote(ok); } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(''); void refresh(); }
  };

  if (!status) return null;

  if (!status.configured) {
    return (
      <div className="card">
        <h2>Cloud sync &amp; recovery</h2>
        <p className="small muted">
          Not configured. Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>
          {' '}— your project's <strong>publishable</strong> key, never a secret one — to
          {' '}<code>.env</code>, then restart the app. Until then nothing leaves this machine;
          the local snapshot folder is unaffected.
        </p>
      </div>
    );
  }

  return (
    <div className="card">
      <h2>Cloud sync &amp; recovery</h2>
      <p className="small muted">
        Every saved record is queued to your private Supabase workspace and changes from another
        signed-in browser appear here automatically. IndexedDB remains the offline working copy;
        interrupted uploads retry after the connection returns.
      </p>

      {!status.signedIn ? (
        <form className="row" style={{ alignItems: 'flex-end', gap: 8 }}
          onSubmit={(e) => { e.preventDefault(); void run('in', () => cloudSignIn(email, password), 'Signed in.'); }}>
          <label style={{ flex: '1 1 200px' }}>
            <span className="small muted">Email</span>
            <input type="email" value={email} autoComplete="username"
              onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label style={{ flex: '1 1 160px' }}>
            <span className="small muted">Password</span>
            <input type="password" value={password} autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <button className="btn primary" disabled={!!busy}>{busy === 'in' ? 'Signing in…' : 'Sign in'}</button>
        </form>
      ) : (
        <>
          <p>
            Signed in as <strong>{status.email}</strong>
            {' · '}{sync.phase === 'SYNCED' ? 'synced' : sync.phase.toLowerCase().replaceAll('_', ' ')}
            {sync.pending ? ` · ${sync.pending} save${sync.pending === 1 ? '' : 's'} waiting` : ''}
            {sync.realtimeConnected ? ' · live connection on' : ''}
          </p>
          {sync.lastSyncedAt && (
            <p className="small muted">Last record sync {formatDateTime(sync.lastSyncedAt)}</p>
          )}
          {sync.phase === 'CHOICE_REQUIRED' && (
            <div className="notice warn" role="alert">
              <strong>One-time sync choice required.</strong> This browser and Supabase both
              contain deal data, so neither copy was overwritten automatically.
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn primary" onClick={() => setSyncChoice('LOCAL')}>
                  Keep this browser and upload it
                </button>
                <button className="btn" onClick={() => setSyncChoice('CLOUD')}>
                  Use the cloud workspace here
                </button>
              </div>
            </div>
          )}
          <div className="row">
            <button className="btn" disabled={!!busy}
              onClick={() => void run('push', async () => {
                if (!await pushCloudSnapshot()) throw new Error('Push failed — see the message below.');
              }, 'Snapshot pushed.')}>
              {busy === 'push' ? 'Pushing…' : 'Create recovery snapshot now'}
            </button>
            <button className="btn" disabled={!!busy}
              onClick={() => void run('out', cloudSignOut, 'Signed out.')}>Sign out</button>
          </div>

          {rows.length > 0 && (
            <table className="mini-table" style={{ marginTop: 10 }}>
              <thead>
                <tr><th>Taken</th><th>Properties</th><th>Device</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{formatDateTime(r.taken_at)}</td>
                    <td>{r.counts?.properties ?? '—'}</td>
                    <td className="small muted">{r.device_label}</td>
                    <td>
                      <button className="btn small" disabled={!!busy}
                        onClick={() => setConfirming(r)}>Restore…</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {note && <div className="notice info" role="status">{note}</div>}
      {error && <div className="notice error" role="alert">{error}</div>}
      {sync.lastError && !error && (
        <div className="notice warn">Cloud sync needs attention: {sync.lastError}</div>
      )}
      {status.lastError && !error && (
        <div className="notice warn">Last recovery snapshot failed: {status.lastError}</div>
      )}

      <p className="small muted" style={{ marginTop: 10 }}>
        Point-in-time recovery snapshots are retained below in addition to live record sync.
        If two browsers edit the exact same record at the same moment, the save received by
        Supabase last becomes current; separate call, offer, and timeline records remain intact.
      </p>

      {confirming && (
        <ConfirmDialog
          title="Restore from cloud snapshot" confirmWord="RESTORE"
          scope={`This REPLACES everything in this browser with the snapshot taken ${formatDateTime(confirming.taken_at)} (${confirming.counts?.properties ?? 0} properties). A backup of the current data downloads first.`}
          onConfirm={() => { const r = confirming; setConfirming(null); void run('restore', () => restoreCloudSnapshot(r), 'Restored from the cloud snapshot.'); }}
          onClose={() => setConfirming(null)} />
      )}
      {syncChoice && (
        <ConfirmDialog
          title={syncChoice === 'CLOUD' ? 'Use cloud workspace' : 'Keep this browser workspace'}
          confirmWord={syncChoice === 'CLOUD' ? 'CLOUD' : 'BROWSER'}
          scope={syncChoice === 'CLOUD'
            ? 'This replaces the records in this browser with the validated Supabase workspace. Existing automatic recovery snapshots are not removed.'
            : 'This uploads the records in this browser to the cloud workspace, then brings in any cloud records this browser does not have. Nothing is deleted; recovery snapshots remain available.'}
          onConfirm={() => {
            const choice = syncChoice;
            setSyncChoice(null);
            void run('sync-choice', () => resolveInitialCloudSync(choice), 'Initial cloud sync completed.');
          }}
          onClose={() => setSyncChoice(null)} />
      )}
    </div>
  );
}
