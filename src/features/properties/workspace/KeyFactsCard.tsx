// Key Facts — the property facts the operator reads from, and now writes to, during a call.
//
// Every stored fact on this card is edited in place. Mid-call the operator is being told a
// year built or a square footage while the seller is still talking; opening a modal over the
// deal numbers to record it, then closing it again, is three interactions and a lost line of
// sight for something that should be one. The full property form is still one button away —
// it owns the fields this card does not show, and the provenance controls it does not offer.
//
// Values only: no evidence chips, no per-row definitions. Evidence status and provenance are
// unchanged on the record — they live on the full form, in the CSV export and in the backup.
// An edit here restamps the value as REPORTED by the operator, because a number typed while
// someone is talking is a statement, not a verified fact.
//
// Three rows stay read-only. ARV, MAO and the assignment fee are the middle column's job:
// MAO is pure arithmetic, and the other two have their own controls in Deal Analysis, where
// the basis for the number is visible. Stage belongs to the pipeline strip above the grid,
// which enforces the legal transitions an inline dropdown would quietly bypass.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DealNumbers } from '../../../services/dealWorkspaceService';
import type { OccupancyStatus, Property, SourcedValue } from '../../../domain/types';
import { STAGE_LABELS } from '../../../domain/stages';
import { formatCents, parseCurrencyToCents } from '../../../domain/money';
import { updatePropertyField } from '../../../services/propertyService';
import { nowIso } from '../../../utils/util';
import { centsWithYear, lastSaleLine } from '../../../domain/publicRecord';

const OCCUPANCY_LABELS: Record<OccupancyStatus, string> = {
  OWNER_OCCUPIED: 'Owner Occupied',
  TENANT_OCCUPIED: 'Tenant Occupied',
  VACANT: 'Vacant',
  UNKNOWN: 'Unknown',
};

const TYPE_LABELS: Record<Property['propertyType'], string> = {
  SINGLE_FAMILY: 'Single Family', MULTI_FAMILY: 'Multi Family', CONDO: 'Condo',
  TOWNHOUSE: 'Townhouse', MOBILE_HOME: 'Mobile Home', LAND: 'Land', OTHER: 'Other',
};

/**
 * A value the operator has just typed describes itself: whatever the old provenance said,
 * it described the old number. REPORTED rather than VERIFIED because this is what someone
 * said on a call — promoting it to VERIFIED is a deliberate act on the full form.
 */
function restamp<T>(sv: SourcedValue<T>, value: T | null, operatorId: string): SourcedValue<T> {
  return {
    ...sv,
    value,
    evidenceStatus: value === null ? 'UNKNOWN' : 'REPORTED',
    sourceName: value === null ? '' : 'Entered in the call workspace',
    observedAt: value === null ? '' : nowIso(),
    enteredBy: operatorId,
  };
}

export default function KeyFactsCard({ property, numbers, operatorId, onEdit }: {
  property: Property;
  numbers: DealNumbers;
  operatorId: string;
  onEdit: () => void;
}) {
  const [error, setError] = useState('');

  /** Every inline commit on this card funnels through here, so failures are never silent. */
  const commit = async (summary: string, apply: (p: Property) => Property) => {
    try {
      await updatePropertyField({ propertyId: property.id, operatorId, summary, apply });
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      throw e; // lets the field revert to the stored value
    }
  };

  type SourcedKey = 'beds' | 'baths' | 'sqft' | 'lotSize' | 'yearBuilt'
    | 'askingPriceCents' | 'occupancyStatus';

  const commitSourced = <T,>(
    key: SourcedKey, label: string, was: string, now: string, value: T | null,
  ) => commit(
    `${label}: ${was || '(blank)'} → ${now || '(blank)'}`,
    (p) => ({ ...p, [key]: restamp(p[key] as SourcedValue<T>, value, operatorId) }),
  );

  return (
    <section className="card kf-card">
      <div className="row between card-head">
        <h2>Key Facts</h2>
        <button className="btn small" onClick={onEdit} title="Open the full property record — address, tags, listing and provenance">
          All fields
        </button>
      </div>
      {error && <div className="notice error small" role="alert">{error}</div>}
      <dl className="kf-list">
        <EditRow label="Asking Price">
          <InlineField
            name="Asking price"
            text={property.askingPriceCents.value !== null ? formatCents(property.askingPriceCents.value) : ''}
            parse={parseMoney}
            onCommit={(cents) => commitSourced<number>(
              'askingPriceCents', 'Asking price',
              formatCents(property.askingPriceCents.value), formatCents(cents), cents,
            )}
          />
        </EditRow>

        <Fact label="Est. ARV"
          value={numbers.arv.cents !== null ? formatCents(numbers.arv.cents) : '—'} />
        <Fact label="Est. Offer (MAO)"
          value={numbers.mao.maoCents !== null ? formatCents(numbers.mao.maoCents) : '—'} />
        <Fact label="Est. Assignment Fee"
          value={formatCents(numbers.assignmentFeeCents)} />

        {/* Beds and baths share one row, as they always have — two narrow boxes rather than
            two more lines in a card the operator scans vertically. */}
        <EditRow label="Beds / Baths">
          <span className="kf-pair">
            <InlineField
              name="Beds" narrow
              text={property.beds.value !== null ? String(property.beds.value) : ''}
              parse={(raw) => parseCount(raw, 'Beds')}
              onCommit={(n) => commitSourced<number>(
                'beds', 'Beds', String(property.beds.value ?? ''), String(n ?? ''), n,
              )}
            />
            <span className="kf-sep" aria-hidden="true">/</span>
            <InlineField
              name="Baths" narrow
              text={property.baths.value !== null ? String(property.baths.value) : ''}
              parse={(raw) => parseCount(raw, 'Baths', true)}
              onCommit={(n) => commitSourced<number>(
                'baths', 'Baths', String(property.baths.value ?? ''), String(n ?? ''), n,
              )}
            />
          </span>
        </EditRow>

        <EditRow label="Sqft (Living)">
          <InlineField
            name="Living square footage"
            text={property.sqft.value !== null ? property.sqft.value.toLocaleString() : ''}
            parse={(raw) => parsePositive(raw, 'Square footage')}
            onCommit={(n) => commitSourced<number>(
              'sqft', 'Sqft', String(property.sqft.value ?? ''), String(n ?? ''), n,
            )}
          />
        </EditRow>

        <EditRow label="Year Built">
          <InlineField
            name="Year built"
            text={property.yearBuilt.value !== null ? String(property.yearBuilt.value) : ''}
            parse={parseYear}
            onCommit={(n) => commitSourced<number>(
              'yearBuilt', 'Year built', String(property.yearBuilt.value ?? ''), String(n ?? ''), n,
            )}
          />
        </EditRow>

        <EditRow label="Lot Size">
          <InlineField
            name="Lot size in square feet"
            text={property.lotSize.value !== null ? property.lotSize.value.toLocaleString() : ''}
            parse={(raw) => parsePositive(raw, 'Lot size')}
            onCommit={(n) => commitSourced<number>(
              'lotSize', 'Lot size', String(property.lotSize.value ?? ''), String(n ?? ''), n,
            )}
          />
          <span className="kf-unit">sqft</span>
        </EditRow>

        <EditRow label="Occupancy">
          <InlineSelect
            name="Occupancy"
            value={property.occupancyStatus.value ?? 'UNKNOWN'}
            options={Object.entries(OCCUPANCY_LABELS)}
            onCommit={(v) => commitSourced<OccupancyStatus>(
              'occupancyStatus', 'Occupancy',
              OCCUPANCY_LABELS[property.occupancyStatus.value ?? 'UNKNOWN'],
              OCCUPANCY_LABELS[v as OccupancyStatus], v as OccupancyStatus,
            )}
          />
        </EditRow>

        <EditRow label="Property Type">
          <InlineSelect
            name="Property type"
            value={property.propertyType}
            options={Object.entries(TYPE_LABELS)}
            onCommit={(v) => commit(
              `Property type: ${TYPE_LABELS[property.propertyType]} → ${TYPE_LABELS[v as Property['propertyType']]}`,
              (p) => ({ ...p, propertyType: v as Property['propertyType'] }),
            )}
          />
        </EditRow>

        <EditRow label="County">
          <InlineField name="County" text={property.county} parse={keepText}
            onCommit={(v) => commit(
              `County: ${property.county || '(blank)'} → ${v || '(blank)'}`,
              (p) => ({ ...p, county: v }),
            )} />
        </EditRow>

        <PublicRecordFacts property={property} />

        <Fact label="Stage" value={STAGE_LABELS[property.stage]} />

        <EditRow label="Market">
          <InlineField name="Market" text={property.market} parse={keepText}
            onCommit={(v) => commit(
              `Market: ${property.market || '(blank)'} → ${v || '(blank)'}`,
              (p) => ({ ...p, market: v }),
            )} />
        </EditRow>

        <EditRow label="Campaign">
          <InlineField name="Campaign" text={property.campaign} parse={keepText}
            onCommit={(v) => commit(
              `Campaign: ${property.campaign || '(blank)'} → ${v || '(blank)'}`,
              (p) => ({ ...p, campaign: v }),
            )} />
        </EditRow>
      </dl>
      {property.tags.length > 0 && (
        <div className="row kf-tags">
          {property.tags.map((t) => <span key={t} className="badge neutral">{t}</span>)}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// rows
// ---------------------------------------------------------------------------

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="kf-row">
      <dt>{label}</dt>
      <dd><span className="kf-value">{value}</span></dd>
    </div>
  );
}

/**
 * County-record facts a Zillow capture brought in (D-156). Read-only and shown only when known:
 * they are the county's numbers relayed by a portal, useful on a call ("you bought in 2019 for
 * $212k"), and a blank row for every lead that has none would bury the facts that matter.
 */
function PublicRecordFacts({ property }: { property: Property }) {
  const pr = property.publicRecord;
  if (!pr) return null;
  const rows: [string, string][] = [
    ['Last Sold', lastSaleLine(pr)],
    ['Tax Assessed', centsWithYear(pr.taxAssessedValueCents, pr.taxAssessedYear)],
    ['Property Tax', centsWithYear(pr.annualTaxCents, pr.annualTaxYear)],
    ['HOA', pr.hoaMonthlyCents?.value != null
      ? `${centsWithYear(pr.hoaMonthlyCents, null)}/mo`
      : pr.hasHoa?.value === false ? 'None' : pr.hasHoa?.value === true ? 'Yes (dues not stated)' : ''],
  ];
  return (
    <>
      {rows.filter(([, v]) => v).map(([label, value]) => {
        const src = label === 'Last Sold' ? pr.lastSoldDate ?? pr.lastSoldPriceCents
          : label === 'Tax Assessed' ? pr.taxAssessedValueCents
            : label === 'Property Tax' ? pr.annualTaxCents : pr.hoaMonthlyCents ?? pr.hasHoa;
        return (
          <div className="kf-row" key={label} title={src ? `${src.sourceName}${src.observedAt ? `, ${src.observedAt.slice(0, 10)}` : ''}` : undefined}>
            <dt>{label}</dt>
            <dd><span className="kf-value">{value}</span></dd>
          </div>
        );
      })}
    </>
  );
}

function EditRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kf-row editable">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// parsing
// ---------------------------------------------------------------------------

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const keepText = (raw: string): Parsed<string> => ({ ok: true, value: raw.trim() });

function parseMoney(raw: string): Parsed<number | null> {
  if (raw.trim() === '') return { ok: true, value: null };
  const cents = parseCurrencyToCents(raw);
  if (cents === null || cents < 0) return { ok: false, message: 'Enter an amount like 250000.' };
  return { ok: true, value: cents };
}

function parseCount(raw: string, label: string, allowHalves = false): Parsed<number | null> {
  const cleaned = raw.trim().replace(/,/g, '');
  if (cleaned === '') return { ok: true, value: null };
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0 || n > 99) return { ok: false, message: `${label} must be between 0 and 99.` };
  if (!allowHalves && !Number.isInteger(n)) return { ok: false, message: `${label} must be a whole number.` };
  return { ok: true, value: n };
}

function parsePositive(raw: string, label: string): Parsed<number | null> {
  const cleaned = raw.trim().replace(/[,\s]/g, '');
  if (cleaned === '') return { ok: true, value: null };
  const n = Number(cleaned);
  // Zero is rejected rather than stored: a rate-based repair estimate divides the world into
  // "has an area" and "does not", and a stored 0 would look like the former.
  if (!Number.isFinite(n) || n <= 0) return { ok: false, message: `${label} must be greater than 0, or blank.` };
  return { ok: true, value: Math.round(n) };
}

function parseYear(raw: string): Parsed<number | null> {
  const cleaned = raw.trim();
  if (cleaned === '') return { ok: true, value: null };
  const n = Number(cleaned);
  const limit = new Date().getFullYear() + 2;
  if (!Number.isInteger(n) || n < 1700 || n > limit) {
    return { ok: false, message: `Enter a year between 1700 and ${limit}.` };
  }
  return { ok: true, value: n };
}

// ---------------------------------------------------------------------------
// controls
// ---------------------------------------------------------------------------

/**
 * A value that looks like text until you touch it.
 *
 * The box holds formatted text ("$250,000", "1,850") and hands back a parsed value, so the
 * card reads the same whether or not anyone is editing it. Commit happens on blur, on Enter,
 * and on unmount — walking to the next property mid-edit is a commit, not a discard, because
 * the thing half-typed in the box is usually the thing the seller just said.
 */
function InlineField<T>({ name, text, parse, onCommit, narrow }: {
  name: string;
  /** The stored value, already formatted. Empty string when there is no value. */
  text: string;
  parse: (raw: string) => Parsed<T>;
  onCommit: (value: T) => Promise<unknown> | void;
  narrow?: boolean;
}) {
  const [draft, setDraft] = useState(text);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Re-seed when the record changes underneath us — a call binding or the full form can
  // write the same field, and the card must show what is stored, not what was stored.
  useEffect(() => { setDraft(text); setError(''); }, [text]);

  const latest = useRef({ draft, text });
  latest.current = { draft, text };
  const committing = useRef(false);

  const commit = async () => {
    const { draft: value, text: stored } = latest.current;
    if (committing.current || value === stored) { setError(''); return; }
    const parsed = parse(value);
    if (!parsed.ok) { setError(parsed.message); return; }
    setError('');
    setSaving(true);
    committing.current = true;
    try {
      await onCommit(parsed.value);
    } catch {
      // The card's own error banner has already reported it; put the box back.
      setDraft(latest.current.text);
    } finally {
      committing.current = false;
      setSaving(false);
    }
  };

  useEffect(() => () => { void commit(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <span className={`kf-edit${narrow ? ' narrow' : ''}${error ? ' invalid' : ''}`}>
      <input
        className="kf-input"
        aria-label={name}
        aria-invalid={error ? true : undefined}
        placeholder="—"
        value={draft}
        disabled={saving}
        onChange={(e) => { setDraft(e.target.value); if (error) setError(''); }}
        onFocus={(e) => e.target.select()}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void commit();
            (e.target as HTMLInputElement).blur();
          }
          if (e.key === 'Escape') {
            // The ref is reset before blurring, not just the state: `setDraft` has not
            // landed by the time blur fires, so the commit that follows would otherwise
            // re-read the abandoned text and put the error straight back.
            latest.current = { ...latest.current, draft: latest.current.text };
            setDraft(latest.current.text);
            setError('');
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {error && <span className="kf-error small" role="alert">{error}</span>}
    </span>
  );
}

function InlineSelect({ name, value, options, onCommit }: {
  name: string;
  value: string;
  options: [string, string][];
  onCommit: (next: string) => Promise<unknown> | void;
}) {
  return (
    <select className="kf-input kf-select" aria-label={name} value={value}
      onChange={(e) => { void onCommit(e.target.value); }}>
      {options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
  );
}
