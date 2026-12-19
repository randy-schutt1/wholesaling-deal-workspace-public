import { useState } from 'react';
import type { Property, RepairEstimate, RepairLineItem } from '../../../domain/types';
import { useConfig, useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { blankProvenance, audit, touch } from '../../../domain/factories';
import { CurrencyInput, DraftRestoredNotice, EvidenceBadge, Field, Modal, ProvenanceEditor } from '../../../components/ui';
import { formatCents, repairsCents } from '../../../domain/money';
import { appendTimelineEvent } from '../../../services/timelineService';
import { formatDate, uuid } from '../../../utils/util';
import {
  CONDITION_LABELS, STANDARD_REPAIR_CATEGORIES, normalizeLineItem, orderedCategories,
  repairTotals,
} from '../../../domain/repairCategories';
import type { RepairItemCondition } from '../../../domain/types';
import { updateConfig } from '../../../services/configService';
import { useFormDraft } from '../../../app/formDraft';

/**
 * Repair rate scale (owner-defined 2026-09-01): $30–$55 per sqft in $5 steps, standard $40,
 * inclusive of roof allowance and contingency. This is the estimating scale on this tab —
 * the offer matrix keeps its own spec-mandated $35/$40/$45/$50 columns.
 */
export const RATE_MIN_CENTS = 3000;
export const RATE_MAX_CENTS = 5500;
export const RATE_STEP_CENTS = 500;
export const RATE_DEFAULT_CENTS = 4000;
export const RATE_OPTIONS_CENTS = [3000, 3500, 4000, 4500, 5000, 5500];

/** Every property starts from the same twelve categories, with nothing filled in. */
function standardLineItems(): RepairLineItem[] {
  return STANDARD_REPAIR_CATEGORIES.map((category) => ({
    id: uuid(), category, description: '', amountCents: 0,
    actualCents: null, condition: 'NOT_ASSESSED' as const, isStandard: true,
  }));
}

export default function RepairsTab({ property, operatorId }: { property: Property; operatorId: string }) {
  const [modal, setModal] = useState<RepairEstimate | 'new-rate' | 'new-itemized' | null>(null);
  const { data: estimates } = useQuery(async () =>
    (await repos.repairEstimates.getAll()).filter((r) => r.propertyId === property.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [property.id], ['repairEstimates']);

  return (
    <div>
      <div className="notice warn small">
        A rate-based repair estimate is a scenario model, not a contractor bid. A seller or agent
        repair statement is REPORTED, not verified. Itemized estimates are stored separately and
        never overwritten by the rate model. The per-sqft rate is all-in — roof allowance and
        contingency are inside it, so no separate contingency is added.
      </div>
      <div className="card">
        <div className="row between">
          <h2>Repair estimates</h2>
          <div className="row">
            <button className="btn small" onClick={() => setModal('new-rate')}>+ Rate-based estimate</button>
                <button className="btn small primary" onClick={() => setModal('new-itemized')}>+ Itemized scope breakdown</button>
          </div>
        </div>
        {(estimates ?? []).length === 0 ? <p className="muted">No repair estimates yet.</p> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Method</th><th>Basis</th><th className="num">Estimated</th><th className="num">Actual</th><th className="num">Variance</th><th>Estimator</th><th>Evidence</th><th>Date</th><th></th></tr></thead>
              <tbody>
                {(estimates ?? []).map((r) => {
                  const t = repairTotals(r.lineItems);
                  return (
                  <tr key={r.id}>
                    <td><span className="badge neutral">{r.method}</span></td>
                    <td className="small">
                      {r.method === 'RATE_PER_SQFT'
                        ? <>{r.ratePerSqftCents !== null ? formatCents(r.ratePerSqftCents, true) : '—'}/sqft × {r.sqftValue ?? '—'} sqft {r.sqftSourceNote && <span className="muted">({r.sqftSourceNote})</span>}</>
                        : <>{t.itemsNeedingWork + t.itemsNotAssessed} scope items{t.itemsGood > 0 ? `, ${t.itemsGood} good` : ''}{r.contingencyPct ? ` + ${r.contingencyPct}% contingency` : ''}</>}
                    </td>
                    <td className="num"><strong>{r.totalCents !== null ? formatCents(r.totalCents) : '—'}</strong></td>
                    <td className="num">{t.actualCents !== null ? formatCents(t.actualCents) : <span className="muted">—</span>}</td>
                    <td className={`num ${t.varianceCents === null ? '' : t.varianceCents > 0 ? 'variance-over' : 'variance-under'}`}>
                      {t.varianceCents === null ? <span className="muted">—</span>
                        : <>{t.varianceCents > 0 ? '+' : ''}{formatCents(t.varianceCents)}</>}
                    </td>
                    <td>{r.estimatorName || '—'}</td>
                    <td><EvidenceBadge status={r.evidenceStatus} /></td>
                    <td className="small">{formatDate(r.createdAt)}</td>
                    <td><button className="btn small" onClick={() => setModal(r)}>Edit</button></td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {modal && (
        <RepairModal
          existing={typeof modal === 'object' ? modal : undefined}
          method={modal === 'new-itemized' ? 'ITEMIZED' : modal === 'new-rate' ? 'RATE_PER_SQFT' : undefined}
          property={property} operatorId={operatorId} onClose={() => setModal(null)} />
      )}
    </div>
  );
}


/**
 * Itemised scope: the twelve standard categories plus anything the operator adds, each with
 * a condition, an estimate, and an actual for comparison once the work is priced or done.
 *
 * No suggested dollar figure is pre-filled. A fabricated per-item price would be indis-
 * tinguishable from a real quote once saved, and the workspace never invents a number the
 * operator did not supply — the all-in rate model is shown alongside as a sanity benchmark
 * instead.
 */
function ItemizedEditor({ lineItems, onChange, addLine, setLine, rateBenchmarkCents, sqftValue, total }: {
  lineItems: RepairLineItem[];
  onChange: (items: RepairLineItem[]) => void;
  addLine: (category?: string) => void;
  setLine: (id: string, patch: Partial<RepairLineItem>) => void;
  rateBenchmarkCents: number | null;
  sqftValue: number | null;
  total: number | null;
}) {
  const cfg = useConfig();
  const [newCategory, setNewCategory] = useState('');
  const totals = repairTotals(lineItems);
  const available = orderedCategories(cfg?.customRepairCategories ?? [])
    .filter((c) => !lineItems.some((li) => li.category.toLowerCase() === c.toLowerCase()));

  const addCategory = async () => {
    const name = newCategory.trim();
    if (!name) return;
    const isKnown = orderedCategories(cfg?.customRepairCategories ?? [])
      .some((c) => c.toLowerCase() === name.toLowerCase());
    // Remembered in config so it is offered on every property from now on.
    if (!isKnown) {
      await updateConfig({ customRepairCategories: [...(cfg?.customRepairCategories ?? []), name] });
    }
    addLine(name);
    setNewCategory('');
  };

  return (
    <div>
      <div className="table-wrap">
        <table className="data repair-scope">
          <thead>
            <tr>
              <th>Item</th><th>Condition</th><th>Notes</th>
              <th className="num">Estimate</th><th className="num">Actual</th><th className="num">Variance</th><th></th>
            </tr>
          </thead>
          <tbody>
            {lineItems.map((raw) => {
              const li = normalizeLineItem(raw);
              const good = li.condition === 'GOOD_NO_WORK';
              const variance = !good && li.actualCents !== null ? li.actualCents - li.amountCents : null;
              return (
                <tr key={li.id} className={good ? 'item-good' : ''}>
                  <td>
                    {li.isStandard
                      ? <strong>{li.category}</strong>
                      : <input value={raw.category} aria-label="Category"
                          onChange={(e) => setLine(li.id, { category: e.target.value })} placeholder="Category" />}
                  </td>
                  <td>
                    <select value={li.condition} aria-label={`${li.category || 'Item'} condition`}
                      onChange={(e) => setLine(li.id, { condition: e.target.value as RepairItemCondition })}>
                      {(['NOT_ASSESSED', 'NEEDS_WORK', 'GOOD_NO_WORK'] as RepairItemCondition[]).map((c) => (
                        <option key={c} value={c}>{CONDITION_LABELS[c]}</option>
                      ))}
                    </select>
                  </td>
                  <td><input value={raw.description} aria-label={`${li.category || 'Item'} notes`}
                    onChange={(e) => setLine(li.id, { description: e.target.value })}
                    placeholder={good ? 'Why no work is needed' : 'Scope / what was observed'} /></td>
                  <td style={{ width: 130 }}>
                    <CurrencyInput valueCents={li.amountCents || null} disabled={good}
                      onChange={(v) => setLine(li.id, { amountCents: v ?? 0 })} />
                  </td>
                  <td style={{ width: 130 }}>
                    <CurrencyInput valueCents={li.actualCents} disabled={good}
                      onChange={(v) => setLine(li.id, { actualCents: v })} />
                  </td>
                  <td className={`num ${variance === null ? '' : variance > 0 ? 'variance-over' : 'variance-under'}`}>
                    {good ? <span className="muted small">no work</span>
                      : variance === null ? <span className="muted">—</span>
                      : <>{variance > 0 ? '+' : ''}{formatCents(variance)}</>}
                  </td>
                  <td>
                    {!li.isStandard && (
                      <button className="btn small" aria-label={`Remove ${li.category || 'item'}`}
                        onClick={() => onChange(lineItems.filter((x) => x.id !== li.id))}>✕</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={3}>Totals</th>
              <th className="num">{formatCents(totals.estimatedCents)}</th>
              <th className="num">{totals.actualCents !== null ? formatCents(totals.actualCents) : '—'}</th>
              <th className={`num ${totals.varianceCents === null ? '' : totals.varianceCents > 0 ? 'variance-over' : 'variance-under'}`}>
                {totals.varianceCents === null ? '—'
                  : <>{totals.varianceCents > 0 ? '+' : ''}{formatCents(totals.varianceCents)}</>}
              </th>
              <th />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="row" style={{ marginTop: 8 }}>
        <select aria-label="Add a standard category" value="" style={{ width: 'auto' }}
          onChange={(e) => { if (e.target.value) addLine(e.target.value); }}>
          <option value="">+ Add a category…</option>
          {available.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input style={{ width: 190 }} placeholder="Or a new category name" value={newCategory}
          aria-label="New category name" onChange={(e) => setNewCategory(e.target.value)} />
        <button className="btn small" disabled={!newCategory.trim()} onClick={addCategory}>+ Add &amp; remember</button>
      </div>

      <div className="row between repair-summary">
        <div className="small muted">
          {totals.itemsNeedingWork} needing work · {totals.itemsGood} good · {totals.itemsNotAssessed} not assessed
          {totals.itemsWithActuals > 0 && totals.varianceCents === null && (
            <> · variance appears once every estimated item has an actual</>
          )}
        </div>
        <div><strong>Total: {total !== null ? formatCents(total) : '—'}</strong></div>
      </div>
      {rateBenchmarkCents !== null && (
        <p className="small muted">
          Benchmark: the all-in {formatCents(RATE_DEFAULT_CENTS)}/sqft rate on {sqftValue} sqft
          is {formatCents(rateBenchmarkCents)}. Shown only for comparison — it does not change
          the itemised total, and no per-item amount is ever pre-filled for you.
        </p>
      )}
    </div>
  );
}

function RepairModal({ existing, method, property, operatorId, onClose }: {
  existing?: RepairEstimate; method?: 'RATE_PER_SQFT' | 'ITEMIZED';
  property: Property; operatorId: string; onClose: () => void;
}) {
  const [r, setR] = useState<RepairEstimate>(existing ?? {
    id: uuid(), propertyId: property.id, method: method ?? 'RATE_PER_SQFT',
    sqftValue: property.sqft.value, sqftSourceNote: property.sqft.sourceName ? `${property.sqft.evidenceStatus}: ${property.sqft.sourceName}` : property.sqft.evidenceStatus,
    ratePerSqftCents: method === 'RATE_PER_SQFT' ? RATE_DEFAULT_CENTS : null,
    lineItems: method === 'ITEMIZED' ? standardLineItems() : [],
    contingencyPct: null, totalCents: null,
    estimatorName: '',
    ...blankProvenance(operatorId), evidenceStatus: 'ESTIMATED', ...audit(operatorId),
  });
  const set = (p: Partial<RepairEstimate>) => setR((prev) => ({ ...prev, ...p }));
  const [error, setError] = useState('');
  const draft = useFormDraft(`repair:${property.id}:${existing?.id ?? (method ?? 'new')}`, r, setR);

  const computeTotal = (next: RepairEstimate): number | null => {
    if (next.method === 'RATE_PER_SQFT') {
      if (next.ratePerSqftCents === null || !next.sqftValue || next.sqftValue <= 0) return null;
      return repairsCents(next.ratePerSqftCents, next.sqftValue);
    }
    // Items marked "good — no rehab needed" contribute nothing. Contingency is only applied
    // for historical estimates that recorded one; the rate model is all-in by definition.
    const sum = repairTotals(next.lineItems).estimatedCents;
    const withCont = next.contingencyPct ? Math.round(sum * (1 + next.contingencyPct / 100)) : sum;
    return next.lineItems.length > 0 ? withCont : null;
  };

  const addLine = (category = '') => set({
    lineItems: [...r.lineItems, {
      id: uuid(), category, description: '', amountCents: 0,
      actualCents: null, condition: 'NOT_ASSESSED', isStandard: false,
    }],
  });
  const setLine = (id: string, patch: Partial<RepairLineItem>) =>
    set({ lineItems: r.lineItems.map((li) => (li.id === id ? { ...li, ...patch } : li)) });

  const total = computeTotal(r);

  return (
    <Modal title={`${existing ? 'Edit' : 'New'} ${r.method === 'RATE_PER_SQFT' ? 'rate-based' : 'itemized'} repair estimate`} onClose={onClose} wide>
      {error && <div className="notice error">{error}</div>}
      <DraftRestoredNotice state={draft} />
      {r.method === 'RATE_PER_SQFT' ? (
        <div>
          <Field label={`Rate per sqft — ${formatCents(r.ratePerSqftCents ?? RATE_DEFAULT_CENTS, true)}/sqft`}>
            <input type="range" className="rate-slider"
              min={RATE_MIN_CENTS} max={RATE_MAX_CENTS} step={RATE_STEP_CENTS}
              value={r.ratePerSqftCents ?? RATE_DEFAULT_CENTS}
              aria-label="Repair rate per square foot"
              aria-valuetext={`${formatCents(r.ratePerSqftCents ?? RATE_DEFAULT_CENTS, true)} per square foot`}
              onChange={(e) => set({ ratePerSqftCents: Number(e.target.value) })} />
            <div className="rate-ticks" aria-hidden="true">
              {RATE_OPTIONS_CENTS.map((c) => (
                <button type="button" key={c} tabIndex={-1}
                  className={`rate-tick${(r.ratePerSqftCents ?? RATE_DEFAULT_CENTS) === c ? ' active' : ''}`}
                  onClick={() => set({ ratePerSqftCents: c })}>{formatCents(c)}</button>
              ))}
            </div>
          </Field>
          <div className="grid3">
            <Field label="Sqft used" hint={r.sqftSourceNote || 'source unknown'}>
              <input inputMode="decimal" value={r.sqftValue ?? ''} onChange={(e) => set({ sqftValue: e.target.value ? Number(e.target.value) : null })} />
            </Field>
            <Field label="Computed total">
              <input readOnly value={total !== null ? formatCents(total) : '—'} />
            </Field>
          </div>
          <p className="small muted">
            This rate is <strong>all-in</strong>: roof allowance and contingency are already inside
            the per-sqft figure, so no separate contingency is added. It remains a scenario model,
            not a contractor bid.
          </p>
        </div>
      ) : (
        <ItemizedEditor
          lineItems={r.lineItems} onChange={(lineItems) => set({ lineItems })}
          addLine={addLine} setLine={setLine}
          rateBenchmarkCents={r.sqftValue ? repairsCents(RATE_DEFAULT_CENTS, r.sqftValue) : null}
          sqftValue={r.sqftValue} total={total} />
      )}
      <Field label="Estimator (who produced this)"><input value={r.estimatorName} onChange={(e) => set({ estimatorName: e.target.value })} placeholder="Operator / contractor name" /></Field>
      <ProvenanceEditor idPrefix="repair" prov={r} onChange={(p) => set(p)} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={async () => {
          const totalCents = computeTotal(r);
          if (totalCents === null) { setError(r.method === 'RATE_PER_SQFT' ? 'Rate and positive sqft are required.' : 'Add at least one line item.'); return; }
          await repos.repairEstimates.put(existing ? touch({ ...r, totalCents }, operatorId) : { ...r, totalCents });
          draft.clear();
          await appendTimelineEvent({
            propertyId: property.id, operatorId, eventType: existing ? 'CORRECTION' : 'FIELD_VALUE_UPDATED',
            summary: `${existing ? 'Repair estimate corrected' : 'Repair estimate added'}: ${r.method} total ${formatCents(totalCents)} (${r.evidenceStatus})`,
            linkedEntityType: 'repairEstimate', linkedEntityId: r.id,
          });
          onClose();
        }}>Save estimate</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
