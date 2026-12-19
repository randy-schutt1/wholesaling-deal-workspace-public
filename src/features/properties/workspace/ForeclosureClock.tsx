/**
 * The foreclosure clock on the property page (D-128).
 *
 * Two shapes of one reading: a badge for the header, where urgency has to be seen before
 * anything else on the page, and a line for the motivation card that says where the date came
 * from and what to do about a date that has passed. Both read `foreclosureTimelineForProperty`,
 * the same rule the list row uses.
 */

import { useQuery } from '../../../app/hooks';
import {
  countdownText, FORECLOSURE_URGENCY_LABELS, type ForeclosureTimeline, type ForeclosureUrgency,
} from '../../../domain/foreclosureTimeline';
import { foreclosureTimelineForProperty } from '../../../services/distressService';

export const TONE: Record<ForeclosureUrgency, string> = {
  CRITICAL: 'dead', URGENT: 'estimated', SOON: 'estimated', SCHEDULED: 'reported',
  NO_SALE_DATE: 'neutral', AUCTION_PASSED: 'unknown', TITLE_TRANSFERRED: 'neutral',
  RESOLVED: 'neutral', NONE: 'neutral',
};

function useTimeline(propertyId: string): ForeclosureTimeline | undefined {
  return useQuery(
    () => foreclosureTimelineForProperty(propertyId), [propertyId],
    ['propertyLeadSources', 'distressSignals', 'appConfig'],
  ).data;
}

export const shortDate = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });

export function ForeclosureClockBadge({ propertyId }: { propertyId: string }) {
  const t = useTimeline(propertyId);
  if (!t || t.urgency === 'NONE') return null;
  return (
    <span className={`badge ${TONE[t.urgency]}`} title={FORECLOSURE_URGENCY_LABELS[t.urgency]}
      data-testid="foreclosure-clock">
      {countdownText(t)}
    </span>
  );
}

/** What to do with the reading. Only the states that change the call get a sentence. */
const ADVICE: Partial<Record<ForeclosureUrgency, string>> = {
  CRITICAL: 'Inside a week. A seller this close can still sell before the sale — or already has an investor at the door.',
  AUCTION_PASSED: 'The sale date went by and nothing on file says what happened. Check the county sales record before calling: if title moved, the person on this record no longer owns it.',
  TITLE_TRANSFERRED: 'The foreclosure finished and title moved. The owner on the list is no longer the person under pressure.',
  NO_SALE_DATE: 'No sale date yet — the longest runway, and usually the best time to reach an owner.',
  RESOLVED: 'Marked resolved on this record. A newer list with a sale date starts the clock again.',
};

export function ForeclosureClockLine({ propertyId }: { propertyId: string }) {
  const t = useTimeline(propertyId);
  if (!t || t.urgency === 'NONE') return null;
  const facts = [
    t.auctionDate && `Sale date ${shortDate(t.auctionDate)}`,
    t.dateSource && `per ${t.dateSource}${t.dateObservedAt ? ` (${t.dateObservedAt})` : ''}`,
    t.rescheduleCount ? `postponed ${t.rescheduleCount}×` : '',
    t.caseNumber && `case ${t.caseNumber}`,
  ].filter(Boolean);
  return (
    <div className="foreclosure-clock" data-testid="foreclosure-clock-line">
      <div className="foreclosure-clock-head">
        <span className={`badge ${TONE[t.urgency]}`}>{countdownText(t)}</span>
        {facts.length > 0 && <span className="small muted">{facts.join(' · ')}</span>}
      </div>
      {ADVICE[t.urgency] && <p className="small muted foreclosure-clock-advice">{ADVICE[t.urgency]}</p>}
    </div>
  );
}
