/**
 * Contract & Closing — the half of the business that had nowhere to live (D-100).
 *
 * A signed contract used to be a date and a line of free text on the timeline. This panel is
 * where the deal is actually run from there: the earnest money, the dates that cost money when
 * missed, who is closing it, and — after funding — what the assignment actually paid.
 *
 * Two things it deliberately does not do. It does not create the contract: that stays with the
 * dated milestone in the header, which is the evidence step and the thing the progress score
 * counts. And it does not nag on this screen alone — every deadline saved here becomes a dated
 * task in the queue the operator already works from, because a deadline that only lives on a
 * panel is remembered, not tracked.
 */

import { useEffect, useState } from 'react';
import type { Contact, Property, PropertyContactRole, Transaction } from '../../../domain/types';
import { useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { formatCents, parseCurrencyToCents } from '../../../domain/money';
import { contactFullName } from '../../../domain/factories';
import { Field } from '../../../components/ui';
import {
  TRANSACTION_DEADLINES, TRANSACTION_STATUS_LABELS, saveTransaction, transactionAlerts,
  transactionForProperty,
} from '../../../services/transactionService';
import { documentsForProperty } from '../../../services/propertyDocumentService';
import { AttachDocuments, DocumentRow } from './DocumentsTab';

/**
 * A currency field that keeps what was typed and reports cents.
 *
 * Text state rather than a formatted controlled value, matching every other money input in
 * the workspace: reformatting mid-keystroke fights the operator, and a half-typed "12" is not
 * yet a number worth rewriting. An empty field is null — not zero, which would be a claim.
 */
function MoneyInput({ id, cents, onChange }: {
  /** Forwarded by `Field` so the label is actually associated with this input — a component
      that swallows the prop leaves its label pointing at nothing. */
  id?: string;
  cents: number | null; onChange: (cents: number | null) => void;
}) {
  const [text, setText] = useState(cents === null ? '' : String(cents / 100));
  // Re-syncs when the record is reloaded from storage, not on every keystroke.
  useEffect(() => { setText(cents === null ? '' : String(cents / 100)); }, [cents]);
  return (
    <input
      id={id} inputMode="decimal" value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value.trim() ? parseCurrencyToCents(e.target.value) : null);
      }}
    />
  );
}

/** Today as a local calendar date, for comparing against date-only deadlines. */
function todayLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function ContractTab({ property, operatorId }: {
  property: Property; operatorId: string;
}) {
  const { data: stored, refresh } = useQuery(
    () => transactionForProperty(property.id).then((t) => t ?? null),
    [property.id], ['transactions'],
  );
  const { data: closers } = useQuery(async () => {
    const [roles, contacts] = await Promise.all([
      repos.propertyContactRoles.getAll(), repos.contacts.getAll(),
    ]);
    const byId = new Map(contacts.map((c) => [c.id, c]));
    return roles
      .filter((r: PropertyContactRole) => r.propertyId === property.id
        && (r.role === 'TITLE_CONTACT' || r.role === 'ATTORNEY'))
      .map((r) => byId.get(r.contactId))
      .filter((c): c is Contact => !!c);
  }, [property.id], ['propertyContactRoles', 'contacts']);

  // The paperwork filed against this contract. Attaching a contract-category document links
  // it automatically, so the signed agreement sits beside the dates it created rather than
  // needing to be filed twice.
  const { data: papers, refresh: refreshPapers } = useQuery(
    async () => (await documentsForProperty(property.id))
      .filter((d) => d.transactionId || d.category === 'CONTRACT' || d.category === 'ASSIGNMENT'),
    [property.id], ['propertyDocuments'],
  );

  const [draft, setDraft] = useState<Transaction | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // Sync the draft when the record reloads, but do NOT clear the saved confirmation here:
  // saving triggers a refresh, and resetting on the reload it caused wiped the receipt before
  // anyone could read it. The confirmation is cleared by the next edit instead, which is the
  // moment it stops being true.
  useEffect(() => { setDraft(stored ?? null); }, [stored]);

  if (stored === undefined) return <p className="muted small">Reading the contract…</p>;

  if (!stored || !draft) {
    return (
      <div className="card">
        <h2>Contract &amp; Closing</h2>
        <p className="small muted" style={{ marginBottom: 0 }}>
          No signed contract on file. Record one with <strong>Record signed contract</strong> in
          the property header — it asks for the actual signing date and the document reference,
          and opens the record that tracks earnest money, deadlines and the fee from there.
        </p>
      </div>
    );
  }

  const alerts = transactionAlerts(draft, todayLocal());
  const set = (changes: Partial<Transaction>) => {
    setDraft({ ...draft, ...changes });
    setSaved(false);
  };
  const save = async () => {
    setError(''); setSaving(true);
    try {
      await saveTransaction(draft, operatorId);
      setSaved(true);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card contract-card">
      <div className="row between card-head">
        <h2>Contract &amp; Closing</h2>
        <span className={`badge ${draft.status === 'CLOSED' ? 'verified' : 'stage'}`}>
          {TRANSACTION_STATUS_LABELS[draft.status]}
        </span>
      </div>

      <p className="small muted">
        Signed {draft.contractSignedAt}
        {draft.documentReference ? ` · ${draft.documentReference}` : ''}
      </p>

      {/* What is outstanding, stated as fact. Never a conclusion — a passed date is a passed
          date, and what to do about it is the operator's call. */}
      {alerts.length > 0 && (
        <ul className="contract-alerts">
          {alerts.map((a) => (
            <li key={a.key} className={`contract-alert tone-${a.tone.toLowerCase()}`}>{a.text}</li>
          ))}
        </ul>
      )}

      {error && <div className="notice error" role="alert">{error}</div>}

      <h3>The contract</h3>
      <div className="grid3">
        <Field label="Status">
          <select value={draft.status}
            onChange={(e) => set({ status: e.target.value as Transaction['status'] })}>
            {(Object.keys(TRANSACTION_STATUS_LABELS) as Transaction['status'][]).map((s) => (
              <option key={s} value={s}>{TRANSACTION_STATUS_LABELS[s]}</option>
            ))}
          </select>
        </Field>
        <Field label="Purchase price">
          <MoneyInput cents={draft.purchasePriceCents}
            onChange={(v) => set({ purchasePriceCents: v })} />
        </Field>
        <Field label="Document reference">
          <input value={draft.documentReference}
            onChange={(e) => set({ documentReference: e.target.value })} />
        </Field>
      </div>

      <h3>Earnest money</h3>
      <div className="grid3">
        <Field label="Amount">
          <MoneyInput cents={draft.emdAmountCents}
            onChange={(v) => set({ emdAmountCents: v })} />
        </Field>
        <Field label="Held by" hint="Title company or attorney escrow">
          <input value={draft.emdHeldBy} onChange={(e) => set({ emdHeldBy: e.target.value })} />
        </Field>
        <Field label="Received on">
          <input type="date" value={draft.emdReceivedAt}
            onChange={(e) => set({ emdReceivedAt: e.target.value })} />
        </Field>
      </div>

      <h3>Deadlines</h3>
      <p className="small muted">
        Each date saved here becomes a task in the follow-up queue, due at 9am that morning.
        Moving a date moves its task; clearing one cancels it.
      </p>
      <div className="grid2">
        {TRANSACTION_DEADLINES.map((d) => (
          <Field key={d.key} label={d.label}>
            <input type="date" value={draft[d.field]}
              onChange={(e) => set({ [d.field]: e.target.value } as Partial<Transaction>)} />
          </Field>
        ))}
      </div>

      <h3>Closing</h3>
      <div className="grid3">
        <Field label="Title company">
          <input value={draft.titleCompany}
            onChange={(e) => set({ titleCompany: e.target.value })} />
        </Field>
        <Field label="Closing contact" hint="A title or attorney contact on this property">
          <select value={draft.closingContactId}
            onChange={(e) => set({ closingContactId: e.target.value })}>
            <option value="">— none —</option>
            {(closers ?? []).map((c) => (
              <option key={c.id} value={c.id}>{contactFullName(c)}</option>
            ))}
          </select>
        </Field>
        <Field label="Actual closing date">
          <input type="date" value={draft.actualCloseAt}
            onChange={(e) => set({ actualCloseAt: e.target.value })} />
        </Field>
      </div>

      <h3>The fee</h3>
      <div className="grid3">
        <Field label="Expected assignment fee">
          <MoneyInput cents={draft.assignmentFeeCents}
            onChange={(v) => set({ assignmentFeeCents: v })} />
        </Field>
        <Field label="Fee actually received"
          hint="Filled in after funding — the number that says whether the deal worked">
          <MoneyInput cents={draft.feeReceivedCents}
            onChange={(v) => set({ feeReceivedCents: v })} />
        </Field>
        {draft.assignmentFeeCents !== null && draft.feeReceivedCents !== null
          && draft.assignmentFeeCents !== draft.feeReceivedCents && (
          <div className="contract-variance">
            <span className="small muted">Variance</span>
            <strong className={draft.feeReceivedCents < draft.assignmentFeeCents ? 'tone-danger' : 'tone-ok'}>
              {draft.feeReceivedCents < draft.assignmentFeeCents ? '−' : '+'}
              {formatCents(Math.abs(draft.feeReceivedCents - draft.assignmentFeeCents))}
            </strong>
          </div>
        )}
      </div>

      <h3>Paperwork</h3>
      <p className="small muted">
        The signed contract and anything that amends it. Files stay on this device; attaching
        one here files it against this contract and it also appears under Documents.
      </p>
      <AttachDocuments
        property={property} operatorId={operatorId} category="CONTRACT"
        label="Attach contract paperwork" onAttached={refreshPapers}
      />
      {(papers ?? []).length === 0 ? (
        <p className="small muted">No contract document attached yet.</p>
      ) : (
        <ul className="doc-list">
          {(papers ?? []).map((doc) => (
            <DocumentRow key={doc.id} document={doc} operatorId={operatorId}
              onChanged={refreshPapers} onError={setError} />
          ))}
        </ul>
      )}

      <Field label="Notes">
        <textarea rows={2} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
      </Field>

      <div className="row" style={{ marginTop: 10, alignItems: 'center', gap: 10 }}>
        <button className="btn primary" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save contract'}
        </button>
        {saved && <span className="small muted" role="status">Saved — deadlines are in the queue.</span>}
      </div>
    </div>
  );
}
