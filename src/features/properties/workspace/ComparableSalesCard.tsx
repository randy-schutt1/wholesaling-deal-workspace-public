// Comparable Sales — where the ARV came from, in a form the operator can defend on the call.
//
// Every comp address is a link when a URL was recorded, so "which comps?" is answerable in
// one click rather than a tab hunt. A comp with no recorded URL renders as plain text: the
// workspace shows exactly what was stored and never manufactures a source.

import { useState } from 'react';
import type { Comp, CompBasis, Property } from '../../../domain/types';
import { PORTALS, addressQuery, preferredPortal, setPreferredPortal, type PortalId } from '../../../domain/portals';
import {
  BASIS_CLASS, BASIS_LABELS, compQualityFlags, valueFromComps,
} from '../../../domain/compValuation';
import { formatCents } from '../../../domain/money';
import { formatDate } from '../../../utils/util';
import { toSafeExternalUrl } from '../../../utils/url';

/** A comp's clickable page: its own listing URL, else its evidence source when that is a URL. */
function compLink(c: Comp): string | null {
  return toSafeExternalUrl(c.listingUrl) ?? toSafeExternalUrl(c.sourceUrlOrReference);
}

function mapsUrl(address: string, property: Property): string {
  const query = [address, property.city, property.state].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export default function ComparableSalesCard({
  comps, property, onViewAll, onAdd, onSetBasis, limit = 3,
}: {
  comps: Comp[];
  property: Property;
  onViewAll: () => void;
  /** Opens the comp form right here, so a comp found mid-call is recorded with its link. */
  onAdd: () => void;
  /**
   * Classify a comp in place. Captured comps arrive UNKNOWN by design, and until somebody
   * says which sales were renovated there is no ARV — so the control has to be where the
   * comps are, not three clicks away in a form.
   */
  onSetBasis?: (comp: Comp, basis: CompBasis) => void;
  limit?: number;
}) {
  // Every comp recorded against this property, not just the ones flagged `included`.
  // The Comps & ARV tab is where inclusion is decided; this card previously showed only the
  // survivors, so a property with comps still read "(0)" here and looked like no work had
  // been done. Included comps sort first — they are the ones driving the ARV — and excluded
  // ones are marked rather than hidden.
  const ordered = [...comps].sort((a, b) => Number(b.included) - Number(a.included));
  const includedCount = comps.filter((c) => c.included).length;
  const shown = ordered.slice(0, limit);
  const subjectSqft = property.sqft.value;
  const renovated = valueFromComps(comps, 'RENOVATED', subjectSqft);
  const unclassified = comps.filter((c) => c.included && (c.compBasis ?? 'UNKNOWN') === 'UNKNOWN').length;

  return (
    <section className="card comps-card">
      <div className="row between card-head">
        <h2>Comparable Sales ({comps.length})</h2>
        <span className="row" style={{ gap: 8 }}>
          <button className="btn small" onClick={onAdd}>+ Add comp</button>
          <button className="link-btn" onClick={onViewAll}>View All Comps</button>
        </span>
      </div>

      {comps.length > 0 && (
        <CompSummary
          renovated={renovated}
          unclassified={unclassified}
          subjectSqft={subjectSqft}
        />
      )}

      {shown.length === 0 ? (
        <p className="muted small">No comps recorded yet. Add one with its listing link so the ARV can be defended later.</p>
      ) : (
        <div className="table-wrap">
          <table className="data comps-table">
            <thead>
              <tr>
                <th>Address</th><th className="num">Sold Price</th><th>Sold Date</th>
                <th className="num">Sqft</th><th className="num">$/sqft</th>
                <th className="num">Dist</th><th>Basis</th><th aria-label="Open source" />
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const link = compLink(c);
                const ppsf = c.salePriceCents !== null && c.sqft
                  ? Math.round(c.salePriceCents / c.sqft) : null;
                const flags = compQualityFlags(c, subjectSqft);
                return (
                  <tr key={c.id}>
                    <td>
                      {link
                        ? <a href={link} target="_blank" rel="noreferrer" className="source-link">{c.address || '(no address)'}</a>
                        : <span>{c.address || '(no address)'}</span>}
                      {flags.length > 0 && (
                        <div className="comp-warnings small">⚠ {flags.join(' · ')}</div>
                      )}
                    </td>
                    <td className="num">{c.salePriceCents !== null ? formatCents(c.salePriceCents) : '—'}</td>
                    <td>{c.saleDate ? formatDate(c.saleDate) : '—'}</td>
                    <td className="num">{c.sqft?.toLocaleString() ?? '—'}</td>
                    <td className="num">{ppsf !== null ? `${formatCents(ppsf)}` : '—'}</td>
                    <td className="num">{c.distanceMiles !== null ? `${c.distanceMiles} mi` : '—'}</td>
                    <td>
                      {onSetBasis ? (
                        <span className="basis-pick">
                          {(['RENOVATED', 'AS_IS', 'UNKNOWN'] as CompBasis[]).map((b) => (
                            <button
                              key={b}
                              type="button"
                              className={`basis-pick-btn ${BASIS_CLASS[b]}${(c.compBasis ?? 'UNKNOWN') === b ? ' active' : ''}`}
                              title={BASIS_LABELS[b]}
                              aria-pressed={(c.compBasis ?? 'UNKNOWN') === b}
                              aria-label={`Mark ${c.address || 'this comp'} as ${BASIS_LABELS[b]}`}
                              onClick={() => onSetBasis(c, b)}
                            >
                              {b === 'RENOVATED' ? 'Reno' : b === 'AS_IS' ? 'As-is' : '?'}
                            </button>
                          ))}
                        </span>
                      ) : (
                        <span className={`basis-tag ${BASIS_CLASS[c.compBasis ?? 'UNKNOWN']}`}>
                          {BASIS_LABELS[c.compBasis ?? 'UNKNOWN']}
                        </span>
                      )}
                    </td>
                    <td className="comp-links">
                      {link && (
                        <a href={link} target="_blank" rel="noreferrer"
                          aria-label={`Open the listing for ${c.address}`} title={link}>↗</a>
                      )}
                      {c.address && (
                        <a href={mapsUrl(c.address, property)} target="_blank" rel="noreferrer"
                          aria-label={`Open ${c.address} on a map`} title="Open on a map">⌖</a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="row comps-actions">
        <PortalLookup property={property} />
        {ordered.length > shown.length && (
          <span className="small muted">
            {ordered.length - shown.length} more comp{ordered.length - shown.length === 1 ? '' : 's'} not shown here
            {includedCount !== comps.length && ` · ${includedCount} of ${comps.length} included in the ARV`}.
          </span>
        )}
      </div>
    </section>
  );
}

/**
 * What the comps add up to, and how much to trust it.
 *
 * Median, mean and range together, because the median is the number driving the ARV and the
 * other two are how you tell whether it deserves to. A tight range means a set that agrees; a
 * mean far from the median means one sale is pulling.
 */
function CompSummary({ renovated, unclassified, subjectSqft }: {
  renovated: ReturnType<typeof valueFromComps>;
  unclassified: number;
  subjectSqft: number | null;
}) {
  if (subjectSqft === null) {
    return (
      <p className="small notice warn">
        This property has no square footage recorded, so comps cannot produce an ARV — the
        whole calculation is price per square foot times the subject's own footage. Add it in
        the property record and the number appears.
      </p>
    );
  }
  const count = renovated.usableComps.length;
  if (count === 0) {
    return (
      <p className="small notice">
        {unclassified > 0
          ? `${unclassified} comp${unclassified === 1 ? '' : 's'} recorded, none marked renovated yet — so they are not producing an ARV. `
            + 'Open each one, look at the photographs, and mark the ones that sold renovated.'
          : 'No renovated comps yet. Only renovated sales evidence the after-repair value.'}
      </p>
    );
  }
  const spread = renovated.lowPpsfCents !== null && renovated.highPpsfCents !== null
    && renovated.lowPpsfCents !== renovated.highPpsfCents
    ? `${formatCents(renovated.lowPpsfCents)}–${formatCents(renovated.highPpsfCents)}`
    : null;
  return (
    <div className="comp-summary">
      <span className="comp-summary-value">
        <strong>{renovated.valueCents !== null ? formatCents(renovated.valueCents) : '—'}</strong>
        <span className="small muted"> ARV from {count} renovated comp{count === 1 ? '' : 's'}</span>
      </span>
      <span className="small muted">
        median <strong>{renovated.medianPpsfCents !== null ? formatCents(renovated.medianPpsfCents) : '—'}</strong>/sqft
        {renovated.meanPpsfCents !== null && <> · mean {formatCents(renovated.meanPpsfCents)}</>}
        {spread && <> · range {spread}</>}
        {' '}× {subjectSqft.toLocaleString()} sqft
      </span>
      {unclassified > 0 && (
        <span className="small muted">
          {unclassified} more comp{unclassified === 1 ? '' : 's'} still unclassified.
        </span>
      )}
    </div>
  );
}

/**
 * Open this address on a public portal.
 *
 * Three portals rather than one because they disagree, and the disagreement is the useful
 * part: Zillow and Redfin carry different comp sets and different price histories, and
 * Propwire surfaces off-market and ownership data neither of them shows. The last choice is
 * remembered, so the common case stays a single click.
 */
function PortalLookup({ property }: { property: Property }) {
  const [portal, setPortal] = useState<PortalId>(() => preferredPortal());
  const query = addressQuery(property);
  const active = PORTALS.find((p) => p.id === portal) ?? PORTALS[0];

  return (
    <span className="portal-lookup">
      <a className="btn small" href={active.search(query)} target="_blank" rel="noreferrer"
        title={`Search ${active.label} for ${query}`}>
        ⌖ Look up on {active.label}
      </a>
      <label className="sr-only" htmlFor={`portal-${property.id}`}>Property portal</label>
      <select
        id={`portal-${property.id}`}
        className="portal-select"
        value={portal}
        onChange={(e) => {
          const next = e.target.value as PortalId;
          setPortal(next);
          setPreferredPortal(next);
        }}
      >
        {PORTALS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </span>
  );
}
