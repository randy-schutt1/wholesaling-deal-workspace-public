import { useEffect, useMemo, useRef, useState } from 'react';
import type { AnalysisRun, Property, Provenance, ScenarioCell } from '../../../domain/types';
import { useConfig, useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { computeCell, computeMatrix, validateMatrixInputs } from '../../../domain/calculator';
import { resolveDealDefaults } from '../../../domain/dealMath';
import { bpFromDecimalString, formatBp, formatCents, parseCurrencyToCents } from '../../../domain/money';
import { saveAnalysisRun, saveRecommendation, assertHouseAnalysisAllowed } from '../../../services/analysisService';
import { blankProvenance } from '../../../domain/factories';
import { CurrencyInput, EvidenceBadge, Field, Modal, ProvenanceEditor } from '../../../components/ui';
import { formatDateTime } from '../../../utils/util';

export default function OfferAnalysisTab({ property, operatorId }: { property: Property; operatorId: string }) {
  const cfg = useConfig();
  // Land block (FR-023)
  try {
    assertHouseAnalysisAllowed(property);
  } catch (e) {
    return (
      <div className="card">
        <h2>Offer analysis unavailable for land</h2>
        <div className="notice warn">{e instanceof Error ? e.message : String(e)}</div>
      </div>
    );
  }
  if (!cfg) return null;
  return <AnalysisInner property={property} operatorId={operatorId} />;
}

function AnalysisInner({ property, operatorId }: { property: Property; operatorId: string }) {
  const cfg = useConfig();
  const { data: valuations } = useQuery(async () =>
    (await repos.valuationInputs.getAll()).filter((v) => v.propertyId === property.id), [property.id], ['valuationInputs']);
  const { data: runs } = useQuery(async () =>
    (await repos.analysisRuns.getAll()).filter((r) => r.propertyId === property.id)
      .sort((a, b) => b.runNumber - a.runNumber), [property.id], ['analysisRuns']);

  const [arvCents, setArvCents] = useState<number | null>(null);
  const [arvProv, setArvProv] = useState<Provenance>({ ...blankProvenance(operatorId), evidenceStatus: 'ESTIMATED' });
  const [arvValuationInputId, setArvValuationInputId] = useState('');
  const [sqft, setSqft] = useState<number | null>(property.sqft.value);
  const [sqftProv, setSqftProv] = useState<Provenance>({
    evidenceStatus: property.sqft.evidenceStatus, sourceName: property.sqft.sourceName,
    sourceUrlOrReference: property.sqft.sourceUrlOrReference, observedAt: property.sqft.observedAt,
    enteredBy: property.sqft.enteredBy || operatorId, notes: property.sqft.notes,
  });
  const [showArvProv, setShowArvProv] = useState(false);
  const [showSqftProv, setShowSqftProv] = useState(false);
  const [selected, setSelected] = useState<{ bp: number; rate: number } | null>(null);
  const [customCells, setCustomCells] = useState<ScenarioCell[]>([]);
  const [customBpText, setCustomBpText] = useState('');
  const [customRateCents, setCustomRateCents] = useState<number | null>(null);
  const [savedRun, setSavedRun] = useState<AnalysisRun | null>(null);
  const [recModal, setRecModal] = useState(false);
  const [error, setError] = useState('');
  const liveRef = useRef<HTMLDivElement>(null);

  // Changing the selected cell invalidates the frozen-run association for the
  // recommendation flow — a recommendation must come from the run it cites.
  const selectCell = (v: { bp: number; rate: number } | null) => { setSelected(v); setSavedRun(null); };

  // The same cost rates the live workspace prices with, so the two screens cannot quote
  // different offers for the same property. Cells already frozen are untouched — they keep
  // the rates they were computed under, which for anything saved before D-040 is 0%.
  const costs = useMemo(
    () => resolveDealDefaults(cfg?.dealDefaults, property.market),
    [cfg?.dealDefaults, property.market],
  );

  const problems = validateMatrixInputs(arvCents, sqft);
  const { matrix, configError } = useMemo(() => {
    if (problems.length > 0 || !cfg || arvCents === null || sqft === null) return { matrix: null, configError: '' };
    try {
      return {
        matrix: computeMatrix(
          arvCents, sqft, cfg.calculator, 0, costs.closingCostBp, costs.carryingCostBp,
        ),
        configError: '',
      };
    } catch (e) {
      return { matrix: null, configError: e instanceof Error ? e.message : String(e) };
    }
  }, [arvCents, sqft, cfg, problems.length, costs.closingCostBp, costs.carryingCostBp]);

  // Screen-reader announcement of recalculation (debounced by React batching).
  useEffect(() => {
    if (matrix && liveRef.current) {
      liveRef.current.textContent = `Matrix recalculated for ARV ${formatCents(arvCents)} and ${sqft} square feet.`;
    }
  }, [matrix, arvCents, sqft]);

  const selectedCell: ScenarioCell | null = useMemo(() => {
    if (!selected) return null;
    if (matrix) {
      const c = matrix.cells.find((x) => x.multiplierBp === selected.bp && x.repairRateCentsPerSqft === selected.rate);
      if (c) return c;
    }
    return customCells.find((x) => x.multiplierBp === selected.bp && x.repairRateCentsPerSqft === selected.rate) ?? null;
  }, [selected, matrix, customCells]);

  // Still computed and still frozen onto the saved analysis run below — an offer's record
  // keeps the caveats its inputs carried. They are simply no longer shown as a standing
  // banner on the tab.
  const inputWarnings: string[] = [];
  if (arvProv.evidenceStatus !== 'VERIFIED') inputWarnings.push(`ARV is ${arvProv.evidenceStatus} — not a verified fact.`);
  if (sqftProv.evidenceStatus !== 'VERIFIED') inputWarnings.push(`Square footage is ${sqftProv.evidenceStatus} — not a verified fact.`);

  const addCustom = () => {
    if (!cfg?.calculator.allowCustomValues || arvCents === null || sqft === null) return;
    const bp = customBpText ? bpFromDecimalString(customBpText) : null;
    if (bp === null || customRateCents === null) { setError('Custom scenario needs a multiplier (e.g. 0.72) and a repair rate.'); return; }
    try {
      const cell = computeCell(
        arvCents, sqft, bp, customRateCents, true, 0, costs.closingCostBp, costs.carryingCostBp,
      );
      setCustomCells((prev) => [...prev.filter((c) => !(c.multiplierBp === bp && c.repairRateCentsPerSqft === customRateCents)), cell]);
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const saveRun = async () => {
    if (arvCents === null || sqft === null) return;
    setError('');
    try {
      const run = await saveAnalysisRun({
        propertyId: property.id,
        selectedArvCents: arvCents, arvProvenance: arvProv, arvValuationInputId,
        selectedSqft: sqft, sqftProvenance: sqftProv,
        selectedCell: selected ? { multiplierBp: selected.bp, repairRateCentsPerSqft: selected.rate } : null,
        customCells,
        warnings: inputWarnings, unresolvedInputs: [],
        operatorId,
      });
      setSavedRun(run);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div>
      {error && <div className="notice error" role="alert">{error}</div>}
      {configError && <div className="notice error" role="alert">Calculator configuration problem: {configError} — fix it in Settings.</div>}
      <div className="card">
        <h2>Inputs</h2>
        <div className="grid2">
          <div>
            <Field label="ARV used for this analysis">
              <div className="row">
                <div style={{ flex: 1 }}><CurrencyInput ariaLabel="ARV used for this analysis" valueCents={arvCents} onChange={(v) => { setArvCents(v); setSavedRun(null); }} /></div>
                <EvidenceBadge status={arvProv.evidenceStatus} />
                <button className="btn small" onClick={() => setShowArvProv((o) => !o)}>Source…</button>
              </div>
            </Field>
            {(valuations ?? []).length > 0 && (
              <Field label="…or pick a recorded ARV opinion">
                <select value={arvValuationInputId} onChange={(e) => {
                  const v = valuations!.find((x) => x.id === e.target.value);
                  setArvValuationInputId(e.target.value);
                  if (v) {
                    setArvCents(v.arvLikelyCents ?? v.arvHighCents ?? v.arvLowCents);
                    setArvProv({ evidenceStatus: v.evidenceStatus, sourceName: v.sourceName, sourceUrlOrReference: v.sourceUrlOrReference, observedAt: v.observedAt, enteredBy: v.enteredBy, notes: v.notes });
                    setSavedRun(null);
                  }
                }}>
                  <option value="">— manual entry above —</option>
                  {valuations!.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.method} · likely {v.arvLikelyCents !== null ? formatCents(v.arvLikelyCents) : '—'} ({v.evidenceStatus}{v.sourceName ? ` · ${v.sourceName}` : ''})
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {showArvProv && <ProvenanceEditor idPrefix="arv" prov={arvProv} onChange={setArvProv} />}
          </div>
          <div>
            <Field label="Property sqft used" hint={property.sqft.value !== null ? `Property record: ${property.sqft.value} sqft (${property.sqft.evidenceStatus}${property.sqft.sourceName ? ` · ${property.sqft.sourceName}` : ''})` : 'No sqft on the property record'}>
              <div className="row">
                <input style={{ flex: 1 }} inputMode="decimal" value={sqft ?? ''}
                  onChange={(e) => { const n = e.target.value ? Number(e.target.value.replace(/[,\s]/g, '')) : null; setSqft(Number.isFinite(n ?? NaN) ? n : null); setSavedRun(null); }} />
                <EvidenceBadge status={sqftProv.evidenceStatus} />
                <button className="btn small" onClick={() => setShowSqftProv((o) => !o)}>Source…</button>
              </div>
            </Field>
            {showSqftProv && <ProvenanceEditor idPrefix="sqft" prov={sqftProv} onChange={setSqftProv} />}
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Scenario matrix</h2>
        <p className="small muted">Formula Offer = (ARV × multiplier) − (repair rate × sqft). Select a cell (arrow keys + Enter work) to draft a recommendation — selecting does <strong>not</strong> create an offer.</p>
        <div ref={liveRef} aria-live="polite" className="small muted" style={{ position: 'absolute', left: -9999 }} />
        {problems.length > 0 ? (
          <div className="notice error">
            {problems.map((p) => <div key={p.field}>{p.message}</div>)}
          </div>
        ) : matrix && (
          <>
            <div className="table-wrap">
              <table className="matrix" role="grid" aria-label="Offer scenario matrix">
                <thead>
                  <tr>
                    <th scope="col">Repair rate ↓ / Multiplier →</th>
                    {matrix.multiplierOptionsBp.map((bp) => (
                      <th key={bp} scope="col" className={selected?.bp === bp ? 'hl' : ''}>{formatBp(bp)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.repairRateOptionsCents.map((rate) => {
                    const repairs = matrix.cells.find((c) => c.repairRateCentsPerSqft === rate)!.estimatedRepairsCents;
                    return (
                      <tr key={rate}>
                        <th scope="row">{formatCents(rate, true)}/sqft<br /><span className="small muted">repairs {formatCents(repairs)}</span></th>
                        {matrix.multiplierOptionsBp.map((bp) => {
                          const cell = matrix.cells.find((c) => c.multiplierBp === bp && c.repairRateCentsPerSqft === rate)!;
                          const isSel = selected?.bp === bp && selected?.rate === rate;
                          const hl = selected && (selected.bp === bp || selected.rate === rate);
                          return (
                            <td key={bp}>
                              <button className={`cell${isSel ? ' selected' : ''}${hl && !isSel ? ' hl' : ''}${cell.formulaOfferCents < 0 ? ' negative' : ''}`}
                                title={`Multiplier ${formatBp(bp)} · Rate ${formatCents(rate, true)}/sqft · Est. repairs ${formatCents(cell.estimatedRepairsCents)} · Formula offer ${formatCents(cell.formulaOfferCents)}`}
                                aria-label={`Multiplier ${formatBp(bp)}, repair rate ${formatCents(rate, true)} per square foot: formula offer ${formatCents(cell.formulaOfferCents)}`}
                                onClick={() => selectCell(isSel ? null : { bp, rate })}
                                onKeyDown={(e) => handleMatrixKeys(e, matrix.multiplierOptionsBp, matrix.repairRateOptionsCents, bp, rate)}>
                                {formatCents(cell.formulaOfferCents)}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {customCells.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <h3>Custom scenarios</h3>
                <div className="row">
                  {customCells.map((c) => {
                    const isSel = selected?.bp === c.multiplierBp && selected?.rate === c.repairRateCentsPerSqft;
                    return (
                      <button key={`${c.multiplierBp}-${c.repairRateCentsPerSqft}`}
                        className={`btn small${isSel ? ' primary' : ''}`}
                        onClick={() => selectCell(isSel ? null : { bp: c.multiplierBp, rate: c.repairRateCentsPerSqft })}>
                        CUSTOM {formatBp(c.multiplierBp)} × {formatCents(c.repairRateCentsPerSqft, true)}/sqft → {formatCents(c.formulaOfferCents)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {cfg?.calculator.allowCustomValues && (
              <div className="row" style={{ marginTop: 10 }}>
                <Field label="Custom multiplier"><input style={{ width: 90 }} placeholder="0.72" value={customBpText} onChange={(e) => setCustomBpText(e.target.value)} /></Field>
                <Field label="Custom rate/sqft"><div style={{ width: 110 }}><CurrencyInput valueCents={customRateCents} onChange={setCustomRateCents} /></div></Field>
                <button className="btn small" onClick={addCustom} style={{ marginTop: 18 }}>Add custom scenario (marked CUSTOM)</button>
              </div>
            )}
            {selectedCell && (
              <div className="notice info" style={{ marginTop: 10 }}>
                Selected: {selectedCell.isCustom ? 'CUSTOM ' : ''}multiplier {formatBp(selectedCell.multiplierBp)} × rate {formatCents(selectedCell.repairRateCentsPerSqft, true)}/sqft —
                est. repairs {formatCents(selectedCell.estimatedRepairsCents)}, formula offer <strong>{formatCents(selectedCell.formulaOfferCents)}</strong>.
                Selection is a draft; nothing is saved until you freeze the run / save a recommendation.
              </div>
            )}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" onClick={saveRun}>❄ Save analysis run (freeze snapshot)</button>
              <button className="btn" disabled={!savedRun} title={savedRun ? '' : 'Save the run first'} onClick={() => setRecModal(true)}>
                Save recommendation from this run…
              </button>
            </div>
            {savedRun && <div className="notice ok small" style={{ marginTop: 8 }}>Run #{savedRun.runNumber} frozen. Later input changes create a new run; this one is immutable.</div>}
          </>
        )}
      </div>

      <div className="card">
        <h2>Archived analysis runs</h2>
        {(runs ?? []).length === 0 ? <p className="muted">No runs saved yet.</p> : (runs ?? []).map((r) => <RunView key={r.id} run={r} />)}
      </div>

      {recModal && savedRun && (
        <RecommendationModal run={savedRun} property={property} operatorId={operatorId}
          onClose={() => setRecModal(false)} />
      )}
    </div>
  );
}

function handleMatrixKeys(e: React.KeyboardEvent, bps: number[], rates: number[], bp: number, rate: number) {
  const bi = bps.indexOf(bp); const ri = rates.indexOf(rate);
  let target: [number, number] | null = null;
  if (e.key === 'ArrowRight' && bi < bps.length - 1) target = [bi + 1, ri];
  if (e.key === 'ArrowLeft' && bi > 0) target = [bi - 1, ri];
  if (e.key === 'ArrowDown' && ri < rates.length - 1) target = [bi, ri + 1];
  if (e.key === 'ArrowUp' && ri > 0) target = [bi, ri - 1];
  if (target) {
    e.preventDefault();
    const table = (e.target as HTMLElement).closest('table');
    const btn = table?.querySelectorAll<HTMLButtonElement>('button.cell')[target[1] * bps.length + target[0]];
    btn?.focus();
  }
}

function RunView({ run }: { run: AnalysisRun }) {
  const { data: rec } = useQuery(async () => run.recommendedOfferId ? repos.recommendedOffers.get(run.recommendedOfferId) : undefined, [run.recommendedOfferId], ['recommendedOffers']);
  return (
    <details className="script-item">
      <summary>
        <strong>Run #{run.runNumber}</strong> · {formatDateTime(run.createdAt)} · ARV {formatCents(run.selectedArvCents)} ({run.arvProvenance.evidenceStatus}) · {run.selectedSqft} sqft ({run.sqftProvenance.evidenceStatus})
        {run.selectedCell && <> · selected {formatBp(run.selectedCell.multiplierBp)} × {formatCents(run.selectedCell.repairRateCentsPerSqft, true)}/sqft</>}
        <span className="badge neutral" style={{ marginLeft: 6 }}>read-only</span>
      </summary>
      <p className="small muted">ARV source: {run.arvProvenance.sourceName || '—'} · Sqft source: {run.sqftProvenance.sourceName || '—'} · Config v{run.configurationVersion}</p>
      {run.warnings.length > 0 && <div className="notice warn small">{run.warnings.join(' ')}</div>}
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Rate \ Mult</th>{run.multiplierOptionsBp.map((bp) => <th key={bp} className="num">{formatBp(bp)}</th>)}</tr></thead>
          <tbody>
            {run.repairRateOptionsCents.map((rate) => (
              <tr key={rate}>
                <th>{formatCents(rate, true)}/sqft</th>
                {run.multiplierOptionsBp.map((bp) => {
                  const c = run.cells.find((x) => x.multiplierBp === bp && x.repairRateCentsPerSqft === rate);
                  const isSel = run.selectedCell?.multiplierBp === bp && run.selectedCell?.repairRateCentsPerSqft === rate;
                  return <td key={bp} className="num" style={isSel ? { fontWeight: 700, background: 'var(--accent-soft)' } : undefined}>{c ? formatCents(c.formulaOfferCents) : ''}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {run.cells.some((c) => c.isCustom) && (
        <p className="small">Custom cells: {run.cells.filter((c) => c.isCustom).map((c) => `${formatBp(c.multiplierBp)}×${formatCents(c.repairRateCentsPerSqft, true)}→${formatCents(c.formulaOfferCents)}`).join(', ')}</p>
      )}
      {rec && <p className="small"><strong>Recommendation:</strong> {formatCents(rec.recommendedAmountCents)} ({rec.reviewStatus}){rec.overrideReason && ` — override of ${formatCents(rec.selectedFormulaOfferCents)}: ${rec.overrideReason}`}</p>}
    </details>
  );
}

function RecommendationModal({ run, property, operatorId, onClose }: {
  run: AnalysisRun; property: Property; operatorId: string; onClose: () => void;
}) {
  // The formula amount comes from the FROZEN run's selected cell — never live UI state.
  const selectedCell: ScenarioCell | null = run.selectedCell
    ? run.cells.find((c) => c.multiplierBp === run.selectedCell!.multiplierBp
        && c.repairRateCentsPerSqft === run.selectedCell!.repairRateCentsPerSqft) ?? null
    : null;
  const formulaCents = selectedCell?.formulaOfferCents ?? null;
  const [amountText, setAmountText] = useState(formulaCents !== null ? String(formulaCents / 100) : '');
  const [overrideReason, setOverrideReason] = useState('');
  const [rationale, setRationale] = useState('');
  const [risks, setRisks] = useState('');
  const [reviewStatus, setReviewStatus] = useState<'DRAFT' | 'REVIEWED'>('DRAFT');
  const [econNotes, setEconNotes] = useState('');
  const [error, setError] = useState('');
  const amountCents = parseCurrencyToCents(amountText);
  const differs = formulaCents !== null && amountCents !== null && amountCents !== formulaCents;

  return (
    <Modal title="Save recommended offer" onClose={onClose}>
      {error && <div className="notice error" role="alert">{error}</div>}
      <p className="small muted">
        {selectedCell
          ? <>Selected formula offer: <strong>{formatCents(formulaCents)}</strong> ({formatBp(selectedCell.multiplierBp)} × {formatCents(selectedCell.repairRateCentsPerSqft, true)}/sqft{selectedCell.isCustom ? ', CUSTOM' : ''})</>
          : 'Manual recommendation — the frozen run has no selected cell.'}
      </p>
      <Field label="Recommended amount">
        <input inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
      </Field>
      {differs && (
        <Field label="Override reason (required — amount differs from selected formula offer)">
          <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
        </Field>
      )}
      <Field label="Rationale (required)"><textarea value={rationale} onChange={(e) => setRationale(e.target.value)} /></Field>
      <Field label="Unresolved risks"><textarea value={risks} onChange={(e) => setRisks(e.target.value)} /></Field>
      <Field label="Full-economics notes (optional)">
        <textarea value={econNotes} onChange={(e) => setEconNotes(e.target.value)} />
      </Field>
      <Field label="Review status">
        <select value={reviewStatus} onChange={(e) => setReviewStatus(e.target.value as 'DRAFT' | 'REVIEWED')}>
          <option value="DRAFT">DRAFT</option><option value="REVIEWED">REVIEWED</option>
        </select>
      </Field>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={async () => {
          if (amountCents === null) { setError('Enter a recommended amount.'); return; }
          try {
            await saveRecommendation({
              propertyId: property.id, analysisRunId: run.id,
              selectedFormulaOfferCents: formulaCents, recommendedAmountCents: amountCents,
              overrideReason, rationale, risks, reviewStatus, fullEconomicsNotes: econNotes, operatorId,
            });
            onClose();
          } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        }}>Save recommendation</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
