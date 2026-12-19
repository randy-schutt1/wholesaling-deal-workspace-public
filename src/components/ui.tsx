import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { EvidenceStatus, Provenance, SourcedValue } from '../domain/types';
import { formatCents, parseCurrencyToCents } from '../domain/money';
import { localDateOnly, nowIso } from '../utils/util';
import { linkLabel, toSafeExternalUrl } from '../utils/url';

export const EVIDENCE_META: Record<EvidenceStatus, { icon: string; label: string; cls: string }> = {
  VERIFIED: { icon: '✓', label: 'Verified', cls: 'verified' },
  REPORTED: { icon: '◆', label: 'Reported', cls: 'reported' },
  ESTIMATED: { icon: '≈', label: 'Estimated', cls: 'estimated' },
  UNKNOWN: { icon: '?', label: 'Unknown', cls: 'unknown' },
};

export function EvidenceBadge({ status }: { status: EvidenceStatus }) {
  const m = EVIDENCE_META[status];
  return <span className={`badge ${m.cls}`} title={`Evidence status: ${m.label}`}>{m.icon} {m.label}</span>;
}

export function Modal({ title, onClose, children, wide }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /**
   * Focus once, on open — never again.
   *
   * This effect used to depend on `onClose`. Nearly every caller passes an inline arrow, so
   * each keystroke in a notes field re-rendered the parent, handed in a new `onClose`, re-ran
   * the effect, and yanked focus to the first focusable element — the "✕ Close" button, which
   * comes first in the DOM. Typing a letter visibly jumped to Close (owner report 2026-09-14,
   * Log outcome). The latest `onClose` now lives in a ref, so the effect runs on mount only,
   * and the initial focus skips the header's Close button to land on the first real field.
   */
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', onKey);
    const root = ref.current;
    const first = root?.querySelector<HTMLElement>('input, select, textarea, button:not([data-modal-close])')
      ?? root?.querySelector<HTMLElement>('button');
    first?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  /**
   * Dismiss on a backdrop click needs BOTH halves of the click to land on the backdrop.
   *
   * `onMouseDown` alone closed the dialog whenever a mouse-up happened to land on the overlay,
   * and the common way that happens is a native `<select>`: macOS renders its option list
   * over the page, and choosing an option near the bottom of a short dialog releases the mouse
   * on the backdrop behind the popup. The dialog closed instead of taking the choice — which
   * is exactly the "I pick a terminal reason and it just closes" the owner reported on
   * 2026-09-09. Dragging a text selection out of the dialog did the same thing.
   *
   * Tracking the mousedown target and requiring the click to finish where it started fixes
   * both, and still closes on a genuine backdrop click.
   */
  const downOnBackdrop = useRef(false);
  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        const started = downOnBackdrop.current;
        downOnBackdrop.current = false;
        if (started && e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="row between">
          <h2>{title}</h2>
          <button className="btn small" data-modal-close onClick={onClose} aria-label="Close dialog">✕ Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Destructive confirmation with exact scope + typed confirmation (NFR-013). */
export function ConfirmDialog({ title, scope, confirmWord, onConfirm, onClose, children }: {
  title: string; scope: string; confirmWord?: string; onConfirm: () => void; onClose: () => void;
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState('');
  const needsTyping = !!confirmWord;
  return (
    <Modal title={title} onClose={onClose}>
      <div className="notice warn">{scope}</div>
      {children}
      {needsTyping && (
        <div style={{ margin: '10px 0' }}>
          <label htmlFor="confirm-word">Type <strong>{confirmWord}</strong> to confirm</label>
          <input id="confirm-word" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn danger" disabled={needsTyping && typed !== confirmWord} onClick={onConfirm}>
          {title}
        </button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  const generatedId = useId();
  let control: ReactNode = children;
  let htmlFor: string | undefined;
  // Associate the label with its control (a11y + testability). This covers a direct
  // input/select/textarea and also wrapper components that accept an `id` and forward it
  // to their own input — CurrencyInput being the common one. A component that ignores the
  // prop is no worse off than before: the label simply stays unassociated.
  const isIntrinsicControl = isValidElement(children) && typeof children.type === 'string'
    && ['input', 'select', 'textarea'].includes(children.type);
  const isForwardingComponent = isValidElement(children) && typeof children.type === 'function';
  if (isIntrinsicControl || isForwardingComponent) {
    const props = children.props as { id?: string };
    htmlFor = props.id ?? generatedId;
    control = cloneElement(children as React.ReactElement<{ id?: string }>, { id: htmlFor });
  }
  return (
    <div>
      <label htmlFor={htmlFor}>{label}</label>
      {control}
      {hint && <div className="small muted">{hint}</div>}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {hint && <p className="small">{hint}</p>}
      {action}
    </div>
  );
}

export function CurrencyInput({ valueCents, onChange, id, placeholder, ariaLabel, disabled }: {
  valueCents: number | null;
  onChange: (cents: number | null) => void;
  id?: string;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(valueCents !== null ? (valueCents / 100).toString() : '');
  useEffect(() => {
    setText(valueCents !== null ? (valueCents / 100).toString() : '');
  }, [valueCents]);
  return (
    <input
      id={id}
      disabled={disabled}
      aria-label={ariaLabel}
      inputMode="decimal"
      placeholder={placeholder ?? '$'}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onChange(parseCurrencyToCents(text))}
      aria-description={valueCents !== null ? `Currently ${formatCents(valueCents, true)}` : 'No amount entered'}
    />
  );
}

/** Editor for a SourcedValue: value + evidence status + provenance (spec §3.1). */
export function ProvenanceEditor({ prov, onChange, idPrefix }: {
  prov: Provenance; onChange: (p: Provenance) => void; idPrefix: string;
}) {
  return (
    <div className="grid2" style={{ marginTop: 6 }}>
      <Field label="Evidence status">
        <select
          id={`${idPrefix}-status`}
          value={prov.evidenceStatus}
          onChange={(e) => onChange({ ...prov, evidenceStatus: e.target.value as EvidenceStatus })}
        >
          <option value="VERIFIED">VERIFIED — confirmed by named authoritative/documentary source</option>
          <option value="REPORTED">REPORTED — stated by a person; not independently confirmed</option>
          <option value="ESTIMATED">ESTIMATED — operator/contractor/model estimate</option>
          <option value="UNKNOWN">UNKNOWN — not available / unresolved</option>
        </select>
      </Field>
      <Field label="Source name">
        <input id={`${idPrefix}-source`} value={prov.sourceName} placeholder="e.g. County Property Appraiser"
          onChange={(e) => onChange({ ...prov, sourceName: e.target.value })} />
      </Field>
      <Field label="Source URL / reference">
        <input value={prov.sourceUrlOrReference} onChange={(e) => onChange({ ...prov, sourceUrlOrReference: e.target.value })} />
      </Field>
      <Field label="Observed at">
        {/* Read on the same clock it is written on (local noon), not by slicing the UTC date
            out of the string — those disagree in a UTC+13 zone, and the field would then
            render a day early and save that day back. */}
        <input type="date" value={localDateOnly(prov.observedAt)}
          onChange={(e) => onChange({ ...prov, observedAt: e.target.value ? new Date(e.target.value + 'T12:00:00').toISOString() : '' })} />
      </Field>
      <div style={{ gridColumn: '1 / -1' }}>
        <Field label="Provenance notes">
          <input value={prov.notes} onChange={(e) => onChange({ ...prov, notes: e.target.value })} />
        </Field>
      </div>
    </div>
  );
}

export function SourcedNumberEditor({ label, sv, onChange, operatorId, currency }: {
  label: string;
  sv: SourcedValue<number>;
  onChange: (sv: SourcedValue<number>) => void;
  operatorId: string;
  currency?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // The label must address the input itself, not just sit above it — otherwise screen
  // readers announce an unlabelled number field.
  const inputId = useId();
  const setValue = (value: number | null) => {
    onChange({ ...sv, value, enteredBy: sv.enteredBy || operatorId, observedAt: sv.observedAt || nowIso() });
  };
  return (
    <div>
      <label htmlFor={inputId}>{label}</label>
      <div className="field-with-badge">
        <div style={{ flex: '1 1 120px' }}>
          {currency ? (
            <CurrencyInput id={inputId} valueCents={sv.value} onChange={setValue} />
          ) : (
            <input id={inputId} inputMode="decimal" value={sv.value ?? ''}
              onChange={(e) => {
                const n = e.target.value.trim() === '' ? null : Number(e.target.value.replace(/[,\s]/g, ''));
                setValue(n !== null && Number.isFinite(n) ? n : null);
              }} />
          )}
        </div>
        <EvidenceBadge status={sv.evidenceStatus} />
        <button type="button" className="btn small" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? 'Hide source' : 'Source…'}
        </button>
      </div>
      {sv.sourceName && <div className="small muted">Source: {sv.sourceName}</div>}
      {open && <ProvenanceEditor idPrefix={label.replace(/\s+/g, '-')} prov={sv} onChange={(p) => onChange({ ...sv, ...p })} />}
    </div>
  );
}

/**
 * Clickable outbound link for a stored listing/comp/source URL.
 *
 * Renders a link ONLY for an absolute http(s) URL. A non-URL reference (MLS number,
 * "county records", a research reference key) renders as plain text — the operator sees
 * exactly what was recorded, and a stored string can never become a `javascript:` click
 * target. `rel="noreferrer"` keeps the workspace out of the portal's referrer log.
 */
export function SourceLink({ url, fallbackLabel, plainWhenNotUrl = true, className = '' }: {
  url: string | null | undefined;
  /** Overrides the auto-detected portal/hostname label. */
  fallbackLabel?: string;
  /** When false, a non-URL value renders nothing instead of plain text. */
  plainWhenNotUrl?: boolean;
  className?: string;
}) {
  const safe = toSafeExternalUrl(url);
  if (!safe) {
    if (!plainWhenNotUrl) return null;
    const raw = (url ?? '').trim();
    return raw ? <span className={`muted ${className}`.trim()} title="Not a web address — recorded reference only">{raw}</span> : null;
  }
  return (
    <a className={`source-link ${className}`.trim()} href={safe} target="_blank" rel="noreferrer"
      title={safe}>
      {fallbackLabel ?? linkLabel(safe)} <span aria-hidden="true">↗</span>
    </a>
  );
}

/** Prominent "open the listing" affordance. Renders nothing without a usable URL. */
export function OpenListingButton({ url, label, small, compact }: {
  url: string | null | undefined;
  label?: string;
  small?: boolean;
  /**
   * Just the portal's name — "↗ Zillow" rather than "↗ Open on Zillow". For the header,
   * where five buttons compete for one row; the title attribute still carries the full URL,
   * and the accessible name says what opening it does.
   */
  compact?: boolean;
}) {
  const safe = toSafeExternalUrl(url);
  if (!safe) return null;
  const portal = linkLabel(safe);
  return (
    <a className={`btn${small ? ' small' : ''} listing-open`} href={safe} target="_blank" rel="noreferrer"
      title={safe}
      // Only the compact form needs a spoken name beyond its own text, and that name still
      // contains the visible word — "Zillow" — so saying what is on the button continues to
      // work for voice control. The full form is already a sentence; overriding it there
      // would make the accessible name and the visible text disagree.
      aria-label={compact && !label ? `Open the listing on ${portal}` : undefined}>
      ↗ {label ?? (compact ? portal : `Open on ${portal}`)}
    </a>
  );
}

/** Banner shown when a form reopened with autosaved, never-saved values. */
export function DraftRestoredNotice({ state }: { state: { restored: boolean; savedAt: string; dismiss: () => void } }) {
  if (!state.restored) return null;
  return (
    <div className="notice info small draft-restored" role="status">
      <span>
        Restored your unsaved entries from {new Date(state.savedAt).toLocaleString()}. Nothing has
        been saved to the record yet — press Save to keep them.
      </span>
      <button className="btn small" onClick={state.dismiss}>Discard restored draft</button>
    </div>
  );
}

/** Small "autosaved" indicator for long forms. */
export function AutosaveIndicator({ savedAt }: { savedAt: string }) {
  if (!savedAt) return null;
  return <span className="small muted autosave-dot">Autosaved {new Date(savedAt).toLocaleTimeString()}</span>;
}

/** Render email body text with visible MISSING markers highlighted (text-only). */
export function EmailBody({ text }: { text: string }) {
  const parts = text.split(/(⟦MISSING: [^⟧]+⟧)/g);
  return (
    <pre className="emailbody">
      {parts.map((p, i) => p.startsWith('⟦MISSING:')
        ? <mark key={i} className="missing-var">{p}</mark>
        : <span key={i}>{p}</span>)}
    </pre>
  );
}
