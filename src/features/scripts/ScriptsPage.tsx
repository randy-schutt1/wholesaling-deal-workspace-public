import { useState } from 'react';
import type {
  BranchOperator, ConversationPath, QuestionType, ScriptDefinition, ScriptItem, ScriptSection, ScriptVersion,
} from '../../domain/types';
import { useConfig, useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import {
  adoptSellerScript, createDraftVersion, createScriptDefinition, previewSellerAdoption, publishVersion,
  saveDraftSections,
} from '../../services/scriptService';
import { CONVERSATION_PATHS, isConversationPath } from '../../domain/conversationPaths';
import { AGENT_CALL_FRAMEWORK_SECTIONS, AGENT_FRAMEWORK_DRAFT_NOTE } from '../../seed/agentCallFramework';
import { ALLOWED_OPERATORS } from '../../domain/branches';
import { isVisible, type AnswerValue } from '../../domain/branches';
import { Field, Modal } from '../../components/ui';
import WordingEditor from './WordingEditor';
import { formatDateTime, uuid } from '../../utils/util';

const QUESTION_TYPES: QuestionType[] = ['TEXT', 'LONG_TEXT', 'CURRENCY', 'NUMBER', 'DATE', 'DATETIME', 'SINGLE_SELECT', 'MULTI_SELECT', 'BOOLEAN', 'CONDITION_RATING', 'PHONE', 'EMAIL', 'INFORMATION_ONLY'];
const BINDINGS = ['', 'property.sqft', 'property.beds', 'property.baths', 'property.yearBuilt', 'property.askingPrice', 'property.occupancyStatus', 'conversation.hasOtherOffers'];

export default function ScriptsPage() {
  const cfg = useConfig();
  const op = cfg?.currentOperatorId ?? 'op-owner';
  const [editing, setEditing] = useState<ScriptVersion | null>(null);
  const [wording, setWording] = useState<{ def: ScriptDefinition; version: ScriptVersion } | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const { data } = useQuery(async () => {
    const defs = await repos.scriptDefinitions.getAll();
    const versions = await repos.scriptVersions.getAll();
    return defs.map((d) => ({
      def: d,
      versions: versions.filter((v) => v.scriptDefinitionId === d.id).sort((a, b) => b.version - a.version),
    }));
  }, [], ['scriptDefinitions', 'scriptVersions']);

  return (
    <div className="content">
      <div className="row between">
        <div>
          <h1>Script library</h1>
          <p className="muted small">
            <strong>Edit wording</strong> changes what a script says, and publishes it in one
            step. <strong>Change structure…</strong> opens the full builder for question
            types, options and branching. Published versions are immutable either way, so
            every past call keeps the exact script it was read from.
          </p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>+ New script</button>
      </div>
      {error && <div className="notice error" role="alert">{error}</div>}
      {notice && <div className="notice ok" role="status">{notice}</div>}
      <SellerAdoptionPanel operatorId={op} onApplied={(n) => { setError(''); setNotice(n); }} />
      {(data ?? []).map(({ def, versions }) => (
        <div className="card" key={def.id}>
          <div className="row between">
            <div>
              <h2>{def.name} <span className="badge neutral">{def.audience}</span></h2>
              <p className="small muted">{def.purpose}</p>
            </div>
            <div className="row">
              {/* The common edit, first and by itself. Changing a line of wording should not
                  route through the structure builder — that is what sent wording changes to
                  a developer instead of being made here. */}
              {(() => {
                const live = versions.find((v) => v.id === def.currentPublishedVersionId && v.status === 'PUBLISHED');
                return (
                  <button className="btn small primary" disabled={!live}
                    title={live ? 'Change what the script says' : 'Publish a version first'}
                    onClick={() => live && setWording({ def, version: live })}>
                    Edit wording
                  </button>
                );
              })()}
              {/* The owner's own call framework, loaded as a new draft so it goes through the
                  normal review-then-publish gate rather than replacing a published version. */}
              {def.audience === 'LISTING_AGENT' && (
                <button className="btn small" onClick={async () => {
                  const draft = await createDraftVersion(def.id, op, structuredClone(AGENT_CALL_FRAMEWORK_SECTIONS));
                  await saveDraftSections(draft.id, structuredClone(AGENT_CALL_FRAMEWORK_SECTIONS), op);
                  setEditing({ ...draft, approvalNote: AGENT_FRAMEWORK_DRAFT_NOTE });
                }}>Load agent call framework</button>
              )}
              <button className="btn small" onClick={async () => {
                const from = versions.find((v) => v.id === def.currentPublishedVersionId) ?? versions[0];
                const draft = await createDraftVersion(def.id, op, undefined, from?.id);
                setEditing(draft);
              }}>Change structure…</button>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Version</th><th>Status</th><th>Sections</th><th>Updated</th><th>Approval note</th><th></th></tr></thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.id}>
                    <td>v{v.version}</td>
                    <td><span className={`badge ${v.status === 'PUBLISHED' ? 'verified' : v.status === 'DRAFT' ? 'estimated' : 'unknown'}`}>{v.status}</span></td>
                    <td>{v.sections.length}</td>
                    <td className="small">{formatDateTime(v.updatedAt)}</td>
                    <td className="small muted">{v.approvalNote}</td>
                    <td className="row">
                      {v.status === 'DRAFT' ? (
                        <>
                          <button className="btn small" onClick={() => setEditing(v)}>Edit draft</button>
                          <button className="btn small primary" onClick={async () => {
                            try { await publishVersion(v.id, op, 'Published by owner — wording still pending local professional review'); }
                            catch (e) { setError(e instanceof Error ? e.message : String(e)); }
                          }}>Publish</button>
                        </>
                      ) : (
                        <button className="btn small" onClick={() => setEditing(v)}>View (read-only)</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {wording && (
        <WordingEditor
          definition={wording.def}
          version={wording.version}
          operatorId={op}
          onClose={() => setWording(null)}
          onPublished={(v) => {
            setWording(null);
            setError('');
            setNotice(`Published v${v.version}. The call drawer is using the new wording now.`);
          }}
        />
      )}
      {editing && <ScriptEditor version={editing} operatorId={op} onClose={() => setEditing(null)} />}
      {creating && <NewScriptModal operatorId={op} onClose={() => setCreating(false)} onCreated={(v) => { setCreating(false); setEditing(v); }} />}
    </div>
  );
}

function NewScriptModal({ operatorId, onClose, onCreated }: {
  operatorId: string; onClose: () => void; onCreated: (v: ScriptVersion) => void;
}) {
  const [name, setName] = useState('');
  const [audience, setAudience] = useState<'LISTING_AGENT' | 'SELLER' | 'OBJECTIONS' | 'OFFER_PRESENTATION'>('SELLER');
  const [purpose, setPurpose] = useState('');
  return (
    <Modal title="New script" onClose={onClose}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Audience">
        <select value={audience} onChange={(e) => setAudience(e.target.value as typeof audience)}>
          <option value="LISTING_AGENT">Listing agent</option><option value="SELLER">Direct seller</option>
          <option value="OBJECTIONS">Objection library</option><option value="OFFER_PRESENTATION">Offer presentation</option>
        </select>
      </Field>
      <Field label="Purpose"><input value={purpose} onChange={(e) => setPurpose(e.target.value)} /></Field>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" disabled={!name.trim()} onClick={async () => {
          const { draft } = await createScriptDefinition({ audience, name, purpose, operatorId });
          onCreated(draft);
        }}>Create draft</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

function ScriptEditor({ version, operatorId, onClose }: {
  version: ScriptVersion; operatorId: string; onClose: () => void;
}) {
  const readOnly = version.status !== 'DRAFT';
  const [sections, setSections] = useState<ScriptSection[]>(structuredClone(version.sections));
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, AnswerValue>>({});
  const [showPreview, setShowPreview] = useState(false);
  const [error, setError] = useState('');

  const setSection = (i: number, patch: Partial<ScriptSection>) =>
    setSections((prev) => prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  const moveSection = (i: number, dir: -1 | 1) => setSections((prev) => {
    const next = [...prev]; const j = i + dir;
    if (j < 0 || j >= next.length) return prev;
    [next[i], next[j]] = [next[j], next[i]]; return next;
  });
  const setItem = (si: number, ii: number, patch: Partial<ScriptItem>) =>
    setSection(si, { items: sections[si].items.map((it, idx) => (idx === ii ? { ...it, ...patch } : it)) });
  const moveItem = (si: number, ii: number, dir: -1 | 1) => {
    const items = [...sections[si].items]; const j = ii + dir;
    if (j < 0 || j >= items.length) return;
    [items[ii], items[j]] = [items[j], items[ii]];
    setSection(si, { items });
  };

  return (
    <Modal title={`${readOnly ? 'View' : 'Edit'} script version v${version.version} (${version.status})`} onClose={onClose} wide>
      {readOnly && <div className="notice info">Published/archived versions are immutable. Create a new draft to change wording.</div>}
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="row" style={{ marginBottom: 8 }}>
        <button className="btn small" onClick={() => setShowPreview((o) => !o)}>{showPreview ? 'Hide preview' : 'Preview with sample answers'}</button>
        {!readOnly && <button className="btn small" onClick={() => setSections([...sections, { id: uuid().slice(0, 8), title: 'New section', items: [] }])}>+ Add section</button>}
      </div>
      {showPreview ? (
        <div>
          {sections.filter((s) => isVisible(s.showWhen, previewAnswers)).map((s) => (
            <div key={s.id}>
              <div className="script-section-title">{s.title}</div>
              {s.items.filter((it) => isVisible(it.showWhen, previewAnswers)).map((it) => (
                <div className="script-item" key={it.id}>
                  <div className="prompt">{it.prompt}</div>
                  {(it.type === 'SINGLE_SELECT' || it.type === 'CONDITION_RATING') && (
                    <select value={(previewAnswers[it.id] as string) ?? ''} onChange={(e) => setPreviewAnswers({ ...previewAnswers, [it.id]: e.target.value, ...(it.fieldBinding ? { [it.fieldBinding]: e.target.value } : {}) })}>
                      <option value="">—</option>
                      {(it.options ?? []).map((o) => <option key={o}>{o}</option>)}
                    </select>
                  )}
                  {it.type !== 'SINGLE_SELECT' && it.type !== 'CONDITION_RATING' && it.type !== 'INFORMATION_ONLY' && (
                    <input value={(previewAnswers[it.id] as string) ?? ''} onChange={(e) => setPreviewAnswers({ ...previewAnswers, [it.id]: e.target.value, ...(it.fieldBinding ? { [it.fieldBinding]: e.target.value } : {}) })} />
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        sections.map((s, si) => (
          <div className="card tight" key={s.id}>
            <div className="row">
              <input style={{ fontWeight: 700, flex: 1 }} disabled={readOnly} value={s.title} onChange={(e) => setSection(si, { title: e.target.value })} />
              {/* Which conversation path a seller section belongs to (D-152). Shared sections are
                  read on every call; a path section only while that path is open. */}
              <select disabled={readOnly} style={{ width: 'auto' }} aria-label="Conversation path"
                value={s.path ?? ''}
                onChange={(e) => {
                  const v = e.target.value;
                  setSection(si, { path: isConversationPath(v) ? v as ConversationPath : undefined });
                }}>
                <option value="">Shared</option>
                {CONVERSATION_PATHS.map((p) => <option key={p.id} value={p.id}>{p.label} path</option>)}
              </select>
              {!readOnly && (
                <>
                  <button className="btn small" aria-label="Move section up" onClick={() => moveSection(si, -1)}>↑</button>
                  <button className="btn small" aria-label="Move section down" onClick={() => moveSection(si, 1)}>↓</button>
                  <button className="btn small" onClick={() => setSections(sections.filter((_, i) => i !== si))}>✕</button>
                </>
              )}
            </div>
            {s.items.map((it, ii) => (
              <div className="script-item" key={it.id}>
                <div className="row">
                  <textarea style={{ flex: 1, minHeight: 40 }} disabled={readOnly} value={it.prompt} onChange={(e) => setItem(si, ii, { prompt: e.target.value })} />
                  {!readOnly && (
                    <>
                      <button className="btn small" aria-label="Move item up" onClick={() => moveItem(si, ii, -1)}>↑</button>
                      <button className="btn small" aria-label="Move item down" onClick={() => moveItem(si, ii, 1)}>↓</button>
                      <button className="btn small" onClick={() => setSection(si, { items: s.items.filter((_, i) => i !== ii) })}>✕</button>
                    </>
                  )}
                </div>
                <div className="row small" style={{ marginTop: 4 }}>
                  <select disabled={readOnly} style={{ width: 'auto' }} value={it.type} onChange={(e) => setItem(si, ii, { type: e.target.value as QuestionType })}>
                    {QUESTION_TYPES.map((t) => <option key={t}>{t}</option>)}
                  </select>
                  {(it.type === 'SINGLE_SELECT' || it.type === 'MULTI_SELECT' || it.type === 'CONDITION_RATING') && (
                    <input disabled={readOnly} style={{ width: 220 }} placeholder="Options, comma-separated"
                      value={(it.options ?? []).join(', ')}
                      onChange={(e) => setItem(si, ii, { options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                  )}
                  <select disabled={readOnly} style={{ width: 'auto' }} value={it.fieldBinding ?? ''}
                    onChange={(e) => setItem(si, ii, { fieldBinding: e.target.value || undefined })}
                    aria-label="Field binding">
                    {BINDINGS.map((b) => <option key={b} value={b}>{b || 'no field binding'}</option>)}
                  </select>
                  <label style={{ fontWeight: 400 }}>
                    <input type="checkbox" style={{ width: 'auto', marginRight: 4 }} disabled={readOnly}
                      checked={!!it.required} onChange={(e) => setItem(si, ii, { required: e.target.checked })} />
                    required
                  </label>
                </div>
                <BranchEditor item={it} readOnly={readOnly} allIds={sections.flatMap((sec) => sec.items.map((x) => ({ id: x.id, binding: x.fieldBinding })))}
                  onChange={(showWhen) => setItem(si, ii, { showWhen })} />
              </div>
            ))}
            {!readOnly && (
              <button className="btn small" onClick={() => setSection(si, { items: [...s.items, { id: uuid().slice(0, 8), type: 'TEXT', prompt: 'New question' }] })}>+ Add question</button>
            )}
          </div>
        ))
      )}
      <div className="row" style={{ marginTop: 10 }}>
        {!readOnly && (
          <button className="btn primary" onClick={async () => {
            try { await saveDraftSections(version.id, sections, operatorId); onClose(); }
            catch (e) { setError(e instanceof Error ? e.message : String(e)); }
          }}>Save draft</button>
        )}
        <button className="btn" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

function BranchEditor({ item, readOnly, allIds, onChange }: {
  item: ScriptItem; readOnly: boolean;
  allIds: { id: string; binding?: string }[];
  onChange: (c: ScriptItem['showWhen']) => void;
}) {
  const cond = item.showWhen;
  const fieldOptions = [...new Set(allIds.flatMap((x) => [x.id, ...(x.binding ? [x.binding] : [])]))];
  return (
    <div className="row small" style={{ marginTop: 4 }}>
      <span className="muted">Show when:</span>
      <select disabled={readOnly} style={{ width: 'auto' }} value={cond?.field ?? ''}
        onChange={(e) => onChange(e.target.value ? { field: e.target.value, operator: cond?.operator ?? 'EQUALS', value: cond?.value ?? '' } : undefined)}>
        <option value="">always visible</option>
        {fieldOptions.map((f) => <option key={f} value={f}>{f}</option>)}
      </select>
      {cond && (
        <>
          <select disabled={readOnly} style={{ width: 'auto' }} value={cond.operator}
            onChange={(e) => onChange({ ...cond, operator: e.target.value as BranchOperator })}>
            {ALLOWED_OPERATORS.map((o) => <option key={o}>{o}</option>)}
          </select>
          {!['IS_EMPTY', 'IS_NOT_EMPTY'].includes(cond.operator) && (
            <input disabled={readOnly} style={{ width: 140 }} value={Array.isArray(cond.value) ? cond.value.join(',') : String(cond.value ?? '')}
              onChange={(e) => onChange({ ...cond, value: cond.operator === 'IN' ? e.target.value.split(',').map((x) => x.trim()) : e.target.value })} />
          )}
        </>
      )}
    </div>
  );
}

/**
 * A seller-script update (D-152 paths, D-153 rental income, D-154 qualification up front), offered when the workspace's script
 * could not be adopted on its own: a custom section, or an item the owner had moved by hand. Shows exactly what
 * applying would do — nothing is deleted either way — and publishes only on Apply. Renders
 * nothing once the seller script has its conversation paths.
 */
function SellerAdoptionPanel({ operatorId, onApplied }: { operatorId: string; onApplied: (notice: string) => void }) {
  const { data: preview } = useQuery(previewSellerAdoption, [], ['scriptDefinitions', 'scriptVersions']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!preview || preview.report.status === 'ALREADY_ADOPTED') return null;
  const r = preview.report;
  const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  return (
    <div className="card" role="region" aria-label="Seller script update">
      <h2>Seller script update</h2>
      {r.steps?.includes('CONVERSATION_PATHS') && (
        <p className="small">
          <strong>Shared opening, then Cash Offer or Seller Finance.</strong> Intro, Confirm sell,
          Confirm price, Motivation and Property stay one shared opening, then you open the Cash
          Offer or the Seller Finance questions.
        </p>
      )}
      {r.steps?.includes('RENTAL_INCOME') && (
        <p className="small">
          <strong>Seller Finance rental income.</strong> Its own section for what the house rents
          for now and what it could rent for, ahead of the running costs.
        </p>
      )}
      {r.steps?.includes('QUALIFICATION') && (
        <p className="small">
          <strong>Qualify first.</strong> What is owed is asked right under the price (and no longer
          again inside Seller Finance), occupancy moves up into Motivation, and the seller&rsquo;s
          cash-or-monthly preference comes last before the paths.
        </p>
      )}
      <p className="small">
        Applying publishes it as v{preview.version.version + 1} from your current v{preview.version.version};
        your current version is archived, not changed, and calls already in progress keep it.
      </p>
      <ul className="small">
        <li>{count(r.added.length, 'new line')} added (marked “proposed wording”).</li>
        <li>{count(r.moved.length, 'existing line')} moved to a new section, wording unchanged.</li>
        {r.ownerWording.length > 0 && <li>{count(r.ownerWording.length, 'line')} of your own wording kept as you wrote it.</li>}
        {r.ownerTitles.length > 0 && <li>{count(r.ownerTitles.length, 'section title')} of yours kept.</li>}
        {r.ownerDeleted.length > 0 && <li>{count(r.ownerDeleted.length, 'line')} you had removed stay removed.</li>}
        {r.retiredDropped.length > 0 && <li>{count(r.retiredDropped.length, 'line')} no longer used, still as the app wrote {r.retiredDropped.length === 1 ? 'it' : 'them'}, removed — past calls keep their answers.</li>}
        {(r.updated ?? []).map((u) => <li key={u}>Updated: {u}.</li>)}
        {r.customKept.length > 0 && (
          <li>Kept from your own additions: {r.customKept.map((c) => `${c.id} → ${c.where}`).join('; ')}.</li>
        )}
      </ul>
      {r.conflicts.length > 0 && (
        <div className="notice warn small">
          <strong>Needs your eye before applying:</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{r.conflicts.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      )}
      {error && <div className="notice error" role="alert">{error}</div>}
      <details className="small" style={{ marginTop: 6 }}>
        <summary>Show the resulting section order</summary>
        {/* A plain list: the section titles carry their own numbers. */}
        <ul>
          {r.sections.map((s) => (
            <li key={s.id}>{s.title}{s.path ? '' : ' (shared)'} — {count(s.items.length, 'line')}</li>
          ))}
        </ul>
      </details>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn primary" disabled={busy} onClick={async () => {
          setBusy(true); setError('');
          try {
            const { published } = await adoptSellerScript(preview.definition, operatorId, { expectedVersionId: preview.version.id });
            if (published) onApplied(`Published seller script v${published.version} with the update applied.`);
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}>{busy ? 'Publishing…' : 'Apply the new seller script'}</button>
      </div>
    </div>
  );
}
