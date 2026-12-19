/**
 * The eight numbers on the Analytics snapshot row, and how each one compares to the period
 * before it.
 *
 * Eight, not twenty. The list was chosen by one test: would this number, moving, change what
 * the operator does tomorrow? Active leads and pipeline counts fail it — they describe how
 * much inventory has been bought, which is already on Today. Points and streaks fail it too;
 * they are motivation, and they stay where the motivation is.
 *
 * Every tile pairs a raw count with the rate that explains it, in funnel order, and ends on
 * the two that close the loop: what came in, and what one dial is worth. Median days to close
 * and average fee are real numbers and are deliberately NOT here — they need closed deals to
 * mean anything, so they live in the Deals & Revenue card where the closings are listed.
 */

import type { PeriodTotals } from '../../domain/analytics';
import { rate } from '../../domain/analytics';

export type KpiFormat = 'COUNT' | 'RATE' | 'CURRENCY';

export interface Kpi {
  key: string;
  label: string;
  format: KpiFormat;
  value: number | null;
  /** Same measure over the previous equivalent period. Null when it was undefined there. */
  previous: number | null;
  /** The denominator behind a rate, spelled out so nobody has to guess it. */
  hint: string;
  definition: string;
}

export function buildKpis(now: PeriodTotals, before: PeriodTotals | null): Kpi[] {
  const c = now.counts;
  const p = before?.counts;
  const revPerDial = (t: PeriodTotals) =>
    (t.counts.DIAL > 0 ? Math.round(t.revenueCents / t.counts.DIAL) : null);

  return [
    {
      key: 'DIALS', label: 'Dials', format: 'COUNT',
      value: c.DIAL, previous: p ? p.DIAL : null,
      hint: `${now.propertiesWorked.toLocaleString('en-US')} propert${now.propertiesWorked === 1 ? 'y' : 'ies'} worked`,
      definition: 'Completed outbound call attempts with a recorded outcome. The only input fully under your control.',
    },
    {
      key: 'CONTACT_RATE', label: 'Contact rate', format: 'RATE',
      value: rate(c.CONTACT, c.DIAL), previous: p ? rate(p.CONTACT, p.DIAL) : null,
      hint: `${c.CONTACT.toLocaleString('en-US')} of ${c.DIAL.toLocaleString('en-US')} dials`,
      definition: 'Dials that reached the intended person. A low rate is a list or a dialling-time problem, not a pitch problem.',
    },
    {
      key: 'QUALITY', label: 'Quality conversations', format: 'COUNT',
      value: c.QUALITY, previous: p ? p.QUALITY : null,
      hint: c.CONTACT > 0 ? `${((c.QUALITY / c.CONTACT) * 100).toFixed(0)}% of contacts` : 'No contacts yet',
      definition: 'Conversations that gathered real motivation, property or deal information. The true top of the deal funnel.',
    },
    {
      key: 'OFFERS', label: 'Offers', format: 'COUNT',
      value: c.OFFER, previous: p ? p.OFFER : null,
      hint: c.QUALITY > 0 ? `${((c.OFFER / c.QUALITY) * 100).toFixed(0)}% of quality conversations` : 'No quality conversations yet',
      definition: 'Prices actually put in front of someone. Being refused a hearing before a number was presented is counted separately.',
    },
    {
      key: 'CONTRACTS', label: 'Contracts', format: 'COUNT',
      value: c.CONTRACT, previous: p ? p.CONTRACT : null,
      hint: c.OFFER > 0 ? `${((c.CONTRACT / c.OFFER) * 100).toFixed(0)}% of offers` : 'No offers yet',
      definition: 'Fully executed purchase agreements, counted on the date they were signed.',
    },
    {
      key: 'CLOSED', label: 'Closed deals', format: 'COUNT',
      value: c.CLOSED, previous: p ? p.CLOSED : null,
      hint: c.CONTRACT > 0 ? `${((c.CLOSED / c.CONTRACT) * 100).toFixed(0)}% of contracts` : 'No contracts yet',
      definition: 'Transactions completed, on their actual closing date.',
    },
    {
      key: 'REVENUE', label: 'Assignment revenue', format: 'CURRENCY',
      value: now.revenueCents, previous: before ? before.revenueCents : null,
      hint: `${c.PAID.toLocaleString('en-US')} fee${c.PAID === 1 ? '' : 's'} received`,
      definition: 'Assignment proceeds actually received in the period. Never a planned or expected fee.',
    },
    {
      key: 'REVENUE_PER_DIAL', label: 'Revenue per dial', format: 'CURRENCY',
      value: revPerDial(now), previous: before ? revPerDial(before) : null,
      hint: 'What one dial has been worth',
      definition: 'Revenue divided by dials. The one number that ranks channels honestly, because it prices the effort as well as the outcome.',
    },
  ];
}
