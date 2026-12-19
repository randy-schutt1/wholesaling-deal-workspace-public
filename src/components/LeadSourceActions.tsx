// "Mark as PPL" and "Add a source" (D-150) — one dialog, reachable from Calls, Properties, the
// property's source history and the property form, for one lead or many.
//
// Nothing here decides anything: `services/leadAttributionService` writes, idempotently, and
// says what happened per lead. The dialog's job is to make the choice explicit (no sticky
// default that labels every later lead PPL), to preview a bulk change before it is written,
// and to report every lead's result — with Retry for exactly the ones that failed.

import { useEffect, useMemo, useState } from 'react';
import { Modal } from './ui';
import type { LeadChannel } from '../domain/types';
import { CHANNEL_LABELS, LEAD_CHANNELS } from '../domain/propertyList';
import { PPL_PROVIDERS } from '../domain/leadIdentity';
import {
  addOperatorSource, addPplSource, previewPplBulk, type AttributionResult,
} from '../services/leadAttributionService';

const OTHER = '__other';

import { blankPplChoice, type PplChoice } from './pplChoice';

/**
 * The provider / reference / received-date controls, shared by the dialog, the property form and
 * the capture flows that live in the app. `value` null means "not PPL".
 */
export function PplFields({ value, onChange, knownProviders = [], idPrefix }: {
  value: PplChoice;
  onChange: (next: PplChoice) => void;
  /** Providers the workspace already holds, offered beside the built-in list. */
  knownProviders?: string[];
  idPrefix: string;
}) {
  const options = useMemo(() => {
    const seen = new Set<string>();
    return [...PPL_PROVIDERS, ...knownProviders].filter((p) => {
      const k = p.trim().toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [knownProviders]);
  const isKnown = value.provider === '' || options.some((o) => o.toLowerCase() === value.provider.toLowerCase());
  const [other, setOther] = useState(!isKnown);
  const selectValue = other ? OTHER : value.provider;
  return (
    <div className="ppl-fields-app">
      <label htmlFor={`${idPrefix}-provider`} className="small">Provider
        <select id={`${idPrefix}-provider`} value={selectValue}
          onChange={(e) => {
            if (e.target.value === OTHER) { setOther(true); onChange({ ...value, provider: '' }); return; }
            setOther(false);
            onChange({ ...value, provider: e.target.value });
          }}>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
          <option value={OTHER}>Other vendor…</option>
          <option value="">Provider unknown</option>
        </select>
      </label>
      {other && (
        <label htmlFor={`${idPrefix}-other`} className="small">Vendor name
          <input id={`${idPrefix}-other`} value={value.provider} onChange={(e) => onChange({ ...value, provider: e.target.value })}
            placeholder="Vendor name" />
        </label>
      )}
      <label htmlFor={`${idPrefix}-ref`} className="small">Their lead ID or link (optional)
        <input id={`${idPrefix}-ref`} value={value.providerRef} onChange={(e) => onChange({ ...value, providerRef: e.target.value })} />
      </label>
      <label htmlFor={`${idPrefix}-received`} className="small">Date received
        <input id={`${idPrefix}-received`} type="date" value={value.receivedAt}
          onChange={(e) => onChange({ ...value, receivedAt: e.target.value })} />
      </label>
      <p className="small muted" style={{ margin: 0 }}>
        Leave the date blank if you do not know it — WDW never fills one in, so a lead is never credited to a day it did not arrive.
      </p>
    </div>
  );
}


type Mode = 'PPL' | 'SOURCE';

export function LeadSourceDialog({ propertyIds, operatorId, origin, onClose, onDone, initialMode = 'PPL', knownSources = [] }: {
  propertyIds: string[];
  operatorId: string;
  origin: 'CALLS' | 'PROPERTIES' | 'SOURCE_HISTORY' | 'PROPERTY_FORM';
  onClose: () => void;
  /** A one-line summary for the page's notice area once something was written. */
  onDone: (message: string) => void;
  initialMode?: Mode;
  /** Source names the workspace holds, for the "another source" suggestions. */
  knownSources?: string[];
}) {
  const bulk = propertyIds.length > 1;
  const [mode, setMode] = useState<Mode>(initialMode);
  const [ppl, setPpl] = useState<PplChoice>(blankPplChoice);
  const [sourceName, setSourceName] = useState('');
  const [channel, setChannel] = useState<LeadChannel>('UNKNOWN');
  const [sourceDate, setSourceDate] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<AttributionResult[] | null>(null);
  const [loadedPreview, setPreview] = useState<{ key: string; rows: Awaited<ReturnType<typeof previewPplBulk>> } | null>(null);
  const previewKey = bulk && mode === 'PPL' ? `${ppl.provider}|${propertyIds.join(',')}` : '';
  const preview = loadedPreview && loadedPreview.key === previewKey ? loadedPreview.rows : null;

  // A bulk PPL change is previewed lead by lead before anything is written.
  useEffect(() => {
    if (!previewKey) return undefined;
    let live = true;
    void previewPplBulk(propertyIds, ppl.provider).then((rows) => { if (live) setPreview({ key: previewKey, rows }); }).catch(() => {});
    return () => { live = false; };
  }, [previewKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (ids: string[]) => {
    setBusy(true); setError('');
    try {
      const out: AttributionResult[] = [];
      for (const propertyId of ids) {
        if (mode === 'PPL') {
          out.push(await addPplSource({ propertyId, ...ppl, operatorId, origin: bulk ? 'BULK' : origin }));
        } else {
          try {
            out.push(await addOperatorSource({
              propertyId, leadSource: sourceName, channel, sourceDate, reference, operatorId, origin,
            }));
          } catch (e) {
            out.push({ propertyId, status: 'failed', sourceId: '', message: e instanceof Error ? e.message : String(e) });
          }
        }
      }
      // Merge with earlier results so a retry replaces only the leads it re-ran.
      const merged = new Map((results ?? []).map((r) => [r.propertyId, r]));
      for (const r of out) merged.set(r.propertyId, r);
      const all = [...merged.values()];
      setResults(all);
      const added = all.filter((r) => r.status === 'added').length;
      const already = all.filter((r) => r.status === 'already').length;
      const failed = all.filter((r) => r.status === 'failed').length;
      if (!bulk && failed === 0) {
        onDone(all[0]?.message ?? 'Saved.');
        onClose();
        return;
      }
      if (failed === 0) {
        onDone(`${mode === 'PPL' ? 'Marked PPL' : 'Source added'}: ${added} lead${added === 1 ? '' : 's'}${already ? ` · ${already} already recorded` : ''}.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const failedIds = (results ?? []).filter((r) => r.status === 'failed').map((r) => r.propertyId);
  const canSubmit = mode === 'PPL' ? true : !!sourceName.trim();
  const title = bulk ? `Classify ${propertyIds.length} leads` : mode === 'PPL' ? 'Mark as a PPL lead' : 'Add a lead source';

  return (
    <Modal title={title} onClose={onClose}>
      <div className="tabs" role="tablist" style={{ marginBottom: 10 }}>
        <button type="button" role="tab" aria-selected={mode === 'PPL'} className={mode === 'PPL' ? 'active' : ''}
          onClick={() => { setMode('PPL'); setResults(null); }}>Mark as PPL</button>
        <button type="button" role="tab" aria-selected={mode === 'SOURCE'} className={mode === 'SOURCE' ? 'active' : ''}
          onClick={() => { setMode('SOURCE'); setResults(null); }}>Another source</button>
      </div>
      {mode === 'PPL' ? (
        <>
          <p className="small muted">
            Adds a PPL record beside the lead&rsquo;s existing sources — nothing it already says is changed, and its Zillow
            capture stays a Zillow capture. PPL does not mean off-market. Marking the same lead twice records it once.
          </p>
          <PplFields value={ppl} onChange={setPpl} idPrefix="lead-source-dialog" />
        </>
      ) : (
        <div className="ppl-fields-app">
          <label htmlFor="lsd-name" className="small">Source name
            <input id="lsd-name" value={sourceName} onChange={(e) => setSourceName(e.target.value)} list="lsd-known" placeholder="e.g. Craigslist, Referral — Mike" />
          </label>
          <datalist id="lsd-known">{knownSources.map((s) => <option key={s} value={s} />)}</datalist>
          <label htmlFor="lsd-channel" className="small">Channel
            <select id="lsd-channel" value={channel} onChange={(e) => setChannel(e.target.value as LeadChannel)}>
              {LEAD_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
            </select>
          </label>
          <label htmlFor="lsd-date" className="small">Date it found the lead (optional)
            <input id="lsd-date" type="date" value={sourceDate} onChange={(e) => setSourceDate(e.target.value)} />
          </label>
          <label htmlFor="lsd-ref" className="small">Reference or link (optional)
            <input id="lsd-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
        </div>
      )}

      {bulk && mode === 'PPL' && preview && !results && (
        <div className="lsd-preview" aria-label="Preview" style={{ marginTop: 10 }}>
          <p className="small"><strong>Preview:</strong>{' '}
            {preview.filter((p) => p.action === 'add').length} will be marked ·{' '}
            {preview.filter((p) => p.action === 'identify-provider').length} get their unknown provider named ·{' '}
            {preview.filter((p) => p.action === 'already').length} already PPL (unchanged)
          </p>
          <ul className="small lsd-list">
            {preview.map((p) => (
              <li key={p.propertyId}>{p.address || 'Property'} — {
                p.action === 'add' ? 'mark PPL' : p.action === 'identify-provider' ? 'name the provider'
                  : p.action === 'already' ? 'already PPL' : 'not found'}</li>
            ))}
          </ul>
        </div>
      )}

      {results && (bulk || failedIds.length > 0) && (
        <div className="lsd-results" role="status" style={{ marginTop: 10 }}>
          <p className="small"><strong>{results.filter((r) => r.status === 'added').length} saved</strong> ·{' '}
            {results.filter((r) => r.status === 'already').length} already recorded ·{' '}
            <span className={failedIds.length ? 'calls-save-error' : ''}>{failedIds.length} failed</span></p>
          {failedIds.length > 0 && (
            <ul className="small lsd-list">
              {results.filter((r) => r.status === 'failed').map((r) => <li key={r.propertyId}>{r.propertyId.slice(0, 8)}… — {r.message}</li>)}
            </ul>
          )}
        </div>
      )}
      {error && <p className="notice error small" role="alert">{error}</p>}
      <div className="row" style={{ marginTop: 12, gap: 8 }}>
        {failedIds.length > 0 ? (
          <button type="button" className="btn primary" disabled={busy} onClick={() => void run(failedIds)}>
            {busy ? 'Retrying…' : `Retry ${failedIds.length} failed`}
          </button>
        ) : results && bulk ? null : (
          <button type="button" className="btn primary" disabled={busy || !canSubmit} onClick={() => void run(propertyIds)}>
            {busy ? 'Saving…' : mode === 'PPL' ? (bulk ? `Mark ${propertyIds.length} as PPL` : 'Mark as PPL') : (bulk ? `Add to ${propertyIds.length} leads` : 'Add source')}
          </button>
        )}
        <button type="button" className="btn" onClick={onClose}>{results ? 'Close' : 'Cancel'}</button>
      </div>
    </Modal>
  );
}
