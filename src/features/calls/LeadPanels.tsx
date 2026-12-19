// The three columns of the calling workspace (D-127): the property, the person and what to say,
// and the record of everything that already happened. Read-only views over `CallContext` —
// every write goes through the disposition bar and the services behind it.

import { useMemo, useState } from 'react';
import type React from 'react';
import type { CallContext } from '../../services/callWorkspaceService';
import type { CallQueueItem } from '../../domain/callQueue';
import type { ContactRole } from '../../domain/types';
import type { PropertyListRow } from '../../domain/propertyList';
import {
  CONTACT_ROLE_LABELS, FOLLOW_UP_STATUS_LABELS, FOLLOW_UP_TYPE_LABELS, PROPERTY_TYPE_LABELS,
  sourceLabel, timelineEntryLabel, timelineEntrySummary,
} from '../../domain/propertyList';
import { DISTRESS_LABELS } from '../../domain/distress';
import { STAGE_LABELS } from '../../domain/stages';
import { contactFullName } from '../../domain/factories';
import { formatCents } from '../../domain/money';
import { isContactMade } from '../../domain/callOutcomes';
import { labelForOutcome } from '../conversations/callOutcomes';
import { StatusBadge, toneForStage } from '../../components/StatusBadge';
import { PropertyThumbnail } from '../../components/PropertyThumbnail';
import { OpenListingButton } from '../../components/ui';
import { useBlobUrls, useConfig } from '../../app/hooks';
import { useCallerName } from '../../app/useCallerName';
import { fillScriptTokens, scriptTokensForPerson } from '../../domain/scriptTokens';
import { FavoriteStar } from '../../components/FavoriteStar';
import { LeadIdentityBadges } from '../../components/LeadIdentityBadges';
import { effectiveLeadSources } from '../../domain/leadIdentity';
import { formatDate, formatDateTime } from '../../utils/util';

// ---------------------------------------------------------------------------
// Property (left)
// ---------------------------------------------------------------------------

function Money({ label, cents, note }: { label: string; cents: number | null | undefined; note?: string }) {
  return (
    <div className="calls-fact">
      <dt>{label}</dt>
      <dd>{cents === null || cents === undefined ? <span className="muted">Not on file</span> : formatCents(cents)}
        {note && <span className="calls-fact-note">{note}</span>}
      </dd>
    </div>
  );
}

export function PropertyPanel({ context, row }: { context: CallContext; row: PropertyListRow | undefined }) {
  const { property, dealNumbers } = context;
  const [photoUrl] = useBlobUrls([row?.coverThumb]);
  const address = [property.address1, property.unit].filter(Boolean).join(' ');
  const mao = dealNumbers?.mao.maoCents ?? null;
  const arv = dealNumbers?.arv.cents ?? row?.arvCents ?? null;
  const source = property.latestLeadSource || property.source;
  const identity = row?.identity;
  return (
    <section className="card calls-panel calls-property" aria-label="Property">
      <div className="calls-photo">
        <PropertyThumbnail src={photoUrl} seed={property.normalizedAddressKey || property.id} alt={address} />
      </div>
      <h3 className="calls-address">
        {/* Starrable from the call itself: the moment you decide a lead is worth working is
            usually the moment you are talking to them. */}
        <FavoriteStar propertyId={property.id} favorite={!!property.favoritedAt}
          label={address || 'this property'} size={17} />
        {address || 'Address not recorded'}
      </h3>
      <p className="calls-sub">{[property.city, property.state].filter(Boolean).join(', ')} {property.zip}</p>
      <div className="row calls-pills">
        <StatusBadge label={STAGE_LABELS[property.stage]} tone={toneForStage(property.stage)} />
        <span className="pill pill-slate">{PROPERTY_TYPE_LABELS[property.propertyType]}</span>
      </div>
      <dl className="calls-facts">
        <Money label="Asking / list" cents={property.askingPriceCents.value} />
        <Money label="ARV" cents={arv} note={dealNumbers?.arv.provisional ? 'provisional' : undefined} />
        <Money label="Repairs" cents={dealNumbers?.repairsCents ?? row?.repairEstimateCents ?? null} />
        <Money label="MAO" cents={mao} />
        <Money label="Est. equity" cents={row?.estimatedEquityCents ?? null} />
      </dl>
      {mao === null && dealNumbers?.mao.missing.length ? (
        <p className="small muted">No MAO yet — missing {dealNumbers.mao.missing.join(' and ').toUpperCase()}.</p>
      ) : null}
      <div className="calls-tags">
        {/* D-150: PPL · provider, Zillow, FSBO and every other source — never only the latest one. */}
        {identity && identity.labels.length > 0
          ? <LeadIdentityBadges identity={identity} max={6} />
          : source && <span className="pill pill-blue" title="Lead source">{sourceLabel(source)}</span>}
        {context.signals.map((s) => (
          <span key={s.id} className="pill pill-amber" title={s.detail}>{DISTRESS_LABELS[s.kind]}</span>
        ))}
        {property.tags.map((t) => <span key={t} className="pill pill-slate">{t}</span>)}
      </div>
      <div className="row calls-links">
        <OpenListingButton url={property.listingUrl} small />
        <a className="btn small" href={`#/properties/${property.id}`} target="_blank" rel="noreferrer">Open property ↗</a>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Contact, notes, talking points (centre)
// ---------------------------------------------------------------------------

export interface SelectedPhone { contactId: string; role: ContactRole; number: string }

export function ContactPanel({
  context, item, selected, onSelect, onCall, calling, callError, dialedAt, callDisabled = false, selectionLocked = '',
  callLabel, children,
}: {
  context: CallContext;
  item: CallQueueItem;
  selected: SelectedPhone;
  onSelect: (next: SelectedPhone) => void;
  onCall: () => void;
  calling: boolean;
  callError: string;
  dialedAt: number | null;
  /** The sequence is past "ready" — a call is placed, live or being wrapped up (D-150). */
  callDisabled?: boolean;
  /**
   * Why the number cannot be changed now: a call has been placed, and this screen is about THAT
   * attempt until it is closed out (audit F8). '' = free to choose.
   */
  selectionLocked?: string;
  /** Overrides the Call button's text (e.g. "Call placed"). */
  callLabel?: string;
  /** Extra controls under the Call button (manual calling's "call again"). */
  children?: React.ReactNode;
}) {
  const current = context.contacts.find((c) => c.contact.id === selected.contactId) ?? context.contacts[0];
  const outbound = context.calls.filter((c) => c.status === 'COMPLETED' && c.direction === 'OUTBOUND');
  const lastCall = context.calls.find((c) => c.status === 'COMPLETED');
  const everReached = context.calls.some((c) => c.status === 'COMPLETED' && isContactMade(c.outcomes));
  const status = current?.contact.doNotContact ? 'Do not call'
    : everReached ? 'Reached before' : outbound.length ? 'Not reached yet' : 'Never called';
  const others = context.contacts.filter((c) => c !== current);
  return (
    <section className="card calls-panel calls-contact" aria-label="Contact">
      <div className="calls-contact-head">
        <div>
          <h3 className="calls-contact-name">{current ? contactFullName(current.contact) : 'No contact'}</h3>
          <p className="calls-sub">
            {current ? CONTACT_ROLE_LABELS[current.role.role] : ''}
            {current?.contact.company ? ` · ${current.contact.company}` : ''}
          </p>
        </div>
        {current?.contact.doNotContact
          ? <span className="pill pill-red" title={current.contact.doNotContactReason || ''}>DNC</span>
          : <span className={`pill ${everReached ? 'pill-green' : 'pill-slate'}`}>{status}</span>}
      </div>
      <dl className="calls-facts calls-facts-row">
        <div className="calls-fact"><dt>Local time</dt><dd>{item.window.localTimeLabel || <span className="muted">Unknown</span>}</dd></div>
        <div className="calls-fact"><dt>Last contact</dt><dd>{lastCall ? formatDate(lastCall.endedAt || lastCall.startedAt) : <span className="muted">Never</span>}</dd></div>
        <div className="calls-fact"><dt>Attempts</dt><dd>{outbound.length}</dd></div>
      </dl>
      {current?.contact.doNotContact && (
        <p className="notice error small">Do not call{current.contact.doNotContactAt ? ` since ${formatDate(current.contact.doNotContactAt)}` : ''}
          {current.contact.doNotContactReason ? ` — ${current.contact.doNotContactReason}` : ''}.</p>
      )}
      <fieldset className="calls-phones" disabled={!!selectionLocked} aria-describedby={selectionLocked ? 'calls-phones-locked' : undefined}>
        <legend className="sr-only">Number to call</legend>
        {context.contacts.flatMap((c) => c.phones.map((p) => {
          const blocked = c.contact.doNotContact || p.bad;
          const checked = selected.contactId === c.contact.id && selected.number === p.number;
          return (
            <label key={`${c.contact.id}-${p.number}`} className={`calls-phone${checked ? ' selected' : ''}${blocked ? ' blocked' : ''}`}>
              <input type="radio" name="calls-phone" disabled={blocked} checked={checked}
                onChange={() => onSelect({ contactId: c.contact.id, role: c.role.role, number: p.number })} />
              <span className="calls-phone-number">{p.number}</span>
              <span className="calls-phone-meta">
                {p.label || 'Phone'}{c !== current ? ` · ${contactFullName(c.contact)}` : ''}
                {p.bad ? ' · bad number' : ''}{c.contact.doNotContact ? ' · DNC' : ''}
              </span>
            </label>
          );
        }))}
      </fieldset>
      {selectionLocked && <p id="calls-phones-locked" className="small muted calls-phones-locked">{selectionLocked}</p>}
      <button type="button" className="btn calls-call-btn" onClick={onCall} disabled={calling || callDisabled || !selected.number}>
        {calling ? 'Dialling…' : (callLabel ?? `Call ${selected.number}`)}
      </button>
      {children}
      {current?.role.ownershipOrDecisionStatus === 'ROLE_TO_REVIEW' && (
        <p className="notice warn small">Who this is has not been confirmed — the page did not say whether it is the owner or an agent.</p>
      )}
      {dialedAt && !callError && <p className="small muted calls-dial-note">Dialled at {new Date(dialedAt).toLocaleTimeString()}. Record how it ended below.</p>}
      {callError && <p className="notice error small" role="alert">{callError}</p>}
      {others.length > 0 && <p className="small muted">{others.length} other contact{others.length === 1 ? '' : 's'} on this property.</p>}
    </section>
  );
}

export function KeyNotes({ context }: { context: CallContext }) {
  const lastWithMctp = context.calls.find((c) => c.status === 'COMPLETED'
    && [c.mctp.motivation, c.mctp.condition, c.mctp.timeframe, c.mctp.price].some((m) => m.summary.trim()));
  const lastSummary = context.calls.find((c) => c.status === 'COMPLETED' && c.summary.trim());
  const lastOffer = context.offers.find((o) => o.direction === 'OUTBOUND' && o.amountCents > 0);
  const mctp = lastWithMctp ? [
    ['Motivation', lastWithMctp.mctp.motivation.summary], ['Condition', lastWithMctp.mctp.condition.summary],
    ['Timeline', lastWithMctp.mctp.timeframe.summary], ['Price', lastWithMctp.mctp.price.summary],
  ].filter(([, v]) => v.trim()) : [];
  const empty = !context.property.notes.trim() && mctp.length === 0 && !lastSummary && !lastOffer;
  return (
    <section className="card calls-panel calls-notes" aria-label="Key notes">
      <div className="card-head"><h3>Key notes</h3></div>
      {empty && <p className="card-empty">Nothing on file yet. Whatever you learn goes in Live notes.</p>}
      {lastOffer && <p className="calls-keyline"><strong>Previous offer:</strong> {formatCents(lastOffer.amountCents)} on {formatDate(lastOffer.occurredAt)}{lastOffer.statusOrResponse ? ` — ${lastOffer.statusOrResponse}` : ''}</p>}
      {mctp.map(([k, v]) => <p key={k} className="calls-keyline"><strong>{k}:</strong> {v}</p>)}
      {lastSummary && <p className="calls-keyline"><strong>Last call ({formatDate(lastSummary.endedAt || lastSummary.startedAt)}):</strong> {lastSummary.summary}</p>}
      {context.property.notes.trim() && <p className="calls-property-notes">{context.property.notes}</p>}
    </section>
  );
}

export function LiveNotes({ value, onChange, savedAt, saveError, onCompositionChange, locked = false }: {
  value: string; onChange: (v: string) => void; savedAt: string; saveError: string;
  /** An IME composition opened or closed — the wrap-up timer never seals half a character (D-150). */
  onCompositionChange?: (composing: boolean) => void;
  /**
   * The outcome is being saved with these notes (audit F4): read-only until the save lands, so a
   * word typed now can never be left out of the record and then cleared with the draft.
   */
  locked?: boolean;
}) {
  return (
    // Unnamed on purpose: the textarea carries the "Live notes" name, and a region of the same
    // name would give assistive technology two things called Live notes.
    <section className="card calls-panel calls-live-notes">
      <div className="card-head">
        <h3><label htmlFor="calls-live-notes">Live notes</label></h3>
        <span className="small muted">{locked ? 'Saving — notes are locked until the save lands'
          : saveError ? <span className="calls-save-error">Not saved to the call yet — kept on this device</span>
          : savedAt ? `Saved ${new Date(savedAt).toLocaleTimeString()}` : 'Saved as you type'}</span>
      </div>
      <textarea id="calls-live-notes" value={value} onChange={(e) => { if (!locked) onChange(e.target.value); }} rows={4}
        readOnly={locked} aria-readonly={locked}
        onCompositionStart={() => onCompositionChange?.(true)} onCompositionEnd={() => onCompositionChange?.(false)}
        placeholder="What did they say? Motivation, condition, timeline, price…" />
    </section>
  );
}

export function TalkingPoints({ context, item, person }: {
  context: CallContext; item: CallQueueItem;
  /** Who is being called: the selected person, or once a call is placed, the person dialled. */
  person: { contactId: string; role: ContactRole } | null;
}) {
  // The spoken lines carry {seller name}, {address} and {your name}. Filled in here for the
  // same reason as in the property drawer: these are read out loud, and a token read out
  // loud is a call that sounds like a script. The names are the PERSON on this call (audit F8).
  const cfg = useConfig();
  const callerName = useCallerName(cfg);
  const tokens = useMemo(() => scriptTokensForPerson({
    contacts: context.contacts, person, address: context.property.address1,
    operatorName: callerName.name,
  }), [context.contacts, context.property.address1, callerName.name, person]);
  const lastOffer = context.offers.find((o) => o.direction === 'OUTBOUND' && o.amountCents > 0);
  const counter = context.offers.find((o) => o.direction === 'INBOUND' && o.kind === 'COUNTER' && o.amountCents > 0);
  const lastCall = context.calls.find((c) => c.status === 'COMPLETED');
  const openFollowUp = context.tasks.find((t) => t.id === item.taskId);
  // What this particular call is for, before any generic wording.
  const cues: string[] = [];
  if (openFollowUp?.reason) cues.push(`This call: ${openFollowUp.reason}`);
  if (counter) cues.push(`They countered at ${formatCents(counter.amountCents)} — work the gap, restate the as-is and speed benefits.`);
  if (lastOffer) cues.push(`Revisit the ${formatCents(lastOffer.amountCents)} offer from ${formatDate(lastOffer.occurredAt)}: has anything changed since?`);
  if (lastCall && isContactMade(lastCall.outcomes)) cues.push(`Pick up from last time (${lastCall.outcomes.map(labelForOutcome).join(', ')}).`);
  if (!lastCall) cues.push('First conversation: introduce yourself, confirm they own the property, ask if they would consider an offer.');
  const sections = context.script?.version.sections ?? [];
  return (
    <section className="card calls-panel calls-script" aria-label="Talking points">
      <div className="card-head"><h3>Talking points</h3>
        {context.script && <span className="small muted">Script v{context.script.version.version}</span>}
      </div>
      <ul className="calls-cues">{cues.map((c) => <li key={c}>{c}</li>)}</ul>
      {sections.length === 0 && <p className="card-empty">No published script for this contact's role. Publish one in Library → Scripts.</p>}
      {sections.map((section, i) => (
        <details key={section.id} className="calls-script-section" open={i === 0}>
          <summary>{section.title}</summary>
          <ul>{section.items.map((it) => (
            <li key={it.id} className={it.type === 'INFORMATION_ONLY' ? 'say' : ''}>
              {fillScriptTokens(it.prompt, tokens)}
            </li>
          ))}</ul>
        </details>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------------------
// History / Offers / Follow-Ups / Details (right)
// ---------------------------------------------------------------------------

type Tab = 'HISTORY' | 'OFFERS' | 'FOLLOW_UPS' | 'DETAILS';

/** "Sep 8", with the year only when it is not this year. */
function shortDay(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: '2-digit' }) });
}
const HISTORY_PAGE = 40;

export function HistoryPanel({ context, row }: { context: CallContext; row: PropertyListRow | undefined }) {
  const [tab, setTab] = useState<Tab>('HISTORY');
  const [showAll, setShowAll] = useState(false);
  const { property } = context;
  const history = showAll ? context.timeline : context.timeline.slice(0, HISTORY_PAGE);
  const next = useMemo(() => context.tasks.filter((t) => t.status === 'OPEN').sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0], [context.tasks]);
  const tabs: [Tab, string, number | null][] = [
    ['HISTORY', 'History', context.timeline.length], ['OFFERS', 'Offers', context.offers.length],
    ['FOLLOW_UPS', 'Follow-Ups', context.tasks.length], ['DETAILS', 'Details', null],
  ];
  return (
    <section className="card calls-panel calls-history" aria-label="Lead record">
      <div className="tabs calls-tabs" role="tablist">
        {tabs.map(([key, label, count]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
            {label}{count !== null ? <span className="count-badge">{count}</span> : null}
          </button>
        ))}
      </div>
      {tab === 'HISTORY' && (
        <ol className="calls-timeline">
          {context.timeline.length === 0 && <li className="card-empty">No history yet.</li>}
          {history.map((e) => (
            <li key={e.id}>
              <span className="calls-when" title={formatDateTime(e.occurredAt)}>{shortDay(e.occurredAt)}</span>
              <span className="calls-what"><strong>{timelineEntryLabel(e)}</strong> {timelineEntrySummary(e)}</span>
            </li>
          ))}
          {!showAll && context.timeline.length > HISTORY_PAGE && (
            <li><button type="button" className="link-btn" onClick={() => setShowAll(true)}>Show all {context.timeline.length}</button></li>
          )}
        </ol>
      )}
      {tab === 'OFFERS' && (
        <ul className="calls-list">
          {context.offers.length === 0 && <li className="card-empty">No offers on this property yet.</li>}
          {context.offers.map((o) => (
            <li key={o.id}>
              <div className="row between"><strong>{o.amountCents > 0 ? formatCents(o.amountCents) : '—'}</strong><span className="small muted">{formatDate(o.occurredAt)}</span></div>
              <div className="small">{o.direction === 'OUTBOUND' ? 'Our' : 'Their'} {o.kind.toLowerCase().replace(/_/g, ' ')} · {o.channel.toLowerCase()}</div>
              {o.statusOrResponse && <div className="small muted">{o.statusOrResponse}</div>}
            </li>
          ))}
          <li><a className="link-btn" href={`#/properties/${property.id}`} target="_blank" rel="noreferrer">Record a counter or response on the property ↗</a></li>
        </ul>
      )}
      {tab === 'FOLLOW_UPS' && (
        <ul className="calls-list">
          {next ? <li className="calls-next"><strong>Next:</strong> {FOLLOW_UP_TYPE_LABELS[next.type]} {formatDateTime(next.dueAt)} — {next.reason}</li>
            : <li className="card-empty">No follow-up scheduled.</li>}
          {context.tasks.map((t) => (
            <li key={t.id}>
              <div className="row between"><span>#{t.sequenceNumber} {FOLLOW_UP_TYPE_LABELS[t.type]}</span><span className={`pill ${t.status === 'OPEN' ? 'pill-blue' : t.status === 'COMPLETED' ? 'pill-green' : 'pill-slate'}`}>{FOLLOW_UP_STATUS_LABELS[t.status]}</span></div>
              <div className="small">{t.reason}</div>
              <div className="small muted">Due {formatDateTime(t.dueAt)}{t.completedAt ? ` · closed ${formatDate(t.completedAt)}` : ''}{t.terminalReason ? ` · ${t.terminalReason}` : ''}</div>
            </li>
          ))}
        </ul>
      )}
      {tab === 'DETAILS' && (
        <dl className="calls-facts">
          <div className="calls-fact"><dt>Beds / baths</dt><dd>{property.beds.value ?? '—'} / {property.baths.value ?? '—'}</dd></div>
          <div className="calls-fact"><dt>Sq ft</dt><dd>{property.sqft.value?.toLocaleString() ?? '—'}</dd></div>
          <div className="calls-fact"><dt>Year built</dt><dd>{property.yearBuilt.value ?? '—'}</dd></div>
          <div className="calls-fact"><dt>Occupancy</dt><dd>{(property.occupancyStatus.value ?? 'UNKNOWN').replace(/_/g, ' ').toLowerCase()}</dd></div>
          <div className="calls-fact"><dt>County / APN</dt><dd>{property.county || '—'} / {property.apn || '—'}</dd></div>
          <div className="calls-fact"><dt>Days on market</dt><dd>{row?.daysOnMarket ?? '—'}</dd></div>
          <div className="calls-fact"><dt>Lead sources</dt><dd>{context.leadSources.length
            // The source's own name first, its campaign or list beside it — never instead of it (D-150).
            ? effectiveLeadSources(context.leadSources).map((s) => `${sourceLabel(s.leadSource)}${s.campaign || s.listName ? ` (${s.campaign || s.listName})` : ''}`).join(' · ')
            : sourceLabel(property.source) || '—'}</dd></div>
          <div className="calls-fact"><dt>Added</dt><dd>{formatDate(property.createdAt)}</dd></div>
        </dl>
      )}
    </section>
  );
}
