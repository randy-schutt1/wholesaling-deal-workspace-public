/**
 * One chevron in the pipeline strip. A button, not a tile: clicking a stage is how the
 * operator gets from "eight properties are in Analyzing" to the eight properties.
 */

import type { PipelineStageSummary } from '../../../domain/dashboard';
import { Icon, type IconName } from '../../../components/icons';

export function PipelineStageCard({ stage, onSelect, isLast }: {
  stage: PipelineStageSummary; onSelect: (stage: PipelineStageSummary) => void; isLast: boolean;
}) {
  return (
    <button
      type="button"
      className={`stage-chevron accent-${stage.accent}${isLast ? ' is-last' : ''}`}
      onClick={() => onSelect(stage)}
      aria-label={`${stage.label}: ${stage.count} propert${stage.count === 1 ? 'y' : 'ies'}. Open this stage in the pipeline.`}
    >
      <span className="stage-icon"><Icon name={stage.icon as IconName} size={17} /></span>
      <span className="stage-label">{stage.label}</span>
      <span className="stage-count">{stage.count}</span>
    </button>
  );
}
