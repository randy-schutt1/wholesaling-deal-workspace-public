import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useConfig, useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';
import { bucketTasks } from '../../services/followUpService';
import { loadPropertyRows } from '../properties/propertyRows';
import { repos as allRepos } from '../../storage/repositories/repos';
import { realtorDisplayName } from '../../domain/realtor';
import { buyerDisplayName } from '../../domain/buyer';
import { contactFullName } from '../../domain/factories';
import CompleteFollowUpModal from './CompleteFollowUpModal';
import ScheduleFollowUpModal from './ScheduleFollowUpModal';
import type { FollowUpTask } from '../../domain/types';
import { FOLLOW_UP_BUCKET_PARAM } from '../../domain/dashboard';
import { STAGE_LABELS, V1_ACTIVE_STAGES } from '../../domain/stages';
import {
  CONTACT_ROLES, CONTACT_ROLE_LABELS, FOLLOW_UP_STATUS_LABELS, FOLLOW_UP_TYPE_LABELS,
  PRIORITIES, PRIORITY_LABELS,
} from '../../domain/propertyList';
import { formatDateTime } from '../../utils/util';
import { EmptyState } from '../../components/ui';

type View = 'TODAY' | 'OVERDUE' | 'UPCOMING' | 'COMPLETED' | 'NO_NEXT_ACTION';

/**
 * `?bucket=` is the single source of truth for which tab is open, so the dashboard's
 * Follow-Up Queue can deep-link straight into a view and the view survives a reload or a
 * shared link. Tab clicks write the param rather than holding separate state, which also
 * keeps repeat links from the dashboard from landing on a stale tab.
 */
const PARAM_BY_VIEW: Record<View, string> = {
  OVERDUE: 'overdue',
  TODAY: 'today',
  UPCOMING: 'upcoming',
  COMPLETED: 'completed',
  NO_NEXT_ACTION: 'no-next-action',
};

/** Page vocabulary, plus the dashboard's finer buckets which both land in Upcoming. */
const VIEW_BY_BUCKET_PARAM: Record<string, View> = {
  overdue: 'OVERDUE',
  today: 'TODAY',
  upcoming: 'UPCOMING',
  completed: 'COMPLETED',
  'no-next-action': 'NO_NEXT_ACTION',
  [FOLLOW_UP_BUCKET_PARAM.DUE_TOMORROW]: 'UPCOMING',
  [FOLLOW_UP_BUCKET_PARAM.DUE_THIS_WEEK]: 'UPCOMING',
};

export default function FollowUpPage() {
  const cfg = useConfig();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view: View = VIEW_BY_BUCKET_PARAM[params.get('bucket') ?? ''] ?? 'TODAY';
  const setView = (next: View) => {
    const nextParams = new URLSearchParams(params);
    nextParams.set('bucket', PARAM_BY_VIEW[next]);
    setParams(nextParams, { replace: true });
  };
  const [assignee, setAssignee] = useState('');
  const [zip, setZip] = useState('');
  const [market, setMarket] = useState('');
  const [stage, setStage] = useState('');
  const [priority, setPriority] = useState('');
  const [role, setRole] = useState('');
  const [minAttempts, setMinAttempts] = useState('');
  const [entity, setEntity] = useState('');
  const [completing, setCompleting] = useState<FollowUpTask | null>(null);
  const [editing, setEditing] = useState<FollowUpTask | null>(null);
  const { data: tasks } = useQuery(() => repos.followUpTasks.getAll(), [], ['followUpTasks']);
  const { data: rows } = useQuery(loadPropertyRows, [], ['*']);
  const { data: allRoles } = useQuery(() => repos.propertyContactRoles.getAll(), [], ['propertyContactRoles']);
  // Realtor and buyer follow-ups live in the same queue as property ones, tagged by entity
  // type. The names are loaded here so such a task can name the person rather than showing a
  // raw id.
  const { data: realtors } = useQuery(() => allRepos.realtors.getAll(), [], ['realtors']);
  const { data: buyers } = useQuery(() => allRepos.buyers.getAll(), [], ['buyers']);
  // Seller tasks name a contact rather than a canonical record, so the contacts are loaded to
  // resolve that id to the seller's name.
  const { data: contacts } = useQuery(() => allRepos.contacts.getAll(), [], ['contacts']);
  const byId = useMemo(() => new Map((rows ?? []).map((r) => [r.property.id, r])), [rows]);
  const realtorById = useMemo(() => new Map((realtors ?? []).map((r) => [r.id, r])), [realtors]);
  const buyerById = useMemo(() => new Map((buyers ?? []).map((b) => [b.id, b])), [buyers]);
  const contactById = useMemo(() => new Map((contacts ?? []).map((c) => [c.id, c])), [contacts]);

  const buckets = bucketTasks(tasks ?? []);
  const missingNext = (rows ?? []).filter((r) => !r.nextTask && !['DEAD', 'CLOSED'].includes(r.property.stage) && !r.property.doNotContact);

  const filterTask = (t: FollowUpTask) => {
    const r = byId.get(t.propertyId);
    const entityType = t.entityType ?? 'PROPERTY';
    if (entity && entityType !== entity) return false;
    if (assignee && t.assignedOperatorId !== assignee) return false;
    // A realtor or buyer task has no address, stage or contact role. Applying the
    // property-shaped filters to it would silently hide every relationship follow-up the
    // moment an operator picks a ZIP — so those filters only narrow the tasks they can
    // actually describe.
    if (!t.propertyId) {
      return !zip && !market && !stage && !priority && !role && minAttempts === '';
    }
    if (zip && !(r?.property.zip ?? '').startsWith(zip)) return false;
    if (market && r?.property.market !== market) return false;
    if (stage && r?.property.stage !== stage) return false;
    if (priority && r?.property.priority !== priority) return false;
    if (role) {
      // Match the role of the task's own contact on this property; a task without a
      // contact matches when ANY linked contact holds the role.
      const propertyRoles = (allRoles ?? []).filter((x) => x.propertyId === t.propertyId);
      const matches = t.contactId
        ? propertyRoles.some((x) => x.contactId === t.contactId && x.role === role)
        : propertyRoles.some((x) => x.role === role);
      if (!matches) return false;
    }
    if (minAttempts !== '' && (r?.attempts ?? 0) < Number(minAttempts)) return false;
    return true;
  };
  const markets = [...new Set((rows ?? []).map((r) => r.property.market).filter(Boolean))];

  const list = view === 'TODAY' ? buckets.today : view === 'OVERDUE' ? buckets.overdue
    : view === 'UPCOMING' ? buckets.upcoming : view === 'COMPLETED' ? buckets.completed : [];

  return (
    <div className="content">
      <h1>Follow-Up Queue</h1>
      <div className="tabs">
        {([['TODAY', `Today (${buckets.today.length})`], ['OVERDUE', `Overdue (${buckets.overdue.length})`],
          ['UPCOMING', `Upcoming (${buckets.upcoming.length})`], ['COMPLETED', `Completed (${buckets.completed.length})`],
          ['NO_NEXT_ACTION', `No next action (${missingNext.length})`]] as [View, string][]).map(([v, label]) => (
          <button key={v} className={view === v ? 'active' : ''} onClick={() => setView(v)}>{label}</button>
        ))}
      </div>
      <div className="row" style={{ marginBottom: 10 }}>
        <select aria-label="Assignee filter" style={{ width: 'auto' }} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">Any assignee</option>
          {cfg?.operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <input aria-label="ZIP filter" style={{ width: 100 }} placeholder="ZIP" value={zip} onChange={(e) => setZip(e.target.value)} />
        <select aria-label="Market filter" style={{ width: 'auto' }} value={market} onChange={(e) => setMarket(e.target.value)}>
          <option value="">Any market</option>
          {markets.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select aria-label="Stage filter" style={{ width: 'auto' }} value={stage} onChange={(e) => setStage(e.target.value)}>
          <option value="">Any stage</option>
          {V1_ACTIVE_STAGES.map((x) => <option key={x} value={x}>{STAGE_LABELS[x]}</option>)}
        </select>
        <select aria-label="Priority filter" style={{ width: 'auto' }} value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">Any priority</option>
          {PRIORITIES.map((x) => <option key={x} value={x}>{PRIORITY_LABELS[x]}</option>)}
        </select>
        <select aria-label="Contact role filter" style={{ width: 'auto' }} value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">Any contact role</option>
          {CONTACT_ROLES.map((x) => <option key={x} value={x}>{CONTACT_ROLE_LABELS[x]}</option>)}
        </select>
        <input aria-label="Minimum attempts filter" style={{ width: 110 }} inputMode="numeric" placeholder="Min attempts" value={minAttempts} onChange={(e) => setMinAttempts(e.target.value)} />
        <select aria-label="Entity type filter" style={{ width: 'auto' }} value={entity} onChange={(e) => setEntity(e.target.value)}>
          <option value="">All follow-ups</option>
          <option value="PROPERTY">Properties only</option>
          <option value="SELLER">Sellers only</option>
          <option value="BUYER">Buyers only</option>
          <option value="REALTOR">Realtors only</option>
        </select>
      </div>

      {view === 'NO_NEXT_ACTION' ? (
        missingNext.length === 0 ? <EmptyState title="Every active lead has a next action" /> : (
          <div className="card tight table-wrap" style={{ padding: 0 }}>
            <table className="data">
              <thead><tr><th>Property</th><th>Stage</th><th></th></tr></thead>
              <tbody>
                {missingNext.map((r) => (
                  <tr key={r.property.id} className="clickable" onClick={() => navigate(`/properties/${r.property.id}?tab=followup`)}>
                    <td>{r.property.address1}{r.property.unit ? `, ${r.property.unit}` : ''}</td>
                    <td>{STAGE_LABELS[r.property.stage]}</td>
                    <td><button className="btn small">Open</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : list.filter(filterTask).length === 0 ? (
        <EmptyState title={`Nothing in ${view.toLowerCase().replace('_', ' ')}`} />
      ) : (
        <div className="card tight table-wrap" style={{ padding: 0 }}>
          <table className="data">
            <thead><tr><th>Subject</th><th>#</th><th>Type</th><th>Reason</th><th>Due</th><th>Assignee</th><th>Attempts</th><th></th></tr></thead>
            <tbody>
              {list.filter(filterTask).map((t) => {
                const r = byId.get(t.propertyId);
                const realtor = t.realtorId ? realtorById.get(t.realtorId) : undefined;
                const buyer = t.buyerId ? buyerById.get(t.buyerId) : undefined;
                // A task can belong to a realtor, a buyer, a property, or a combination. The
                // subject cell shows the one it is really about and navigates there — a buyer
                // follow-up that opened a property page would be sending the operator to the
                // wrong screen.
                const entity = t.entityType ?? 'PROPERTY';
                const isRealtorTask = entity === 'REALTOR';
                const isBuyerTask = entity === 'BUYER';
                const isSellerTask = entity === 'SELLER';
                const sellerContact = isSellerTask && t.contactId ? contactById.get(t.contactId) : undefined;
                const target = isBuyerTask && buyer
                  ? `/buyers?buyer=${encodeURIComponent(buyer.id)}`
                  : isRealtorTask && realtor
                    ? `/realtors?realtor=${encodeURIComponent(realtor.id)}`
                    : t.propertyId ? `/properties/${t.propertyId}` : '';
                return (
                  <tr key={t.id}>
                    <td className={target ? 'clickable' : ''} onClick={() => target && navigate(target)}>
                      <strong>
                        {isBuyerTask
                          ? (buyer ? buyerDisplayName(buyer) : 'Buyer')
                          : isRealtorTask
                            ? (realtor ? realtorDisplayName(realtor) : 'Realtor')
                            : isSellerTask
                              ? (sellerContact ? contactFullName(sellerContact) : (r?.property.address1 ?? 'Seller'))
                              : (r?.property.address1 ?? t.propertyId)}
                      </strong>
                      <div className="small muted">
                        {isBuyerTask ? (
                          <>
                            <span className="badge neutral">Buyer</span>
                            {r ? ` · ${r.property.address1}` : buyer?.organizationName ? ` · ${buyer.organizationName}` : ''}
                          </>
                        ) : isRealtorTask ? (
                          <>
                            <span className="badge neutral">Realtor</span>
                            {r ? ` · ${r.property.address1}` : realtor?.brokerageName ? ` · ${realtor.brokerageName}` : ''}
                          </>
                        ) : isSellerTask ? (
                          <>
                            <span className="badge neutral">Seller</span>
                            {r ? ` · ${r.property.address1}` : ''}
                          </>
                        ) : <>{r?.property.city} {r?.property.zip}</>}
                      </div>
                    </td>
                    <td>#{t.sequenceNumber}</td>
                    <td><span className="badge neutral">{FOLLOW_UP_TYPE_LABELS[t.type]}</span></td>
                    <td className="small">{t.reason}</td>
                    <td className="small" style={view === 'OVERDUE' ? { color: 'var(--danger)', fontWeight: 700 } : undefined}>{formatDateTime(t.dueAt)}</td>
                    <td>{cfg?.operators.find((o) => o.id === t.assignedOperatorId)?.name ?? ''}</td>
                    <td>{r?.attempts ?? 0}</td>
                    <td>
                      {t.status === 'OPEN'
                        ? (
                          <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                            <button className="btn small primary" onClick={() => setCompleting(t)}>Complete…</button>
                            <button className="btn small" aria-label={`Edit follow-up #${t.sequenceNumber}`} onClick={() => setEditing(t)}>Edit</button>
                          </span>
                        )
                        : <span className="badge verified">{FOLLOW_UP_STATUS_LABELS[t.status]}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {completing && <CompleteFollowUpModal task={completing} onClose={() => setCompleting(null)} />}
      {editing && (
        <ScheduleFollowUpModal propertyId={editing.propertyId} operatorId={cfg?.currentOperatorId ?? 'op-owner'}
          existing={editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
