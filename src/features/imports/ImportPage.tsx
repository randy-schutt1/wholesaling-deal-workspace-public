import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useConfig, useQuery } from '../../app/hooks';
import { getConfig, updateConfig } from '../../services/configService';
import { repos } from '../../storage/repositories/repos';
import {
  IMPORT_FIELDS, blankImportDefaults, buildExistingIndex, commitImport, listXlsxSheets,
  parseCsvFile, parseXlsxSheet, prepareRows, suggestMapping, validateMapping,
  type ImportSourceDefaults, type ParsedSheet, type PreparedRow,
} from '../../services/importService';
import type { DuplicateDecision, ImportBatch, LeadChannel } from '../../domain/types';
import {
  CHANNEL_LABELS, LEAD_CHANNELS, PROPERTY_SOURCES, SOURCE_LABELS,
} from '../../domain/propertyList';
import { fetchCampaignFile, loadBundledCampaigns, type BundledCampaign } from '../../services/campaignCatalog';
import { formatDateTime } from '../../utils/util';
import { isEvidenceColumn } from '../../domain/importEvidence';
import { PRISTINE_RULES } from '../../domain/leadVerdict';
import { EmptyState } from '../../components/ui';

type Step = 'FILE' | 'SHEET' | 'MAP' | 'REVIEW' | 'RUNNING' | 'DONE';

/** Stable signature of a header set, used to remember mappings across imports. */
export function headerSignature(headers: string[]): string {
  return [...headers].map((h) => h.trim().toLowerCase()).sort().join('|');
}

const FIELD_GROUPS = ['Property', 'Owner / Seller', 'Agent', 'Lead source', 'Other'] as const;

export default function ImportPage() {
  const cfg = useConfig();
  const navigate = useNavigate();
  const op = cfg?.currentOperatorId ?? 'op-owner';
  const [step, setStep] = useState<Step>('FILE');
  const [filename, setFilename] = useState('');
  const [xlsxBuffer, setXlsxBuffer] = useState<ArrayBuffer | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [sheetName, setSheetName] = useState('');
  const [parsed, setParsed] = useState<ParsedSheet | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [defaults, setDefaults] = useState<ImportSourceDefaults>(blankImportDefaults());
  const [prepared, setPrepared] = useState<PreparedRow[]>([]);
  const [decisions, setDecisions] = useState<Map<number, DuplicateDecision>>(new Map());
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [result, setResult] = useState<ImportBatch | null>(null);
  const [enrichedCount, setEnrichedCount] = useState(0);
  const [includeRuleExcluded, setIncludeRuleExcluded] = useState(false);
  const [ruleExcludedDone, setRuleExcludedDone] = useState(0);
  const [error, setError] = useState('');

  const { data: batches } = useQuery(async () =>
    (await repos.importBatches.getAll()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [], ['importBatches']);
  const { data: campaigns } = useQuery(loadBundledCampaigns, [], []);

  /**
   * Load a bundled list straight into the mapping step with its known-good settings.
   * Deliberately stops at MAP rather than importing: the operator reviews the mapping and
   * the preview exactly as they would for a file of their own.
   */
  const onBundled = async (c: BundledCampaign) => {
    setError('');
    try {
      const file = await fetchCampaignFile(c);
      const p = await parseCsvFile(file);
      setFilename(c.file); setSheetName(''); setParsed(p);
      setMapping(Object.keys(c.mapping).length > 0 ? c.mapping : suggestMapping(p.headers));
      setDefaults({ ...c.defaults, listName: c.defaults.listName || c.file });
      setStep('MAP');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const onFile = async (file: File) => {
    setError(''); setFilename(file.name);
    try {
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        const buffer = await file.arrayBuffer();
        const sheets = listXlsxSheets(buffer);
        setXlsxBuffer(buffer); setSheetNames(sheets);
        if (sheets.length === 1) { await chooseSheet(buffer, sheets[0], file.name); } else { setStep('SHEET'); }
      } else if (/\.csv$/i.test(file.name)) {
        const p = await parseCsvFile(file);
        setParsed(p); setSheetName('');
        await applyRemembered(p.headers, file.name);
        setStep('MAP');
      } else {
        setError('Unsupported file type — choose a .csv or .xlsx file.');
      }
    } catch (e) { setError(`Could not parse the file: ${e instanceof Error ? e.message : String(e)}`); }
  };

  const chooseSheet = async (buffer: ArrayBuffer, name: string, fname = filename) => {
    const p = parseXlsxSheet(buffer, name);
    setParsed(p); setSheetName(name);
    await applyRemembered(p.headers, fname);
    setStep('MAP');
  };

  /** Prefer what the operator saved for this header set; otherwise suggest. */
  const applyRemembered = async (headers: string[], fname: string) => {
    const config = await getConfig();
    const sig = headerSignature(headers);
    setMapping(config.savedImportMappings?.[sig] ?? suggestMapping(headers));
    const saved = config.savedImportDefaults?.[sig];
    setDefaults({
      ...blankImportDefaults(),
      ...(saved as Partial<ImportSourceDefaults> | undefined),
      // The list name defaults to the file, but a remembered campaign is kept.
      listName: saved?.listName || fname,
    });
  };

  // Key information only (D-131): the mapped columns are shown; every other column is collapsed,
  // and of those only evidence a reader uses is kept on import.
  const mappedHeaders = (parsed?.headers ?? []).filter((h) => mapping[h]);
  const otherHeaders = (parsed?.headers ?? []).filter((h) => !mapping[h]);
  const evidenceHeaders = otherHeaders.filter(isEvidenceColumn);
  const renderMappingRow = (h: string) => (
    <tr key={h}>
      <td><strong>{h}</strong></td>
      <td>
        <select aria-label={`Mapping for ${h}`} value={mapping[h] ?? ''}
          onChange={(e) => setMapping({ ...mapping, [h]: e.target.value })}>
          <option value="">— not a key field —</option>
          {FIELD_GROUPS.map((g) => (
            <optgroup key={g} label={g}>
              {IMPORT_FIELDS.filter((f) => f.group === g).map((f) => (
                <option key={f.key} value={f.key}>{f.label}{f.required ? ' *' : ''}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </td>
      <td className="small muted">{(parsed?.rows ?? []).slice(0, 3).map((r) => r[h]).filter(Boolean).join(' · ') || '—'}</td>
    </tr>
  );
  const problems = useMemo(() => validateMapping(mapping, defaults), [mapping, defaults]);
  const blocking = problems.filter((p) => p.level === 'ERROR');

  const toReview = async () => {
    if (!parsed) return;
    const existing = buildExistingIndex(await repos.properties.getAll());
    const rows = prepareRows(parsed.rows, mapping, existing, defaults);
    setPrepared(rows);
    const d = new Map<number, DuplicateDecision>();
    for (const r of rows) {
      if (r.errors.length === 0 && (r.duplicateOfExistingId || r.duplicateOfRowIndex !== null)) {
        d.set(r.rowIndex, {
          rowIndex: r.rowIndex, normalizedAddressKey: r.normalizedKey,
          existingPropertyId: r.duplicateOfExistingId,
          // Enrich by default: the record already exists, and the new list finding it is
          // information worth keeping rather than discarding.
          decision: 'MERGE_BLANK_FIELDS', reason: '',
        });
      }
    }
    setDecisions(d);
    setStep('REVIEW');
  };

  const run = async () => {
    if (!parsed) return;
    setStep('RUNNING');
    try {
      const { batch, enrichedIds, ruleExcludedCount } = await commitImport({
        filename, sheetName, mapping, prepared, defaults,
        decisions: [...decisions.values()], operatorId: op,
        onProgress: (done, total) => setProgress([done, total]),
        includeRuleExcluded,
      });
      setResult(batch);
      setEnrichedCount(enrichedIds.length);
      setRuleExcludedDone(ruleExcludedCount);
      const config = await getConfig();
      const sig = headerSignature(parsed.headers);
      await updateConfig({
        savedImportMappings: { ...(config.savedImportMappings ?? {}), [sig]: mapping },
        savedImportDefaults: {
          ...(config.savedImportDefaults ?? {}),
          [sig]: { ...defaults } as unknown as Record<string, string>,
        },
      });
      setStep('DONE');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStep('REVIEW');
    }
  };

  const duplicates = prepared.filter((r) => r.errors.length === 0 && (r.duplicateOfExistingId || r.duplicateOfRowIndex !== null));
  const errorRows = prepared.filter((r) => r.errors.length > 0);
  const warnRows = prepared.filter((r) => r.errors.length === 0 && r.warnings.length > 0);
  const newRows = prepared.filter((r) => r.errors.length === 0 && !r.duplicateOfExistingId && r.duplicateOfRowIndex === null);
  // The lead rules (D-135): a new row that fails them is not created unless the operator asks.
  const ruleRows = newRows.filter((r) => r.ruleExclusion);
  const cleanRows = includeRuleExcluded ? newRows : newRows.filter((r) => !r.ruleExclusion);
  const ruleTally = [...ruleRows.reduce((m, r) => m.set(r.ruleExclusion!.deadReason, (m.get(r.ruleExclusion!.deadReason) ?? 0) + 1), new Map<string, number>())]
    .sort((a, b) => b[1] - a[1]);
  const decisionCount = (kind: DuplicateDecision['decision']) =>
    [...decisions.values()].filter((d) => d.decision === kind).length;

  /** Warning text → how many rows raised it, so a systemic gap reads as one line. */
  const warningTally = useMemo(() => {
    const tally = new Map<string, number>();
    for (const r of warnRows) for (const w of r.warnings) tally.set(w, (tally.get(w) ?? 0) + 1);
    return [...tally.entries()].sort((a, b) => b[1] - a[1]);
  }, [warnRows]);

  const setDefault = (patch: Partial<ImportSourceDefaults>) => setDefaults({ ...defaults, ...patch });

  return (
    <div className="content">
      <h1>Import properties</h1>
      <p className="muted small">
        Upload → describe the list → map columns → validate → resolve duplicates → preview → import.
        Original files are never modified. Only key information comes in: the columns you map, plus
        any column the workspace reads as evidence (distress indicators, case status, auction dates,
        a list’s estimates).
      </p>
      {error && <div className="notice error" role="alert">{error}</div>}

      {step === 'FILE' && (
        <>
          <div className="card">
            <h2>1. Choose a file</h2>
            <input type="file" accept=".csv,.xlsx,.xls" aria-label="Choose CSV or XLSX file"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); }} />
          </div>
          {(campaigns ?? []).length > 0 && (
            <div className="card">
              <h2>Or start from a prepared campaign</h2>
              <p className="small muted">
                Lists that ship with the workspace, with their column mapping and provenance
                already filled in. You still review the mapping and the preview before anything
                is written.
              </p>
              {(campaigns ?? []).map((c) => (
                <div key={c.id} className="row" style={{ alignItems: 'flex-start', gap: 12, marginTop: 8 }}>
                  <button className="btn" onClick={() => void onBundled(c)}>Use this list</button>
                  <div>
                    <strong>{c.label}</strong>
                    <div className="small muted">{c.description}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {step === 'SHEET' && (
        <div className="card">
          <h2>2. Select worksheet — {filename}</h2>
          <div className="row">
            {sheetNames.map((n) => (
              <button key={n} className="btn" onClick={() => xlsxBuffer && void chooseSheet(xlsxBuffer, n)}>{n}</button>
            ))}
          </div>
        </div>
      )}

      {step === 'MAP' && parsed && (
        <>
          <div className="card">
            <h2>3. About this list</h2>
            <p className="small muted">
              Set once for the whole file. Most lead lists carry no channel or campaign column,
              and a county export names no state — this is what lets you ask later which lists
              actually produced deals. A row that maps its own value always overrides these.
            </p>
            <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
              <label>Channel
                <select aria-label="Channel" value={defaults.channel}
                  onChange={(e) => setDefault({ channel: e.target.value as LeadChannel })}>
                  {LEAD_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
                </select>
              </label>
              <label>Lead source
                <input list="lead-source-options" aria-label="Lead source" value={defaults.leadSource}
                  onChange={(e) => setDefault({ leadSource: e.target.value })}
                  placeholder="e.g. Code Violation List" />
                <datalist id="lead-source-options">
                  {PROPERTY_SOURCES.map((sKey) => <option key={sKey} value={SOURCE_LABELS[sKey]} />)}
                </datalist>
              </label>
              <label>Campaign
                <input aria-label="Campaign" value={defaults.campaign}
                  onChange={(e) => setDefault({ campaign: e.target.value })}
                  placeholder="e.g. PBC Campaign #1 — Code Violations" />
              </label>
              <label>List name
                <input aria-label="List name" value={defaults.listName}
                  onChange={(e) => setDefault({ listName: e.target.value })} />
              </label>
              <label>Source date
                <input type="date" aria-label="Source date" value={defaults.sourceDate}
                  onChange={(e) => setDefault({ sourceDate: e.target.value })} />
              </label>
              <label>Market
                <input aria-label="Market" value={defaults.market}
                  onChange={(e) => setDefault({ market: e.target.value })} placeholder="e.g. Palm Beach County" />
              </label>
              <label>Default state
                <input aria-label="Default state" value={defaults.defaultState} maxLength={2}
                  onChange={(e) => setDefault({ defaultState: e.target.value.toUpperCase() })}
                  placeholder="FL" style={{ width: 70 }} />
              </label>
              <label>Owner name format
                <select aria-label="Owner name format" value={defaults.ownerNameOrder}
                  onChange={(e) => setDefault({ ownerNameOrder: e.target.value as 'FIRST_LAST' | 'LAST_FIRST' })}>
                  <option value="FIRST_LAST">First Last (John A Smith)</option>
                  <option value="LAST_FIRST">Last First (SMITH JOHN A) — county records</option>
                </select>
              </label>
              <label>Default county
                <input aria-label="Default county" value={defaults.defaultCounty}
                  onChange={(e) => setDefault({ defaultCounty: e.target.value })}
                  placeholder="Palm Beach" />
              </label>
              {/* Only fills rows the file left untyped. A vacant-land list names no type on
                  any row, and LAND is what keeps a parcel out of the house analysis. */}
              <label>Default property type
                <select aria-label="Default property type" value={defaults.defaultPropertyType}
                  onChange={(e) => setDefault({
                    defaultPropertyType: e.target.value as ImportSourceDefaults['defaultPropertyType'],
                  })}>
                  <option value="">From the file only</option>
                  <option value="SINGLE_FAMILY">Single family</option>
                  <option value="MULTI_FAMILY">Multi-family</option>
                  <option value="CONDO">Condo</option>
                  <option value="TOWNHOUSE">Townhouse</option>
                  <option value="MOBILE_HOME">Mobile home</option>
                  <option value="LAND">Land</option>
                </select>
              </label>
              <label style={{ flex: '1 1 320px' }}>Source URL / citation
                <input aria-label="Source URL or citation" value={defaults.sourceUrlOrReference}
                  onChange={(e) => setDefault({ sourceUrlOrReference: e.target.value })} />
              </label>
            </div>
          </div>

          <div className="card">
            <h2>4. Map columns — {filename}{sheetName ? ` / ${sheetName}` : ''}</h2>
            <p className="small muted">
              {parsed.rows.length} data rows · {mappedHeaders.length} key columns mapped.
              Only key information is imported: the mapped columns, plus any other column this
              workspace reads as evidence (a distress indicator, a case status, an auction date).
            </p>
            {problems.map((p, i) => (
              <div key={i} className={`notice ${p.level === 'ERROR' ? 'error' : 'warn'}`}>{p.message}</div>
            ))}
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Source column</th><th>Maps to</th><th>First values</th></tr></thead>
                <tbody>
                  {mappedHeaders.map(renderMappingRow)}
                </tbody>
              </table>
            </div>
            {otherHeaders.length > 0 && (
              <details style={{ marginTop: 10 }}>
                <summary className="small">
                  {otherHeaders.length} other column{otherHeaders.length === 1 ? '' : 's'} — not imported
                  {evidenceHeaders.length > 0 && `, except ${evidenceHeaders.length} kept as evidence`}
                </summary>
                {evidenceHeaders.length > 0 && (
                  <p className="small muted">Kept as evidence: {evidenceHeaders.join(', ')}</p>
                )}
                <p className="small muted">Map one of these to a field if it is key information for this list.</p>
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>Source column</th><th>Maps to</th><th>First values</th></tr></thead>
                    <tbody>{otherHeaders.map(renderMappingRow)}</tbody>
                  </table>
                </div>
              </details>
            )}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" disabled={blocking.length > 0} onClick={toReview}>Validate &amp; review →</button>
              <button className="btn" onClick={() => setStep('FILE')}>Start over</button>
            </div>
          </div>
        </>
      )}

      {step === 'REVIEW' && (
        <div>
          <div className="card">
            <h2>5. Preview — what this import will do</h2>
            <div className="row">
              <span className="badge verified">✓ {cleanRows.length} new properties</span>
              <span className="badge reported">◆ {duplicates.length} already in the workspace</span>
              <span className="badge dead">✕ {errorRows.length} invalid rows (reported, never silently dropped)</span>
              {ruleRows.length > 0 && (
                <span className="badge estimated" data-testid="rule-excluded-count">
                  ⊘ {ruleRows.length} fail the lead rules{includeRuleExcluded ? ' (importing anyway)' : ' — not imported'}
                </span>
              )}
            </div>
            {ruleRows.length > 0 && (
              <details style={{ marginTop: 8 }} open>
                <summary>
                  {ruleRows.length} new lead{ruleRows.length === 1 ? '' : 's'} fail the lead rules
                  (estimated equity {PRISTINE_RULES.minEquityPercent}%+ or unknown, auction not already past,
                  not sold, not rejected by the list): {ruleTally.map(([reason, n]) => `${reason} (${n})`).join(' · ')}
                </summary>
                <ul>
                  {ruleRows.slice(0, 200).map((r) => (
                    <li key={r.rowIndex} className="small">Row {r.rowIndex + 1} — {r.mapped.address1 || '(no address)'}: {r.ruleExclusion!.reason}</li>
                  ))}
                </ul>
                <label className="small">
                  <input type="checkbox" checked={includeRuleExcluded} onChange={(e) => setIncludeRuleExcluded(e.target.checked)} />
                  {' '}Import these anyway
                </label>
              </details>
            )}
            <p className="small muted" style={{ marginTop: 8 }}>
              Duplicates default to <strong>enrich</strong>: the existing record keeps every value it
              already has, gains only the ones it was missing, and records this list as an
              additional lead source. Nothing already in the workspace is overwritten.
            </p>
            {warningTally.length > 0 && (
              <details style={{ marginTop: 8 }} open>
                <summary>Missing or unusual data in {warnRows.length} rows (not blocking)</summary>
                <ul>
                  {warningTally.map(([msg, n]) => <li key={msg} className="small">{n} row{n === 1 ? '' : 's'}: {msg}</li>)}
                </ul>
              </details>
            )}
            {errorRows.length > 0 && (
              <details style={{ marginTop: 8 }}>
                <summary>Invalid rows ({errorRows.length}) — these will not be imported</summary>
                <ul>
                  {errorRows.slice(0, 100).map((r) => (
                    <li key={r.rowIndex} className="small">Row {r.rowIndex + 1}: {r.errors.join(' ')}</li>
                  ))}
                  {errorRows.length > 100 && <li className="small muted">…and {errorRows.length - 100} more (all listed in the import report).</li>}
                </ul>
              </details>
            )}
          </div>

          {duplicates.length > 0 && (
            <div className="card">
              <h3>6. Duplicate decisions</h3>
              <p className="small muted">Matched on parcel number where the file supplies one, otherwise on normalized street + ZIP + unit.</p>
              <div className="row" style={{ marginBottom: 8 }}>
                <button className="btn" onClick={() => setDecisions(new Map([...decisions].map(([k, d]) => [k, { ...d, decision: 'MERGE_BLANK_FIELDS' }])))}>Enrich all</button>
                <button className="btn" onClick={() => setDecisions(new Map([...decisions].map(([k, d]) => [k, { ...d, decision: 'SKIP' }])))}>Skip all</button>
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>Row</th><th>Address</th><th>Matched on</th><th>Duplicate of</th><th>Decision</th><th>Reason (for import-as-separate)</th></tr></thead>
                  <tbody>
                    {duplicates.slice(0, 1000).map((r) => {
                      const d = decisions.get(r.rowIndex)!;
                      return (
                        <tr key={r.rowIndex}>
                          <td>{r.rowIndex + 1}</td>
                          <td>{r.mapped.address1} {r.mapped.unit} · {r.mapped.zip || '(no ZIP)'}</td>
                          <td className="small">{r.duplicateMatchedOn === 'APN' ? 'Parcel number' : 'Address'}</td>
                          <td className="small">{r.duplicateOfExistingId ? 'existing property' : `row ${(r.duplicateOfRowIndex ?? 0) + 1} in this file`}</td>
                          <td>
                            <select aria-label={`Decision for row ${r.rowIndex + 1}`} value={d.decision}
                              onChange={(e) => setDecisions(new Map(decisions).set(r.rowIndex, { ...d, decision: e.target.value as DuplicateDecision['decision'] }))}>
                              <option value="MERGE_BLANK_FIELDS">Enrich {r.duplicateOfExistingId ? 'existing record' : 'first occurrence in this file'}</option>
                              <option value="SKIP">Skip</option>
                              <option value="IMPORT_SEPARATE">Import as separate (reason required)</option>
                            </select>
                          </td>
                          <td>
                            <input aria-label={`Reason for row ${r.rowIndex + 1}`} value={d.reason} disabled={d.decision !== 'IMPORT_SEPARATE'}
                              onChange={(e) => setDecisions(new Map(decisions).set(r.rowIndex, { ...d, reason: e.target.value }))} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {duplicates.length > 200 && (
                  <p className="small muted">Showing the first 200 of {duplicates.length}. Use “Enrich all” / “Skip all” to decide the rest.</p>
                )}
              </div>
            </div>
          )}

          <div className="card">
            <h3>7. Confirm</h3>
            <p>
              Create <strong>{cleanRows.length + decisionCount('IMPORT_SEPARATE')}</strong> new properties,
              enrich <strong>{decisionCount('MERGE_BLANK_FIELDS')}</strong> existing,
              skip <strong>{decisionCount('SKIP')}</strong>,
              and report <strong>{errorRows.length}</strong> invalid rows.
              New records start at stage RESEARCH, channel <strong>{CHANNEL_LABELS[defaults.channel]}</strong>,
              lead source <strong>{defaults.leadSource || '(per row)'}</strong>.
            </p>
            <div className="row">
              <button className="btn primary"
                disabled={[...decisions.values()].some((d) => d.decision === 'IMPORT_SEPARATE' && !d.reason.trim())}
                onClick={run}>Confirm &amp; import</button>
              <button className="btn" onClick={() => setStep('MAP')}>← Back to mapping</button>
            </div>
          </div>
        </div>
      )}

      {step === 'RUNNING' && (
        <div className="card"><h2>Importing…</h2><p>{progress[0]} of {progress[1]} rows written. Please keep this tab open.</p></div>
      )}

      {step === 'DONE' && result && (
        <div className="card">
          <h2>Import complete — {result.originalFilename}</h2>
          <div className="notice ok">
            Created {result.importedCount} · enriched {enrichedCount} ({result.mergedCount} rows) ·
            skipped {result.skippedCount} · invalid {result.errorCount}
            {ruleExcludedDone > 0 && ` · ${ruleExcludedDone} not imported because they fail the lead rules`}
          </div>
          {result.validationErrors.length > 0 && (
            <details><summary>Invalid rows ({result.validationErrors.length})</summary>
              <ul>{result.validationErrors.map((e, i) => <li key={i} className="small">Row {e.rowIndex + 1}: {e.message}</li>)}</ul>
            </details>
          )}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn primary" onClick={() => navigate('/properties')}>Go to properties</button>
            <button className="btn" onClick={() => { setStep('FILE'); setResult(null); setPrepared([]); setEnrichedCount(0); setIncludeRuleExcluded(false); setRuleExcludedDone(0); }}>Import another file</button>
          </div>
        </div>
      )}

      <div className="card">
        <h2>Import history</h2>
        {(batches ?? []).length === 0 ? <EmptyState title="No imports yet" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>When</th><th>File</th><th>Sheet</th><th className="num">Rows</th><th className="num">Created</th><th className="num">Enriched</th><th className="num">Skipped</th><th className="num">Invalid</th></tr></thead>
              <tbody>
                {(batches ?? []).map((b) => (
                  <tr key={b.id}>
                    <td className="small">{formatDateTime(b.createdAt)}</td>
                    <td>{b.originalFilename}</td><td>{b.sheetName || '—'}</td>
                    <td className="num">{b.totalRows}</td><td className="num">{b.importedCount}</td>
                    <td className="num">{b.mergedCount}</td><td className="num">{b.skippedCount}</td><td className="num">{b.errorCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
