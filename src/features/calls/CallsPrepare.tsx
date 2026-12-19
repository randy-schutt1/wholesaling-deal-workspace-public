// Preparing the day's calls (D-150): which view, why each lead is or is not ready, and a preview of
// exactly what Start will do. Everything here is configuration over the records — the view is
// stored on the calling settings, the queue is still derived, nothing copies a lead.

import { useMemo, useState } from 'react';
import type { CallingScope, CallingView, ContactRole } from '../../domain/types';
import {
  CALLING_VIEWS, CALLING_VIEW_HINTS, CALLING_VIEW_LABELS, describeScope, inScope, normalizeScope, scopeRule,
} from '../../domain/callScope';
import { ATTENTION_REASON_LABELS, type AttentionReason, type CallQueueItem } from '../../domain/callQueue';
import { CONTACT_ROLE_LABELS } from '../../domain/propertyList';
import { matchesIdentityView } from '../../domain/leadIdentity';
import {
  deleteSavedScope, saveCallingScope, setCallingScope, setWrapUpSeconds, WRAP_UP_RANGE,
  type LoadedCallQueue,
} from '../../services/callWorkspaceService';
import { confirmContactRole } from '../../services/propertyService';
import { LeadIdentityBadges } from '../../components/LeadIdentityBadges';

/** Leads that could be called at all — the base every view count is taken from. */
function callableRows(data: LoadedCallQueue) {
  return [...data.rowsById.values()].filter((r) => !r.archived && !r.doNotContact
    && r.pipelineStage !== 'DEAD' && r.pipelineStage !== 'CLOSED');
}

export function ViewBar({ data, onError }: { data: LoadedCallQueue; onError: (m: string) => void }) {
  const scope = normalizeScope(data.calling.scope);
  const [draftName, setDraftName] = useState('');
  const [saving, setSaving] = useState(false);
  const rows = useMemo(() => callableRows(data), [data]);
  // Unique leads per view: a lead that is PPL and Zillow FSBO counts once in the combined view.
  const counts = useMemo(() => {
    const out = {} as Record<CallingView, number>;
    for (const v of CALLING_VIEWS) {
      out[v] = v === 'ALL' ? rows.length
        : v === 'DUE' ? data.queue.counts.mandatory
          : rows.filter((r) => r.identity && matchesIdentityView(r.identity, v)).length;
    }
    return out;
  }, [rows, data.queue.counts.mandatory]);
  const overlap = useMemo(() => rows.filter((r) => r.identity && matchesIdentityView(r.identity, 'PPL')
    && matchesIdentityView(r.identity, 'ZILLOW_FSBO')).length, [rows]);
  const providers = useMemo(() => {
    const set = new Set<string>();
    let unknown = false;
    for (const r of rows) {
      r.identity?.ppl.providers.forEach((p) => set.add(p));
      if (r.identity?.ppl.providerUnknown) unknown = true;
    }
    return [...[...set].sort(), ...(unknown ? [''] : [])];
  }, [rows]);
  const markets = useMemo(() => [...new Set(rows.map((r) => r.market).filter(Boolean))].sort(), [rows]);
  const inView = useMemo(() => rows.filter((r) => inScope(scope, r)).length, [rows, scope]);

  const change = (patch: Partial<CallingScope>) => {
    void setCallingScope({ ...scope, ...patch }).catch((e) => onError(e instanceof Error ? e.message : String(e)));
  };

  return (
    <section className="card calls-views" aria-label="Which leads to call" data-testid="calls-views">
      <div className="calls-view-chips" role="radiogroup" aria-label="Calls view">
        {CALLING_VIEWS.map((v) => (
          <button key={v} type="button" role="radio" aria-checked={scope.view === v}
            className={`calls-view-chip${scope.view === v ? ' on' : ''}`} title={CALLING_VIEW_HINTS[v]}
            onClick={() => change({ view: v })}>
            {CALLING_VIEW_LABELS[v]} <span className="count-badge">{counts[v]}</span>
          </button>
        ))}
      </div>
      <p className="small muted calls-view-hint">
        {CALLING_VIEW_HINTS[scope.view]}
        {scope.view === 'PPL_ZILLOW_FSBO' && overlap > 0 ? ` ${overlap} lead${overlap === 1 ? ' is' : 's are'} both — counted once.` : ''}
      </p>
      <div className="calls-view-narrow">
        {providers.length > 0 && (
          <label className="small">PPL provider
            <select value={scope.providers?.[0] ?? '__any'} aria-label="PPL provider"
              onChange={(e) => change({ providers: e.target.value === '__any' ? [] : [e.target.value] })}>
              <option value="__any">Any</option>
              {providers.map((p) => <option key={p || 'unknown'} value={p}>{p || 'Provider unknown'}</option>)}
            </select>
          </label>
        )}
        {markets.length > 1 && (
          <label className="small">Market
            <select value={scope.markets?.[0] ?? ''} aria-label="Market"
              onChange={(e) => change({ markets: e.target.value ? [e.target.value] : [] })}>
              <option value="">Any</option>
              {markets.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
        )}
        <label className="small">Calling
          <select value={scope.roles?.[0] ?? ''} aria-label="Who to call"
            onChange={(e) => change({ roles: e.target.value ? [e.target.value as ContactRole] : [] })}>
            <option value="">Anyone</option>
            <option value="SELLER">Sellers</option>
            <option value="LISTING_AGENT">Listing agents</option>
          </select>
        </label>
        <label className="small">Search
          <input type="search" defaultValue={scope.search} placeholder="Address, city, owner" aria-label="Search the view"
            onBlur={(e) => { if (e.target.value !== scope.search) change({ search: e.target.value }); }}
            onKeyDown={(e) => { if (e.key === 'Enter') change({ search: (e.target as HTMLInputElement).value }); }} />
        </label>
        {scope.view !== 'ALL' && scope.view !== 'DUE' && (
          <label className="small calls-check-inline">
            <input type="checkbox" checked={!!scope.strict} onChange={(e) => change({ strict: e.target.checked })} />
            Only this view — leave out callbacks from other sources
          </label>
        )}
        <label className="small calls-check-inline">
          <input type="checkbox" checked={!!scope.freshPplFirst} onChange={(e) => change({ freshPplFirst: e.target.checked })} />
          Freshest PPL first (by date received, after everything owed)
        </label>
      </div>
      <div className="calls-view-saved">
        <span className="small muted">{inView} lead{inView === 1 ? '' : 's'} match · {describeScope(scope)}</span>
        {(data.calling.savedScopes ?? []).map((v) => (
          <span key={v.id} className="calls-saved-view">
            <button type="button" className="link-btn small" onClick={() => change(v.scope)}>{v.name}</button>
            <button type="button" className="link-btn small" aria-label={`Delete saved view ${v.name}`}
              onClick={() => void deleteSavedScope(v.id).catch((e) => onError(String(e)))}>✕</button>
          </span>
        ))}
        <span className="row" style={{ gap: 4 }}>
          <input className="calls-save-view-name" value={draftName} onChange={(e) => setDraftName(e.target.value)}
            placeholder="Name this view" aria-label="Saved view name" />
          <button type="button" className="btn small" disabled={saving || !draftName.trim()} onClick={() => {
            setSaving(true);
            void saveCallingScope(draftName, scope).then(() => setDraftName(''))
              .catch((e) => onError(e instanceof Error ? e.message : String(e))).finally(() => setSaving(false));
          }}>Save view</button>
        </span>
      </div>
    </section>
  );
}

const REASON_ORDER: AttentionReason[] = [
  'ROLE_REVIEW', 'NO_NUMBER', 'BAD_NUMBER', 'DNC', 'OUTSIDE_HOURS', 'SKIPPED', 'FUTURE_FOLLOW_UP',
  'BACKLOG', 'OUT_OF_SCOPE_COMMITMENT',
];
const SHOW_ROWS = 25;

export function ReadinessPanel({ data, operatorId, onNotice, onError }: {
  data: LoadedCallQueue; operatorId: string; onNotice: (m: string) => void; onError: (m: string) => void;
}) {
  const [open, setOpen] = useState<AttentionReason | null>(null);
  const { counts, attention } = data.queue;
  const byReason = useMemo(() => {
    const map = new Map<AttentionReason, typeof attention>();
    for (const a of attention) {
      const list = map.get(a.reason);
      if (list) list.push(a); else map.set(a.reason, [a]);
    }
    return map;
  }, [attention]);
  const attentionTotal = new Set(attention.map((a) => a.propertyId)).size;
  const confirm = (propertyId: string, contactId: string, role: 'SELLER' | 'LISTING_AGENT') => {
    void confirmContactRole({ propertyId, contactId, role, operatorId })
      .then(() => onNotice(`Confirmed as ${role === 'SELLER' ? 'the seller' : 'the listing agent'} — it can be called now.`))
      .catch((e) => onError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <section className="card calls-readiness" aria-label="Readiness" data-testid="calls-readiness">
      <ul className="calls-ready-tiles">
        <li className="accent-green"><strong>{counts.ready}</strong> Ready now</li>
        <li className="accent-amber"><strong>{attentionTotal}</strong> Need attention</li>
        <li className="accent-slate"><strong>{data.todaysSessions.length}</strong> Called today</li>
        {counts.excludedCommitments > 0 && (
          <li className="accent-red"><strong>{counts.excludedCommitments}</strong> owed today, left out by this view</li>
        )}
      </ul>
      {attentionTotal > 0 && (
        <div className="calls-attention">
          {REASON_ORDER.filter((r) => byReason.has(r)).map((reason) => {
            const list = byReason.get(reason)!;
            const expanded = open === reason;
            return (
              <div key={reason} className="calls-attention-group">
                <button type="button" className="link-btn" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : reason)}>
                  {ATTENTION_REASON_LABELS[reason]} <span className="count-badge">{list.length}</span>
                </button>
                {expanded && (
                  <ul className="calls-attention-list">
                    {list.slice(0, SHOW_ROWS).map((a) => (
                      <li key={`${a.reason}-${a.propertyId}`}>
                        <a href={`#/properties/${a.propertyId}`} target="_blank" rel="noreferrer">{a.address || 'Property'}</a>
                        <LeadIdentityBadges identity={data.rowsById.get(a.propertyId)?.identity} max={3} compact />
                        {a.detail && <span className="small muted"> · {a.detail}</span>}
                        {a.reason === 'ROLE_REVIEW' && a.reviewContactId && (
                          <span className="row calls-role-confirm">
                            <span className="small">Who is this?</span>
                            <button type="button" className="btn small" onClick={() => confirm(a.propertyId, a.reviewContactId, 'SELLER')}>The owner</button>
                            <button type="button" className="btn small" onClick={() => confirm(a.propertyId, a.reviewContactId, 'LISTING_AGENT')}>An agent</button>
                          </span>
                        )}
                      </li>
                    ))}
                    {list.length > SHOW_ROWS && <li className="small muted">…and {list.length - SHOW_ROWS} more.</li>}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** What Start will do, before it does it. */
export function SessionPreview({ data, first, autoDialNote, onStart, startLabel, paused, starting = false }: {
  data: LoadedCallQueue;
  first: CallQueueItem | undefined;
  autoDialNote: string;
  onStart: () => void;
  startLabel: string;
  paused: boolean;
  /** A Start is already on its way (audit F7): the button cannot be pressed twice. */
  starting?: boolean;
}) {
  const scope = normalizeScope(data.calling.scope);
  const wrap = data.calling.wrapUpSeconds ?? 60;
  const [wrapText, setWrapText] = useState(String(wrap));
  const [wrapError, setWrapError] = useState('');
  const row = first ? data.rowsById.get(first.propertyId) : undefined;
  return (
    <section className="card calls-hero calls-preview" aria-label="Before you start" data-testid="calls-preview">
      <h3>{paused ? 'Session paused' : `${data.queue.counts.ready} ready to call now`}</h3>
      <p className="muted small">{scopeRule(scope)}</p>
      {first ? (
        <div className="calls-preview-first">
          <span className="small muted">First up</span>
          <strong>{first.phone?.contactName}</strong>
          <span className="small">{first.phone ? CONTACT_ROLE_LABELS[first.phone.role] : ''} · {first.phone?.number}</span>
          <span>{first.address}</span>
          <LeadIdentityBadges identity={row?.identity} max={5} />
          <span className="small"><strong>Why first:</strong> {first.label}{first.detail ? ` — ${first.detail}` : ''}</span>
        </div>
      ) : (
        <p className="small muted">Nothing in this view can be called right now — see Need attention.</p>
      )}
      <div className="row calls-preview-controls">
        <label className="small calls-wrap-input">Wrap-up after each call
          <span className="row" style={{ gap: 4 }}>
            <input type="number" min={WRAP_UP_RANGE.min} max={WRAP_UP_RANGE.max} value={wrapText} aria-label="Wrap-up seconds"
              onChange={(e) => setWrapText(e.target.value)}
              onBlur={() => {
                if (Number(wrapText) === wrap) return;
                setWrapError('');
                void setWrapUpSeconds(Number(wrapText)).catch((e) => { setWrapError(e instanceof Error ? e.message : String(e)); setWrapText(String(wrap)); });
              }} /> seconds
          </span>
        </label>
        <span className="small calls-autodial-note" title={autoDialNote}>
          <strong>Auto-dial next:</strong> {autoDialNote ? 'off with your phone — you press Call for each lead' : 'on'}
        </span>
      </div>
      {wrapError && <p className="small calls-save-error" role="alert">{wrapError}</p>}
      {autoDialNote && <p className="small muted" style={{ margin: '4px 0 0' }}>{autoDialNote}</p>}
      <button type="button" className="calls-start" onClick={onStart} disabled={(!first && !paused) || starting} aria-busy={starting}>
        {starting ? 'Starting…' : startLabel}
      </button>
    </section>
  );
}
