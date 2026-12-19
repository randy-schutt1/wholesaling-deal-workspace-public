/**
 * The star that marks a property as a top prospect.
 *
 * One component for every screen a lead appears on — the property list and cards, the deal
 * workspace, today's call queue, the backlog and the add-leads picker — because a star that
 * only toggles in some of those places is worse than no star: the operator cannot tell
 * whether an empty one means "not a prospect" or "not starrable here".
 *
 * The write goes straight to the record and every list in the app re-reads itself from the
 * `properties` store, so the star lights up in the queue and on the card without any screen
 * passing a refresh callback to another. What it does NOT do is reorder anything: the
 * property list keeps its sort and the call queue keeps its order, because a star is the
 * operator's note to themselves, not an instruction to the queue about what is due.
 */

import { useState } from 'react';
import { setPropertyFavorite } from '../services/propertyService';

export function FavoriteStar({ propertyId, favorite, label, size = 18, className = '' }: {
  propertyId: string;
  favorite: boolean;
  /** What is being starred, for the screen reader: "412 SW 3rd St". */
  label?: string;
  size?: number;
  className?: string;
}) {
  // Optimistic: the star fills under the cursor and the record catches up. `pending` is
  // cleared the moment the stored value agrees, so a list that re-reads mid-click does not
  // flick the star back and forth.
  const [pending, setPending] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  if (pending !== null && pending === favorite) setPending(null);
  const on = pending ?? favorite;
  const what = label ? ` ${label}` : '';

  const toggle = async () => {
    const next = !on;
    setPending(next);
    setError('');
    try {
      await setPropertyFavorite(propertyId, next);
    } catch (e) {
      setPending(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <button
      type="button"
      className={`fav-star${on ? ' on' : ''} ${className}`.trim()}
      aria-pressed={on}
      aria-label={on ? `Remove${what} from favorites` : `Mark${what} as a favorite`}
      title={error || (on ? 'A top prospect — click to unstar' : 'Star as a top prospect')}
      onClick={(e) => { e.stopPropagation(); void toggle(); }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false"
        fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.7}
        strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3.8l2.6 5.27 5.82.85-4.21 4.1.99 5.79L12 17.08l-5.2 2.73.99-5.79-4.21-4.1 5.82-.85z" />
      </svg>
    </button>
  );
}
