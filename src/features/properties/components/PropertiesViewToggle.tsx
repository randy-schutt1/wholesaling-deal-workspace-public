/**
 * List / Board switch for the Properties screen (D-077).
 *
 * The board used to be its own destination called Pipeline, which made looking at the same
 * records a different arrangement look like a different part of the app. It is one screen with
 * two arrangements: the list answers "which of these", the board answers "where are these up
 * to". The switch keeps every other search parameter, so a stage deep-link survives a flip.
 */

import { useNavigate, useSearchParams } from 'react-router-dom';

export type PropertiesView = 'list' | 'board';

export function currentPropertiesView(params: URLSearchParams): PropertiesView {
  return params.get('view') === 'board' ? 'board' : 'list';
}

export function PropertiesViewToggle() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const view = currentPropertiesView(params);

  const go = (next: PropertiesView) => {
    const q = new URLSearchParams(params);
    if (next === 'board') q.set('view', 'board');
    else q.delete('view');
    const qs = q.toString();
    navigate(qs ? `/properties?${qs}` : '/properties');
  };

  return (
    <div className="pp-view-toggle" role="group" aria-label="Properties view">
      <button
        type="button" className={`pp-btn${view === 'list' ? ' active' : ''}`}
        aria-pressed={view === 'list'} onClick={() => go('list')}
      >
        List
      </button>
      <button
        type="button" className={`pp-btn${view === 'board' ? ' active' : ''}`}
        aria-pressed={view === 'board'} onClick={() => go('board')}
      >
        Board
      </button>
    </div>
  );
}
