/**
 * The state of this lead at a glance (D-134): how long until the auction, whether the lead is still
 * good and why, where it sits in the pipeline — and the one click that closes it out when a list
 * says it is no longer a lead.
 *
 * Everything shown is derived (`leadVerdictService.leadStatusForProperty`); nothing is stored.
 */
import { useState } from 'react';
import type { Property } from '../../../domain/types';
import { useQuery } from '../../../app/hooks';
import { STAGE_LABELS } from '../../../domain/stages';
import type { LeadVerdictState } from '../../../domain/leadVerdict';
import { keepLeads, leadStatusForProperty, markDeadPerVerdict, undoKeep } from '../../../services/leadVerdictService';
import { shortDate, TONE } from './ForeclosureClock';

const VERDICT_TONE: Record<LeadVerdictState, string> = {
  DEAD: 'dead', NOT_A_LEAD: 'dead', VERIFY_FIRST: 'estimated', WORKABLE: 'verified', KEPT: 'verified', NO_VERDICT: 'neutral',
};

export default function LeadStatusBar({ property, operatorId, onMarkDead }: {
  property: Property; operatorId: string;
  /** Opens the ordinary dead dialog, pre-selecting a reason when the verdict suggests one. */
  onMarkDead: (suggestedReason: string) => void;
}) {
  const { data } = useQuery(() => leadStatusForProperty(property.id), [property.id, property.stage],
    ['propertyLeadSources', 'distressSignals', 'properties', 'appConfig']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!data) return null;
  const { verdict: v, timeline: t } = data;

  const days = t.daysToAuction;
  const clock = t.urgency === 'NONE' ? null
    : days !== null && days >= 0 && t.urgency !== 'TITLE_TRANSFERRED' && t.urgency !== 'RESOLVED'
      ? { big: String(days), unit: days === 1 ? 'day to auction' : 'days to auction', sub: shortDate(t.auctionDate) }
      : t.urgency === 'AUCTION_PASSED'
        ? { big: 'Passed', unit: 'auction date', sub: shortDate(t.auctionDate) }
        : t.urgency === 'TITLE_TRANSFERRED' ? { big: 'Sold', unit: 'title transferred', sub: '' }
          : t.urgency === 'RESOLVED' ? { big: 'Resolved', unit: 'foreclosure', sub: '' }
            // "Longest runway" is advice for a live lead; on a rejected or dead one it would read as encouragement.
            : { big: '—', unit: 'no sale date on file', sub: v.state === 'WORKABLE' || v.state === 'NO_VERDICT' ? 'longest runway' : '' };

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const closeOut = () => run(() => markDeadPerVerdict(property.id, operatorId));
  const keep = () => run(async () => {
    const res = await keepLeads([property.id], operatorId);
    if (res.kept === 0) throw new Error('This lead could not be kept — its lists no longer reject it.');
  });

  return (
    <section className={`lead-status-bar verdict-${v.state.toLowerCase()}`} data-testid="lead-status-bar" aria-label="Lead status">
      {clock && (
        <div className={`lsb-clock tone-${TONE[t.urgency]}`} data-testid="lead-status-countdown">
          <span className="lsb-big">{clock.big}</span>
          <span className="lsb-unit">{clock.unit}</span>
          {clock.sub && <span className="lsb-sub">{clock.sub}</span>}
        </div>
      )}
      <div className="lsb-verdict">
        <div className="lsb-verdict-head">
          <span className={`badge ${VERDICT_TONE[v.state]}`} data-testid="lead-verdict">
            {v.state === 'NO_VERDICT' ? 'No list verdict' : v.headline}
          </span>
          <span className="lsb-stage">Stage: <strong>{STAGE_LABELS[property.stage]}</strong></span>
          {property.doNotContact && <span className="badge dead">Do not contact</span>}
          {v.equityUnknown && <span className="badge estimated" title="No list could estimate equity — it passes the 35% bar only until comps say otherwise">Equity unknown — run comps</span>}
        </div>
        {v.reason && <p className="lsb-reason">{v.reason}</p>}
        {v.sourceName && <p className="small muted">Per {v.sourceName}{v.observedAt ? `, ${v.observedAt}` : ''}</p>}
        {error && <p className="small tone-danger" role="alert">{error}</p>}
      </div>
      <div className="lsb-actions">
        {(v.state === 'NOT_A_LEAD' || v.state === 'VERIFY_FIRST') && property.stage !== 'DEAD' && (
          <button className="btn primary" disabled={busy} onClick={() => void keep()} data-testid="keep-lead">
            Keep this lead
          </button>
        )}
        {v.state === 'KEPT' && (
          <button className="btn" disabled={busy} onClick={() => void run(() => undoKeep(property.id, operatorId))}>
            Undo keep
          </button>
        )}
        {v.state === 'NOT_A_LEAD' && v.suggestedDeadReason ? (
          <button className="btn danger" disabled={busy} onClick={() => void closeOut()}>
            Mark dead — {v.suggestedDeadReason}
          </button>
        ) : v.state !== 'DEAD' ? (
          <button className="btn" onClick={() => onMarkDead(v.suggestedDeadReason)}>No longer good? Mark dead…</button>
        ) : null}
      </div>
    </section>
  );
}
