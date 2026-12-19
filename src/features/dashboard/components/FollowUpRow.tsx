/** One bucket row: count chip, label, breakdown, and a chevron into the filtered queue. */

import type { FollowUpBucketSummary } from '../../../domain/dashboard';
import { Icon } from '../../../components/icons';

export function FollowUpRow({ bucket, onOpen }: {
  bucket: FollowUpBucketSummary; onOpen: (bucket: FollowUpBucketSummary) => void;
}) {
  return (
    <li>
      <button
        type="button" className="followup-row" onClick={() => onOpen(bucket)}
        aria-label={`${bucket.label}: ${bucket.count}. ${bucket.detail}. Open in the follow-up queue.`}
      >
        <span className={`followup-count tone-${bucket.tone.toLowerCase()}`}>{bucket.count}</span>
        <span className="followup-label">{bucket.label}</span>
        <span className="followup-detail">{bucket.detail}</span>
        <Icon name="chevron-right" size={16} className="followup-caret" />
      </button>
    </li>
  );
}
