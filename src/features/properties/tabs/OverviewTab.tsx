import { useState } from 'react';
import type { Property, Strategy, StrategyClassification } from '../../../domain/types';
import { useQuery, useConfig } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { classifyStrategy } from '../../../services/propertyService';
import { formatCents } from '../../../domain/money';
import { EvidenceBadge, Field, Modal, SourceLink } from '../../../components/ui';
import { toSafeExternalUrl } from '../../../utils/url';
import { formatDateTime } from '../../../utils/util';
import { STAGE_LABELS } from '../../../domain/stages';

const STRATEGIES: { v: Strategy; label: string; hint: string }[] = [
  { v: 'WHOLESALE_ASSIGNMENT', label: 'Wholesale Assignment', hint: 'Potential assignment of permitted contract rights — subject to legal, contract, title, seller and buyer validation' },
  { v: 'FIX_AND_FLIP', label: 'Fix & Flip', hint: 'Acquire, renovate, resell' },
  { v: 'TURNKEY', label: 'Turnkey', hint: 'Acquire/prepare and sell rental-ready' },
  { v: 'CREATIVE_FINANCING', label: 'Creative Financing', hint: 'Alternative structure requiring professional/legal review' },
  { v: 'RETAIL_BUYER', label: 'Retail Buyer', hint: 'Better suited to retail/end-user path' },
  { v: 'PASS_DEAD', label: 'Pass / Dead', hint: 'No supported path now — requires a reason' },
  { v: 'UNCLASSIFIED', label: 'Unclassified', hint: 'Insufficient evidence to choose' },
];

export default function OverviewTab({ property, operatorId }: { property: Property; operatorId: string }) {
  const cfg = useConfig();
  const [showClassify, setShowClassify] = useState(false);
  const { data: classifications } = useQuery(async () => {
    const all = await repos.strategyClassifications.getAll();
    return all.filter((s) => s.propertyId === property.id).sort((a, b) => b.classifiedAt.localeCompare(a.classifiedAt));
  }, [property.id], ['strategyClassifications']);
  const { data: rec } = useQuery(async () => property.currentRecommendedOfferId
    ? repos.recommendedOffers.get(property.currentRecommendedOfferId) : undefined,
    [property.currentRecommendedOfferId], ['recommendedOffers']);
  const current = classifications?.[0];

  return (
    <div className="grid2">
      <div className="card">
        <h2>Key facts</h2>
        <dl className="kv">
          <dt>Stage</dt><dd>{STAGE_LABELS[property.stage]}</dd>
          <dt>Type</dt><dd>{property.propertyType}</dd>
          <dt>Asking</dt><dd>{property.askingPriceCents.value !== null ? formatCents(property.askingPriceCents.value) : '—'} <EvidenceBadge status={property.askingPriceCents.evidenceStatus} /></dd>
          <dt>Sqft</dt><dd>{property.sqft.value ?? '—'} <EvidenceBadge status={property.sqft.evidenceStatus} />{property.sqft.sourceName ? <span className="small muted"> · {property.sqft.sourceName}</span> : ''}</dd>
          <dt>Beds / Baths</dt><dd>{property.beds.value ?? '—'} / {property.baths.value ?? '—'}</dd>
          <dt>Year built</dt><dd>{property.yearBuilt.value ?? '—'}</dd>
          <dt>Occupancy</dt><dd>{property.occupancyStatus.value ?? 'UNKNOWN'} <EvidenceBadge status={property.occupancyStatus.evidenceStatus} /></dd>
          <dt>APN</dt><dd className="mono">{property.apn || '—'}</dd>
          <dt>Market</dt><dd>{property.market || '—'}</dd>
          <dt>Campaign</dt><dd>{property.campaign || '—'}</dd>
          <dt>Source</dt><dd>{property.source || '—'}</dd>
          <dt>Listing</dt>
          <dd>{toSafeExternalUrl(property.listingUrl)
            ? <SourceLink url={property.listingUrl} />
            : <span className="muted">No listing URL recorded — add one on the Property &amp; Listing tab</span>}</dd>
          <dt>Tags</dt><dd>{property.tags.length ? property.tags.join(', ') : '—'}</dd>
        </dl>
        {property.notes && <><h3 style={{ marginTop: 10 }}>Notes</h3><p style={{ whiteSpace: 'pre-wrap' }}>{property.notes}</p></>}
      </div>
      <div>
        <div className="card">
          <h2>Current recommendation</h2>
          {rec ? (
            <>
              <p><strong>{formatCents(rec.recommendedAmountCents)}</strong> ({rec.reviewStatus})</p>
              {rec.overrideReason && <p className="small">Override of {formatCents(rec.selectedFormulaOfferCents)}: {rec.overrideReason}</p>}
              <p className="small muted">Rationale: {rec.rationale}</p>
              {rec.risks && <p className="small muted">Risks: {rec.risks}</p>}
            </>
          ) : <p className="muted">No recommendation selected yet. Use Offer Analysis.</p>}
        </div>
        <div className="card">
          <div className="row between">
            <h2>Deal strategy</h2>
            <button className="btn small primary" onClick={() => setShowClassify(true)}>Classify…</button>
          </div>
          <p className="small muted">Strategy is separate from pipeline stage and offer status. Every change creates a new historical record.</p>
          {current ? (
            <div>
              <p><span className="badge neutral">{current.strategy}</span> <span className="badge stage">{current.status}</span></p>
              <p className="small">{current.rationale}</p>
              {current.risksOpenQuestions && <p className="small muted">Risks/open: {current.risksOpenQuestions}</p>}
              {current.deadReasons.length > 0 && <p className="small">Reasons: {current.deadReasons.join('; ')}</p>}
              <p className="small muted">{formatDateTime(current.classifiedAt)} · {cfg?.operators.find((o) => o.id === current.classifiedBy)?.name ?? current.classifiedBy}</p>
            </div>
          ) : <p className="muted">Unclassified.</p>}
          {(classifications?.length ?? 0) > 1 && (
            <details>
              <summary className="small">History ({classifications!.length - 1} previous)</summary>
              {classifications!.slice(1).map((c) => (
                <div key={c.id} style={{ borderTop: '1px solid var(--border)', paddingTop: 6, marginTop: 6 }}>
                  <span className="badge neutral">{c.strategy}</span> <span className="small muted">{formatDateTime(c.classifiedAt)}</span>
                  <p className="small">{c.rationale}</p>
                </div>
              ))}
            </details>
          )}
        </div>
      </div>
      {showClassify && (
        <ClassifyModal property={property} operatorId={operatorId} onClose={() => setShowClassify(false)} />
      )}
    </div>
  );
}

function ClassifyModal({ property, operatorId, onClose }: { property: Property; operatorId: string; onClose: () => void }) {
  const cfg = useConfig();
  const [strategy, setStrategy] = useState<Strategy>('UNCLASSIFIED');
  const [status, setStatus] = useState<StrategyClassification['status']>('PRELIMINARY');
  const [rationale, setRationale] = useState('');
  const [evidence, setEvidence] = useState('');
  const [risks, setRisks] = useState('');
  const [deadReasons, setDeadReasons] = useState<string[]>([]);
  const [error, setError] = useState('');
  const meta = STRATEGIES.find((s) => s.v === strategy);

  return (
    <Modal title="Classify deal strategy" onClose={onClose}>
      {error && <div className="notice error" role="alert">{error}</div>}
      <Field label="Strategy">
        <select value={strategy} onChange={(e) => setStrategy(e.target.value as Strategy)}>
          {STRATEGIES.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
        </select>
      </Field>
      {meta && <p className="small muted">{meta.hint}</p>}
      <Field label="Review status">
        <select value={status} onChange={(e) => setStatus(e.target.value as StrategyClassification['status'])}>
          <option value="PRELIMINARY">PRELIMINARY</option>
          <option value="REVIEWED">REVIEWED</option>
          <option value="REJECTED">REJECTED</option>
        </select>
      </Field>
      {strategy === 'PASS_DEAD' && (
        <Field label="Reasons (at least one required)">
          <div className="stack">
            {(cfg?.deadReasons ?? []).map((r) => (
              <label key={r} style={{ fontWeight: 400 }}>
                <input type="checkbox" style={{ width: 'auto', marginRight: 6 }}
                  checked={deadReasons.includes(r)}
                  onChange={(e) => setDeadReasons((prev) => e.target.checked ? [...prev, r] : prev.filter((x) => x !== r))} />
                {r}
              </label>
            ))}
          </div>
        </Field>
      )}
      <Field label="Rationale (required)"><textarea value={rationale} onChange={(e) => setRationale(e.target.value)} /></Field>
      <Field label="Evidence / analysis references"><input value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="e.g. Analysis run #2, county record, agent call 9/1" /></Field>
      <Field label="Risks / open questions"><textarea value={risks} onChange={(e) => setRisks(e.target.value)} /></Field>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={async () => {
          try {
            await classifyStrategy({
              propertyId: property.id, strategy, status, rationale,
              evidenceReferences: evidence, risksOpenQuestions: risks, deadReasons, operatorId,
            });
            onClose();
          } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        }}>Save classification</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
