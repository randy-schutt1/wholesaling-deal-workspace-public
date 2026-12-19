/**
 * "Your name on calls" (D-154) — the name the script reads for `{your name}`, saved on the
 * signed-in account (see storage/accountProfile), and which operator in this workspace that
 * account is. Signed out, it says so and points at the operator names, which are the fallback.
 */
import { useEffect, useState } from 'react';
import type { AppConfiguration } from '../../domain/types';
import { resolveCallerName } from '../../domain/callerName';
import { cloudConfigured } from '../../storage/cloudSnapshot';
import { saveAccountProfile } from '../../storage/accountProfile';
import { useAccountProfile } from '../../app/useCallerName';

export default function CallerNameSettings({ cfg }: { cfg: AppConfiguration }) {
  const account = useAccountProfile();
  const [displayName, setDisplayName] = useState('');
  const [spokenName, setSpokenName] = useState('');
  const [operatorId, setOperatorId] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  // Follow the account: a sign-in, a different account or a save elsewhere refills the form.
  useEffect(() => {
    setDisplayName(account?.displayName ?? '');
    setSpokenName(account?.spokenName ?? '');
    setOperatorId(account?.operatorId || cfg.currentOperatorId);
    setNote(''); setError('');
  }, [account?.userId, account?.displayName, account?.spokenName, account?.operatorId]); // eslint-disable-line react-hooks/exhaustive-deps

  const now = resolveCallerName({ operators: cfg.operators, currentOperatorId: cfg.currentOperatorId, account: account ?? null });
  const operatorLabel = (id: string) => cfg.operators.find((o) => o.id === id)?.name || id;

  return (
    <div className="card" role="region" aria-label="Your name on calls">
      <h2>Your name on calls</h2>
      <p className="small muted">
        What the script says for <code>{'{your name}'}</code> — “My name is …”. It is saved on your
        signed-in account, so it follows you to any browser you sign in on. It is never taken from
        your email address, and placeholder operator names like “Owner” are never read out.
      </p>
      <p className="small">
        Right now the script reads:{' '}
        {now.name
          ? <strong>“My name is {now.name}”</strong>
          : <span className="muted">nothing — the line shows {'{your name}'}</span>}
        {now.source === 'OPERATOR' && <span className="muted"> (from the operator name below)</span>}
      </p>

      {account === undefined ? null : !cloudConfigured() ? (
        <p className="small muted">
          Cloud sync is not set up in this build, so there is no account to save a name on. Name the
          operator under Operators instead — the script uses that.
        </p>
      ) : !account ? (
        <p className="small muted">
          Sign in under Cloud sync above to save your name on your account. Until then the script
          uses the selected operator’s name, when it is a real name.
        </p>
      ) : (
        <form className="grid3" onSubmit={(e) => {
          e.preventDefault();
          if (!displayName.trim()) { setError('Enter your name.'); return; }
          setBusy(true); setNote(''); setError('');
          saveAccountProfile({ displayName, spokenName, operatorId })
            .then(() => setNote('Saved on your account.'))
            .catch((err) => setError(err instanceof Error ? err.message : String(err)))
            .finally(() => setBusy(false));
        }}>
          <label>
            <span className="small muted">Your name</span>
            <input value={displayName} autoComplete="name" onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label>
            <span className="small muted">Name you say on calls (optional)</span>
            <input value={spokenName} placeholder={displayName.trim().split(/\s+/)[0] ?? ''}
              onChange={(e) => setSpokenName(e.target.value)} />
          </label>
          <label>
            <span className="small muted">You are this operator</span>
            <select value={operatorId} onChange={(e) => setOperatorId(e.target.value)}>
              {cfg.operators.map((o) => <option key={o.id} value={o.id}>{o.name || o.id}</option>)}
            </select>
          </label>
          <p className="small muted" style={{ gridColumn: '1 / -1', margin: 0 }}>
            Signed in as {account.email}. Your name is read only while “{operatorLabel(operatorId)}” is the
            selected operator — when someone else is selected, the script uses their operator name.
          </p>
          <div className="row" style={{ gridColumn: '1 / -1' }}>
            <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
            {note && <span className="small notice ok" role="status">{note}</span>}
            {error && <span className="small notice error" role="alert">{error}</span>}
          </div>
        </form>
      )}
    </div>
  );
}
