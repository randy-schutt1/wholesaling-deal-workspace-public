// Deal Analysis — the inputs and the one number the operator is actually trying to reach,
// with the arithmetic written out underneath.
//
// The formula line is not a tooltip. Mid-call the operator has to be able to say why the
// number is what it is, and a hover target cannot be read aloud.

import { useEffect, useState } from 'react';
import type { DealNumbers } from '../../../services/dealWorkspaceService';
import type { OfferEvent } from '../../../domain/types';
import { formatDateTime } from '../../../utils/util';
import { formatBp, formatCents, parseCurrencyToCents } from '../../../domain/money';
import {
  COST_RATE_MAX_BP, COST_RATE_MIN_BP, EXIT_STRATEGY_LABELS, MULTIPLIER_MAX_BP,
  MULTIPLIER_MIN_BP, type ExitStrategy,
} from '../../../domain/dealMath';
import ARVMultiplierSlider from './ARVMultiplierSlider';

/** "9%" from 900bp — the way the operator says it, not the way it is stored. */
function formatRate(bp: number): string {
  const pct = bp / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2).replace(/0$/, '')}%`;
}

export default function DealAnalysisCard({
  numbers, defaultMultiplierBp, offerMade, onRecordOffer, onRecordPreemptiveRejection,
  onMultiplierChange, onArvChange, onFeeChange,
  onClosingCostChange, onCarryingCostChange, onExitStrategyChange, onOpenAnalysis,
}: {
  numbers: DealNumbers;
  defaultMultiplierBp: number;
  /** The latest outbound offer actually made on this property, if any. */
  offerMade: OfferEvent | null;
  /** Append an outbound offer event at this amount. */
  onRecordOffer: (amountCents: number, madeOn: string) => Promise<void>;
  onRecordPreemptiveRejection: (madeOn: string) => Promise<void>;
  onMultiplierChange: (bp: number) => void;
  onArvChange: (cents: number | null) => void;
  /** A dollar amount, or null to return the deal to the default share of ARV (D-130). */
  onFeeChange: (cents: number | null) => void;
  onClosingCostChange: (bp: number) => void;
  onCarryingCostChange: (bp: number) => void;
  onExitStrategyChange: (exit: ExitStrategy) => void;
  onOpenAnalysis: () => void;
}) {
  const {
    arv, mao, repairsCents, assignmentFeeCents, multiplierBp, sqft, repairRateCentsPerSqft,
  } = numbers;
  const { closingCostCents, carryingCostCents, closingCostBp, carryingCostBp } = mao;
  // The double-close stack only exists on that exit; on an assignment both are zero and the
  // formula reads exactly as it always has (D-103).
  const isDoubleClose = numbers.exitStrategy === 'DOUBLE_CLOSE';
  const { secondClosingCostCents, transactionalFundingFeeCents } = mao;

  return (
    <section className="card deal-card">
      <div className="row between card-head">
        <h2>Deal Analysis</h2>
        <button className="link-btn" onClick={onOpenAnalysis}>View Analysis</button>
      </div>

      <div className="deal-metrics">
        {/* A provisional ARV is a figure standing in for a valuation nobody has done. It has to look
            different from one someone actually established, or the offer built on it reads as
            firmer than it is. */}
        <Metric label="ARV" hint={arv.provisional ? arv.label : undefined}>
          <EditableMoney
            valueCents={arv.cents}
            ariaLabel="After-repair value used for this offer"
            onCommit={onArvChange}
            placeholder="No ARV yet"
          />
          {arv.provisional && <span className="badge estimated arv-provisional">Provisional</span>}
        </Metric>
        <Metric
          label="Repairs"
          hint={sqft ? `${formatCents(repairRateCentsPerSqft, true)} / sqft × ${sqft.toLocaleString()} sqft` : 'No sqft recorded'}
        >
          <span className="metric-value">{repairsCents !== null ? formatCents(repairsCents) : '—'}</span>
        </Metric>
        <Metric
          label="Est. Fee"
          hint={numbers.assignmentFeeFromDefault
            ? `${numbers.assignmentFeeBp / 100}% of ARV`
            : 'Custom amount — clear to use the default %'}
        >
          <EditableMoney
            valueCents={assignmentFeeCents}
            ariaLabel="Estimated assignment fee"
            onCommit={(c) => onFeeChange(c === null ? null : Math.max(0, c))}
            placeholder="$0"
          />
        </Metric>
        {/* Percentages of ARV, not of the offer (D-040): of the offer they would sit on both
            sides of the offer's own definition, and no operator can check that mid-call. */}
        {/* Same shape as every other metric — label, value, hint — so the strip stays one
            row of like things. The rate is the value because it is what the operator edits;
            the dollars it produces go in the hint, where Repairs already puts its working. */}
        <Metric label="Closing" hint={arv.cents === null ? 'of ARV' : `${formatCents(closingCostCents)} of ARV`}>
          <EditableRate
            valueBp={closingCostBp}
            ariaLabel="Closing costs, as a percentage of ARV"
            onCommit={onClosingCostChange}
          />
        </Metric>
        <Metric label="Carrying" hint={arv.cents === null ? 'of ARV' : `${formatCents(carryingCostCents)} of ARV`}>
          <EditableRate
            valueBp={carryingCostBp}
            ariaLabel="Carrying costs, as a percentage of ARV"
            onCommit={onCarryingCostChange}
          />
        </Metric>
        <Metric label="Multiplier" hint={`${formatBp(MULTIPLIER_MIN_BP)} – ${formatBp(MULTIPLIER_MAX_BP)}`}>
          <span className="metric-value">{formatBp(multiplierBp)}</span>
        </Metric>
      </div>

      <ARVMultiplierSlider valueBp={multiplierBp} onChange={onMultiplierChange}
        recommendedBp={defaultMultiplierBp} />

      {/* Which exit this offer is priced for. A double close pays the closing twice and pays a
          transactional lender for the hours in between, so the same house supports a lower
          offer through that exit than through an assignment (D-103, owner-approved). */}
      <div className="exit-strategy">
        <label htmlFor="exit-strategy-select" className="small muted">Priced as</label>
        <select
          id="exit-strategy-select" value={numbers.exitStrategy}
          onChange={(e) => onExitStrategyChange(e.target.value as ExitStrategy)}
        >
          {(Object.keys(EXIT_STRATEGY_LABELS) as ExitStrategy[]).map((k) => (
            <option key={k} value={k}>{EXIT_STRATEGY_LABELS[k]}</option>
          ))}
        </select>
        {isDoubleClose && (
          <span className="small muted">
            Adds a second closing and transactional funding — costs an assignment does not pay.
          </span>
        )}
      </div>

      <div className="mao-strip">
        <div className="mao-formula">
          <div className="mao-formula-symbolic">
            MAO = (ARV × Multiplier) − Repairs − Est. Fee − Closing − Carrying
            {isDoubleClose && ' − 2nd Closing − Funding'}
          </div>
          <div className="mao-formula-worked">
            {mao.maoCents === null ? (
              <span className="muted">
                {mao.missing.includes('arv') && 'An ARV is needed before an offer can be calculated. '}
                {mao.missing.includes('repairs') && 'Square footage is needed for the rate-based repair estimate.'}
              </span>
            ) : (
              <>
                ({formatCents(arv.cents)} × {formatBp(multiplierBp)}) − {formatCents(repairsCents)} − {formatCents(assignmentFeeCents)} − {formatCents(closingCostCents)} − {formatCents(carryingCostCents)}
                {isDoubleClose && <> − {formatCents(secondClosingCostCents)} − {formatCents(transactionalFundingFeeCents)}</>}
                <span className="mao-arrow" aria-hidden="true"> → </span>
              </>
            )}
          </div>
        </div>
        <div className="mao-results">
          <div className={`mao-result${(mao.maoCents ?? 0) < 0 ? ' negative' : ''}`}>
            <span className="mao-result-label">MAO</span>
            <strong>{mao.maoCents !== null ? formatCents(mao.maoCents) : '—'}</strong>
          </div>
          {/* The offer that went out, beside the offer the numbers allow (owner, 2026-09-06):
              everything in one place. The MAO is the offer given, so the box starts from it;
              a different figure typed here is recorded as its own offer event, never as an
              edit to the calculation. */}
          <OfferMadeBox offerMade={offerMade} maoCents={mao.maoCents} onRecord={onRecordOffer}
            onRecordPreemptiveRejection={onRecordPreemptiveRejection} />
        </div>
      </div>

      {(mao.maoCents ?? 0) < 0 && (
        <p className="small notice warn">
          The formula returns a negative maximum offer at these assumptions. It is shown as
          calculated, not clamped — at this ARV, repair rate, fee and cost rates there is no
          offer that works.
        </p>
      )}
    </section>
  );
}

/** Today as a local calendar date, for a `type="date"` value and its `max`. */
function todayLocalDate(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function OfferMadeBox({ offerMade, maoCents, onRecord, onRecordPreemptiveRejection }: {
  offerMade: OfferEvent | null;
  maoCents: number | null;
  onRecord: (amountCents: number, madeOn: string) => Promise<void>;
  onRecordPreemptiveRejection: (madeOn: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /**
   * The day the offer was made, which is not always the day it is typed in (D-105).
   *
   * Defaults to today, so the common case needs no thought. Recording Saturday's offers on
   * Sunday morning used to stamp them Sunday — Saturday read zero and a met goal looked
   * missed.
   */
  const [madeOn, setMadeOn] = useState(todayLocalDate);

  const start = () => {
    setText(offerMade ? String(offerMade.amountCents / 100) : maoCents !== null && maoCents > 0 ? String(maoCents / 100) : '');
    setEditing(true);
  };
  const commit = async () => {
    setEditing(false);
    const cents = parseCurrencyToCents(text);
    if (cents === null || cents <= 0) return;
    if (offerMade && offerMade.amountCents === cents) return;
    setBusy(true);
    try { await onRecord(cents, madeOn); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="om-result">
      <span className="om-result-label" title="Offer made — the amount actually given">OM</span>
      {editing ? (
        <input
          className="metric-input om-input"
          autoFocus
          inputMode="decimal"
          aria-label="Offer made"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <button type="button" className="om-value editable" aria-label="Offer made" disabled={busy}
          onClick={start} title={offerMade ? 'Record a new offer amount' : 'Record the offer you gave (starts at the MAO)'}>
          {busy ? 'Saving…' : offerMade ? formatCents(offerMade.amountCents) : <span className="muted">Record</span>}
        </button>
      )}
      {/* Only while recording: the day it was made. Hidden once there is an offer, because
          then the recorded date is shown in the meta line below instead. */}
      {!offerMade && (
        <label className="om-date small muted">
          made
          <input
            type="date" aria-label="Date the offer was made" value={madeOn}
            max={todayLocalDate()} disabled={busy}
            onChange={(e) => setMadeOn(e.target.value || todayLocalDate())}
          />
        </label>
      )}
      {!editing && offerMade && (
        <span className="small muted om-meta">
          {offerMade.kind === 'COUNTER' ? 'counter'
            : offerMade.kind === 'PREEMPTIVE_REJECTION' ? 'refused a hearing'
              : offerMade.channel.toLowerCase().replace('_', ' ')} · {formatDateTime(offerMade.occurredAt)}
        </span>
      )}
      {!editing && !offerMade && maoCents !== null && maoCents > 0 && (
        <button type="button" className="link-btn small" disabled={busy} onClick={() => void onRecord(maoCents, madeOn)}>
          Offer the MAO
        </button>
      )}
      {/* Refused a hearing before a number was presented — a real outcome of the work, and not
          an offer. Recorded here because this is where the offer would have been made, and
          counted separately so "offers" keeps meaning prices actually presented (D-104). */}
      {!editing && !offerMade && (
        <button
          type="button" className="link-btn small om-rejected" disabled={busy}
          title="They refused to hear a number — recorded, and counted separately from offers"
          onClick={() => {
            setBusy(true);
            void onRecordPreemptiveRejection(madeOn)
              .then(() => setError(''))
              .catch((e) => setError(e instanceof Error ? e.message : String(e)))
              .finally(() => setBusy(false));
          }}
        >
          Rejected before presenting
        </button>
      )}
      {error && <span className="small notice error" role="alert">{error}</span>}
    </div>
  );
}

function Metric({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="deal-metric">
      <div className="metric-label">{label}</div>
      {children}
      {hint && <div className="metric-hint small muted">{hint}</div>}
    </div>
  );
}

/**
 * A percentage that is also an input, held as basis points. Same commit-on-blur behaviour as
 * the money fields: a half-typed "1" must not briefly reprice the deal at 1%.
 */
function EditableRate({ valueBp, onCommit, ariaLabel }: {
  valueBp: number;
  onCommit: (bp: number) => void;
  ariaLabel: string;
}) {
  const [text, setText] = useState(() => String(valueBp / 100));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(String(valueBp / 100)); }, [valueBp, editing]);

  const commit = () => {
    setEditing(false);
    const pct = Number(text.replace(/[%\s,]/g, ''));
    if (!Number.isFinite(pct)) return;
    const bp = Math.round(pct * 100);
    onCommit(Math.min(COST_RATE_MAX_BP, Math.max(COST_RATE_MIN_BP, bp)));
  };

  if (!editing) {
    return (
      <button type="button" className="metric-value editable" aria-label={ariaLabel}
        onClick={() => setEditing(true)} title="Click to edit">
        {formatRate(valueBp)}
      </button>
    );
  }
  return (
    <input
      className="metric-input"
      autoFocus
      inputMode="decimal"
      aria-label={ariaLabel}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') { setText(String(valueBp / 100)); setEditing(false); }
      }}
    />
  );
}

/**
 * A headline number that is also an input. Text is held locally while typing and parsed on
 * blur, so a half-typed "15" never briefly recalculates the offer at $15.
 */
function EditableMoney({ valueCents, onCommit, ariaLabel, placeholder }: {
  valueCents: number | null;
  onCommit: (cents: number | null) => void;
  ariaLabel: string;
  placeholder: string;
}) {
  const [text, setText] = useState(valueCents !== null ? String(valueCents / 100) : '');
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(valueCents !== null ? String(valueCents / 100) : '');
  }, [valueCents, editing]);

  if (!editing) {
    return (
      <button type="button" className="metric-value editable" aria-label={ariaLabel}
        onClick={() => setEditing(true)} title="Click to edit">
        {valueCents !== null ? formatCents(valueCents) : <span className="muted">{placeholder}</span>}
      </button>
    );
  }
  return (
    <input
      className="metric-input"
      autoFocus
      inputMode="decimal"
      aria-label={ariaLabel}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => { setEditing(false); onCommit(parseCurrencyToCents(text)); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') { setEditing(false); }
      }}
    />
  );
}
