/**
 * Resource Library — the operator's reference shelf.
 *
 * One screen to store and instantly retrieve the scripts, contracts, offer sheets, guides and
 * web tools a wholesaler reaches for mid-session, so a lookup never means leaving the app.
 * A resource is a LINK (opens in a new tab) or a FILE (stored locally in this browser and
 * opened from here). Jerry's Resources are seeded as catalogued placeholders; "Import files"
 * fills them in by matching file names.
 */

import { useMemo, useRef, useState } from 'react';
import './resources.css';
import type { IconName } from '../../components/icons';
import { Icon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { Modal, Field, EmptyState } from '../../components/ui';
import { useConfig, useQuery } from '../../app/hooks';
import type { Resource, ResourceCategory } from '../../domain/types';
import {
  ACCEPT_ATTRIBUTE, CATEGORY_META, CATEGORY_ORDER, MAX_FILE_BYTES, RESOURCE_FOLDERS, ResourceError,
  attachFile, createFileResource, createLinkResource, deleteResource, folderKeyOf, formatBytes,
  importFiles, listResources, openResource, resourceStorageTotals, saveResource,
  toggleFavorite,
} from '../../services/resourceService';
import { linkLabel } from '../../utils/url';

type Shelf = 'ALL' | 'FAVORITES' | string;

export default function ResourcesPage() {
  const cfg = useConfig();
  const operatorId = cfg?.currentOperatorId || 'op-owner';
  const { data: resources, refresh } = useQuery(listResources, [], ['resources']);
  const { data: totals } = useQuery(resourceStorageTotals, [], ['resources']);

  const [query, setQuery] = useState('');
  const [shelf, setShelf] = useState<Shelf>('ALL');
  const [editing, setEditing] = useState<Resource | 'NEW' | null>(null);
  const [banner, setBanner] = useState('');
  const [error, setError] = useState('');
  const importInput = useRef<HTMLInputElement>(null);
  const attachInput = useRef<HTMLInputElement>(null);
  const attachTarget = useRef<Resource | null>(null);

  const all = useMemo(() => resources ?? [], [resources]);
  const favoriteCount = all.filter((r) => r.favorite).length;
  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of all) { const k = folderKeyOf(r.category); map.set(k, (map.get(k) ?? 0) + 1); }
    return map;
  }, [all]);

  const searching = query.trim().length > 0;
  // Search spans everything (folder selection is ignored) so a name always finds its resource,
  // wherever it is shelved. Without a search, the chosen shelf decides what shows.
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((r) => {
      if (q) {
        return [r.title, r.description, r.source, r.fileName, r.url, ...r.tags]
          .join(' ').toLowerCase().includes(q);
      }
      if (shelf === 'ALL') return true;
      if (shelf === 'FAVORITES') return r.favorite;
      return folderKeyOf(r.category) === shelf;
    });
  }, [all, query, shelf]);

  // Group the visible cards under their fine category, in the canonical order, so a shelf that
  // spans several categories (Offers & Contracts) still reads as ordered sections rather than a
  // jumble. A single-category shelf shows one section and drops the redundant subheader.
  const sections = useMemo(() => {
    const byCat = new Map<ResourceCategory, Resource[]>();
    for (const r of visible) {
      const list = byCat.get(r.category) ?? [];
      list.push(r);
      byCat.set(r.category, list);
    }
    return CATEGORY_ORDER
      .filter((c) => byCat.has(c))
      .map((c) => ({
        category: c,
        items: byCat.get(c)!.sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title)),
      }));
  }, [visible]);
  const showSubheaders = sections.length > 1;

  const runImport = async (files: File[]) => {
    setError(''); setBanner('');
    if (files.length === 0) return;
    try {
      const result = await importFiles(files, operatorId);
      const parts: string[] = [];
      if (result.attached) parts.push(`${result.attached} matched to the catalogue`);
      if (result.created) parts.push(`${result.created} added`);
      setBanner(parts.length ? `Imported: ${parts.join(', ')}.` : 'No files imported.');
      if (result.errors.length) setError(result.errors.join(' '));
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const onAttach = async (files: File[]) => {
    const target = attachTarget.current;
    if (!target || files.length === 0) return;
    setError(''); setBanner('');
    try {
      await attachFile(target.id, files[0]!);
      setBanner(`Attached ${files[0]!.name}.`);
      refresh();
    } catch (e) {
      setError(e instanceof ResourceError ? e.message : String(e));
    } finally {
      attachTarget.current = null;
    }
  };

  const open = async (r: Resource) => {
    setError('');
    if (r.kind === 'FILE' && !r.hasFile) { attachTarget.current = r; attachInput.current?.click(); return; }
    try { await openResource(r); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const remove = async (r: Resource) => {
    if (!confirm(`Remove “${r.title}” from the library? ${r.hasFile ? 'The local file copy is deleted too. ' : ''}This cannot be undone.`)) return;
    await deleteResource(r.id);
    refresh();
  };

  const shelfLabel = shelf === 'ALL' ? 'All resources'
    : shelf === 'FAVORITES' ? 'Favorites'
      : RESOURCE_FOLDERS.find((f) => f.key === shelf)?.label ?? 'Resources';

  const railButton = (key: Shelf, label: string, icon: IconName, count: number) => (
    <button key={key} className={`shelf${shelf === key && !searching ? ' active' : ''}`}
      aria-current={shelf === key && !searching} onClick={() => { setShelf(key); setQuery(''); }}>
      <span className="shelf-label"><Icon name={icon} size={15} /> {label}</span>
      <span className="shelf-count">{count}</span>
    </button>
  );

  return (
    <div className="content resources">
      <PageHeader
        title="Resource Library"
        subtitle="Scripts, contracts, guides and tools — in one place"
        actions={
          <>
            <button className="btn small" onClick={() => importInput.current?.click()}>⭱ Import files</button>
            <button className="btn small primary" onClick={() => { setError(''); setEditing('NEW'); }}>+ Add resource</button>
          </>
        }
      />

      <input ref={importInput} type="file" multiple accept={ACCEPT_ATTRIBUTE} hidden
        onChange={(e) => { runImport(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
      <input ref={attachInput} type="file" accept={ACCEPT_ATTRIBUTE} hidden
        onChange={(e) => { onAttach(Array.from(e.target.files ?? [])); e.target.value = ''; }} />

      {banner && <div className="notice info small" role="status">{banner}</div>}
      {error && <div className="notice error small" role="alert">{error}</div>}

      <div className="resource-search">
        <Icon name="search" size={16} />
        <input aria-label="Search resources" placeholder="Search every folder by title, tag, file name, URL…"
          value={query} onChange={(e) => setQuery(e.target.value)} />
        {searching && <button className="btn small" onClick={() => setQuery('')}>Clear</button>}
      </div>

      <div className="resource-layout">
        <nav className="resource-rail" aria-label="Resource folders">
          {railButton('ALL', 'All', 'grid', all.length)}
          {favoriteCount > 0 && railButton('FAVORITES', 'Favorites', 'flame', favoriteCount)}
          <div className="rail-divider" />
          {RESOURCE_FOLDERS.map((f) => railButton(f.key, f.label, f.icon as IconName, folderCounts.get(f.key) ?? 0))}
          {totals && totals.files > 0 && (
            <div className="rail-storage muted small">{totals.files} file{totals.files === 1 ? '' : 's'} · {formatBytes(totals.bytes)} stored locally</div>
          )}
        </nav>

        <div className="resource-main">
          <div className="resource-main-head">
            <h2>{searching ? `Results for “${query.trim()}”` : shelfLabel}</h2>
            <span className="muted small">{visible.length} item{visible.length === 1 ? '' : 's'}{searching ? ' across all folders' : ''}</span>
          </div>

          {visible.length === 0 ? (
            <EmptyState
              title={all.length === 0 ? 'No resources yet' : searching ? 'Nothing matches that search' : 'This folder is empty'}
              hint={all.length === 0 ? 'Add a link or import your documents to build the shelf.' : searching ? 'Try a different word.' : 'Add a resource here or import files.'}
              action={all.length === 0 ? <button className="btn primary" onClick={() => setEditing('NEW')}>Add your first resource</button> : undefined}
            />
          ) : (
            sections.map((section) => (
              <section key={section.category} className="resource-section">
                {showSubheaders && (
                  <h3 className="resource-subhead">
                    <Icon name={CATEGORY_META[section.category].icon as IconName} size={13} /> {CATEGORY_META[section.category].label}
                    <span className="muted"> · {section.items.length}</span>
                  </h3>
                )}
                <div className="resource-grid">
                  {section.items.map((r) => (
                    <div key={r.id} className={`resource-card${r.hasFile || r.kind === 'LINK' ? '' : ' placeholder'}`}>
                      <div className="resource-card-top">
                        <span className="resource-cat"><Icon name={CATEGORY_META[r.category].icon as IconName} size={13} /> {CATEGORY_META[r.category].label}</span>
                        <button className={`star${r.favorite ? ' on' : ''}`} title={r.favorite ? 'Unfavorite' : 'Favorite'}
                          aria-label={r.favorite ? 'Remove from favorites' : 'Add to favorites'}
                          onClick={() => toggleFavorite(r.id, operatorId).then(refresh)}>{r.favorite ? '★' : '☆'}</button>
                      </div>
                      <button className="resource-title" onClick={() => open(r)} title={r.title}>{r.title}</button>
                      {r.description && <p className="resource-desc">{r.description}</p>}
                      <div className="resource-meta small muted">
                        {r.kind === 'LINK'
                          ? <span><Icon name="link" size={12} /> {linkLabel(r.url)}</span>
                          : r.hasFile
                            ? <span>{r.fileName} · {formatBytes(r.byteSize)}</span>
                            : <span className="warn-text">Not imported yet</span>}
                        {r.source && <span>· {r.source}</span>}
                      </div>
                      {r.tags.length > 0 && (
                        <div className="resource-tags">{r.tags.map((t) => <span key={t} className="badge neutral">{t}</span>)}</div>
                      )}
                      <div className="resource-actions">
                        {r.kind === 'LINK'
                          ? <button className="btn small primary" onClick={() => open(r)}>↗ Open</button>
                          : r.hasFile
                            ? <button className="btn small primary" onClick={() => open(r)}>Open</button>
                            : <button className="btn small primary" onClick={() => open(r)}>Attach file…</button>}
                        <button className="btn small" onClick={() => { setError(''); setEditing(r); }}>Edit</button>
                        <button className="btn small danger" onClick={() => remove(r)} aria-label={`Delete ${r.title}`}>✕</button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>

      {editing && (
        <ResourceEditor
          resource={editing === 'NEW' ? null : editing}
          operatorId={operatorId}
          onClose={() => setEditing(null)}
          onSaved={(msg) => { setEditing(null); setBanner(msg); refresh(); }}
          onError={setError}
        />
      )}
    </div>
  );
}

function ResourceEditor({ resource, operatorId, onClose, onSaved, onError }: {
  resource: Resource | null;
  operatorId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const isNew = resource === null;
  const [kind, setKind] = useState<'LINK' | 'FILE'>(resource?.kind ?? 'LINK');
  const [title, setTitle] = useState(resource?.title ?? '');
  const [category, setCategory] = useState<ResourceCategory>(resource?.category ?? 'SCRIPT');
  const [url, setUrl] = useState(resource?.url ?? '');
  const [description, setDescription] = useState(resource?.description ?? '');
  const [tags, setTags] = useState(resource?.tags.join(', ') ?? '');
  const [source, setSource] = useState(resource?.source ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const tagList = () => tags.split(',').map((t) => t.trim()).filter(Boolean);

  const submit = async () => {
    setBusy(true);
    try {
      if (isNew && kind === 'LINK') {
        await createLinkResource({ title, url, category, description, tags: tagList(), source }, operatorId);
        onSaved('Link added.');
      } else if (isNew && kind === 'FILE') {
        if (!file) throw new ResourceError('Choose a file to add, or switch to a link.');
        await createFileResource(file, { title, category, description, tags: tagList(), source }, operatorId);
        onSaved('File added.');
      } else if (resource) {
        // Editing: metadata only (a file body is replaced with Import/Attach, not here).
        const next: Resource = {
          ...resource, title: title.trim() || resource.title, category, description: description.trim(),
          tags: tagList(), source: source.trim(),
          url: resource.kind === 'LINK' ? (url.trim() || resource.url) : resource.url,
        };
        await saveResource(next, operatorId);
        onSaved('Saved.');
      }
    } catch (e) {
      onError(e instanceof ResourceError ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal title={isNew ? 'Add resource' : 'Edit resource'} onClose={onClose}>
      {isNew && (
        <div className="tabs" style={{ marginBottom: 10 }}>
          <button className={kind === 'LINK' ? 'active' : ''} onClick={() => setKind('LINK')}>Web link</button>
          <button className={kind === 'FILE' ? 'active' : ''} onClick={() => setKind('FILE')}>File</button>
        </div>
      )}
      <div className="grid2">
        <Field label="Title"><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'FILE' && file ? file.name : 'e.g. Cold Calling Script'} /></Field>
        <Field label="Category">
          <select value={category} onChange={(e) => setCategory(e.target.value as ResourceCategory)}>
            {CATEGORY_ORDER.map((c) => <option key={c} value={c}>{CATEGORY_META[c].label}</option>)}
          </select>
        </Field>
      </div>
      {isNew && kind === 'LINK' && (
        <Field label="Web address"><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://doubleclose.com" /></Field>
      )}
      {!isNew && resource?.kind === 'LINK' && (
        <Field label="Web address"><input value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
      )}
      {isNew && kind === 'FILE' && (
        <Field label="File" hint={`Stored locally in this browser only. Max ${formatBytes(MAX_FILE_BYTES)}.`}>
          <input type="file" accept={ACCEPT_ATTRIBUTE} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
      )}
      <Field label="Description"><textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <div className="grid2">
        <Field label="Tags" hint="Comma-separated"><input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="fsbo, sms, motivated" /></Field>
        <Field label="Source"><input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Jerry's Resources" /></Field>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy} onClick={submit}>{isNew ? 'Add' : 'Save'}</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
