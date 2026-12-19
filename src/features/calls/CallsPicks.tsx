// The operator's hand on the queue (D-139, D-144): add leads to Calls — today or for a later day —
// fill the goal on request, send leads back to the property list, and the backlog of leads taken out.
//
// WDW still orders the queue; these only decide who is in it. Every write goes through
// `callWorkspaceService` (`addToCalls`, `removeFromCalls`, `moveToBacklog`, `fillCalls`), which keep
// the picks on the calling config.

import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../../components/ui';
import type { PropertyListRow } from '../../domain/propertyList';
import { matchesLeadSource, sourceLabel } from '../../domain/propertyList';
import { shiftDay } from '../../domain/progress';
import { STAGE_LABELS } from '../../domain/stages';
import { leadSourceOptions } from '../../services/propertyListService';
import {
  addToCalls, fillCalls, removeFromCalls, setAutoFill, type CallsPickResult, type LoadedCallQueue,
} from '../../services/callWorkspaceService';
import { formatDateTime } from '../../utils/util';
import { FavoriteStar } from '../../components/FavoriteStar';
import { LeadIdentityBadges } from '../../components/LeadIdentityBadges';
import { LEAD_TYPE_FILTERS, LEAD_TYPE_FILTER_LABELS, matchesLeadType, type LeadTypeFilter } from '../../domain/leadIdentity';

/** Most rows the picker lists at once; narrowing by source or search finds the rest. */
const PICKER_LIMIT = 300;

export function describePick(verb: string, res: CallsPickResult): string {
  const refused = res.refused.length
    ? ` ${res.refused.length} not added: ${res.refused.slice(0, 3).map((r) => `${r.address || 'a lead'} (${r.reason})`).join(', ')}${res.refused.length > 3 ? '…' : ''}.`
    : '';
  return `${verb} ${res.changed} lead${res.changed === 1 ? '' : 's'}.${refused}`;
}

/** "tomorrow", or "Thu, Sep 19" further out. */
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'today';
  if (day === shiftDay(today, 1)) return 'tomorrow';
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function AddLeadsModal({ rows, inQueue, planned, backlogIds, today, initialDay, operatorId, onClose, onDone }: {
  rows: PropertyListRow[];
  /** Property ids already in today's queue. */
  inQueue: Set<string>;
  /** Leads already planned for a later day, by property id. */
  planned: Map<string, string>;
  backlogIds: Set<string>;
  today: string;
  initialDay: 'today' | 'tomorrow';
  operatorId: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [when, setWhen] = useState<'today' | 'tomorrow'>(initialDay);
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [withPhoneOnly, setWithPhoneOnly] = useState(true);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [leadType, setLeadType] = useState<LeadTypeFilter | ''>('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tomorrow = shiftDay(today, 1);
  const day = when === 'today' ? today : tomorrow;

  // A lead already on the list for the chosen day is not offered again for it.
  const eligible = useMemo(() => rows.filter((r) => !r.archived && !r.doNotContact
    && r.pipelineStage !== 'DEAD' && r.pipelineStage !== 'CLOSED'
    && (when === 'today' ? !inQueue.has(r.id) : planned.get(r.id) !== tomorrow)), [rows, inQueue, planned, when, tomorrow]);
  const sources = useMemo(() => leadSourceOptions(eligible), [eligible]);
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return eligible.filter((r) => (!source || matchesLeadSource(r.leadSourceNames, source))
      && (!withPhoneOnly || r.hasPhone)
      && (!favoritesOnly || r.favorite)
      && (!leadType || matchesLeadType(r.identity, leadType))
      && (!q || [r.address1, r.city, r.zip, r.ownerName, r.sellerName].some((v) => (v ?? '').toLowerCase().includes(q))));
  }, [eligible, source, search, withPhoneOnly, favoritesOnly, leadType]);
  const shown = matches.slice(0, PICKER_LIMIT);
  const allShownSelected = shown.length > 0 && shown.every((r) => selected.has(r.id));

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };
  const add = async () => {
    setBusy(true); setError('');
    try {
      const res = await addToCalls([...selected], operatorId, new Date(), when === 'today' ? {} : { day });
      onDone(describePick(when === 'today' ? 'Added to Calls:' : 'Planned for tomorrow:', res));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Add leads to Calls" onClose={onClose} wide>
      <p className="small muted">
        The leads you add take places in your daily goal, ahead of anything WDW would choose. Each stays
        until you call it; after that your follow-ups decide. Dead, archived and do-not-contact leads are not listed.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
        <label className="small">Call them
          <select value={when} onChange={(e) => { setWhen(e.target.value as 'today' | 'tomorrow'); setSelected(new Set()); }} aria-label="Call them">
            <option value="today">Today</option>
            <option value="tomorrow">Tomorrow</option>
          </select>
        </label>
        <label className="small">Lead source
          <select value={source} onChange={(e) => { setSource(e.target.value); setSelected(new Set()); }} aria-label="Lead source">
            <option value="">All sources</option>
            {sources.map((o) => <option key={o.value} value={o.value}>{o.label} ({o.count})</option>)}
          </select>
        </label>
        <label className="small">Lead type
          <select value={leadType} onChange={(e) => { setLeadType(e.target.value as LeadTypeFilter | ''); setSelected(new Set()); }} aria-label="Lead type">
            <option value="">All</option>
            {LEAD_TYPE_FILTERS.map((t) => <option key={t} value={t}>{LEAD_TYPE_FILTER_LABELS[t]}</option>)}
          </select>
        </label>
        <label className="small">Search
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Address, city, owner" aria-label="Search leads" />
        </label>
        <label className="small row" style={{ gap: 4 }}>
          <input type="checkbox" checked={withPhoneOnly} onChange={(e) => setWithPhoneOnly(e.target.checked)} />
          Only leads with a phone number
        </label>
        {/* Building today's list out of the starred ones is the point of starring them. */}
        <label className="small row" style={{ gap: 4 }}>
          <input type="checkbox" checked={favoritesOnly} onChange={(e) => { setFavoritesOnly(e.target.checked); setSelected(new Set()); }} />
          ★ Favorites only
        </label>
      </div>
      <div className="row" style={{ margin: '8px 0', gap: 8 }}>
        <span className="small"><strong>{matches.length}</strong> match{matches.length === 1 ? '' : 'es'}{matches.length > PICKER_LIMIT ? ` — showing the first ${PICKER_LIMIT}` : ''} · <strong data-testid="add-leads-selected">{selected.size}</strong> selected</span>
        <button type="button" className="btn small" disabled={shown.length === 0} onClick={() => {
          const next = new Set(selected);
          for (const r of shown) { if (allShownSelected) next.delete(r.id); else next.add(r.id); }
          setSelected(next);
        }}>{allShownSelected ? 'Clear shown' : 'Select shown'}</button>
      </div>
      <div className="table-wrap" style={{ maxHeight: 360, overflow: 'auto' }}>
        <table className="data">
          <thead><tr><th>Add</th><th><span className="sr-only">Favorite</span><span aria-hidden="true">★</span></th><th>Property</th><th>Lead source</th><th>Stage</th><th>Phone</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td><input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Add ${r.address1}`} /></td>
                <td><FavoriteStar propertyId={r.id} favorite={r.favorite} label={r.address1} size={15} /></td>
                <td>{r.address1}<div className="small muted">{[
                  r.city,
                  backlogIds.has(r.id) && 'in backlog',
                  when === 'today' && planned.has(r.id) && `planned for ${dayLabel(planned.get(r.id)!, today)}`,
                  when === 'tomorrow' && inQueue.has(r.id) && "in today's queue",
                ].filter(Boolean).join(' · ')}</div></td>
                <td className="small">{r.identity && r.identity.labels.length > 0
                  ? <LeadIdentityBadges identity={r.identity} max={3} compact />
                  : <>{sourceLabel(r.latestLeadSource || r.source)}{r.leadSourceCount > 1 ? ` +${r.leadSourceCount - 1}` : ''}</>}</td>
                <td className="small">{STAGE_LABELS[r.pipelineStage]}{r.leadVerdict?.state === 'NOT_A_LEAD' ? ' · not a lead per list' : r.leadVerdict?.state === 'KEPT' ? ' · kept' : ''}</td>
                <td className="small">{r.hasPhone ? 'Yes' : <span className="muted">None</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && <p className="notice error small" role="alert">{error}</p>}
      <div className="row" style={{ marginTop: 10 }}>
        <button type="button" className="btn primary" disabled={busy || selected.size === 0} onClick={() => void add()}>
          {busy ? 'Adding…' : when === 'today' ? `Add ${selected.size} to Calls` : `Plan ${selected.size} for tomorrow`}
        </button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

/**
 * How today's goal is made up, and the switch between WDW filling it and the operator filling it
 * (D-144). With auto-fill off, the open places are offered — all of them, or ten at a time.
 */
export function FillBar({ data, operatorId, onDone, onError }: {
  data: LoadedCallQueue;
  operatorId: string;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const c = data.queue.counts;
  const stored = data.calling.autoFill ?? true;
  // The box answers the click at once; the stored setting and the rebuilt queue follow a beat later.
  const [chosen, setChosen] = useState<boolean | null>(null);
  useEffect(() => { if (chosen === stored) setChosen(null); }, [chosen, stored]);
  const auto = chosen ?? stored;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); } catch (e) { onError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const fill = (count?: number) => run(async () => {
    const res = await fillCalls(operatorId, new Date(), count ? { count } : {});
    onDone(res.changed === 0
      ? 'No more untouched leads with a phone number to fill with.'
      : describePick('WDW picked', res).replace(/\.$/, '') + ' for you — remove any you do not want.');
  });
  const followUps = c.mandatory - c.added;
  // Never offer more than there is to fill with: a goal of 50 on a workspace of 3 callable leads fills 3.
  const fillable = Math.min(c.openSlots, data.queue.fillCandidates.length);
  const parts = [
    `${c.added} added by you`,
    followUps > 0 && `${followUps} follow-up${followUps === 1 ? '' : 's'} and live deal${followUps === 1 ? '' : 's'}`,
    auto && `${c.newAttempts} filled by WDW`,
    c.completedToday > 0 && `${c.completedToday} called`,
  ].filter(Boolean);

  return (
    <section className="card calls-fill" aria-label="Fill today's calls" data-testid="calls-fill">
      <label className="calls-autofill">
        <input type="checkbox" checked={auto} disabled={busy}
          onChange={(e) => {
            const on = e.target.checked;
            setChosen(on);
            void run(async () => {
              try { await setAutoFill(on); } catch (err) { setChosen(null); throw err; }
            });
          }} />
        <span><strong>Auto-fill list to my goal</strong>
          <span className="small muted"> — {auto ? 'WDW tops up the list with leads whatever your picks and follow-ups leave open' : 'off: only your picks and follow-ups are on the list'}. It fills the list; it never places a call.</span>
        </span>
      </label>
      <p className="small calls-fill-mix">
        Goal {c.dailyTarget}: {parts.join(' · ')}{!auto && c.openSlots > 0 ? ` · ${c.openSlots} open` : ''}
      </p>
      {!auto && c.openSlots > 0 && fillable === 0 && (
        <p className="small muted" style={{ margin: 0 }}>No untouched leads with a phone number left to fill with.</p>
      )}
      {!auto && fillable > 0 && (
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn small primary" disabled={busy} onClick={() => void fill(fillable)}>
            Fill the rest for me ({fillable})
          </button>
          {fillable > 10 && (
            <button type="button" className="btn small" disabled={busy} onClick={() => void fill(10)}>Fill 10</button>
          )}
        </div>
      )}
    </section>
  );
}

/** A tick-box list with its own selection and a bar of actions for what is ticked. */
function useSelection(ids: string[]) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const live = new Set([...selected].filter((id) => ids.includes(id)));
  return {
    selected: live,
    toggle: (id: string) => setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    }),
    all: live.size > 0 && live.size === ids.length,
    toggleAll: () => setSelected(live.size === ids.length ? new Set() : new Set(ids)),
    clear: () => setSelected(new Set()),
  };
}

export function BacklogList({ backlog, operatorId, onDone }: {
  backlog: { propertyId: string; at: string; row: PropertyListRow }[];
  operatorId: string;
  onDone: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);
  const sel = useSelection(backlog.map((b) => b.propertyId));
  if (backlog.length === 0) return null;
  const act = async (work: () => Promise<string>) => {
    setBusy(true);
    try { onDone(await work()); sel.clear(); } finally { setBusy(false); }
  };
  const addBack = (ids: string[]) => act(async () => describePick('Added back to Calls:', await addToCalls(ids, operatorId)));
  const release = (ids: string[]) => act(async () => describePick('Back on the property list:', await removeFromCalls(ids, operatorId)));
  const ticked = [...sel.selected];
  return (
    <section className="card calls-queue calls-backlog" aria-label="Backlog" data-testid="calls-backlog">
      <div className="card-head">
        <h3>Backlog <span className="count-badge">{backlog.length}</span></h3>
        <span className="small muted">Out of Calls until you add them back or return them to your property list</span>
        <span className="row" style={{ gap: 6 }}>
          <button type="button" className="btn small" disabled={busy} onClick={() => void addBack(backlog.map((b) => b.propertyId))}>Add all back</button>
          <button type="button" className="btn small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'Show'}</button>
        </span>
      </div>
      {open && (
        <>
          <SelectionBar count={ticked.length} total={backlog.length} all={sel.all} onToggleAll={sel.toggleAll} label="backlog">
            <button type="button" className="btn small" disabled={busy} onClick={() => void addBack(ticked)}>Add back to Calls</button>
            <button type="button" className="btn small" disabled={busy} onClick={() => void release(ticked)}>Back to properties</button>
          </SelectionBar>
          <ol className="calls-queue-list selectable">
            {backlog.map((b, i) => {
              const address = [b.row.address1, b.row.city].filter(Boolean).join(', ') || 'Property';
              return (
                <li key={b.propertyId}>
                  <input type="checkbox" className="calls-pick-box" checked={sel.selected.has(b.propertyId)}
                    onChange={() => sel.toggle(b.propertyId)} aria-label={`Select ${address}`} />
                  <span className="calls-queue-n">{i + 1}</span>
                  <FavoriteStar propertyId={b.propertyId} favorite={b.row.favorite} label={address} size={16} />
                  <span className="calls-queue-main">
                    <a className="calls-queue-address" href={`#/properties/${b.propertyId}`} target="_blank" rel="noreferrer">{address}</a>
                    <LeadIdentityBadges identity={b.row.identity} max={3} compact />
                    <span className="small muted calls-queue-detail">
                      {[b.row.identity?.labels.length ? '' : sourceLabel(b.row.latestLeadSource || b.row.source), STAGE_LABELS[b.row.pipelineStage], `moved ${formatDateTime(b.at)}`].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="row calls-queue-actions">
                    <button type="button" className="btn small" disabled={busy} onClick={() => void addBack([b.propertyId])}>Add back</button>
                    <button type="button" className="btn small" disabled={busy} aria-label={`Return ${address} to properties`}
                      onClick={() => void release([b.propertyId])}>Back to properties</button>
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}

/** Leads planned for a later day (D-144): tomorrow's list, built ahead. */
export function PlannedList({ data, operatorId, onAdd, onDone, onError }: {
  data: LoadedCallQueue;
  operatorId: string;
  onAdd: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const today = data.queue.today;
  const tomorrow = shiftDay(today, 1);
  const planned = data.planned;
  const sel = useSelection(planned.map((p) => p.propertyId));
  const forTomorrow = planned.filter((p) => p.day === tomorrow).length;
  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try { onDone(await work()); sel.clear(); } catch (e) { onError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const release = (ids: string[]) => run(async () => describePick('Taken off the plan:', await removeFromCalls(ids, operatorId, new Date(), { notToday: false })));
  const fillTomorrow = () => run(async () => {
    const res = await fillCalls(operatorId, new Date(), { day: tomorrow });
    return res.changed === 0
      ? `Tomorrow's goal is already covered by your picks and follow-ups due.`
      : describePick('WDW planned', res).replace(/\.$/, '') + ' for tomorrow — remove any you do not want.';
  });
  const ticked = [...sel.selected];

  return (
    <section className="card calls-queue calls-planned" aria-label="Planned" data-testid="calls-planned">
      <div className="card-head">
        <h3>Planned <span className="count-badge">{planned.length}</span></h3>
        <span className="small muted">{forTomorrow} for tomorrow · join the queue on their day, on top of that day's follow-ups</span>
        <span className="row" style={{ gap: 6 }}>
          <button type="button" className="btn small" disabled={busy} onClick={onAdd}>Add leads for tomorrow</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => void fillTomorrow()}>Fill tomorrow for me</button>
        </span>
      </div>
      {planned.length > 0 && (
        <>
          <SelectionBar count={ticked.length} total={planned.length} all={sel.all} onToggleAll={sel.toggleAll} label="planned">
            <button type="button" className="btn small" disabled={busy} onClick={() => void release(ticked)}>Remove from plan</button>
          </SelectionBar>
          <ol className="calls-queue-list selectable">
            {planned.map((p, i) => {
              const address = [p.row.address1, p.row.city].filter(Boolean).join(', ') || 'Property';
              return (
                <li key={p.propertyId}>
                  <input type="checkbox" className="calls-pick-box" checked={sel.selected.has(p.propertyId)}
                    onChange={() => sel.toggle(p.propertyId)} aria-label={`Select ${address}`} />
                  <span className="calls-queue-n">{i + 1}</span>
                  <FavoriteStar propertyId={p.propertyId} favorite={p.row.favorite} label={address} size={16} />
                  <span className="calls-queue-main">
                    <span className="pill pill-blue">{dayLabel(p.day, today) === 'tomorrow' ? 'Tomorrow' : dayLabel(p.day, today)}</span>
                    <a className="calls-queue-address" href={`#/properties/${p.propertyId}`} target="_blank" rel="noreferrer">{address}</a>
                    <LeadIdentityBadges identity={p.row.identity} max={3} compact />
                    <span className="small muted calls-queue-detail">
                      {[p.row.identity?.labels.length ? '' : sourceLabel(p.row.latestLeadSource || p.row.source), STAGE_LABELS[p.row.pipelineStage], p.row.hasPhone ? '' : 'no phone number'].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="row calls-queue-actions">
                    <button type="button" className="btn small" disabled={busy} aria-label={`Remove ${address} from the plan`}
                      onClick={() => void release([p.propertyId])}>Remove</button>
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}

export function SelectionBar({ count, total, all, onToggleAll, label, children }: {
  count: number; total: number; all: boolean; onToggleAll: () => void; label: string; children: React.ReactNode;
}) {
  return (
    <div className="calls-selection" role="group" aria-label={`Selected ${label} leads`}>
      <label className="small row" style={{ gap: 6 }}>
        <input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = count > 0 && !all; }}
          onChange={onToggleAll} aria-label={`Select all ${label} leads`} />
        {count > 0 ? `${count} of ${total} selected` : 'Select all'}
      </label>
      {count > 0 && <span className="row" style={{ gap: 6 }}>{children}</span>}
    </div>
  );
}
