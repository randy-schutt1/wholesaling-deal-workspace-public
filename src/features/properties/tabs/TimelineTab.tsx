import { useState } from 'react';
import type { Property } from '../../../domain/types';
import { useConfig, useQuery } from '../../../app/hooks';
import { timelineForProperty, appendTimelineEvent } from '../../../services/timelineService';
import { formatDateTime } from '../../../utils/util';
import { timelineEntryLabel, timelineEntrySummary } from '../../../domain/propertyList';
import { Field } from '../../../components/ui';

export default function TimelineTab({ property, operatorId }: { property: Property; operatorId: string }) {
  const cfg = useConfig();
  const [note, setNote] = useState('');
  const { data: events } = useQuery(() => timelineForProperty(property.id), [property.id], ['timelineEvents']);
  const opName = (id: string) => cfg?.operators.find((o) => o.id === id)?.name ?? id;

  return (
    <div className="card">
      <h2>Timeline (append-only)</h2>
      <p className="small muted">
        Every material change is recorded here, including the buyer and agent activity about
        this property. Entries cannot be edited or deleted; corrections are new entries.
      </p>
      <div className="row" style={{ marginBottom: 12 }}>
        <div style={{ flex: 1 }}>
          <Field label="Add a note to the timeline">
            <input value={note} onChange={(e) => setNote(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === 'Enter' && note.trim()) {
                  await appendTimelineEvent({ propertyId: property.id, eventType: 'NOTE_ADDED', summary: note.trim(), operatorId });
                  setNote('');
                }
              }} placeholder="Type a note and press Enter" />
          </Field>
        </div>
        <button className="btn" style={{ marginTop: 18 }} disabled={!note.trim()} onClick={async () => {
          await appendTimelineEvent({ propertyId: property.id, eventType: 'NOTE_ADDED', summary: note.trim(), operatorId });
          setNote('');
        }}>Add note</button>
      </div>
      {(events ?? []).length === 0 ? <p className="muted">No events yet.</p> : (events ?? []).map((e) => (
        <div className="timeline-item" key={e.id}>
          <div className="dot" />
          <div>
            <div>
              <span className={`badge ${e.linkedEntityType === 'buyer' ? 'stage'
                : e.linkedEntityType === 'realtor' ? 'reported' : 'neutral'}`}>
                {timelineEntryLabel(e)}
              </span>{' '}
              {timelineEntrySummary(e)}
            </div>
            <div className="small muted">{formatDateTime(e.occurredAt)} · {opName(e.operatorId)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
