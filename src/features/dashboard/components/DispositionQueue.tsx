/**
 * Disposition Queue — the deals waiting on a buyer, on Today rather than in its own place.
 *
 * Disposition was a top-level destination for one day (D-084). It is a queue over signals,
 * which is exactly what the Follow-Up card is, and Follow-Up had already been folded into
 * Today the day before (D-079) for that reason. Two destinations both answering "what needs
 * doing" is the split D-079 set out to remove, so this card is the queue and the full page —
 * every signal, every buyer, the whole explanation — is one click from it.
 *
 * It loads its own rows rather than riding on `DashboardSnapshot`, the same way the day-tasks
 * in Today's Priorities do. The snapshot already subscribes to every store; this card names
 * the eight it actually reads.
 */

import { useNavigate } from 'react-router-dom';
import { useConfig, useQuery } from '../../../app/hooks';
import { loadDispositionQueue } from '../../../services/dispositionService';
import type { DispositionRow, DispositionUrgency } from '../../../domain/disposition';

/** Rows beyond this are reached through the full page — the card is a prompt, not a list. */
const SHOWN = 4;

const URGENCY_LABEL: Record<DispositionUrgency, string> = {
  URGENT: 'Urgent', DUE: 'Due', WATCH: 'Watch',
};

function QueueRow({ row, onOpen }: { row: DispositionRow; onOpen: () => void }) {
  // The most pressing signal is the one worth the row's single line; the rest are on the
  // property, which is where they would be acted on anyway.
  const lead = row.signals[0];
  const more = row.signals.length - 1;

  return (
    <li className={`dispq-row disp-${row.urgency.toLowerCase()}`}>
      <button type="button" className="disp-address" onClick={onOpen}>{row.address}</button>
      <span className={`disp-badge disp-badge-${row.urgency.toLowerCase()}`}>
        {URGENCY_LABEL[row.urgency]}
      </span>
      <span className="dispq-reason">
        {lead?.buyerName ? <strong>{lead.buyerName}</strong> : null}
        {lead?.buyerName ? ' — ' : ''}{lead?.reason}
        {more > 0 && <span className="dispq-more"> +{more} more</span>}
      </span>
    </li>
  );
}

export function DispositionQueue() {
  const cfg = useConfig();
  const navigate = useNavigate();
  const op = cfg?.currentOperatorId ?? 'op-owner';

  const { data: rows, loading, error } = useQuery(
    () => loadDispositionQueue(op),
    [op],
    ['properties', 'buyerPropertyRelationships', 'buyers', 'buyerActivities',
      'dealWorkspaceStates', 'comps', 'valuationInputs', 'analysisRuns'],
  );

  const queue = rows ?? [];
  const urgent = queue.filter((r) => r.urgency === 'URGENT').length;

  return (
    <section className="card dispq-card" aria-labelledby="dispq-heading">
      <div className="card-head">
        <h3 id="dispq-heading">Disposition</h3>
        <button type="button" className="link-btn" onClick={() => navigate('/disposition')}>
          View all
        </button>
      </div>

      {error ? (
        <p className="card-empty" role="alert">Could not build the queue: {error}</p>
      ) : loading && !rows ? (
        <p className="card-empty">Reading pairs, packages and funds…</p>
      ) : queue.length === 0 ? (
        <p className="card-empty">
          Nothing is waiting on a buyer. This card lists only work — never deals that are fine.
        </p>
      ) : (
        <>
          <p className="dispq-count small muted">
            {queue.length} deal{queue.length === 1 ? '' : 's'} waiting
            {urgent > 0 && <> · <strong>{urgent} urgent</strong></>}
          </p>
          <ul className="dispq-list">
            {queue.slice(0, SHOWN).map((row) => (
              <QueueRow
                key={row.propertyId} row={row}
                onOpen={() => navigate(`/properties/${row.propertyId}?tab=disposition`)}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
