/**
 * Disposition — the deals waiting on you, and what each is waiting for (D-084).
 *
 * A queue, not a second deal database. Every row is a property that already exists with a
 * reason drawn from records that already exist; nothing is stored here and nothing is
 * dismissed. A row leaves this page because the underlying fact changed — a buyer replied,
 * funds were verified, a package was re-sent — never because it was ticked off.
 *
 * Each signal says what is true and suggests what the operator might do. It does not act:
 * "this buyer has not replied in nine days" is a fact the app can establish, and "so drop
 * them" is a judgement about a relationship it cannot see.
 */

import { useNavigate } from 'react-router-dom';
import { useConfig, useQuery } from '../../app/hooks';
import { PageHeader } from '../../components/PageHeader';
import { STAGE_LABELS } from '../../domain/stages';
import type { DispositionRow, DispositionUrgency } from '../../domain/disposition';
import { loadDispositionQueue } from '../../services/dispositionService';

const URGENCY_LABEL: Record<DispositionUrgency, string> = {
  URGENT: 'Urgent', DUE: 'Due', WATCH: 'Watch',
};

function SignalRow({ row, onOpen }: { row: DispositionRow; onOpen: () => void }) {
  return (
    <section className={`disp-row disp-${row.urgency.toLowerCase()}`}>
      <div className="disp-row-head">
        <div>
          <button type="button" className="disp-address" onClick={onOpen}>{row.address}</button>
          <span className="disp-stage">{STAGE_LABELS[row.stage] ?? row.stage}</span>
        </div>
        <span className={`disp-badge disp-badge-${row.urgency.toLowerCase()}`}>
          {URGENCY_LABEL[row.urgency]}
        </span>
      </div>
      <ul className="disp-signals">
        {row.signals.map((s, i) => (
          <li key={`${s.kind}:${s.buyerId ?? 'property'}:${i}`}>
            {s.buyerName && <strong>{s.buyerName}</strong>}
            {s.buyerName ? ' — ' : ''}{s.reason}
            <span className="disp-suggestion">{s.suggestion}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function DispositionPage() {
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
    <div className="content disposition-page">
      <PageHeader
        title="Disposition"
        subtitle="The deals waiting on you, and what each is waiting for."
      />

      {error && <div className="notice error" role="alert">Could not build the queue: {error}</div>}

      {loading && !rows ? (
        <p className="muted small">Reading pairs, packages and funds…</p>
      ) : queue.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0 }}>
            <strong>Nothing is waiting on you.</strong>
          </p>
          <p className="small muted" style={{ marginBottom: 0 }}>
            No buyer has gone quiet, no package has drifted from the deal behind it, every
            committed buyer’s funds are evidenced, and nothing is under contract without
            someone lined up. This page lists only work — it does not list deals that are fine.
          </p>
        </div>
      ) : (
        <>
          <p className="small muted">
            {queue.length} deal{queue.length === 1 ? ' needs' : 's need'} attention
            {urgent > 0 && <> · <strong>{urgent} urgent</strong></>}. Rows leave this list when
            the fact behind them changes — there is nothing to tick off.
          </p>
          <div className="disp-queue">
            {queue.map((row) => (
              <SignalRow
                key={row.propertyId} row={row}
                onOpen={() => navigate(`/properties/${row.propertyId}?tab=disposition`)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
