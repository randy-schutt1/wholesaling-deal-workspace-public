/**
 * Import the listing agents already recorded on your properties.
 *
 * A bulk write against real records, so it previews first. The dry run is the same code path
 * as the write — one function, one flag — which is what makes the preview trustworthy rather
 * than a second implementation that can drift from what actually happens.
 *
 * Properties that yield no agent are listed with the reason, not silently dropped. "3 skipped"
 * with no explanation is how an operator concludes the import is broken; "listed — owner
 * direct —, for sale by owner" is how they conclude it is right.
 */

import { useEffect, useState } from 'react';
import { Modal } from '../../../components/ui';
import {
  backfillRealtorsFromProperties, type RealtorBackfillReport,
} from '../../../services/realtorBackfillService';

export function ImportFromPropertiesModal({ operatorId, onClose, onDone }: {
  operatorId: string;
  onClose: () => void;
  onDone: (report: RealtorBackfillReport) => void;
}) {
  const [preview, setPreview] = useState<RealtorBackfillReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);

  useEffect(() => {
    let cancelled = false;
    backfillRealtorsFromProperties(operatorId, { dryRun: true })
      .then((r) => { if (!cancelled) setPreview(r); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, [operatorId]);

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      const report = await backfillRealtorsFromProperties(operatorId);
      onDone(report);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const nothingToDo = !!preview && preview.created === 0 && preview.linked === 0;

  return (
    <Modal title="Import realtors from your properties" onClose={onClose} wide>
      {error && <div className="notice error small" role="alert">{error}</div>}

      {!preview ? (
        <p className="muted">Reading your properties…</p>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>
            Every listing agent recorded on a property becomes a Realtor record, linked to the
            properties they are on. Contact details, working preferences and relationship
            history are <strong>not</strong> filled in — none of that is in the listing data,
            and guessing it would put unverified facts on an agent you have never spoken to.
          </p>

          <div className="rl-strip" style={{ gridTemplateColumns: 'repeat(4, minmax(0,1fr))', margin: '14px 0' }}>
            <div className="rl-tile">
              <span className="rl-tile-text">
                <span className="rl-tile-label">New realtors</span>
                <span className="rl-tile-value big">{preview.created}</span>
              </span>
            </div>
            <div className="rl-tile">
              <span className="rl-tile-text">
                <span className="rl-tile-label">Property links</span>
                <span className="rl-tile-value big">{preview.linked}</span>
              </span>
            </div>
            <div className="rl-tile">
              <span className="rl-tile-text">
                <span className="rl-tile-label">Brokerages</span>
                <span className="rl-tile-value big">{preview.brokeragesCreated}</span>
              </span>
            </div>
            {/* The contact on the property and the agent record derived from it are the same
                person. Saying how many of them will be joined up is the difference between a
                second copy of an agent and one agent seen from two places. */}
            <div className="rl-tile">
              <span className="rl-tile-text">
                <span className="rl-tile-label">Contacts joined</span>
                <span className="rl-tile-value big">{preview.contactsLinked}</span>
              </span>
            </div>
          </div>

          {preview.merged > 0 && (
            <p className="notice info small">
              {preview.merged} agent{preview.merged === 1 ? ' is' : 's are'} already on file and
              will be updated with any new markets, ZIPs and property types — not duplicated.
            </p>
          )}

          <div className="rl-related-scroll" style={{ maxHeight: 260, overflowY: 'auto' }}>
            <table className="rl-related">
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col">Brokerage</th>
                  <th scope="col">Properties</th>
                  <th scope="col">Markets / ZIPs</th>
                  <th scope="col">Contact</th>
                </tr>
              </thead>
              <tbody>
                {preview.plans.map((plan) => (
                  <tr key={plan.name}>
                    <td>
                      <strong>{plan.name}</strong>
                      {plan.existing && <span className="rl-badge tone-slate" style={{ marginLeft: 6 }}>on file</span>}
                    </td>
                    <td>{plan.brokerage || <span className="muted">—</span>}</td>
                    <td title={plan.addresses.join(', ')}>
                      {plan.addresses.length === 1
                        ? plan.addresses[0]
                        : `${plan.addresses.length} properties`}
                    </td>
                    <td className="muted">
                      {[plan.markets.join(', '), plan.zips.join(', ')].filter(Boolean).join(' · ') || '—'}
                    </td>
                    {/* Blank is a real answer: the agent came off a raw listing column with no
                        matching contact on the property, so there is nobody to join them to. */}
                    <td className="muted">
                      {plan.contactsLinked > 0 ? `${plan.contactsLinked} joined` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {preview.skipped.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <button type="button" className="pp-link" onClick={() => setShowSkipped((s) => !s)}>
                {showSkipped ? 'Hide' : 'Show'} {preview.skipped.length} propert
                {preview.skipped.length === 1 ? 'y' : 'ies'} with no agent
              </button>
              {showSkipped && (
                <ul className="small muted" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {preview.skipped.map((s) => (
                    <li key={s.address}><strong>{s.address}</strong> — {s.reason}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="row" style={{ marginTop: 16 }}>
            <button className="btn primary" disabled={busy || nothingToDo} onClick={() => void run()}>
              {busy ? 'Importing…' : `Import ${preview.created + preview.merged} realtor${preview.created + preview.merged === 1 ? '' : 's'}`}
            </button>
            <button className="btn" onClick={onClose}>Cancel</button>
            {nothingToDo && (
              <span className="small muted">
                Every agent on your properties is already imported and linked.
              </span>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
