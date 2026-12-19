/**
 * Derive motivation signals from the lists already imported (D-102).
 *
 * The columns are already there. A code-violation list carries the violation, the case status,
 * the lien, and honest Yes / No / "could not check" answers on vacancy, absentee ownership and
 * out-of-state ownership — all preserved verbatim on the lead-source record at import, and
 * until now read by nothing.
 *
 * This runs over them and writes what they evidence. It previews first, because a bulk write
 * across a whole workspace is something an operator should see before it happens, and it can
 * be undone, because a list read wrongly should not be permanent.
 */

import { useState } from 'react';
import { useConfig } from '../../app/hooks';
import { DISTRESS_LABELS } from '../../domain/distress';
import {
  clearDerivedSignals, deriveDistressSignals, type DistressDerivationReport,
} from '../../services/distressService';

export default function DistressDerivation() {
  const cfg = useConfig();
  const operatorId = cfg?.currentOperatorId ?? 'op-owner';
  const [preview, setPreview] = useState<DistressDerivationReport | null>(null);
  const [done, setDone] = useState<DistressDerivationReport | null>(null);
  const [cleared, setCleared] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (dryRun: boolean) => {
    setBusy(true); setError(''); setCleared(null);
    try {
      const report = await deriveDistressSignals(operatorId, { dryRun });
      if (dryRun) { setPreview(report); setDone(null); } else { setDone(report); setPreview(null); }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const report = done ?? preview;

  return (
    <div className="card">
      <h2>Motivation signals from imported lists</h2>
      <p className="small muted">
        Reads the columns your lists already carry — code violations and their case status,
        liens, vacancy, foreclosure stage, probate, equity position, absentee and out-of-state
        ownership — and records what each one evidences. A column that says “unknown” records
        nothing: an unreadable source is not a finding of “no”, and neither is a cell that
        disclaims itself (“HISTORICAL ONLY … NOT a current pre-foreclosure”).
      </p>
      <p className="small muted">
        Nothing is written until you run it, and a re-run adds only what is new. Signals you
        recorded yourself are never touched by either button. A property is counted once per
        REASON: three lists reporting the same absentee owner is one signal with three
        sources, not three signals.
      </p>

      {error && <div className="notice error" role="alert">{error}</div>}

      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <button className="btn" disabled={busy} onClick={() => void run(true)}>
          {busy ? 'Reading…' : 'Preview what it would find'}
        </button>
        <button className="btn primary" disabled={busy || !preview || preview.created === 0}
          onClick={() => void run(false)}>
          {preview ? `Record ${preview.created} signal${preview.created === 1 ? '' : 's'}` : 'Record signals'}
        </button>
      </div>

      {report && (
        <div className="notice info" style={{ marginTop: 12 }}>
          <p style={{ margin: 0 }}>
            <strong>
              {done ? 'Recorded' : 'Would record'} {report.created} signal
              {report.created === 1 ? '' : 's'} across {report.propertiesAffected} propert
              {report.propertiesAffected === 1 ? 'y' : 'ies'}
            </strong>
            {' '}from {report.sourcesRead} lead source{report.sourcesRead === 1 ? '' : 's'}.
            {report.alreadyPresent > 0 && (
              <> {report.alreadyPresent} already on file from an earlier run, left alone.</>
            )}
          </p>
          {report.byKind.length > 0 && (
            <ul className="small" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              {report.byKind.map(({ kind, count }) => (
                <li key={kind}>{DISTRESS_LABELS[kind]}: {count}</li>
              ))}
            </ul>
          )}
          {report.created === 0 && (
            <p className="small" style={{ margin: '8px 0 0' }}>
              Nothing new to record. Either the derivation has already run, or your lists carry
              no columns it recognises.
            </p>
          )}
        </div>
      )}

      <details style={{ marginTop: 12 }}>
        <summary className="small">Undo a derivation</summary>
        <p className="small muted" style={{ marginTop: 6 }}>
          Removes every signal the derivation produced and leaves every signal a person
          recorded. Use it if a list turns out to have been read wrongly; you can re-run
          afterwards.
        </p>
        <button className="btn small danger" disabled={busy}
          onClick={() => void clearDerivedSignals(operatorId).then((n) => { setCleared(n); setPreview(null); setDone(null); })}>
          Clear derived signals
        </button>
        {cleared !== null && (
          <p className="small" role="status" style={{ marginTop: 6 }}>
            Removed {cleared} derived signal{cleared === 1 ? '' : 's'}.
          </p>
        )}
      </details>
    </div>
  );
}
