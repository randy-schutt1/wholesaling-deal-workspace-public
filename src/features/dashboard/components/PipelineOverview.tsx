/**
 * Pipeline Overview — the single home for "is my pipeline moving toward contracts and
 * closings?" The separate KPI card row was folded in here: this card now carries both the
 * stage funnel AND the three headline numbers that are not themselves a stage (active leads,
 * projected fees, closings this period), so the same count is never shown in two places.
 *
 * The funnel is data-driven from `PipelineOverviewModel` — the strip renders whatever stages
 * the provider returns, in order, with no stage names hardcoded here. Each stage count is an
 * exact count of the active properties in that stage, so the seven sum to the total. Projected
 * fees is event-based (offers actually awaiting a response), so it reads $0 when nothing is
 * genuinely outstanding, even if a property is parked in the offer stage.
 */

import { useNavigate } from 'react-router-dom';
import type { AttentionSignal, PipelineOverviewModel, PipelineStageSummary } from '../../../domain/dashboard';
import { Icon } from '../../../components/icons';
import { formatCents } from '../../../domain/money';
import { PipelineStageCard } from './PipelineStageCard';
import { AttentionStrip } from './AttentionStrip';

export function PipelineOverview({ model, attention }: {
  model: PipelineOverviewModel; attention: AttentionSignal[];
}) {
  const navigate = useNavigate();
  const onSelect = (stage: PipelineStageSummary) => navigate(`/pipeline?stage=${stage.key}`);

  return (
    <section className="card pipeline-card" aria-labelledby="pipeline-heading">
      <div className="card-head">
        <h3 id="pipeline-heading">Pipeline Overview</h3>
        <button type="button" className="link-btn" onClick={() => navigate('/pipeline')}>
          View full pipeline
        </button>
      </div>

      <dl className="pipeline-summary">
        <div>
          <dt>Active leads</dt>
          <dd>{model.totalProperties.toLocaleString()}</dd>
        </div>
        {/* Not the Ready-to-Call STAGE, which nothing sets and which therefore reads 0 in the
            funnel below however many leads are waiting. This is the number that question was
            really asking, and it opens the list it counted (D-108). */}
        <div>
          <dt>Callable now</dt>
          <dd>
            <button
              type="button" className="link-btn"
              title="Reachable, with a recorded reason to sell, and not yet contacted"
              onClick={() => navigate('/properties?view=view-call-list')}
            >
              {model.callableNow.toLocaleString()}
            </button>
          </dd>
        </div>
        <div>
          <dt>Projected fees</dt>
          <dd>{formatCents(model.projectedFeesCents)}</dd>
        </div>
        <div>
          <dt>Closings this period</dt>
          <dd>{model.closingsThisPeriod.toLocaleString()}</dd>
        </div>
      </dl>

      <div className="stage-strip" role="group" aria-label="Pipeline stages">
        {model.stages.map((stage, i) => (
          <PipelineStageCard
            key={stage.key} stage={stage} onSelect={onSelect}
            isLast={i === model.stages.length - 1}
          />
        ))}
      </div>

      {/* The needs-attention strip fills this card's lower space rather than taking a band of
          its own at the top of the board. Self-hides when the engine finds nothing. */}
      <AttentionStrip signals={attention} />

      <p className="pipeline-added">
        <Icon name="arrow-up" size={13} strokeWidth={2.1} />
        {model.addedThisWeek.toLocaleString()} added this week
      </p>
    </section>
  );
}
