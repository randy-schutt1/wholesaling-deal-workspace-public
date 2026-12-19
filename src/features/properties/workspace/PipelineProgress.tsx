// The horizontal pipeline tracker under the property header.
//
// Tracker and the header's stage dropdown are driven by the same `STAGE_PHASE` colour map
// that paints the Pipeline board and the property list, so the three can never disagree
// about what colour "Qualified" is. Clicking a step changes the stage, which repaints both
// halves in the same render.

import type { Stage } from '../../../domain/types';
import {
  STAGE_LABELS, STAGE_PHASE, TERMINAL_STAGES, V1_ACTIVE_STAGES,
} from '../../../domain/stages';

export default function PipelineProgress({ stage, onChange, disabled }: {
  stage: Stage;
  onChange: (next: Stage) => void;
  disabled?: boolean;
}) {
  const steps = V1_ACTIVE_STAGES;
  const currentIndex = steps.indexOf(stage);
  const terminal = TERMINAL_STAGES.includes(stage) ? stage : null;

  return (
    <nav className="pipeline-progress" aria-label="Pipeline stage">
      <ol>
        {steps.map((s, i) => {
          const state = terminal
            ? 'ahead'
            : i < currentIndex ? 'done' : i === currentIndex ? 'current' : 'ahead';
          return (
            <li key={s} className={`pp-step ${state} phase-${STAGE_PHASE[s]}`}>
              <button
                type="button"
                disabled={disabled}
                aria-current={state === 'current' ? 'step' : undefined}
                onClick={() => onChange(s)}
                title={`Move this property to ${STAGE_LABELS[s]}`}
              >
                <span className="pp-index" aria-hidden="true">{state === 'done' ? '✓' : i + 1}</span>
                <span className="pp-label">{STAGE_LABELS[s]}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {terminal && (
        <span className={`pp-terminal phase-${STAGE_PHASE[terminal]}`}>
          {STAGE_LABELS[terminal]}
        </span>
      )}
    </nav>
  );
}
