/**
 * Recent Activity — the workspace's own audit trail, read backwards. Sourced from timeline
 * events, which are append-only, so this feed is a record of what happened rather than a
 * summary someone wrote.
 */

import { useNavigate } from 'react-router-dom';
import type { ActivityEvent } from '../../../domain/dashboard';
import { ActivityItem } from './ActivityItem';

export function ActivityFeed({ events, limit = 6 }: { events: ActivityEvent[]; limit?: number }) {
  const navigate = useNavigate();
  const shown = events.slice(0, limit);

  return (
    <section className="card activity-card" aria-labelledby="activity-heading">
      <div className="card-head">
        <h3 id="activity-heading">Recent Activity</h3>
        <button type="button" className="link-btn" onClick={() => navigate('/properties')}>View all</button>
      </div>
      {shown.length === 0 ? (
        <p className="card-empty">No activity recorded yet.</p>
      ) : (
        <ul className="activity-list">
          {shown.map((e) => (
            <ActivityItem key={e.id} event={e} onOpen={(ev) => navigate(ev.href)} />
          ))}
        </ul>
      )}
    </section>
  );
}
