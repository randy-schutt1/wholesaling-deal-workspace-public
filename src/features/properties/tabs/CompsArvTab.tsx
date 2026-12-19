import { useState } from 'react';
import type { Comp, CompBasis, Property, ValuationInput } from '../../../domain/types';
import {
  BASIS_CLASS, BASIS_LABELS, compEvidence, valueFromComps,
} from '../../../domain/compValuation';
import { useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { blankProvenance, audit, touch } from '../../../domain/factories';
import { CurrencyInput, EvidenceBadge, Field, Modal, ProvenanceEditor, SourceLink, DraftRestoredNotice } from '../../../components/ui';
import { toSafeExternalUrl } from '../../../utils/url';
import {
  autofillCompFromText, autofillCompFromUrl, parseListingText, parseListingUrl,
} from '../../../domain/listingAutofill';
import { useFormDraft } from '../../../app/formDraft';

/** A comp's clickable listing page: its own URL, else its evidence source when that is a URL. */
function compLink(c: Comp): string | null {
  return toSafeExternalUrl(c.listingUrl) ?? toSafeExternalUrl(c.sourceUrlOrReference);
}
import { formatCents } from '../../../domain/money';
import { appendTimelineEvent } from '../../../services/timelineService';
import { patchDealWorkspaceState } from '../../../services/dealWorkspaceService';
import { formatDate, uuid } from '../../../utils/util';

export default function CompsArvTab({ property, operatorId }: { property: Property; operatorId: string }) {
  const [compModal, setCompModal] = useState<Comp | 'new' | null>(null);
  const [reviewError, setReviewError] = useState('');

  /**
   * Including or excluding a comp is the review decision, and it is one field. Making the
   * operator open an editor, change a checkbox and save to record it is what split reviewing
   * evidence from choosing it (D-083). The reason text, when there is one, is preserved.
   */
  const setIncluded = async (comp: Comp, included: boolean) => {
    setReviewError('');
    try {
      await repos.comps.put(touch({ ...comp, included }, operatorId));
      await appendTimelineEvent({
        propertyId: comp.propertyId, operatorId, eventType: 'FIELD_VALUE_UPDATED',
        summary: `Comp ${included ? 'included in' : 'excluded from'} the valuation: ${comp.address || '(no address)'}`,
        linkedEntityType: 'comp', linkedEntityId: comp.id,
      });
    } catch (e) {
      setReviewError(e instanceof Error ? e.message : String(e));
    }
  };
  const [valModal, setValModal] = useState<ValuationInput | 'new' | null>(null);
  const { data: comps } = useQuery(async () =>
    (await repos.comps.getAll()).filter((c) => c.propertyId === property.id), [property.id], ['comps']);
  const { data: valuations } = useQuery(async () =>
    (await repos.valuationInputs.getAll()).filter((v) => v.propertyId === property.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [property.id], ['valuationInputs']);

  return (
    <div>
      <div className="notice info small">
        Asking price, assessed value, automated valuations, comp-based ARV and investor value are
        different concepts. Record each opinion separately with its source — the ARV used in an
        analysis is chosen per run and frozen there.
      </div>
      <HeadlineValues property={property} comps={comps ?? []} operatorId={operatorId} />

      <div className="card">
        {reviewError && <div className="notice error small" role="alert">{reviewError}</div>}
        <div className="row between">
          <h2>Comps</h2>
          <button className="btn small primary" onClick={() => setCompModal('new')}>+ Add comp</button>
        </div>
        {(comps ?? []).length === 0 ? <p className="muted">No comps recorded.</p> : (
          <div className="table-wrap comps-stacked">
            <table className="data">
              {/* `comp-col-detail` marks provenance columns that give way on a narrow pane
                  (D-085). What stays is what a review decision needs: the address with its
                  evidence chips, the basis, the money, and the include control. The chips
                  already carry distance, recency and source, so hiding those columns loses
                  the number rather than the fact. */}
              <thead><tr><th>Address</th><th>Basis</th><th className="comp-col-detail">Listing</th><th className="num comp-col-detail">Dist (mi)</th><th className="comp-col-detail">Sale date</th><th className="num">Sale price</th><th className="num comp-col-detail">Sqft</th><th className="num">$/sqft</th><th>Included</th><th className="comp-col-detail">Evidence</th><th></th></tr></thead>
              <tbody>
                {(comps ?? []).map((c) => (
                  <tr key={c.id} className={`comp-row ${BASIS_CLASS[c.compBasis ?? 'UNKNOWN']}`}>
                    <td data-label="Comp">
                      {c.address}
                      {c.features && <div className="small muted">{c.features}</div>}
                      <CompEvidenceChips comp={c} />
                    </td>
                    <td data-label="Basis"><span className={`basis-tag ${BASIS_CLASS[c.compBasis ?? 'UNKNOWN']}`}>
                      {BASIS_LABELS[c.compBasis ?? 'UNKNOWN']}</span></td>
                    {/* The comp's own listing URL, else the recorded evidence source when that
                        source is itself a web page (research comps store the portal URL there). */}
                    <td className="comp-col-detail"><SourceLink url={compLink(c)} plainWhenNotUrl={false} /></td>
                    <td className="num comp-col-detail">{c.distanceMiles ?? '—'}</td>
                    <td className="comp-col-detail">{c.saleDate ? formatDate(c.saleDate) : '—'}</td>
                    <td className="num" data-label="Sale price">{c.salePriceCents !== null ? formatCents(c.salePriceCents) : '—'}</td>
                    <td className="num comp-col-detail">{c.sqft ?? '—'}</td>
                    <td className="num" data-label="$/sqft">{c.salePriceCents !== null && c.sqft ? formatCents(Math.round(c.salePriceCents / c.sqft)) : '—'}</td>
                    <td>
                      {/* Include/exclude is the review decision itself, so it is made here
                          rather than behind an Edit round trip (D-083). */}
                      <label className="comp-include">
                        <input
                          type="checkbox" checked={c.included}
                          aria-label={`Include ${c.address || 'this comp'} in the valuation`}
                          onChange={(e) => void setIncluded(c, e.target.checked)}
                        />
                        <span>{c.included ? 'Included' : 'Excluded'}</span>
                      </label>
                      {c.inclusionReason && <div className="small muted">{c.inclusionReason}</div>}
                    </td>
                    <td className="comp-col-detail"><EvidenceBadge status={c.evidenceStatus} /></td>
                    <td><button className="btn small" onClick={() => setCompModal(c)}>Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="row between">
          <h2>ARV opinions</h2>
          <button className="btn small primary" onClick={() => setValModal('new')}>+ Add ARV opinion</button>
        </div>
        <p className="small muted">Raw/source opinions are preserved here and never overwritten by an analysis run.</p>
        {(valuations ?? []).length === 0 ? <p className="muted">No ARV opinions recorded.</p> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Method</th><th className="num">Low</th><th className="num">Likely</th><th className="num">High</th><th>Confidence</th><th>Evidence</th><th>Source</th><th>Date</th><th></th></tr></thead>
              <tbody>
                {(valuations ?? []).map((v) => (
                  <tr key={v.id}>
                    <td>{v.method}</td>
                    <td className="num">{v.arvLowCents !== null ? formatCents(v.arvLowCents) : '—'}</td>
                    <td className="num"><strong>{v.arvLikelyCents !== null ? formatCents(v.arvLikelyCents) : '—'}</strong></td>
                    <td className="num">{v.arvHighCents !== null ? formatCents(v.arvHighCents) : '—'}</td>
                    <td>{v.confidence || '—'}</td>
                    <td><EvidenceBadge status={v.evidenceStatus} /></td>
                    <td className="small">{v.sourceName || '—'}
                      {v.sourceUrlOrReference && <div><SourceLink url={v.sourceUrlOrReference} /></div>}</td>
                    <td className="small">{formatDate(v.createdAt)}</td>
                    <td><button className="btn small" onClick={() => setValModal(v)}>Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {compModal && <CompModal existing={compModal === 'new' ? undefined : compModal} propertyId={property.id} operatorId={operatorId} onClose={() => setCompModal(null)} />}
      {valModal && <ValuationModal existing={valModal === 'new' ? undefined : valModal} propertyId={property.id} operatorId={operatorId} onClose={() => setValModal(null)} />}
    </div>
  );
}

/**
 * The two comp-derived headline numbers, colour-matched to the comp rows that produce them.
 * Both are ESTIMATED: they are the median $/sqft of the tagged, included comps applied to
 * the subject's recorded square footage. Neither is saved automatically — the operator
 * records an ARV opinion deliberately, with its own provenance.
 */
/**
 * What this comp does and does not establish, said in the row rather than behind an editor.
 *
 * These never change whether the comp counts — an included comp is the operator's judgement
 * and the maths honours it (D-083). They exist so that judgement is made with the gaps in
 * view instead of after opening four dialogs.
 */
function CompEvidenceChips({ comp }: { comp: Comp }) {
  const { gaps, complete } = compEvidence(comp);
  if (complete) {
    return <div className="comp-evidence"><span className="comp-chip ok">Fully established</span></div>;
  }
  return (
    <div className="comp-evidence">
      {gaps.map((g) => (
        <span key={g.key} className={`comp-chip ${g.severity === 'MISSING' ? 'missing' : 'weak'}`}>
          {g.label}
        </span>
      ))}
    </div>
  );
}

function HeadlineValues({ property, comps, operatorId }: {
  property: Property; comps: Comp[]; operatorId: string;
}) {
  const sqft = property.sqft.value;
  const [useError, setUseError] = useState('');
  const [used, setUsed] = useState(false);

  /**
   * The one valuation decision (D-083).
   *
   * This figure was computed and then thrown away: the card said so outright, and the
   * operator had to retype the number as an opinion to make it count. Now the reviewed set
   * becomes the working ARV in one act, and the timeline records which comps stood behind it
   * so a later reader can tell where the number came from.
   *
   * It writes the working ARV only. A frozen analysis run is a separate, deliberate act and
   * is not touched here.
   */
  const applyAsWorkingArv = async (v: ReturnType<typeof valueFromComps>) => {
    if (v.valueCents === null) return;
    setUseError('');
    try {
      await patchDealWorkspaceState({
        property,
        patch: { arvOverrideCents: v.valueCents },
        operatorId,
        // Plain words: BASIS_LABELS carries "Renovated (ARV)" for the card, which lowercases
        // into "renovated (arv) comps" and reads like a typo in a sentence.
        timelineSummary:
          `Working ARV set to ${formatCents(v.valueCents)} from ${v.usableComps.length} reviewed `
          + `renovated comp${v.usableComps.length === 1 ? '' : 's'} `
          + `(median ${v.medianPpsfCents !== null ? formatCents(v.medianPpsfCents, true) : '—'}/sqft)`,
      });
      setUsed(true);
    } catch (e) {
      setUseError(e instanceof Error ? e.message : String(e));
    }
  };
  const arv = valueFromComps(comps, 'RENOVATED', sqft);
  const asIs = valueFromComps(comps, 'AS_IS', sqft);
  const untagged = comps.filter((c) => c.included && (c.compBasis ?? 'UNKNOWN') === 'UNKNOWN').length;

  const card = (
    title: string, hint: string, v: ReturnType<typeof valueFromComps>, basis: CompBasis,
  ) => (
    <div className={`headline-value ${BASIS_CLASS[basis]}`}>
      <div className="headline-label">{title}</div>
      <div className="headline-amount">{v.valueCents !== null ? formatCents(v.valueCents) : '—'}</div>
      <div className="small headline-detail">
        {v.usableComps.length === 0
          ? <>No comps tagged “{BASIS_LABELS[basis]}” yet.</>
          : <>
              median {v.medianPpsfCents !== null ? formatCents(v.medianPpsfCents, true) : '—'}/sqft
              {' '}× {sqft ?? '—'} sqft · from {v.usableComps.length} comp{v.usableComps.length === 1 ? '' : 's'}
              {v.lowCents !== null && v.highCents !== null && v.usableComps.length > 1 && (
                <><br />range {formatCents(v.lowCents)} – {formatCents(v.highCents)}</>
              )}
            </>}
        {v.unusableCount > 0 && <><br />{v.unusableCount} tagged comp{v.unusableCount === 1 ? '' : 's'} lack a price or sqft.</>}
      </div>
      <div className="small muted headline-hint">{hint}</div>
      {basis === 'RENOVATED' && (
        <button
          className="btn small primary headline-use" disabled={v.valueCents === null}
          onClick={() => void applyAsWorkingArv(v)}
        >
          {v.valueCents === null
            ? 'No value to use yet'
            : `Use as working ARV (${v.usableComps.length} comp${v.usableComps.length === 1 ? '' : 's'})`}
        </button>
      )}
    </div>
  );

  return (
    <div className="card">
      <h2>Comp-derived values</h2>
      <div className="headline-values">
        {card('Potential ARV', 'What renovated comparable sales suggest it is worth fixed up.', arv, 'RENOVATED')}
        {card('Potential sell price', 'What as-is comparable sales suggest it fetches unrenovated.', asIs, 'AS_IS')}
      </div>
      {!sqft && (
        <div className="notice warn small">
          No square footage is recorded for this property, so neither value can be computed.
          Add it on the Property &amp; Listing tab.
        </div>
      )}
      {untagged > 0 && (
        <p className="small muted">
          {untagged} included comp{untagged === 1 ? ' is' : 's are'} still tagged “condition unknown”
          and count toward neither value. Tag each one renovated or as-is to use it.
        </p>
      )}
      {useError && <div className="notice error small" role="alert">{useError}</div>}
      {used && !useError && (
        <div className="notice ok small" role="status">
          Working ARV updated from the reviewed comps. The deal summary above shows it with this
          basis; nothing frozen was changed.
        </div>
      )}
      <p className="small muted">
        Both figures are <strong>ESTIMATED</strong> — a median of tagged comps, not an appraisal, and
        not adjusted for condition, lot, or date of sale. “Use as working ARV” applies the renovated
        figure to this deal and records which comps it came from. Record an ARV opinion below when
        you want a number kept separately with its own source and evidence status.
      </p>
    </div>
  );
}

export function CompModal({ existing, propertyId, operatorId, onClose }: {
  existing?: Comp; propertyId: string; operatorId: string; onClose: () => void;
}) {
  const [c, setC] = useState<Comp>(existing ?? {
    id: uuid(), propertyId, address: '', distanceMiles: null, saleDate: '', salePriceCents: null,
    sqft: null, beds: null, baths: null, features: '', adjustmentsNotes: '',
    included: true, inclusionReason: '', listingUrl: '', compBasis: 'UNKNOWN',
    ...blankProvenance(operatorId), evidenceStatus: 'REPORTED', ...audit(operatorId),
  });
  const set = (p: Partial<Comp>) => setC((prev) => ({ ...prev, ...p }));
  const draft = useFormDraft(`comp:${propertyId}:${existing?.id ?? 'new'}`, c, setC,
    (v) => !!(v.address.trim() || v.listingUrl?.trim() || v.salePriceCents !== null || v.sqft !== null || v.adjustmentsNotes.trim()));
  const [autofillNote, setAutofillNote] = useState('');
  const [pasted, setPasted] = useState('');
  const describe = (what: string, filled: string[], skipped: string[]) => {
    if (!filled.length && !skipped.length) return `Nothing recognisable in the ${what}.`;
    const parts = [];
    if (filled.length) parts.push(`Filled ${filled.join(', ')} from the ${what}.`);
    if (skipped.length) parts.push(`Left ${skipped.join(', ')} as you entered ${skipped.length === 1 ? 'it' : 'them'}.`);
    return parts.join(' ');
  };
  // Same two local parses as the property form (D-063): the link carries the address, the
  // pasted page carries the sold price and date. Nothing is fetched.
  const fillFromUrl = () => {
    const parsed = parseListingUrl(c.listingUrl ?? '');
    if (!parsed) return;
    const r = autofillCompFromUrl(c, parsed);
    if (Object.keys(r.patch).length) set(r.patch);
    if (r.filled.length || r.skipped.length) setAutofillNote(describe('link', r.filled, r.skipped));
  };
  const fillFromPasted = () => {
    const r = autofillCompFromText(c, parseListingText(pasted), operatorId, (c.listingUrl ?? '').trim());
    if (Object.keys(r.patch).length) set(r.patch);
    setAutofillNote(describe('pasted listing text', r.filled, r.skipped));
    if (r.filled.length) setPasted('');
  };
  return (
    <Modal title={existing ? 'Edit comp' : 'Add comp'} onClose={onClose} wide>
      <DraftRestoredNotice state={draft} />
      <div className="grid3">
        <div style={{ gridColumn: '1 / -1' }}><Field label="Address"><input value={c.address} onChange={(e) => set({ address: e.target.value })} /></Field></div>
        {/* The link sits with the address (owner, 2026-09-06): the point of recording a comp
            from the call workspace is remembering which listing it was. */}
        <div style={{ gridColumn: '1 / -1' }}>
      <Field label="Listing URL">
          <input type="url" inputMode="url" value={c.listingUrl ?? ''}
            onChange={(e) => set({ listingUrl: e.target.value })}
            onBlur={fillFromUrl}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); fillFromUrl(); } }}
            placeholder="https://www.zillow.com/homedetails/… — a Zillow or Redfin link fills the address" />
        </Field>
        {(c.listingUrl ?? '').trim() && !toSafeExternalUrl(c.listingUrl) && (
          <p className="small notice warn">
            Not a web address — saved as text and shown, but it will not be clickable.
          </p>
        )}
        </div>
        <Field label="Distance (miles)"><input inputMode="decimal" value={c.distanceMiles ?? ''} onChange={(e) => set({ distanceMiles: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Sale date"><input type="date" value={c.saleDate} onChange={(e) => set({ saleDate: e.target.value })} /></Field>
        <Field label="Sale price"><CurrencyInput valueCents={c.salePriceCents} onChange={(v) => set({ salePriceCents: v })} /></Field>
        <Field label="Sqft"><input inputMode="numeric" value={c.sqft ?? ''} onChange={(e) => set({ sqft: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Beds"><input inputMode="numeric" value={c.beds ?? ''} onChange={(e) => set({ beds: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Baths"><input inputMode="decimal" value={c.baths ?? ''} onChange={(e) => set({ baths: e.target.value ? Number(e.target.value) : null })} /></Field>
      </div>
      <Field label="What this comp evidences">
        <select value={c.compBasis ?? 'UNKNOWN'} onChange={(e) => set({ compBasis: e.target.value as CompBasis })}>
          <option value="RENOVATED">Renovated sale — supports the ARV (after-repair value)</option>
          <option value="AS_IS">As-is / unrenovated sale — supports the potential sell price</option>
          <option value="UNKNOWN">Condition at sale unknown — supports neither number</option>
        </select>
      </Field>
      {(c.compBasis ?? 'UNKNOWN') === 'UNKNOWN' && (
        <p className="small muted">
          Leave this as unknown unless the condition at sale is actually established. An untagged
          comp stays in the list as research context but is excluded from both headline values.
        </p>
      )}
      <details className="listing-paste">
        <summary className="small">Paste the listing page to fill sale price, date, sqft, beds and baths</summary>
        <p className="small muted" style={{ margin: '6px 0' }}>
          On the sold listing press Cmd+A then Cmd+C, paste here, and the sold price and date,
          sqft, beds and baths are read out of the text. Fields you already filled are left
          alone; the comp is marked as reported by the listing. Nothing is fetched.
        </p>
        <textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)}
          aria-label="Pasted listing text" placeholder="Paste the listing page text here…" />
        <button type="button" className="btn small" disabled={!pasted.trim()} onClick={fillFromPasted}
          style={{ marginTop: 6 }}>Fill from pasted text</button>
      </details>
      <Field label="Features"><input value={c.features} onChange={(e) => set({ features: e.target.value })} /></Field>
      <Field label="Adjustments / notes"><textarea value={c.adjustmentsNotes} onChange={(e) => set({ adjustmentsNotes: e.target.value })} /></Field>
      <div className="row">
        <label style={{ fontWeight: 400 }}>
          <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={c.included} onChange={(e) => set({ included: e.target.checked })} />
          Included in ARV reasoning
        </label>
        <input style={{ flex: 1 }} placeholder="Reason included/excluded" value={c.inclusionReason} onChange={(e) => set({ inclusionReason: e.target.value })} />
      </div>
      <ProvenanceEditor idPrefix="comp" prov={c} onChange={(p) => set(p)} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={async () => {
          await repos.comps.put(existing ? touch(c, operatorId) : c);
          draft.clear();
          await appendTimelineEvent({
            propertyId, operatorId, eventType: existing ? 'CORRECTION' : 'FIELD_VALUE_UPDATED',
            summary: `${existing ? 'Comp edited' : 'Comp added'}: ${c.address || '(no address)'} (${c.evidenceStatus})`,
            linkedEntityType: 'comp', linkedEntityId: c.id,
          });
          onClose();
        }}>Save comp</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
      {autofillNote && <p className="small notice info" role="status" style={{ marginTop: 8 }}>{autofillNote}</p>}
    </Modal>
  );
}

function ValuationModal({ existing, propertyId, operatorId, onClose }: {
  existing?: ValuationInput; propertyId: string; operatorId: string; onClose: () => void;
}) {
  const [v, setV] = useState<ValuationInput>(existing ?? {
    id: uuid(), propertyId, method: 'COMPS', arvLowCents: null, arvLikelyCents: null,
    arvHighCents: null, compIds: [], confidence: '',
    ...blankProvenance(operatorId), evidenceStatus: 'ESTIMATED', ...audit(operatorId),
  });
  const set = (p: Partial<ValuationInput>) => setV((prev) => ({ ...prev, ...p }));
  const draft = useFormDraft(`valuation:${propertyId}:${existing?.id ?? 'new'}`, v, setV);
  return (
    <Modal title={existing ? 'Edit ARV opinion' : 'Add ARV opinion'} onClose={onClose}>
      <DraftRestoredNotice state={draft} />
      <Field label="Method">
        <select value={v.method} onChange={(e) => set({ method: e.target.value as ValuationInput['method'] })}>
          <option value="COMPS">Comp-based</option>
          <option value="AGENT_OPINION">Agent opinion (REPORTED)</option>
          <option value="SELLER_STATED">Seller stated (REPORTED)</option>
          <option value="AVM">Automated valuation</option>
          <option value="OPERATOR_ESTIMATE">Operator estimate</option>
          <option value="OTHER">Other</option>
        </select>
      </Field>
      <div className="grid3">
        <Field label="ARV low"><CurrencyInput valueCents={v.arvLowCents} onChange={(x) => set({ arvLowCents: x })} /></Field>
        <Field label="ARV likely"><CurrencyInput valueCents={v.arvLikelyCents} onChange={(x) => set({ arvLikelyCents: x })} /></Field>
        <Field label="ARV high"><CurrencyInput valueCents={v.arvHighCents} onChange={(x) => set({ arvHighCents: x })} /></Field>
      </div>
      <Field label="Confidence">
        <select value={v.confidence} onChange={(e) => set({ confidence: e.target.value as ValuationInput['confidence'] })}>
          <option value="">—</option><option value="LOW">Low</option>
          <option value="MEDIUM">Medium</option><option value="HIGH">High</option>
        </select>
      </Field>
      <ProvenanceEditor idPrefix="val" prov={v} onChange={(p) => set(p)} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={async () => {
          await repos.valuationInputs.put(existing ? touch(v, operatorId) : v);
          draft.clear();
          await appendTimelineEvent({
            propertyId, operatorId, eventType: existing ? 'CORRECTION' : 'FIELD_VALUE_UPDATED',
            summary: `${existing ? 'ARV opinion corrected' : 'ARV opinion added'}: ${v.method} likely ${v.arvLikelyCents !== null ? formatCents(v.arvLikelyCents) : '—'} (${v.evidenceStatus})`,
            linkedEntityType: 'valuationInput', linkedEntityId: v.id,
          });
          onClose();
        }}>Save ARV opinion</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
