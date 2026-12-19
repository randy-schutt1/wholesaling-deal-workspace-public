// Previous / Next property, walking the operator's own result set.
//
// The list the operator was looking at — filtered to ZIP 33461, Ready to Call, sorted by
// potential fee — is what these buttons step through, in that order. Reached some other way
// (a dashboard link, a bookmark, a new tab) there is no remembered list, so the same query is
// rebuilt from their saved filters and sort. Which of the two is in play is stated rather
// than glossed over: the buttons work either way, but "your filtered list" and "your
// properties" are different claims.

import type { ListNeighbours } from '../listContext';

export default function PropertyNavigation({ neighbours, onBack, onGo }: {
  neighbours: ListNeighbours;
  onBack: () => void;
  onGo: (propertyId: string) => void;
}) {
  const activeFilters = neighbours.filterSummary;
  const inList = neighbours.position > 0;

  return (
    <div className="workspace-nav">
      <button className="btn" onClick={onBack}>‹ Back to Properties</button>

      <div className="workspace-nav-context small muted">
        {inList ? (
          <>
            <strong>{neighbours.position}</strong> of {neighbours.total}
            {activeFilters.length > 0
              ? <> in your filtered list · {activeFilters.join(' · ')}</>
              : <> in your property list</>}
            {neighbours.source === 'REBUILT' && (
              <> · rebuilt from your saved filters and sort, not the list you last browsed</>
            )}
          </>
        ) : (
          <>Not in your property list — Previous and Next are unavailable.</>
        )}
      </div>

      <div className="row">
        <button
          className="btn"
          disabled={!neighbours.previousId}
          title={neighbours.previousId ? 'Previous property in this result set' : 'You are at the start of the list'}
          onClick={() => neighbours.previousId && onGo(neighbours.previousId)}
        >
          ‹ Previous Property
        </button>
        <button
          className="btn"
          disabled={!neighbours.nextId}
          title={neighbours.nextId ? 'Next property in this result set' : 'You are at the end of the list'}
          onClick={() => neighbours.nextId && onGo(neighbours.nextId)}
        >
          Next Property ›
        </button>
      </div>
    </div>
  );
}
