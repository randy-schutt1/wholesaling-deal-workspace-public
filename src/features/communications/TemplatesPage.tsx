// Email templates — the operator's own wording, kept simple (owner, 2026-09-06): add one,
// edit one, delete one. Every save publishes a new version and archives the previous, so the
// list stays one row per template while the history underneath is still append-only.

import { useEffect, useMemo, useState } from 'react';
import type { EmailTemplate, EmailTemplateType, EmailTemplateVersion } from '../../domain/types';
import { useConfig, useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import { extractVariables, TEMPLATE_VARIABLE_ALLOWLIST } from '../../domain/templates';
import { ConfirmDialog, Field, Modal } from '../../components/ui';
import {
  EMAIL_TYPES, createTemplate, deleteTemplate, ensureProgressTemplates, publishTemplateWording,
  renameTemplate,
} from '../../services/emailTemplateService';
import { formatDateTime } from '../../utils/util';

const TYPE_LABEL = (type: EmailTemplateType) => EMAIL_TYPES.find((t) => t.value === type)?.label ?? type;

interface Row { template: EmailTemplate; live: EmailTemplateVersion | undefined; versions: EmailTemplateVersion[] }

export default function TemplatesPage() {
  const cfg = useConfig();
  const op = cfg?.currentOperatorId ?? 'op-owner';
  useEffect(() => { void ensureProgressTemplates(op); }, [op]);
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const { data } = useQuery<Row[]>(async () => {
    const templates = await repos.emailTemplates.getAll();
    const versions = await repos.emailTemplateVersions.getAll();
    return templates
      .map((t) => {
        const own = versions.filter((v) => v.templateId === t.id).sort((a, b) => b.version - a.version);
        return { template: t, live: own.find((v) => v.id === t.currentPublishedVersionId) ?? own[0], versions: own };
      })
      .sort((a, b) => a.template.name.localeCompare(b.template.name));
  }, [], ['emailTemplates', 'emailTemplateVersions']);

  return (
    <div className="content">
      <div className="row between">
        <h1>Email templates</h1>
        <button className="btn primary" onClick={() => setEditing('new')}>+ New template</button>
      </div>
      <p className="muted small">
        Your wording. Only allowlisted variables render; anything else stays as literal text, and
        a missing value is always shown rather than invented. Each save keeps the previous
        wording as history, so a letter already sent can be read back as it went out.
      </p>
      <div className="notice info small">Allowed variables: {TEMPLATE_VARIABLE_ALLOWLIST.map((v) => `{{${v}}}`).join(' ')}</div>
      {error && <div className="notice error" role="alert">{error}</div>}
      {(data ?? []).length === 0 && <p className="muted">No templates yet.</p>}
      {(data ?? []).map((row) => (
        <div className="card template-card" key={row.template.id}>
          <div className="row between">
            <div>
              <h2 style={{ margin: 0 }}>
                {row.template.name} <span className="badge neutral">{TYPE_LABEL(row.template.type)}</span>
              </h2>
              <div className="small muted">
                {row.live ? <>v{row.live.version} · updated {formatDateTime(row.live.updatedAt)}</> : 'No wording yet'}
              </div>
            </div>
            <div className="row">
              <button className="btn small" onClick={() => setEditing(row)}>Edit</button>
              <button className="btn small danger" onClick={() => setRemoving(row)}>Delete</button>
            </div>
          </div>
          {row.live && (
            <details className="script-item" style={{ marginTop: 8 }}>
              <summary className="small"><strong>Subject:</strong> {row.live.subject || '(none)'}</summary>
              <pre className="call-notes-readonly" style={{ marginTop: 6 }}>{row.live.body}</pre>
              {row.versions.length > 1 && (
                <p className="small muted" style={{ margin: '6px 0 0' }}>
                  {row.versions.length - 1} earlier version{row.versions.length === 2 ? '' : 's'} kept as history.
                </p>
              )}
            </details>
          )}
        </div>
      ))}
      {editing && (
        <TemplateEditor
          row={editing === 'new' ? null : editing}
          operatorId={op}
          onClose={() => setEditing(null)}
        />
      )}
      {removing && (
        <ConfirmDialog
          title="Delete template"
          scope={`“${removing.template.name}” will no longer be offered when drafting an email. Drafts and letters already written from it keep their wording.`}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            try { await deleteTemplate(removing.template.id, op); setError(''); }
            catch (e) { setError(e instanceof Error ? e.message : String(e)); }
            setRemoving(null);
          }}
        />
      )}
    </div>
  );
}

function TemplateEditor({ row, operatorId, onClose }: {
  row: Row | null; operatorId: string; onClose: () => void;
}) {
  const [name, setName] = useState(row?.template.name ?? '');
  const [type, setType] = useState<EmailTemplateType>(row?.template.type ?? 'GENERAL_EMAIL');
  const [subject, setSubject] = useState(row?.live?.subject ?? '');
  const [body, setBody] = useState(row?.live?.body ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const disallowed = useMemo(() => {
    const vars = [...extractVariables(subject), ...extractVariables(body)];
    return vars.filter((v) => !(TEMPLATE_VARIABLE_ALLOWLIST as readonly string[]).includes(v));
  }, [subject, body]);

  const save = async () => {
    setBusy(true);
    try {
      if (row) {
        await renameTemplate({ templateId: row.template.id, name, type, operatorId });
        await publishTemplateWording({ templateId: row.template.id, wording: { subject, body }, operatorId });
      } else {
        await createTemplate({ name, type, wording: { subject, body }, operatorId });
      }
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={row ? `Edit ${row.template.name}` : 'New template'} onClose={onClose} wide>
      {error && <div className="notice error" role="alert">{error}</div>}
      {disallowed.length > 0 && (
        <div className="notice warn">
          These variables are not on the allowlist and will render as literal text: {disallowed.map((d) => `{{${d}}}`).join(', ')}
        </div>
      )}
      <div className="grid2">
        <Field label="Template name"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Offer letter — cash" /></Field>
        <Field label="Email type">
          <select value={type} onChange={(e) => setType(e.target.value as EmailTemplateType)}>
            {EMAIL_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Subject"><input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
      <Field label="Body (plain text)"><textarea rows={14} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" disabled={busy} onClick={() => void save()}>{row ? 'Save changes' : 'Create template'}</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
      {row && <p className="small muted" style={{ marginTop: 6 }}>Saving publishes v{(row.versions[0]?.version ?? 0) + 1}; the current wording is kept as history.</p>}
    </Modal>
  );
}
