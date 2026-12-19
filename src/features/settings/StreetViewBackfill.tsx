/**
 * Bulk Street View backfill.
 *
 * D-044 originally allowed exactly one Street View fetch at a time, on the property the
 * operator had opened. D-053 (owner, 2026-09-05) lifted that: a workspace fed by bulk imports
 * holds hundreds of leads that will not be opened for months, and a photo is most useful while
 * triaging the list, not after picking one.
 *
 * What did not change is what leaves the machine: an address, and nothing else. The free
 * metadata endpoint still gates every billed image, and a property that already has a photo is
 * never re-fetched — which is also what makes a cancelled run resumable.
 */
import { useRef, useState } from 'react';
import { useConfig, useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import {
  backfillStreetViewPhotos, streetViewConfigured,
  type BackfillProgress, type BackfillResult, type BackfillSignal,
} from '../../services/streetViewService';

/** Properties holding no photo of any kind — exactly what a run would fetch. */
async function countMissing(): Promise<{ missing: number; total: number }> {
  const [properties, photos] = await Promise.all([
    repos.properties.getAll(),
    repos.propertyPhotos.getAll(),
  ]);
  const has = new Set(photos.map((p) => p.propertyId));
  return { missing: properties.filter((p) => !has.has(p.id)).length, total: properties.length };
}

export default function StreetViewBackfill() {
  const cfg = useConfig();
  const configured = streetViewConfigured();
  const { data: counts } = useQuery(countMissing, [], ['properties', 'propertyPhotos']);
  const [progress, setProgress] = useState<BackfillProgress | null>(null);
  const [result, setResult] = useState<BackfillResult | null>(null);
  const [err, setErr] = useState('');
  const signal = useRef<BackfillSignal>({ cancelled: false });
  const operatorId = cfg?.currentOperatorId || 'op-owner';

  const running = progress !== null && result === null;

  async function run() {
    setErr(''); setResult(null);
    signal.current = { cancelled: false };
    setProgress({
      examined: 0, total: counts?.missing ?? 0, added: 0, skipped: 0,
      noImagery: 0, noAddress: 0, failed: 0, current: '',
    });
    try {
      const r = await backfillStreetViewPhotos(operatorId, {
        onProgress: (p) => setProgress(p),
        signal: signal.current,
      });
      setResult(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setProgress(null);
    }
  }

  return (
    <div className="card">
      <h2>Property photos — Street View backfill</h2>
      <p className="small muted">
        Fetches one Google Street View image for every property that has no photo yet. The
        property's address is the only thing sent; no deal figures, contacts or operator
        details leave the machine. A property that already has a photo — including one you took
        yourself — is left alone, so this is safe to run again and a cancelled run resumes where
        it stopped rather than re-fetching what it already has.
      </p>
      <p className="small muted">
        Each image is saved as it arrives, so stopping the run never loses what it already
        fetched. Google's free metadata check gates every billed image, so an address with no
        panorama costs nothing. A Street View photo is a street photograph, not an inspection,
        and its caption carries the month the panorama was captured — not today's date.
      </p>

      {!configured && (
        <p className="small">
          <strong>No Google Maps API key is configured.</strong> Add
          {' '}<code>VITE_GOOGLE_MAPS_API_KEY</code> to <code>.env</code> and rebuild. Until then
          the workspace makes no outbound request at all.
        </p>
      )}

      {counts && (
        <p className="small">
          <strong>{counts.missing}</strong> of {counts.total} propert
          {counts.total === 1 ? 'y' : 'ies'} currently have no photo.
        </p>
      )}

      <div className="row">
        <button className="btn small" disabled={!configured || running || (counts?.missing ?? 0) === 0}
          onClick={() => void run()}>
          {running ? 'Fetching…' : 'Backfill Street View photos'}
        </button>
        {running && (
          <button className="btn small" onClick={() => { signal.current.cancelled = true; }}>
            Stop
          </button>
        )}
      </div>

      {progress && !result && (
        <div className="small" style={{ marginTop: '0.5rem' }}>
          <progress value={progress.examined} max={Math.max(1, progress.total)} style={{ width: '100%' }} />
          <div>
            {progress.examined} of {progress.total} · {progress.added} added
            {progress.noImagery > 0 && ` · ${progress.noImagery} no imagery`}
            {progress.failed > 0 && ` · ${progress.failed} failed`}
          </div>
          {progress.current && <div className="muted">Fetching {progress.current}</div>}
        </div>
      )}

      {result && (
        <div className="small" style={{ marginTop: '0.5rem' }}>
          <p>
            <strong>{result.added}</strong> photo{result.added === 1 ? '' : 's'} added
            {result.skipped > 0 && `, ${result.skipped} already had one`}
            {result.noImagery > 0 && `, ${result.noImagery} had no Street View imagery`}
            {result.noAddress > 0 && `, ${result.noAddress} had no address to send`}
            {result.failed > 0 && `, ${result.failed} failed`}
            {` (${result.examined} examined).`}
          </p>
          {result.stoppedReason && <p><strong>Stopped:</strong> {result.stoppedReason}</p>}
          {result.failures.length > 0 && (
            <ul>
              {result.failures.map((f) => <li key={f.address}>{f.address} — {f.reason}</li>)}
            </ul>
          )}
        </div>
      )}

      {err && <p className="small error">{err}</p>}
    </div>
  );
}
