import { useRef, useState } from 'react';
import { useConfig } from '../../app/hooks';
import { getConfig, updateConfig } from '../../services/configService';
import { seedDemoData } from '../../seed/seed';
import { REFERENCE_PROPERTY_COUNT, seedReferenceProperties } from '../../seed/propertiesReferenceDemo';
import { DEMO_REALTOR_COUNT, seedDemoRealtors } from '../../seed/realtorsDemo';
import { applyResearchEnrichment } from '../../services/researchEnrichmentService';
import { backfillLegacyLeadSources } from '../../services/leadSourceService';
import { clearAllWithBackup, exportBackupToFile, exportPropertiesCsv, restoreFromText } from '../../services/dataService';
import { resolveOptions } from '../../domain/calculator';
import {
  ASSIGNMENT_FEE_DEFAULT_BP, ASSIGNMENT_FEE_MAX_BP, COST_RATE_MAX_BP, MULTIPLIER_MAX_BP, MULTIPLIER_MIN_BP, REPAIR_RATE_MAX_CENTS,
  SECOND_CLOSING_COST_DEFAULT_BP, TRANSACTIONAL_FUNDING_FEE_DEFAULT_CENTS, resolveDealDefaults,
} from '../../domain/dealMath';
import { formatBp, formatCents } from '../../domain/money';
import type { AppConfiguration, CalcOptionConfig, Operator } from '../../domain/types';
import { ConfirmDialog, Field } from '../../components/ui';
import { formatDateTime } from '../../utils/util';
import { StorageDurability } from './StorageDurability';
import SnapshotFolder from './SnapshotFolder';
import CloudSnapshots from './CloudSnapshots';
import CallerNameSettings from './CallerNameSettings';
import StreetViewBackfill from './StreetViewBackfill';
import DistressDerivation from './DistressDerivation';

export default function SettingsPage() {
  const cfg = useConfig();
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  /**
   * Normal / Advanced / Admin (D-086).
   *
   * One flat page put "Add sample records" and "Clear all data" in the same scroll as the
   * operator's own phone number, which made routine configuration feel like maintenance and
   * maintenance feel routine. Nothing was removed and nothing is access control — this is
   * about what is in front of someone who came here to change a fee.
   */
  const [level, setLevel] = useState<'normal' | 'advanced' | 'admin'>('normal');
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  if (!cfg) return null;

  /**
   * Every settings write goes through here so a failure is seen (D-073).
   *
   * These were `void updateConfig(...)`: the promise was dropped, so a write that never
   * reached IndexedDB left the typed value sitting on screen looking saved. Settings are
   * exactly where that is worst — the value looks right, and the next deal is calculated
   * with the old one.
   */
  const applyConfig = (patch: Partial<AppConfiguration>, what: string) => {
    void updateConfig(patch).then(
      () => { setErr(''); },
      (e: unknown) => setErr(`${what} was not saved: ${e instanceof Error ? e.message : String(e)}`),
    );
  };

  const setOperator = (i: number, patch: Partial<Operator>) => {
    const operators = cfg.operators.map((o, idx) => (idx === i ? { ...o, ...patch } : o));
    applyConfig({ operators }, 'Operator details');
  };

  const setListField = (key: 'markets' | 'campaigns' | 'deadReasons', text: string) => {
    applyConfig({ [key]: text.split('\n').map((x) => x.trim()).filter(Boolean) }, 'That list');
  };

  return (
    <div className="content">
      <h1>Settings</h1>
      <div className="tabs settings-levels" role="tablist" aria-label="Settings detail">
        {([
          ['normal', 'Everyday', 'What you change while working'],
          ['advanced', 'Advanced', 'Configuration that shapes the maths and the storage'],
          ['admin', 'Admin', 'Maintenance, backfills and destructive operations'],
        ] as const).map(([key, label, hint]) => (
          <button
            key={key} type="button" role="tab" aria-selected={level === key} title={hint}
            className={level === key ? 'active' : ''} onClick={() => setLevel(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {msg && <div className="notice ok" role="status">{msg}</div>}
      {err && <div className="notice error" role="alert">{err}</div>}

      {level === 'normal' && (<>
      {/* Whether the workspace is mirrored is the first thing worth knowing here, and it is
          the check that found this browser signed out (D-086). The folder and durability
          controls stay under Advanced; this is the account and its status. */}
      <CloudSnapshots />
      <CallerNameSettings cfg={cfg} />
      <div className="card">
        <h2>Operators</h2>
        <p className="small muted">
          Local labels for V1 — this is not authentication. The selected operator stamps who entered each value.
          A real name here is what a script says for {'{your name}'} when no account name applies; “Owner” and
          “Spouse” are placeholders and are never read out.
        </p>
        {cfg.operators.map((o, i) => (
          <div className="grid3" key={o.id} style={{ marginBottom: 8 }}>
            <Field label={`Operator ${i + 1} name`}><input value={o.name} onChange={(e) => setOperator(i, { name: e.target.value })} /></Field>
            <Field label="Phone (used in email templates)"><input value={o.phone} onChange={(e) => setOperator(i, { phone: e.target.value })} /></Field>
            <Field label="Email (used in email templates)"><input value={o.email} onChange={(e) => setOperator(i, { email: e.target.value })} /></Field>
          </div>
        ))}
      </div>

      </>)}
      {level === 'normal' && (<>
      <DealDefaultsSettings />
      </>)}
      {level === 'advanced' && (<>
      <CalculatorSettings />

      </>)}
      {level === 'normal' && (<>
      <div className="card">
        <h2>Markets, campaigns, dead reasons</h2>
        <div className="grid3">
          <Field label="Markets (one per line)">
            <textarea defaultValue={cfg.markets.join('\n')} onBlur={(e) => setListField('markets', e.target.value)} />
          </Field>
          <Field label="Campaigns (one per line)">
            <textarea defaultValue={cfg.campaigns.join('\n')} onBlur={(e) => setListField('campaigns', e.target.value)} />
          </Field>
          <Field label="Dead reasons (one per line)">
            <textarea defaultValue={cfg.deadReasons.join('\n')} onBlur={(e) => setListField('deadReasons', e.target.value)} />
          </Field>
        </div>
      </div>

      </>)}
      <div className="card">
        <h2>Data — backup, export, restore, clear</h2>
        <div className="notice warn small">
          IndexedDB is this browser's immediate/offline copy. When cloud sync is signed in,
          saved records are also mirrored to your private Supabase workspace. Neither copy is
          field-encrypted beyond its platform protections. Manual exports remain an extra safeguard.
          Last backup: <strong>{cfg.lastBackupAt ? formatDateTime(cfg.lastBackupAt) : 'never'}</strong>.
        </div>
        {level === 'advanced' && (<>
        <StorageDurability />
        <SnapshotFolder />
        </>)}
        <div className="row">
          <button className="btn primary" onClick={async () => { await exportBackupToFile(); setMsg('Backup exported.'); }}>⭳ Export full JSON backup</button>
          <button className="btn" onClick={() => exportPropertiesCsv()}>Export properties CSV</button>
          {level !== 'normal' && (
            <button className="btn" onClick={() => fileRef.current?.click()}>Restore from backup…</button>
          )}
          <input ref={fileRef} type="file" accept=".json" style={{ display: 'none' }} aria-label="Restore backup file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const text = await f.text();
              setConfirmRestore(text);
              e.target.value = '';
            }} />
          {level === 'admin' && (
            <button className="btn danger" onClick={() => setConfirmClear(true)}>Clear all data…</button>
          )}
        </div>
      </div>

      {level === 'normal' && (<>
      <div className="card">
        <h2>Workspace</h2>
        <p className="small muted">
          One workspace. This browser keeps an offline copy; signed-in cloud sync mirrors it to
          your other browsers. The name is a label shown in the sidebar and exported backups.
        </p>
        <Field label="Workspace name">
          <input defaultValue={cfg.workspaceName ?? 'Zillow Wholesale List'}
            onBlur={(e) => applyConfig({ workspaceName: e.target.value.trim() || 'Zillow Wholesale List' }, 'Workspace name')} />
        </Field>
        <details style={{ marginTop: 10 }}>
          <summary className="small">Testing utilities</summary>
          <p className="small muted" style={{ marginTop: 6 }}>
            Adds three fictional records for trying the workflow. They are ordinary properties —
            delete them like any other.
          </p>
          <button className="btn small" onClick={async () => {
            await seedDemoData(cfg.currentOperatorId || 'op-owner');
            setMsg('Sample records added.');
          }}>Add sample records</button>
          <p className="small muted" style={{ marginTop: 10 }}>
            Adds {REFERENCE_PROPERTY_COUNT} fictional records carried through to a draft
            recommendation, so the Properties table shows populated Est. Offer, Est. Fee, ARV,
            repair and days-on-market columns. Every value is stamped ESTIMATED with the source
            &ldquo;Fictional demo data&rdquo;. Skips any address already present.
          </p>
          <button className="btn small" onClick={async () => {
            const { added, skipped } = await seedReferenceProperties(cfg.currentOperatorId || 'op-owner');
            setMsg(`Reference set: ${added} added${skipped ? `, ${skipped} already present` : ''}.`);
          }}>Add reference property set</button>
          <p className="small muted" style={{ marginTop: 10 }}>
            Applies the bundled Zillow candidate comps, estimated ARV, repair allowance, and
            draft recommendations to the 28-property list. Downloads a backup first and refuses
            to run twice.
          </p>
          <button className="btn small" onClick={async () => {
            try {
              const status = await applyResearchEnrichment();
              setMsg(`Research applied to ${status.appliedProperties} properties.`);
            } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
          }}>Add comps &amp; recommendations</button>
          <p className="small muted" style={{ marginTop: 10 }}>
            Adds {DEMO_REALTOR_COUNT} fictional agents with varying amounts recorded — some with
            full working preferences, some with almost nothing — and links the first two to
            whatever properties exist. Every phone number is in the 555 range and every domain
            is <code>.invalid</code>, so no seed record can reach a real person. Skips any agent
            already present.
          </p>
          <button className="btn small" onClick={async () => {
            const { added, skipped } = await seedDemoRealtors(cfg.currentOperatorId || 'op-owner');
            setMsg(`Demo realtors: ${added} added${skipped ? `, ${skipped} already present` : ''}.`);
          }}>Add demo realtors</button>
        </details>
      </div>

      </>)}
      {level === 'advanced' && (<>
      <div className="card">
        <h2>Saved import mappings</h2>
        <p className="small muted">
          Column mappings and list settings are remembered per header layout and pre-applied on
          the next import of a matching file. Currently saved:{' '}
          <strong>{Object.keys(cfg.savedImportMappings ?? {}).length}</strong>.
        </p>
        <button className="btn small" disabled={Object.keys(cfg.savedImportMappings ?? {}).length === 0}
          onClick={() => applyConfig({ savedImportMappings: {}, savedImportDefaults: {} }, 'Saved import mappings')}>Clear saved mappings</button>
      </div>

      </>)}
      {level === 'admin' && (<>
      <div className="card">
        <h2>Lead source history</h2>
        <p className="small muted">
          Properties added before lead provenance existed carry a single source string and no
          source history. This gives each of them one source record built only from what they
          already say — their source, campaign and originating import. Nothing is invented: a
          record whose source does not imply a channel stays <strong>Unknown</strong>. Safe to
          run more than once; a property that already has history is left alone.
        </p>
        <button className="btn small" onClick={async () => {
          setErr(''); setMsg('');
          try {
            const r = await backfillLegacyLeadSources(cfg.currentOperatorId || 'op-owner');
            setMsg(`Lead source history: ${r.created} record${r.created === 1 ? '' : 's'} created, `
              + `${r.skipped} already had history (${r.examined} properties examined).`);
          } catch (e) {
            setErr(e instanceof Error ? e.message : String(e));
          }
        }}>Backfill lead source history</button>
      </div>

      </>)}
      {level === 'admin' && (<>
      <StreetViewBackfill />
      <DistressDerivation />

      </>)}
      {level === 'advanced' && (<>
      <div className="card">
        <h2>Legal / compliance notice</h2>
        <Field label="Shown on first use and in the footer">
          <textarea rows={4} defaultValue={cfg.legalNotice} onBlur={(e) => applyConfig({ legalNotice: e.target.value }, 'Legal notice')} />
        </Field>
        <h3>Evidence-status help</h3>
        <ul className="small">
          <li><strong>VERIFIED</strong> — confirmed by a named authoritative or documentary source (e.g. county record).</li>
          <li><strong>REPORTED</strong> — stated by a seller, agent, buyer or other person; not independently confirmed.</li>
          <li><strong>ESTIMATED</strong> — operator, contractor, model, or calculation estimate.</li>
          <li><strong>UNKNOWN</strong> — not available or not yet resolved. Missing information stays blank; the app never invents it.</li>
        </ul>
      </div>

      </>)}
      {confirmClear && (
        <ConfirmDialog title="Clear all data" confirmWord="CLEAR"
          scope="This deletes EVERY record in this workspace: properties, contacts, calls, analyses, offers, scripts, templates, follow-ups, timeline, imports and settings. A full JSON backup downloads automatically first, so the action is recoverable via restore."
          onConfirm={async () => {
            await clearAllWithBackup();
            setConfirmClear(false);
            setMsg('All data cleared. A pre-clear backup was downloaded.');
          }}
          onClose={() => setConfirmClear(false)} />
      )}
      {confirmRestore !== null && (
        <ConfirmDialog title="Restore from backup" confirmWord="RESTORE"
          scope="This validates the file (type, schema version, counts, referential integrity, checksum) and then REPLACES all current data. A backup of the current data downloads automatically first. If validation fails, nothing changes."
          onConfirm={async () => {
            try {
              await restoreFromText(confirmRestore);
              setMsg('Restore complete. A pre-restore backup was downloaded.');
              setErr('');
            } catch (e) {
              setErr(e instanceof Error ? e.message : String(e));
            }
            setConfirmRestore(null);
          }}
          onClose={() => setConfirmRestore(null)} />
      )}
    </div>
  );
}

/**
 * Starting numbers for a new deal (owner, 2026-09-07). Each deal's card still edits its own
 * copy; this is what a deal opens with. Saved into `dealDefaults.global`; per-market overrides
 * keep working underneath but are not exposed here.
 */
function DealDefaultsSettings() {
  const cfg = useConfig();
  const [err, setErr] = useState('');
  if (!cfg) return null;
  const d = resolveDealDefaults(cfg.dealDefaults, '');
  // Read the stored config at save time rather than spreading the rendered copy: leaving a
  // second field on the way out of the page fires its blur too, and a stale spread there
  // would silently put the first field back to what it was.
  const save = async (patch: Partial<typeof d>) => {
    try {
      setErr('');
      const fresh = await getConfig();
      const current = resolveDealDefaults(fresh.dealDefaults, '');
      const changed = (Object.keys(patch) as (keyof typeof d)[]).some((k) => patch[k] !== current[k]);
      if (!changed) return;
      await updateConfig({ dealDefaults: { global: { ...current, ...patch }, byMarket: fresh.dealDefaults?.byMarket ?? {} } });
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  const pct = (bp: number) => String(bp / 100);
  return (
    <div className="card">
      <h2>Deal defaults</h2>
      <p className="small muted">
        What a deal starts with when its workspace is first opened. Each deal keeps its own
        numbers after that and edits them on the Deal Analysis card. Formula:
        MAO = (ARV × multiplier) − repairs − assignment fee − closing − carrying, with the fee,
        closing and carrying as percentages of ARV. A dollar fee typed on a deal overrides the percentage.
      </p>
      {err && <div className="notice error" role="alert">{err}</div>}
      <div className="grid3">
        <Field label="Assignment fee (% of ARV)">
          <input inputMode="decimal" defaultValue={pct(d.assignmentFeeBp ?? ASSIGNMENT_FEE_DEFAULT_BP)} aria-label="Default assignment fee percentage"
            onBlur={(e) => {
              const n = Number(e.target.value.replace(/[%\s]/g, ''));
              if (!Number.isFinite(n) || n < 0 || n * 100 > ASSIGNMENT_FEE_MAX_BP) { setErr(`The assignment fee must be between 0% and ${ASSIGNMENT_FEE_MAX_BP / 100}% of ARV.`); return; }
              void save({ assignmentFeeBp: Math.round(n * 100) });
            }} />
        </Field>
        <Field label="Closing costs (% of ARV)">
          <input inputMode="decimal" defaultValue={pct(d.closingCostBp)} aria-label="Default closing cost percentage"
            onBlur={(e) => {
              const n = Number(e.target.value.replace(/[%\s]/g, ''));
              if (!Number.isFinite(n) || n < 0 || n * 100 > COST_RATE_MAX_BP) { setErr(`Closing costs must be between 0% and ${COST_RATE_MAX_BP / 100}%.`); return; }
              void save({ closingCostBp: Math.round(n * 100) });
            }} />
        </Field>
        <Field label="Carrying costs (% of ARV)">
          <input inputMode="decimal" defaultValue={pct(d.carryingCostBp)} aria-label="Default carrying cost percentage"
            onBlur={(e) => {
              const n = Number(e.target.value.replace(/[%\s]/g, ''));
              if (!Number.isFinite(n) || n < 0 || n * 100 > COST_RATE_MAX_BP) { setErr(`Carrying costs must be between 0% and ${COST_RATE_MAX_BP / 100}%.`); return; }
              void save({ carryingCostBp: Math.round(n * 100) });
            }} />
        </Field>
        {/* Only ever deducted on a deal priced as a double close (D-103). Configured here so
            the rates are set once; the exit on each deal decides whether they apply. */}
        <Field label="Second closing (% of ARV)" hint="Double close only">
          <input inputMode="decimal" defaultValue={pct(d.secondClosingCostBp ?? SECOND_CLOSING_COST_DEFAULT_BP)}
            aria-label="Default second closing cost percentage"
            onBlur={(e) => {
              const n = Number(e.target.value.replace(/[%\s]/g, ''));
              if (!Number.isFinite(n) || n < 0 || n * 100 > COST_RATE_MAX_BP) { setErr(`The second closing must be between 0% and ${COST_RATE_MAX_BP / 100}%.`); return; }
              void save({ secondClosingCostBp: Math.round(n * 100) });
            }} />
        </Field>
        <Field label="Transactional funding fee" hint="Double close only — a flat amount">
          <input inputMode="decimal"
            defaultValue={String((d.transactionalFundingFeeCents ?? TRANSACTIONAL_FUNDING_FEE_DEFAULT_CENTS) / 100)}
            aria-label="Default transactional funding fee"
            onBlur={(e) => {
              const n = Number(e.target.value.replace(/[$,\s]/g, ''));
              if (!Number.isFinite(n) || n < 0) { setErr('The transactional funding fee cannot be negative.'); return; }
              void save({ transactionalFundingFeeCents: Math.round(n * 100) });
            }} />
        </Field>
        <Field label="ARV multiplier" hint={`${formatBp(MULTIPLIER_MIN_BP)} – ${formatBp(MULTIPLIER_MAX_BP)}`}>
          <input inputMode="decimal" defaultValue={formatBp(d.multiplierBp)} aria-label="Default ARV multiplier"
            onBlur={(e) => {
              const n = Number(e.target.value);
              const bp = Math.round(n * 10000);
              if (!Number.isFinite(n) || bp < MULTIPLIER_MIN_BP || bp > MULTIPLIER_MAX_BP) { setErr(`The multiplier must be between ${formatBp(MULTIPLIER_MIN_BP)} and ${formatBp(MULTIPLIER_MAX_BP)}.`); return; }
              void save({ multiplierBp: bp });
            }} />
        </Field>
        <Field label="Repair rate ($/sqft)" hint={`$0 – ${formatCents(REPAIR_RATE_MAX_CENTS, true)}`}>
          <input inputMode="decimal" defaultValue={String(d.repairRateCentsPerSqft / 100)} aria-label="Default repair rate per square foot"
            onBlur={(e) => {
              const n = Number(e.target.value.replace(/[$\s]/g, ''));
              if (!Number.isFinite(n) || n < 0 || n * 100 > REPAIR_RATE_MAX_CENTS) { setErr(`The repair rate must be between $0 and ${formatCents(REPAIR_RATE_MAX_CENTS, true)} per sqft.`); return; }
              void save({ repairRateCentsPerSqft: Math.round(n * 100) });
            }} />
        </Field>
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>
        Deals that still sit on the pre-2026-09-07 shipped numbers ($15,000, 9%, 6%) pick these
        up automatically; a fee or rate you set by hand on a deal is kept.
      </p>
    </div>
  );
}

function CalculatorSettings() {
  const cfg = useConfig();
  const [err, setErr] = useState('');
  if (!cfg) return null;
  const calc = cfg.calculator;

  const parseList = (text: string, toInt: (s: string) => number | null): number[] | null => {
    const parts = text.split(',').map((x) => x.trim()).filter(Boolean);
    const out: number[] = [];
    for (const p of parts) {
      const v = toInt(p);
      if (v === null) return null;
      out.push(v);
    }
    return out;
  };

  /** The checkbox below used to drop its promise; it reports through the same `err` as the rest. */
  const saveCalc = async (next: AppConfiguration['calculator']) => {
    try { setErr(''); await updateConfig({ calculator: next }); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const saveOptionCfg = async (key: 'multiplier' | 'repairRatePerSqft', patch: Partial<CalcOptionConfig>) => {
    const next = { ...calc, [key]: { ...calc[key], ...patch } };
    try {
      resolveOptions(next.multiplier, 'ARV multiplier');
      resolveOptions(next.repairRatePerSqft, 'Repair rate');
      setErr('');
      await updateConfig({ calculator: next });
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  let multipliers: number[] = [];
  let rates: number[] = [];
  try { multipliers = resolveOptions(calc.multiplier, 'm'); rates = resolveOptions(calc.repairRatePerSqft, 'r'); } catch { /* shown below */ }

  return (
    <div className="card">
      <h2>Offer calculator configuration</h2>
      <p className="small muted">
        Formula (canonical, unchangeable here): Formula Offer = (ARV × multiplier) − (repair rate × sqft).
        Explicit options win over ranges. Changes apply to <strong>new</strong> analysis runs only —
        archived runs are never recalculated.
      </p>
      {err && <div className="notice error" role="alert">{err}</div>}
      <div className="grid2">
        <div>
          <Field label="ARV multiplier options (comma-separated decimals)" hint={`Active: ${multipliers.map(formatBp).join(', ')}`}>
            <input defaultValue={calc.multiplier.explicitOptions.map((bp) => formatBp(bp)).join(', ')}
              onBlur={(e) => {
                const list = parseList(e.target.value, (s) => {
                  const n = Number(s); return Number.isFinite(n) && n > 0 && n <= 1 ? Math.round(n * 10000) : null;
                });
                if (!list) { setErr('Multipliers must be decimals greater than 0 and at most 1.00 (e.g. 0.70).'); return; }
                void saveOptionCfg('multiplier', { explicitOptions: list });
              }} />
          </Field>
          <div className="row small">
            <Field label="Range min"><input style={{ width: 80 }} defaultValue={formatBp(calc.multiplier.min)} onBlur={(e) => { const n = Number(e.target.value); if (n > 0 && n <= 1) void saveOptionCfg('multiplier', { min: Math.round(n * 10000) }); }} /></Field>
            <Field label="max"><input style={{ width: 80 }} defaultValue={formatBp(calc.multiplier.max)} onBlur={(e) => { const n = Number(e.target.value); if (n > 0 && n <= 1) void saveOptionCfg('multiplier', { max: Math.round(n * 10000) }); }} /></Field>
            <Field label="increment"><input style={{ width: 80 }} defaultValue={formatBp(calc.multiplier.increment)} onBlur={(e) => { const n = Number(e.target.value); if (n > 0) void saveOptionCfg('multiplier', { increment: Math.round(n * 10000) }); }} /></Field>
          </div>
          <p className="small muted">The range applies only when the explicit options list is emptied.</p>
        </div>
        <div>
          <Field label="Repair rate options ($/sqft, comma-separated)" hint={`Active: ${rates.map((c) => formatCents(c, true)).join(', ')}`}>
            <input defaultValue={calc.repairRatePerSqft.explicitOptions.map((c) => (c / 100).toString()).join(', ')}
              onBlur={(e) => {
                const list = parseList(e.target.value, (s) => {
                  const n = Number(s.replace(/[$\s]/g, '')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
                });
                if (!list) { setErr('Repair rates must be positive dollar amounts (e.g. 40).'); return; }
                void saveOptionCfg('repairRatePerSqft', { explicitOptions: list });
              }} />
          </Field>
          <div className="row small">
            <Field label="Range min ($)"><input style={{ width: 80 }} defaultValue={(calc.repairRatePerSqft.min / 100).toString()} onBlur={(e) => { const n = Number(e.target.value); if (n > 0) void saveOptionCfg('repairRatePerSqft', { min: Math.round(n * 100) }); }} /></Field>
            <Field label="max ($)"><input style={{ width: 80 }} defaultValue={(calc.repairRatePerSqft.max / 100).toString()} onBlur={(e) => { const n = Number(e.target.value); if (n > 0) void saveOptionCfg('repairRatePerSqft', { max: Math.round(n * 100) }); }} /></Field>
            <Field label="increment ($)"><input style={{ width: 80 }} defaultValue={(calc.repairRatePerSqft.increment / 100).toString()} onBlur={(e) => { const n = Number(e.target.value); if (n > 0) void saveOptionCfg('repairRatePerSqft', { increment: Math.round(n * 100) }); }} /></Field>
          </div>
          <p className="small muted">The range applies only when the explicit options list is emptied.</p>
          <label style={{ fontWeight: 400, marginTop: 8 }}>
            <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={calc.allowCustomValues}
              onChange={(e) => void saveCalc({ ...calc, allowCustomValues: e.target.checked })} />
            Allow custom multiplier/rate entries in the matrix (marked CUSTOM)
          </label>
        </div>
      </div>
      <p className="small muted">Configuration version: {cfg.configurationVersion} (stamped on each analysis run)</p>
    </div>
  );
}
