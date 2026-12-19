/**
 * Documents — the paperwork this deal produced (D-101).
 *
 * The signed contract, the assignment, the title commitment, the inspection report. Files live
 * locally in this browser, exactly as photographs do; with cloud sync on they travel to the
 * owner's own private storage and nowhere else.
 *
 * Deliberately not the Resource Library. That is the shelf — templates and blank contracts
 * consulted while working. This is evidence on one address.
 */

import { useRef, useState } from 'react';
import type { Property, PropertyDocument, PropertyDocumentCategory } from '../../../domain/types';
import { useQuery } from '../../../app/hooks';
import { formatDateTime } from '../../../utils/util';
import { ConfirmDialog, EvidenceBadge, Field } from '../../../components/ui';
import {
  DOCUMENT_ACCEPT_ATTRIBUTE, DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, archiveDocument,
  attachDocument, deleteDocument, documentBlob, documentsForProperty, formatBytes,
  updateDocument,
} from '../../../services/propertyDocumentService';
import { transactionForProperty } from '../../../services/transactionService';

/**
 * Open a stored document.
 *
 * An object URL is created for the click and revoked once the tab has taken it. Downloads
 * inside a sandboxed context can be blocked, so this opens rather than forces a save — the
 * browser's own viewer is where a PDF is read anyway.
 */
async function openDocument(id: string, fileName: string): Promise<string | null> {
  const blob = await documentBlob(id);
  if (!blob) return `${fileName} has no stored file. It may have failed to save.`;
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return null;
}

export function DocumentRow({ document: doc, operatorId, onChanged, onError }: {
  document: PropertyDocument;
  operatorId: string;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(doc.title);
  const [category, setCategory] = useState<PropertyDocumentCategory>(doc.category);
  const [notes, setNotes] = useState(doc.notes);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async () => {
    try {
      await updateDocument(doc.id, { title, category, notes }, operatorId);
      setEditing(false);
      onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <li className="doc-row">
      <div className="doc-main">
        <button type="button" className="doc-title"
          onClick={() => void openDocument(doc.id, doc.fileName).then((err) => err && onError(err))}>
          {doc.title}
        </button>
        <div className="doc-meta small muted">
          <span className="badge neutral">{DOCUMENT_CATEGORY_LABELS[doc.category]}</span>
          <span>{doc.fileName}</span>
          <span>{formatBytes(doc.byteSize)}</span>
          <span>{formatDateTime(doc.createdAt)}</span>
          <EvidenceBadge status={doc.evidenceStatus} />
        </div>
        {doc.notes && !editing && <p className="small doc-notes">{doc.notes}</p>}
      </div>

      <div className="doc-actions">
        <button type="button" className="btn small" onClick={() => setEditing((e) => !e)}>
          {editing ? 'Cancel' : 'Edit'}
        </button>
        {/* Archive keeps the file. A signed contract is evidence, and evidence is not
            something to shred because a list looked untidy. */}
        <button type="button" className="btn small"
          onClick={() => void archiveDocument(doc.id, operatorId).then(onChanged)}>
          Archive
        </button>
        <button type="button" className="btn small danger" onClick={() => setConfirmDelete(true)}>
          Delete
        </button>
      </div>

      {editing && (
        <div className="doc-edit grid3">
          <Field label="Title"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Category">
            <select value={category}
              onChange={(e) => setCategory(e.target.value as PropertyDocumentCategory)}>
              {DOCUMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>{DOCUMENT_CATEGORY_LABELS[c]}</option>
              ))}
            </select>
          </Field>
          <Field label="Note"><input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <button className="btn small primary" onClick={() => void save()}>Save</button>
        </div>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${doc.title}?`}
          scope="this document and its stored file"
          onConfirm={() => {
            void deleteDocument(doc.id, operatorId).then(() => {
              setConfirmDelete(false);
              onChanged();
            });
          }}
          onClose={() => setConfirmDelete(false)}
        >
          <p className="small">
            The file is removed from this workspace permanently. <strong>Archive</strong> it
            instead if you only want it out of the list — that keeps the file.
          </p>
        </ConfirmDialog>
      )}
    </li>
  );
}

/**
 * The attach control, reused by the Contract panel so paperwork can be filed from where it is
 * being worked rather than only from the Documents list.
 */
export function AttachDocuments({ property, operatorId, category, label, onAttached }: {
  property: Property;
  operatorId: string;
  /** Pre-set the category when the context already knows it. */
  category?: PropertyDocumentCategory;
  label?: string;
  onAttached: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const take = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true); setError('');
    const problems: string[] = [];
    // Each file is written as it arrives rather than buffered: a rejected tenth file must not
    // discard the nine that were fine.
    const transaction = await transactionForProperty(property.id) ?? null;
    for (const file of Array.from(files)) {
      try {
        await attachDocument({ propertyId: property.id, file, category, transaction, operatorId });
      } catch (e) {
        problems.push(e instanceof Error ? e.message : String(e));
      }
    }
    setBusy(false);
    setError(problems.join(' '));
    if (input.current) input.current.value = '';
    onAttached();
  };

  return (
    <div className="doc-attach">
      <input
        ref={input} type="file" multiple accept={DOCUMENT_ACCEPT_ATTRIBUTE}
        aria-label={label ?? 'Attach documents'}
        disabled={busy}
        onChange={(e) => void take(e.target.files)}
      />
      {busy && <span className="small muted">Attaching…</span>}
      {error && <p className="small notice warn" role="alert">{error}</p>}
    </div>
  );
}

export default function DocumentsTab({ property, operatorId }: {
  property: Property; operatorId: string;
}) {
  const { data: docs, refresh } = useQuery(
    () => documentsForProperty(property.id), [property.id], ['propertyDocuments'],
  );
  const [error, setError] = useState('');

  return (
    <div className="card documents-card">
      <div className="row between card-head">
        <h2>Documents</h2>
        <span className="small muted">
          {(docs ?? []).length} on file · stored in this browser
        </span>
      </div>

      <p className="small muted">
        The paperwork this deal produced — the signed contract, the assignment, title and
        inspection reports. Files stay on this device; with cloud sync on they are mirrored to
        your own private storage and nowhere else. Up to 30 MB each.
      </p>

      <AttachDocuments property={property} operatorId={operatorId} onAttached={refresh} />

      {error && <div className="notice error" role="alert">{error}</div>}

      {(docs ?? []).length === 0 ? (
        <p className="muted small" style={{ marginTop: 12 }}>
          Nothing attached yet. Add the signed contract here and it will also appear under
          Contract &amp; Closing.
        </p>
      ) : (
        <ul className="doc-list">
          {(docs ?? []).map((doc) => (
            <DocumentRow key={doc.id} document={doc} operatorId={operatorId}
              onChanged={refresh} onError={setError} />
          ))}
        </ul>
      )}
    </div>
  );
}
