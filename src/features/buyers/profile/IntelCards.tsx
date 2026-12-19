/**
 * What the research pipeline knows about this buyer, and the deeds it rests on.
 *
 * Two cards, both progressive: the header line (tier · status · score) is what an operator
 * needs to decide whether to pick up the phone; everything below it is the evidence, shown
 * so an inferred buy box can never be mistaken for one the buyer stated. Nothing here is
 * editable — a correction goes through re-enrichment, not a text box, so the provenance
 * stays true.
 */

import type { BuyerIntel, BuyerTransaction, InferredValue, PropertyType } from '../../../domain/types';
import { CONFIDENCE_LABELS, propertyTypeShortLabel } from '../../../domain/buyer';
import { formatCents } from '../../../domain/money';
import { formatDate } from '../../../utils/util';
import { DefRow } from '../../realtors/components/realtorBits';
import { ActiveStatusBadge, BuyerTierBadge } from '../components/buyerBits';

const PROPERTY_TYPE_CODES = new Set(['SINGLE_FAMILY', 'MULTI_FAMILY', 'CONDO', 'TOWNHOUSE', 'MOBILE_HOME', 'LAND']);

const band = (v: [number, number] | null, money = true) =>
  v ? `${money ? formatCents(v[0]) : v[0].toLocaleString()}–${money ? formatCents(v[1]) : v[1].toLocaleString()}` : '';

function Inferred<T>({ label, item, render }: {
  label: string;
  item: InferredValue<T>;
  render: (v: T) => string;
}) {
  const text = render(item.value);
  if (!text) return null;
  return (
    <DefRow label={label}>
      {text}
      <small className="muted" title={item.basis}>
        {' '}· {CONFIDENCE_LABELS[item.confidence].toLowerCase()}
        {item.evidenceCount > 0 && ` (${item.evidenceCount})`}
      </small>
    </DefRow>
  );
}

export function VerifiedActivityCard({ intel }: { intel: BuyerIntel }) {
  const inf = intel.buyBoxInference;
  const list = (v: string[]) => v.join(', ');
  // Inference values are stored as the platform's PropertyType codes when the deed use code
  // mapped cleanly, else as the aggregator's free text — show whichever reads.
  const types = (v: string[]) => v.map((t) => (PROPERTY_TYPE_CODES.has(t) ? propertyTypeShortLabel(t as PropertyType) : t)).join(', ');
  return (
    <section className="rl-card" data-testid="verified-activity">
      <div className="rl-card-head">
        <h3>Verified Activity</h3>
        <span className="rl-card-note">
          enriched {formatDate(intel.enrichedAt)} · {intel.sources.length} sources
        </span>
      </div>

      <p style={{ margin: '0 0 10px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <BuyerTierBadge tier={intel.tier} />
        <ActiveStatusBadge status={intel.activeStatus} />
        <strong title="0–100 operational ranking: recency, volume, target-ZIP purchases, flips, cash, verified contact">
          Activity {intel.activityScore}/100
        </strong>
      </p>

      <div className="rl-grid-3">
        <div>
          <DefRow label="Purchases in your ZIPs">{intel.verifiedPurchases}</DefRow>
          <DefRow label="Known flips">{intel.flipsObserved}</DefRow>
          <DefRow label="Last 12 months">{intel.purchasesLast12Months}</DefRow>
          <DefRow label="Last verified purchase">
            {intel.latestVerifiedPurchaseAt ? formatDate(intel.latestVerifiedPurchaseAt) : '—'}
          </DefRow>
          {intel.aggregateAcquisitions !== null && (
            <DefRow label="Recorded acquisitions (all)">
              {intel.aggregateAcquisitions}
              {intel.aggregateVolumeCents !== null && ` · ${formatCents(intel.aggregateVolumeCents)}`}
              {intel.cashPurchasePct !== null && ` · ${intel.cashPurchasePct}% cash`}
            </DefRow>
          )}
        </div>
        <div>
          <Inferred label="Counties" item={inf.counties} render={list} />
          <Inferred label="Primary ZIPs" item={inf.zipsPrimary} render={list} />
          <Inferred label="Occasional ZIPs" item={inf.zipsSecondary} render={list} />
          <Inferred label="Property" item={inf.propertyTypes} render={types} />
          <Inferred label="Typical purchase" item={inf.purchaseBandCents} render={(v) => band(v)} />
          <Inferred label="Observed ARV" item={inf.arvBandCents} render={(v) => band(v)} />
          <Inferred label="Size" item={inf.sqftBand} render={(v) => (v ? `${band(v, false)} sqft` : '')} />
          <Inferred label="Strategy" item={inf.strategy} render={(v) => v} />
          <Inferred label="Funding" item={inf.funding} render={(v) => v} />
        </div>
        <div>
          {intel.sunbiz && (
            <DefRow label="Sunbiz">
              {intel.sunbiz.documentNumber} · {intel.sunbiz.status}
              {intel.sunbiz.filedAt && ` · filed ${intel.sunbiz.filedAt}`}
            </DefRow>
          )}
          {intel.principals.length > 0 && (
            <DefRow label="Principals">{intel.principals.join('; ')}</DefRow>
          )}
          {intel.relatedEntities.length > 0 && (
            <DefRow label="Related entities">{intel.relatedEntities.join(', ')}</DefRow>
          )}
          <DefRow label="Sources">
            {intel.sources.map((s, i) => (
              <span key={s.url + i}>
                {i > 0 && ' · '}
                <a href={s.url} target="_blank" rel="noreferrer">{s.label}</a>
              </span>
            ))}
          </DefRow>
        </div>
      </div>

      {intel.researchNotes && (
        <details style={{ marginTop: 8 }}>
          <summary className="small muted">Research notes (automated — separate from your notes)</summary>
          <p className="small" style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>{intel.researchNotes}</p>
        </details>
      )}
    </section>
  );
}

export function RecordedPurchasesCard({ items }: { items: BuyerTransaction[] }) {
  return (
    <section className="rl-card" data-testid="recorded-purchases">
      <div className="rl-card-head">
        <h3>Recorded Purchases</h3>
        <span className="rl-card-note">
          {items.length} from public records · not deals with us
        </span>
      </div>

      {items.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          No deed-backed purchases recorded for this buyer yet.
        </p>
      ) : (
        <div className="rl-related-scroll">
          <table className="rl-related">
            <thead>
              <tr>
                <th scope="col">Property</th>
                <th scope="col">Bought</th>
                <th scope="col">Price</th>
                <th scope="col">Resold</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => (
                <tr key={t.id}>
                  <td>
                    <strong>{t.address}</strong>
                    <br />
                    <small>
                      {[t.city, t.zip].filter(Boolean).join(' ')}
                      {' · '}
                      {t.propertyType === 'OTHER' ? 'Other' : propertyTypeShortLabel(t.propertyType)}
                      {t.granteeName && ` · as ${t.granteeName}`}
                    </small>
                  </td>
                  <td className="small">{t.purchaseDate ? formatDate(t.purchaseDate) : '—'}</td>
                  <td className="rl-related-fee">
                    {t.purchasePriceCents === null ? '—' : formatCents(t.purchasePriceCents)}
                  </td>
                  <td className="small">
                    {t.resaleDate
                      ? <>{formatDate(t.resaleDate)}{t.resalePriceCents !== null && <> · {formatCents(t.resalePriceCents)}</>}{t.holdDays !== null && <> · {t.holdDays}d</>}</>
                      : <span className="muted">—</span>}
                  </td>
                  <td className="small">
                    {[t.beds !== null && `${t.beds}bd`, t.baths !== null && `${t.baths}ba`,
                      t.sqft !== null && `${t.sqft.toLocaleString()} sqft`, t.yearBuilt !== null && `built ${t.yearBuilt}`,
                      t.deedType].filter(Boolean).join(' · ')}
                    {t.sourceUrls[0] && (
                      <> · <a href={t.sourceUrls[0]} target="_blank" rel="noreferrer" title={t.basis}>record</a></>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
