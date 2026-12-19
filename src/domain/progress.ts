import type { CallSession, CommunicationDraft, EmailTemplate, OfferEvent, Property, TimelineEvent, RealtorCallSession, BuyerCallSession } from './types';

// `rejections` scores zero deliberately: being refused a hearing is worth recording and worth
// seeing, and it is not an achievement. Points measure what moved the business forward.
export const POINTS = { leads: 0, calls: 5, quality: 15, offers: 100, contracts: 250, closings: 2500, revisions: 0, rejections: 0 } as const;
export type ProgressMetric = keyof typeof POINTS;
export const METRIC_LABELS: Record<ProgressMetric, string> = {
  leads: 'New leads', calls: 'Calls made', quality: 'Quality conversations', offers: 'New offers',
  contracts: 'Contracts signed', closings: 'Deals closed', revisions: 'Offer revisions',
  rejections: 'Rejected before presenting',
};
export interface ProgressActivity {
  id: string; sourceId: string; propertyId: string; kind: ProgressMetric; day: string;
  occurredAt: string; label: string; points: number; href: string;
}
export function dayKey(stamp: string | Date, timezone: string): string {
  const date = new Date(stamp);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map((k) => parts.find((p) => p.type === k)!.value).join('-');
}
/** Calendar arithmetic in UTC over date-only values avoids daylight-saving 23/25-hour days. */
export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}
export function weekStart(day: string): string {
  return shiftDay(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
}
export function periodStart(today: string, period: 'day' | 'week' | 'month'): string {
  return period === 'day' ? today : period === 'week' ? weekStart(today) : `${today.slice(0, 7)}-01`;
}
export const isOfferPurpose = (purpose?: string) => purpose === 'OFFER_SUMMARY' || purpose === 'LOI_COVER';

export function deriveProgress(input: {
  properties: Property[]; calls: CallSession[]; drafts: CommunicationDraft[];
  realtorCalls?: RealtorCallSession[]; buyerCalls?: BuyerCallSession[];
  offers: OfferEvent[]; templates: EmailTemplate[]; events: TimelineEvent[];
}, timezone: string, now = new Date()) {
  const today = dayKey(now, timezone);
  const activities: ProgressActivity[] = [];
  const voided = new Set(input.events.filter((e) => e.eventType === 'CORRECTION' && e.metadata.progressVoidKind !== 'quality').map((e) => e.metadata.progressVoidId).filter((s): s is string => typeof s === 'string'));
  const qualityVoided = new Set(input.events.filter(e=>e.eventType==='CORRECTION' && e.metadata.progressVoidKind==='quality').map(e=>e.metadata.progressVoidId));
  const properties = new Map(input.properties.map((p) => [p.id, p]));
  const add = (kind: ProgressMetric, sourceId: string, propertyId: string, occurredAt: string, detail = '', dateOnly = '', href = '') => {
    if (voided.has(sourceId) || (kind === 'quality' && qualityVoided.has(sourceId)) || (!properties.has(propertyId) && !href)) return;
    const day = dateOnly || dayKey(occurredAt, timezone);
    if (!day || day > today) return;
    activities.push({ id: `${kind}:${sourceId}`, sourceId, propertyId, kind, day, occurredAt,
      label: `${METRIC_LABELS[kind]} · ${properties.get(propertyId)?.address1 ?? 'Relationship call'}${detail ? ` · ${detail}` : ''}`, points: POINTS[kind], href: href || `/properties/${propertyId}` });
  };
  const seenLeads = new Set<string>();
  for (const p of [...input.properties].sort((a,b) => a.createdAt.localeCompare(b.createdAt))) {
    const key = p.normalizedAddressKey || p.id;
    if (!seenLeads.has(key)) { add('leads', p.id, p.id, p.createdAt); seenLeads.add(key); }
  }
  for (const c of input.calls) {
    if (c.status !== 'COMPLETED' || !c.endedAt || !c.outcomes.length) continue;
    add('calls', c.id, c.propertyId, c.endedAt);
    if (c.qualityConversation === true) add('quality', c.id, c.propertyId, c.endedAt);
  }
  for (const c of input.realtorCalls ?? []) {
    if (c.status !== 'COMPLETED' || !c.endedAt || !c.outcomes.length) continue;
    const href = `/realtors?realtor=${encodeURIComponent(c.realtorId)}`;
    add('calls', c.id, c.propertyId, c.endedAt, 'Agent call', '', href);
    if (c.qualityConversation === true && c.propertyId) add('quality', c.id, c.propertyId, c.endedAt, 'Agent call', '', href);
  }
  for (const c of input.buyerCalls ?? []) {
    if (c.status !== 'COMPLETED' || !c.endedAt || !c.outcomes.length) continue;
    add('calls', c.id, c.propertyId, c.endedAt, 'Buyer call', '', `/buyers?buyer=${encodeURIComponent(c.buyerId)}`);
  }
  // An offer is an offer however it was delivered (owner, 2026-09-07): every outbound offer
  // or counter with an amount counts, whether it went out as a letter, was said on the phone,
  // or was recorded from the OM box. The first on a property is a new offer, later ones are
  // revisions. A confirmed-sent letter is linked to its offer event, so it never counts twice,
  // and a void recorded against either the letter or the event removes the offer.
  const seenProperties = new Set<string>();
  const keyOf = (propertyId: string) => properties.get(propertyId)?.normalizedAddressKey || propertyId;
  const voidedByOffer = new Set<string>();
  for (const d of input.drafts) {
    if (d.offerEventId && (voided.has(d.id))) voidedByOffer.add(d.offerEventId);
  }
  const offerEvents = input.offers
    .filter((o) => o.direction === 'OUTBOUND' && (o.kind === 'OFFER' || o.kind === 'COUNTER') && o.amountCents > 0)
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id));
  // Properties with any recorded offer event, voided or not: for those the events are the
  // record, and a stage move is only the consequence of one.
  const propertiesWithOfferEvents = new Set(offerEvents.map((o) => keyOf(o.propertyId)));
  for (const o of offerEvents) {
    if (voidedByOffer.has(o.id) || voided.has(o.id)) continue;
    const key = keyOf(o.propertyId);
    add(seenProperties.has(key) ? 'revisions' : 'offers', o.id, o.propertyId, o.occurredAt);
    seenProperties.add(key);
  }
  // A property moved to Offer Made with no offer event recorded still made an offer — the
  // disposition is the operator's statement of it. Counted once per property, on the day of
  // the first such move, and never on top of a recorded event (even a voided one: voiding
  // the event is voiding the offer).
  for (const e of [...input.events].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))) {
    if (e.eventType !== 'STAGE_CHANGED' || e.metadata.to !== 'OFFER_MADE') continue;
    const key = keyOf(e.propertyId);
    if (seenProperties.has(key) || propertiesWithOfferEvents.has(key)) continue;
    add('offers', e.id, e.propertyId, e.occurredAt, 'stage moved to Offer Made');
    seenProperties.add(key);
  }
  // Refused a hearing before a number was presented. Never an offer — a separate count, so
  // "offers" keeps meaning prices actually put in front of someone (D-104).
  for (const o of input.offers) {
    if (o.direction !== 'OUTBOUND' || o.kind !== 'PREEMPTIVE_REJECTION') continue;
    if (voided.has(o.id)) continue;
    add('rejections', o.id, o.propertyId, o.occurredAt, 'rejected before presenting');
  }

  const seenMilestones = new Set<string>();
  for (const e of [...input.events].sort((a,b) => a.occurredAt.localeCompare(b.occurredAt))) {
    const kind = e.metadata.progressKind;
    if ((kind !== 'contracts' && kind !== 'closings') || voided.has(e.id)) continue;
    const key = `${kind}:${e.propertyId}`;
    if (seenMilestones.has(key)) continue;
    add(kind, e.id, e.propertyId, e.occurredAt, '', typeof e.metadata.actualDate === 'string' ? e.metadata.actualDate : '');
    seenMilestones.add(key);
  }
  activities.sort((a,b) => b.day.localeCompare(a.day) || b.occurredAt.localeCompare(a.occurredAt));
  const count = (metric: ProgressMetric, start = '', end = today) => activities.filter((a) => a.kind === metric && a.day >= start && a.day <= end).length;
  const offersByDay = new Map<string, number>();
  for (const a of activities) if (a.kind === 'offers') offersByDay.set(a.day, (offersByDay.get(a.day) ?? 0) + 1);
  const completedDays = [...offersByDay].filter(([,n]) => n >= 5).map(([d]) => d).sort();
  let bestStreak = 0, run = 0, previous = '';
  for (const day of completedDays) { run = previous && shiftDay(previous, 1) === day ? run + 1 : 1; bestStreak = Math.max(bestStreak, run); previous = day; }
  let currentStreak = 0;
  let cursor = (offersByDay.get(today) ?? 0) >= 5 ? today : shiftDay(today, -1);
  while ((offersByDay.get(cursor) ?? 0) >= 5) { currentStreak++; cursor = shiftDay(cursor, -1); }
  const points = activities.reduce((n,a) => n + a.points, 0);
  return { today, activities, count, offersByDay, currentStreak, bestStreak, points,
    level: Math.floor(points / 1000) + 1, levelPoints: points % 1000 };
}
