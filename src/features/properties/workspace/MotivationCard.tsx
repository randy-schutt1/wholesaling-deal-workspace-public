/**
 * Why you are calling this house (D-102).
 *
 * The first question on a call is not what the property is worth — it is why this owner might
 * sell at all. That answer used to be spread across the lead-source string, the tags, the
 * occupancy field, a days-on-market filter and free-text call notes, and a property could
 * carry only one of them properly.
 *
 * Every signal shows its evidence status and what the source actually said, because the
 * difference between "the county lists an active violation" and "the list guessed vacant from
 * overgrowth" is the difference between an opening line and an embarrassment.
 */

import { useState } from 'react';
import type { DistressSignalKind, Property } from '../../../domain/types';
import { useQuery } from '../../../app/hooks';
import { DISTRESS_KINDS, DISTRESS_LABELS, readMotivation } from '../../../domain/distress';
import {
  recordSignal, reactivateSignal, resolveSignal, signalsForProperty,
} from '../../../services/distressService';
import { EvidenceBadge, Field } from '../../../components/ui';
import { formatDate } from '../../../utils/util';
import { ForeclosureClockLine } from './ForeclosureClock';

const BAND_TONE: Record<string, string> = {
  HIGH: 'dead', MEDIUM: 'estimated', LOW: 'neutral', UNKNOWN: 'unknown',
};

export default function MotivationCard({ property, operatorId }: {
  property: Property; operatorId: string;
}) {
  const { data: signals, refresh } = useQuery(
    () => signalsForProperty(property.id), [property.id], ['distressSignals'],
  );
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<DistressSignalKind>('TIRED_LANDLORD');
  const [detail, setDetail] = useState('');
  const [error, setError] = useState('');

  const list = signals ?? [];
  const read = readMotivation(list);
  const active = list.filter((s) => s.status === 'ACTIVE');
  const resolved = list.filter((s) => s.status === 'RESOLVED');

  const add = async () => {
    setError('');
    try {
      await recordSignal({ propertyId: property.id, kind, detail, operatorId });
      setDetail(''); setAdding(false); refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="card motivation-card">
      <div className="row between card-head">
        <h2>Why they might sell</h2>
        <span className={`badge ${BAND_TONE[read.band]}`}>{read.band}</span>
      </div>
      <ForeclosureClockLine propertyId={property.id} />

      {/* The band is derived and says so, with what it is based on. A number presented without
          its basis invites more confidence than a weighted count of list columns deserves. */}
      <p className="small muted">
        {read.signalCount === 0
          ? 'No motivation signal recorded yet — which is not the same as none. Nothing here has been researched or asked.'
          : `Derived from ${read.signalCount} signal${read.signalCount === 1 ? '' : 's'}, weighted by how well each is evidenced. A triage aid, not a score.`}
      </p>

      {error && <div className="notice error" role="alert">{error}</div>}

      {active.length > 0 && (
        <ul className="signal-list">
          {active.map((s) => (
            <li key={s.id} className="signal-row">
              <div className="signal-main">
                <strong>{DISTRESS_LABELS[s.kind]}</strong>
                <EvidenceBadge status={s.evidenceStatus} />
                <span className="signal-detail small">{s.detail}</span>
                <span className="small muted">
                  {s.sourceName}{s.observedAt ? ` · ${formatDate(s.observedAt)}` : ''}
                  {s.derivedFrom ? ' · derived' : ''}
                </span>
              </div>
              <button type="button" className="btn small"
                title="No longer true — kept as history"
                onClick={() => void resolveSignal(s.id, 'No longer true', operatorId).then(refresh)}>
                Resolve
              </button>
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <div className="signal-add grid3">
          <Field label="Signal">
            <select value={kind} onChange={(e) => setKind(e.target.value as DistressSignalKind)}>
              {DISTRESS_KINDS.map((k) => (
                <option key={k} value={k}>{DISTRESS_LABELS[k]}</option>
              ))}
            </select>
          </Field>
          <Field label="What was said or seen">
            <input value={detail} onChange={(e) => setDetail(e.target.value)}
              placeholder="Landlord is tired of the tenant turnover" />
          </Field>
          <div className="row" style={{ gap: 6, alignItems: 'end' }}>
            <button className="btn small primary" onClick={() => void add()}>Record</button>
            <button className="btn small" onClick={() => { setAdding(false); setError(''); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <button className="btn small" onClick={() => setAdding(true)}>+ Record a signal</button>
      )}

      {resolved.length > 0 && (
        <details className="signal-resolved">
          <summary className="small muted">
            {resolved.length} resolved — kept, because it was true once
          </summary>
          <ul className="signal-list">
            {resolved.map((s) => (
              <li key={s.id} className="signal-row is-resolved">
                <div className="signal-main">
                  <strong>{DISTRESS_LABELS[s.kind]}</strong>
                  <span className="signal-detail small">{s.detail}</span>
                  {s.resolvedNote && <span className="small muted">{s.resolvedNote}</span>}
                </div>
                <button type="button" className="btn small"
                  onClick={() => void reactivateSignal(s.id, operatorId).then(refresh)}>
                  Reactivate
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
