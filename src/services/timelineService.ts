import type { TimelineEvent, TimelineEventType } from '../domain/types';
import { repos } from '../storage/repositories/repos';
import { nowIso, uuid } from '../utils/util';

export async function appendTimelineEvent(input: {
  propertyId: string;
  eventType: TimelineEventType;
  summary: string;
  operatorId: string;
  linkedEntityType?: string;
  linkedEntityId?: string;
  metadata?: Record<string, unknown>;
  occurredAt?: string;
}): Promise<TimelineEvent> {
  const event: TimelineEvent = {
    id: uuid(),
    propertyId: input.propertyId,
    eventType: input.eventType,
    occurredAt: input.occurredAt ?? nowIso(),
    operatorId: input.operatorId,
    summary: input.summary,
    linkedEntityType: input.linkedEntityType ?? '',
    linkedEntityId: input.linkedEntityId ?? '',
    metadata: input.metadata ?? {},
  };
  await repos.timelineEvents.put(event);
  return event;
}

export async function timelineForProperty(propertyId: string): Promise<TimelineEvent[]> {
  const all = await repos.timelineEvents.getAll();
  return all
    .filter((e) => e.propertyId === propertyId)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}
