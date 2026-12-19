import { useState } from 'react';
import type { ListingRecord, Property } from '../../../domain/types';
import { useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { blankProvenance, audit, touch } from '../../../domain/factories';
import { EvidenceBadge, Field, Modal, ProvenanceEditor, CurrencyInput, SourceLink, OpenListingButton, DraftRestoredNotice } from '../../../components/ui';
import { toSafeExternalUrl } from '../../../utils/url';
import { useFormDraft } from '../../../app/formDraft';
import PropertyForm from '../PropertyForm';
import LeadSourceHistoryCard from './LeadSourceHistoryCard';
import { formatCents } from '../../../domain/money';
import { formatDate, uuid } from '../../../utils/util';
import { appendTimelineEvent } from '../../../services/timelineService';

export default function PropertyListingTab({ property, operatorId }: { property: Property; operatorId: string }) {
  const [editOpen, setEditOpen] = useState(false);
  const [listingOpen, setListingOpen] = useState<ListingRecord | 'new' | null>(null);
  const { data: listings } = useQuery(async () => {
    const all = await repos.listingRecords.getAll();
    return all.filter((l) => l.propertyId === property.id);
  }, [property.id], ['listingRecords']);

  return (
    <div>
      <ListingLinksCard property={property} listings={listings ?? []}
        onEditProperty={() => setEditOpen(true)} onAddListing={() => setListingOpen('new')} />

      <div className="card">
        <div className="row between">
          <h2>Property record</h2>
          <button className="btn small primary" onClick={() => setEditOpen(true)}>Edit property…</button>
        </div>
        <p className="small muted">Every material value carries an evidence status and source. Blank means UNKNOWN — nothing is invented.</p>
        <dl className="kv">
          <dt>Address</dt><dd>{property.address1}{property.unit ? `, ${property.unit}` : ''}, {property.city} {property.state} {property.zip}</dd>
          <dt>County</dt><dd>{property.county || '—'}</dd>
          <dt>APN</dt><dd className="mono">{property.apn || '—'}</dd>
          <dt>Normalized key</dt><dd className="mono small">{property.normalizedAddressKey}</dd>
          <dt>Sqft</dt><dd>{property.sqft.value ?? '—'} <EvidenceBadge status={property.sqft.evidenceStatus} /> <span className="small muted">{property.sqft.sourceName}</span></dd>
          <dt>Lot size</dt><dd>{property.lotSize.value ?? '—'} <EvidenceBadge status={property.lotSize.evidenceStatus} /></dd>
          <dt>Beds/Baths</dt><dd>{property.beds.value ?? '—'} / {property.baths.value ?? '—'}</dd>
          <dt>Year built</dt><dd>{property.yearBuilt.value ?? '—'} <EvidenceBadge status={property.yearBuilt.evidenceStatus} /></dd>
          <dt>Asking</dt><dd>{property.askingPriceCents.value !== null ? formatCents(property.askingPriceCents.value) : '—'} <EvidenceBadge status={property.askingPriceCents.evidenceStatus} /> <span className="small muted">{property.askingPriceCents.sourceName}</span></dd>
        </dl>
        {property.rawSourceData && (
          <details style={{ marginTop: 8 }}>
            <summary className="small">Raw imported source data ({Object.keys(property.rawSourceData).length} columns preserved)</summary>
            <dl className="kv" style={{ marginTop: 6 }}>
              {Object.entries(property.rawSourceData).map(([k, v]) => <span key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></span>)}
            </dl>
          </details>
        )}
      </div>

      <LeadSourceHistoryCard property={property} />

      <div className="card">
        <div className="row between">
          <h2>Listing records</h2>
          <button className="btn small" onClick={() => setListingOpen('new')}>+ Add listing record</button>
        </div>
        {(listings ?? []).length === 0 ? <p className="muted">No listing records.</p> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Source</th><th>MLS/Ref</th><th>Status</th><th className="num">Original</th><th className="num">Current</th><th className="num">DOM</th><th>Evidence</th><th>Price history</th><th></th></tr></thead>
              <tbody>
                {(listings ?? []).map((l) => (
                  <tr key={l.id}>
                    <td>{l.listingSource || '—'}
                      {l.listingUrl && <div><SourceLink url={l.listingUrl} /></div>}</td>
                    <td className="mono">{l.mlsOrReferenceId || '—'}</td>
                    <td>{l.status || '—'}</td>
                    <td className="num">{l.originalPriceCents !== null ? formatCents(l.originalPriceCents) : '—'}</td>
                    <td className="num">{l.currentPriceCents !== null ? formatCents(l.currentPriceCents) : '—'}</td>
                    <td className="num">{l.daysOnMarket ?? '—'}</td>
                    <td><EvidenceBadge status={l.evidenceStatus} /></td>
                    <td className="small">
                      {l.priceHistory.length === 0 ? '—' : l.priceHistory.map((h, i) => (
                        <div key={i}>{formatCents(h.priceCents)} {h.date ? `(${formatDate(h.date)})` : ''} {h.note}</div>
                      ))}
                    </td>
                    <td><button className="btn small" onClick={() => setListingOpen(l)}>Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editOpen && <PropertyForm existing={property} onClose={() => setEditOpen(false)} />}
      {listingOpen && (
        <ListingModal
          existing={listingOpen === 'new' ? undefined : listingOpen}
          propertyId={property.id} operatorId={operatorId}
          onClose={() => setListingOpen(null)} />
      )}
    </div>
  );
}

/**
 * Every outbound link recorded for this property, in one place: the property's own listing
 * URL, each listing record's URL, and any other source URL already captured on an evidence
 * field or a raw import column. Nothing here is generated — a property with no recorded URL
 * shows how to add one instead of a guessed search link.
 */
function ListingLinksCard({ property, listings, onEditProperty, onAddListing }: {
  property: Property; listings: ListingRecord[];
  onEditProperty: () => void; onAddListing: () => void;
}) {
  const primary = toSafeExternalUrl(property.listingUrl);

  // Deduplicate by URL so the same Zillow page imported into several fields lists once.
  const seen = new Set<string>();
  if (primary) seen.add(primary);
  const others: { url: string; label: string; note: string }[] = [];
  const add = (raw: string | null | undefined, label: string, note: string) => {
    const url = toSafeExternalUrl(raw);
    if (!url || seen.has(url)) return;
    seen.add(url);
    others.push({ url, label, note });
  };
  for (const l of listings) add(l.listingUrl, l.listingSource || 'Listing record', `Listing record · ${l.status || 'no status'}`);
  const evidenceFields: [string, { sourceUrlOrReference: string; sourceName: string }][] = [
    ['Asking price', property.askingPriceCents], ['Square footage', property.sqft],
    ['Beds', property.beds], ['Baths', property.baths], ['Year built', property.yearBuilt],
    ['Lot size', property.lotSize], ['Occupancy', property.occupancyStatus],
  ];
  for (const [field, sv] of evidenceFields) add(sv.sourceUrlOrReference, sv.sourceName || field, `Evidence source for ${field.toLowerCase()}`);
  for (const [key, value] of Object.entries(property.rawSourceData ?? {})) add(value, key, 'Imported source column');

  return (
    <div className="card">
      <div className="row between">
        <h2>Listing links</h2>
        <div className="row">
          <button className="btn small" onClick={onEditProperty}>{primary ? 'Edit listing URL…' : '+ Add listing URL'}</button>
          <button className="btn small" onClick={onAddListing}>+ Add listing record</button>
        </div>
      </div>
      {primary ? (
        <div className="listing-primary">
          <OpenListingButton url={primary} />
          <div className="small muted mono listing-url">{primary}</div>
        </div>
      ) : (
        <p className="muted">
          No listing URL recorded for this property. Paste the Zillow, Redfin, Propwire, or MLS
          page into <strong>Edit property → Listing URL</strong> to open it in one click.
        </p>
      )}
      {others.length > 0 && (
        <>
          <h3 style={{ marginTop: 10 }}>Other recorded links</h3>
          <ul className="link-list">
            {others.map((o) => (
              <li key={o.url}>
                <SourceLink url={o.url} fallbackLabel={o.label} />
                <span className="small muted"> · {o.note}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="small muted" style={{ marginTop: 8 }}>
        Links open the external site in a new tab. What the portal shows today may differ from
        the values recorded here — re-verify before relying on them.
      </p>
    </div>
  );
}

function ListingModal({ existing, propertyId, operatorId, onClose }: {
  existing?: ListingRecord; propertyId: string; operatorId: string; onClose: () => void;
}) {
  const [l, setL] = useState<ListingRecord>(existing ?? {
    id: uuid(), propertyId, listingUrl: '', listingSource: '', mlsOrReferenceId: '',
    listingAgentContactId: '', originalPriceCents: null, currentPriceCents: null,
    status: '', daysOnMarket: null, priceHistory: [], remarks: '',
    ...blankProvenance(operatorId), ...audit(operatorId),
  });
  const set = (patch: Partial<ListingRecord>) => setL((prev) => ({ ...prev, ...patch }));
  const draft = useFormDraft(`listing:${propertyId}:${existing?.id ?? 'new'}`, l, setL);
  const [newPriceCents, setNewPriceCents] = useState<number | null>(null);
  const [newPriceNote, setNewPriceNote] = useState('');

  return (
    <Modal title={existing ? 'Edit listing record' : 'Add listing record'} onClose={onClose} wide>
      <DraftRestoredNotice state={draft} />
      <div className="grid3">
        <Field label="Listing source"><input value={l.listingSource} onChange={(e) => set({ listingSource: e.target.value })} placeholder="e.g. Zillow, MLS, sign" /></Field>
        <Field label="Listing URL"><input value={l.listingUrl} onChange={(e) => set({ listingUrl: e.target.value })} /></Field>
        <Field label="MLS / reference ID"><input value={l.mlsOrReferenceId} onChange={(e) => set({ mlsOrReferenceId: e.target.value })} /></Field>
        <Field label="Status"><input value={l.status} onChange={(e) => set({ status: e.target.value })} placeholder="ACTIVE / PENDING / …" /></Field>
        <Field label="Original price"><CurrencyInput valueCents={l.originalPriceCents} onChange={(v) => set({ originalPriceCents: v })} /></Field>
        <Field label="Current price"><CurrencyInput valueCents={l.currentPriceCents} onChange={(v) => set({ currentPriceCents: v })} /></Field>
        <Field label="Days on market"><input inputMode="numeric" value={l.daysOnMarket ?? ''} onChange={(e) => set({ daysOnMarket: e.target.value ? Number(e.target.value) : null })} /></Field>
      </div>
      <Field label="Remarks"><textarea value={l.remarks} onChange={(e) => set({ remarks: e.target.value })} /></Field>
      <ProvenanceEditor idPrefix="listing" prov={l} onChange={(p) => set(p)} />
      <h3 style={{ marginTop: 12 }}>Price history (append-only)</h3>
      {l.priceHistory.map((h, i) => (
        <p key={i} className="small">{formatCents(h.priceCents)} {h.date ? `(${formatDate(h.date)})` : ''} {h.note}</p>
      ))}
      <div className="row">
        <div style={{ width: 140 }}><CurrencyInput valueCents={newPriceCents} onChange={setNewPriceCents} placeholder="Price" /></div>
        <input style={{ width: 200 }} placeholder="Note (e.g. reduced 9/1)" value={newPriceNote} onChange={(e) => setNewPriceNote(e.target.value)} />
        <button className="btn small" disabled={newPriceCents === null} onClick={() => {
          set({ priceHistory: [...l.priceHistory, { priceCents: newPriceCents!, date: new Date().toISOString(), note: newPriceNote }] });
          setNewPriceCents(null); setNewPriceNote('');
        }}>Append entry</button>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" onClick={async () => {
          await repos.listingRecords.put(existing ? touch(l, operatorId) : l);
          draft.clear();
          await appendTimelineEvent({
            propertyId, operatorId, eventType: existing ? 'CORRECTION' : 'FIELD_VALUE_UPDATED',
            summary: `${existing ? 'Listing record edited' : 'Listing record added'}: ${l.listingSource || '(no source)'} (${l.evidenceStatus})`,
            linkedEntityType: 'listingRecord', linkedEntityId: l.id,
          });
          onClose();
        }}>Save listing record</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
