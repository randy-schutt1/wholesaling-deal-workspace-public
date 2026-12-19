import { useNavigate, useSearchParams } from 'react-router-dom';
import { DeadAttemptField, DeadReasonField } from '../../components/DeadReasonField';
import { resolveDeadReason } from '../../domain/deadReason';
import { useQuery, useConfig } from '../../app/hooks';
import { loadPropertyRows } from './propertyRows';
import { ALL_STAGES, ORDERED_PHASES, PHASE_LABELS, STAGE_LABELS, STAGE_PHASE, V2_PLACEHOLDER_STAGES } from '../../domain/stages';
import { formatCents } from '../../domain/money';
import { changeStage } from '../../services/propertyService';
import { markDeadFromProperty } from '../../services/callService';
import type { CallOutcome, Stage } from '../../domain/types';
import { useState } from 'react';
import { Modal } from '../../components/ui';
import DealMilestones from '../progress/DealMilestones';
import { STAGE_GROUPS } from '../../services/dashboardService';
import { PageHeader } from '../../components/PageHeader';
import { PropertiesViewToggle } from './components/PropertiesViewToggle';
import { FavoriteStar } from '../../components/FavoriteStar';

export default function PipelinePage() {
  const navigate = useNavigate();
  const cfg = useConfig();
  const { data: rows } = useQuery(loadPropertyRows, [], ['*']);
  const [params, setParams] = useSearchParams();
  // The dashboard's pipeline chevrons and KPI cards deep-link here with the stage-group key
  // they display (`?stage=READY_TO_CALL`). A group can cover several underlying stages, so
  // the board narrows to that group's columns rather than to a single stage.
  const stageGroup = STAGE_GROUPS.find((g) => g.key === params.get('stage')) ?? null;
  /**
   * V2 placeholder columns are hidden unless something is actually sitting in one.
   *
   * `canTransition` refuses every one of them, so no record can be moved into one from this
   * board or anywhere else — three of the fourteen columns advertised a workflow that does
   * not exist and could not be entered. They are not removed outright because a legacy or
   * imported record could still hold one of these stages, and a hidden column would make that
   * property invisible on the board rather than merely unreachable.
   */
  const occupiedStages = new Set((rows ?? []).map((r) => r.property.stage));
  const boardStages = ALL_STAGES.filter(
    (s) => !V2_PLACEHOLDER_STAGES.includes(s) || occupiedStages.has(s),
  );
  const visibleStages = stageGroup
    ? boardStages.filter((s) => stageGroup.stages.includes(s))
    : boardStages;
  const showingPlaceholders = visibleStages.some((s) => V2_PLACEHOLDER_STAGES.includes(s));
  const [moveTarget, setMoveTarget] = useState<{ propertyId: string; to: Stage } | null>(null);
  const [milestoneTarget,setMilestoneTarget]=useState<{propertyId:string;kind:'contracts'|'closings'}|null>(null);
  const [deadReason, setDeadReason] = useState('');
  const [deadComment, setDeadComment] = useState('');
  // The dead-mark attempt (D-149). Default OFF: most dead-marks are screening, not a dial.
  const [deadAttempted, setDeadAttempted] = useState(false);
  const [deadOutcome, setDeadOutcome] = useState('NO_ANSWER');
  const [error, setError] = useState('');
  const op = cfg?.currentOperatorId ?? 'op-owner';

  const move = async (propertyId: string, to: Stage) => {
    setError('');
    if(to==='UNDER_CONTRACT'||to==='CLOSED'){setMilestoneTarget({propertyId,kind:to==='CLOSED'?'closings':'contracts'});return;}
    if (to === 'DEAD') { setMoveTarget({ propertyId, to }); return; }
    try {
      await changeStage(propertyId, to, op);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="content" style={{ maxWidth: 'none' }}>
      <PageHeader
        title="Properties"
        subtitle="Board — where each deal is up to."
        actions={<PropertiesViewToggle />}
      />
      <p className="muted small">
        Move cards with the stage selector on each card.
        {showingPlaceholders && ' A stage marked V2 holds records but has no workflow yet, and cannot be entered.'}
      </p>
      {/* Colour legend: each column is tinted by its phase of the sale cycle. Only phases
          with a column on screen are named — a key for a colour that is nowhere on the board
          is decoration. */}
      <div className="phase-legend" aria-label="Pipeline phase colours">
        {ORDERED_PHASES.filter((phase) => visibleStages.some((s) => STAGE_PHASE[s] === phase)).map((phase) => (
          <span key={phase} className={`phase-key phase-${phase}`}>{PHASE_LABELS[phase]}</span>
        ))}
      </div>
      {stageGroup && (
        <div className="stage-filter-chip">
          <span>Showing <strong>{stageGroup.label}</strong></span>
          <button type="button" className="btn small" onClick={() => {
            const next = new URLSearchParams(params);
            next.delete('stage');
            setParams(next, { replace: true });
          }}>Show all stages</button>
        </div>
      )}
      {milestoneTarget && <DealMilestones key={milestoneTarget.propertyId} propertyId={milestoneTarget.propertyId} operatorId={op} initialKind={milestoneTarget.kind} onDismiss={()=>setMilestoneTarget(null)} />}
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="kanban">
        {visibleStages.map((stage) => {
          const isPlaceholder = V2_PLACEHOLDER_STAGES.includes(stage);
          const cards = (rows ?? []).filter((r) => r.property.stage === stage);
          return (
            <div className={`col phase-${STAGE_PHASE[stage]}`} key={stage}>
              <h3>{STAGE_LABELS[stage]} {isPlaceholder ? '' : `(${cards.length})`}</h3>
              {isPlaceholder ? (
                <div className="small muted" style={{ padding: 6 }}>V2 placeholder — workflow not built in V1.</div>
              ) : cards.length === 0 ? (
                <div className="small muted" style={{ padding: 6 }}>Empty</div>
              ) : cards.map((r) => (
                <div key={r.property.id} className="kcard" onClick={() => navigate(`/properties/${r.property.id}`)}
                  tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/properties/${r.property.id}`); }}>
                  <div className="kcard-title">
                    <strong>{r.property.address1}{r.property.unit ? `, ${r.property.unit}` : ''}</strong>
                    {/* The board is the same records in another arrangement, so it carries the
                        same star (D-148) — a top prospect must not stop looking like one
                        because the operator flipped to Board. */}
                    <FavoriteStar propertyId={r.property.id} favorite={!!r.property.favoritedAt}
                      label={r.property.address1} size={16} />
                  </div>
                  <div className="small muted">{r.property.city} {r.property.zip}</div>
                  <div className="small">
                    Ask: {r.property.askingPriceCents.value !== null ? formatCents(r.property.askingPriceCents.value) : '—'}
                    {r.recommended ? ` · Rec: ${formatCents(r.recommended.recommendedAmountCents)}` : ''}
                  </div>
                  <select aria-label="Move stage" style={{ marginTop: 6 }} value={stage}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => move(r.property.id, e.target.value as Stage)}>
                    {/* Only stages a card can actually be moved to. A permanently disabled
                        option is a choice the operator has to read and reject every time. */}
                    {ALL_STAGES.filter((s) => !V2_PLACEHOLDER_STAGES.includes(s) || s === stage).map((s) => (
                      <option key={s} value={s} disabled={V2_PLACEHOLDER_STAGES.includes(s)}>
                        {STAGE_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {moveTarget && (
        <Modal title="Mark property DEAD" onClose={() => setMoveTarget(null)}>
          <DeadReasonField label="Dead reason (required)" reasons={cfg?.deadReasons ?? []}
            value={deadReason} onChange={setDeadReason}
            comment={deadComment} onCommentChange={setDeadComment} />
          <DeadAttemptField attempted={deadAttempted} onAttemptedChange={setDeadAttempted}
            outcome={deadOutcome} onOutcomeChange={setDeadOutcome} />
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn danger" disabled={!resolveDeadReason(deadReason, deadComment)} onClick={async () => {
              try {
                const res = await markDeadFromProperty({
                  propertyId: moveTarget.propertyId, operatorId: op,
                  deadReason: resolveDeadReason(deadReason, deadComment),
                  attempted: deadAttempted, outcomes: [deadOutcome as CallOutcome],
                });
                if (deadAttempted && !res.callRecorded) setError(`Marked dead, but the call was not recorded: ${res.reason}`);
                setMoveTarget(null); setDeadReason(''); setDeadComment('');
                setDeadAttempted(false); setDeadOutcome('NO_ANSWER');
              } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
            }}>Mark DEAD</button>
            <button className="btn" onClick={() => setMoveTarget(null)}>Cancel</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
