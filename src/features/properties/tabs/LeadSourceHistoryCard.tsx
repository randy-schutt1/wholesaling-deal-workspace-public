/**
 * Where this property came from — every list, portal and campaign that has surfaced it.
 *
 * The card exists because one "Source" line cannot answer the question that decides where
 * marketing money goes. A house found on a code-violation list in August and again on Zillow
 * in November is one property with two acquisition facts, and both have to stay visible: the
 * first is what the campaign gets credit for, the second is how you approach the seller today.
 *
 * D-150: the card is also where sources are ADDED (mark PPL, another source) and CORRECTED.
 * A correction appends a record that supersedes the old one; the old one stays here, struck
 * through, with the reason — history is never edited.
 */
import { useState } from 'react';
import type { Property, PropertyLeadSource } from '../../../domain/types';
import { useConfig, useQuery } from '../../../app/hooks';
import { leadSourcesFor } from '../../../services/leadSourceService';
import { correctLeadSource } from '../../../services/leadAttributionService';
import { CHANNEL_LABELS, sourceLabel } from '../../../domain/propertyList';
import {
  effectiveLeadSources, isPplSource, pplProviderOf, readLeadIdentity,
} from '../../../domain/leadIdentity';
import { repos } from '../../../storage/repositories/repos';
import { EvidenceBadge, SourceLink } from '../../../components/ui';
import { LeadIdentityBadges } from '../../../components/LeadIdentityBadges';
import { LeadSourceDialog } from '../../../components/LeadSourceActions';
import { formatDate } from '../../../utils/util';

function CorrectForm({ source, operatorId, onDone }: {
  source: PropertyLeadSource; operatorId: string; onDone: (message: string) => void;
}) {
  const ppl = isPplSource(source);
  const [kind, setKind] = useState<'replace' | 'withdraw'>('replace');
  const [provider, setProvider] = useState(ppl ? pplProviderOf(source) : '');
  const [name, setName] = useState(source.leadSource);
  const [date, setDate] = useState(source.sourceDate);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const res = await correctLeadSource({
        sourceId: source.id, operatorId, reason,
        ...(kind === 'withdraw' ? { retract: true } : {
          sourceDate: date,
          ...(ppl ? { provider } : { leadSource: name }),
        }),
      });
      onDone(res.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ppl-fields-app" style={{ marginTop: 8 }} data-testid="source-correct-form">
      <div className="row" style={{ gap: 12 }}>
        <label className="small row" style={{ gap: 4 }}><input type="radio" checked={kind === 'replace'} onChange={() => setKind('replace')} style={{ width: 'auto' }} /> Correct it</label>
        <label className="small row" style={{ gap: 4 }}><input type="radio" checked={kind === 'withdraw'} onChange={() => setKind('withdraw')} style={{ width: 'auto' }} /> It was wrong — withdraw it</label>
      </div>
      {kind === 'replace' && (ppl ? (
        <label className="small">Provider ('' = unknown)
          <input value={provider} onChange={(e) => setProvider(e.target.value)} aria-label="Corrected provider" placeholder="Provider unknown" />
        </label>
      ) : (
        <label className="small">Source name
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Corrected source name" />
        </label>
      ))}
      {kind === 'replace' && (
        <label className="small">{ppl ? 'Date received' : 'Date it found the lead'} (blank = unknown)
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Corrected date" />
        </label>
      )}
      <label className="small">Why (required)
        <input value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Correction reason" />
      </label>
      {error && <p className="small notice error" role="alert">{error}</p>}
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className="btn small primary" disabled={busy || !reason.trim()} onClick={() => void submit()}>
          {busy ? 'Saving…' : kind === 'withdraw' ? 'Withdraw source' : 'Save correction'}
        </button>
      </div>
    </div>
  );
}

function SourceEntry({ source, isOriginal, supersededBy, operatorId, onNotice }: {
  source: PropertyLeadSource; isOriginal: boolean; supersededBy: PropertyLeadSource | undefined;
  operatorId: string; onNotice: (m: string) => void;
}) {
  const raw = Object.entries(source.rawSourceData ?? {});
  const [correcting, setCorrecting] = useState(false);
  const ppl = isPplSource(source);
  if (source.retracted) {
    return (
      <div className="card small muted" style={{ marginTop: 8 }}>
        Withdrawn on {formatDate(source.createdAt)}: {source.correctionReason}
      </div>
    );
  }
  return (
    <div className={`card${supersededBy ? ' source-superseded' : ''}`} style={{ marginTop: 8 }}>
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <strong>{sourceLabel(source.leadSource)}</strong>{' '}
          {ppl && <span className="lead-badge tone-purple">PPL</span>}{' '}
          <span className="badge">{CHANNEL_LABELS[source.channel]}</span>{' '}
          {isOriginal && <span className="badge verified">Original</span>}{' '}
          {source.assertion === 'OPERATOR_REPORTED' && <span className="badge">You recorded this</span>}
        </div>
        <span className="small muted">
          {source.sourceDate ? `${ppl ? 'Received' : 'Observed'} ${formatDate(source.sourceDate)}` : ppl ? 'Received date not recorded' : 'No source date'}
          {' · '}Recorded {formatDate(source.importedAt)}
        </span>
      </div>
      {supersededBy && (
        <p className="small" style={{ margin: '4px 0 0' }}>
          {supersededBy.retracted ? 'Withdrawn' : 'Corrected'} on {formatDate(supersededBy.createdAt)} — {supersededBy.correctionReason}
        </p>
      )}
      {source.supersedes && !source.retracted && (
        <p className="small muted" style={{ margin: '4px 0 0' }}>Correction: {source.correctionReason}</p>
      )}
      <dl className="kv" style={{ marginTop: 6 }}>
        {ppl && <><dt>Provider</dt><dd>{pplProviderOf(source) || 'Unknown'}</dd></>}
        {source.campaign && <><dt>Campaign</dt><dd>{source.campaign}</dd></>}
        {source.listName && <><dt>List</dt><dd>{source.listName}</dd></>}
        {source.sourceRecordId && <><dt>Their record ID</dt><dd className="mono">{source.sourceRecordId}</dd></>}
        {(source.sourceTier || source.sourceScore) && (
          <><dt>Their ranking</dt>
            <dd>
              {source.sourceTier && `Tier ${source.sourceTier}`}
              {source.sourceTier && source.sourceScore ? ' · ' : ''}
              {source.sourceScore && `score ${source.sourceScore}`}
              {' '}<span className="small muted">(the list’s own scoring, not this workspace’s)</span>
            </dd>
          </>
        )}
        <dt>Evidence</dt><dd><EvidenceBadge status={source.evidenceStatus} /></dd>
        {source.sourceUrlOrReference && (
          <><dt>Citation</dt><dd><SourceLink url={source.sourceUrlOrReference} /></dd></>
        )}
      </dl>
      {raw.length > 0 && (
        <details style={{ marginTop: 6 }}>
          <summary className="small">
            Evidence this list carried ({raw.length} column{raw.length === 1 ? '' : 's'})
          </summary>
          <dl className="kv" style={{ marginTop: 6 }}>
            {raw.map(([k, v]) => (
              <span key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></span>
            ))}
          </dl>
        </details>
      )}
      {!supersededBy && (
        <div style={{ marginTop: 6 }}>
          <button type="button" className="link-btn small" aria-expanded={correcting} onClick={() => setCorrecting((c) => !c)}>
            {correcting ? 'Cancel correction' : 'Correct…'}
          </button>
          {correcting && (
            <CorrectForm source={source} operatorId={operatorId} onDone={(m) => { setCorrecting(false); onNotice(m); }} />
          )}
        </div>
      )}
    </div>
  );
}

export default function LeadSourceHistoryCard({ property }: { property: Property }) {
  const cfg = useConfig();
  const operatorId = cfg?.currentOperatorId ?? 'op-owner';
  const { data } = useQuery(async () => {
    const [sources, roles, listings] = await Promise.all([
      leadSourcesFor(property.id), repos.propertyContactRoles.getAll(), repos.listingRecords.getAll(),
    ]);
    return {
      sources,
      roles: roles.filter((r) => r.propertyId === property.id),
      listings: listings.filter((l) => l.propertyId === property.id),
    };
  }, [property.id], ['propertyLeadSources', 'propertyContactRoles', 'listingRecords']);
  const [dialog, setDialog] = useState(false);
  const [notice, setNotice] = useState('');
  const list = data?.sources ?? [];
  const effective = effectiveLeadSources(list);
  const effectiveIds = new Set(effective.map((s) => s.id));
  const supersededBy = new Map(list.filter((s) => s.supersedes).map((s) => [s.supersedes!, s]));
  const identity = data ? readLeadIdentity({
    property, sources: list,
    listings: data.listings.map((l) => ({ listingId: l.id, observations: l.fsboObservations ?? [] })),
    roles: data.roles, today: new Date().toISOString().slice(0, 10),
  }) : undefined;
  const originalId = effective[0]?.id;

  return (
    <div className="card">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h2 style={{ margin: 0 }}>Lead source history</h2>
        <button type="button" className="btn small" onClick={() => setDialog(true)}>Add source / mark PPL…</button>
      </div>
      {identity && identity.labels.length > 0 && (
        <p style={{ margin: '8px 0' }}><LeadIdentityBadges identity={identity} max={8} /></p>
      )}
      {notice && <p className="small notice ok" role="status">{notice}</p>}
      {dialog && (
        <LeadSourceDialog propertyIds={[property.id]} operatorId={operatorId} origin="SOURCE_HISTORY"
          onClose={() => setDialog(false)} onDone={setNotice} />
      )}
      {list.length === 0 ? (
        <>
          <p className="muted small">
            No source history recorded. This property predates lead provenance; it reads as{' '}
            <strong>{sourceLabel(property.source) || 'an unrecorded source'}</strong>
            {' '}on the <strong>{CHANNEL_LABELS[property.channel ?? 'UNKNOWN']}</strong> channel.
          </p>
          <p className="muted small">
            Settings → Lead source history will give it one record built from what it already says.
          </p>
        </>
      ) : (
        <>
          <p className="small muted">
            {effective.length === 1
              ? 'One source has surfaced this property.'
              : `${effective.length} sources have surfaced this property. The first is what the campaign gets credit for; the most recent is how to approach it now.`}
            {list.length > effective.length ? ' Corrected and withdrawn records stay below, struck through.' : ''}
          </p>
          {list.map((s) => (
            <SourceEntry key={s.id} source={s} isOriginal={s.id === originalId && effectiveIds.has(s.id)}
              supersededBy={supersededBy.get(s.id)} operatorId={operatorId} onNotice={setNotice} />
          ))}
        </>
      )}
    </div>
  );
}
