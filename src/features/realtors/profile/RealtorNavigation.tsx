/**
 * Previous / Next realtor, walking the operator's own filtered cohort.
 *
 * The buttons step through the result set on the left exactly as it is currently filtered and
 * sorted — filter to Palm Beach County, investor-friendly, listing agents, and Next stays
 * inside those twelve. The narrowing is spelled out under the count, because "1 of 96" and
 * "1 of 12 in your filtered list" are different claims and the operator acts on them
 * differently.
 */

export function RealtorNavigation({ position, total, filterSummary, canPrevious, canNext, onPrevious, onNext }: {
  /** 1-based; 0 when the selected realtor is not in the current result set. */
  position: number;
  total: number;
  filterSummary: string[];
  canPrevious: boolean;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  return (
    <div className="rl-walk">
      <button
        type="button" className="pp-btn" disabled={!canPrevious}
        title={canPrevious ? 'Previous realtor in this result set' : 'You are at the start of the list'}
        onClick={onPrevious}
      >
        <span aria-hidden="true">‹</span> Previous Realtor
      </button>

      <span className="rl-walk-count">
        {position > 0
          ? <>{position} of {total} realtor{total === 1 ? '' : 's'}</>
          : <>Not in the current result set</>}
        {filterSummary.length > 0 && (
          <span className="rl-walk-context">
            Filtered by {filterSummary.join(' · ')}
          </span>
        )}
      </span>

      <button
        type="button" className="pp-btn" disabled={!canNext}
        title={canNext ? 'Next realtor in this result set' : 'You are at the end of the list'}
        onClick={onNext}
      >
        Next Realtor <span aria-hidden="true">›</span>
      </button>
    </div>
  );
}
