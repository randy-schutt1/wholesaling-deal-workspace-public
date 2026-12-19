/** Date-range presets for the dashboard header. Pure date math — no I/O, no formatting deps. */

import type { DateRange, DateRangeKey } from './dashboard';

function startOfDay(d: Date): Date { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function endOfDay(d: Date): Date { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; }
function addDays(d: Date, n: number): Date { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

/** Monday-start week containing `d`. Wholesaling weeks are worked Monday→Sunday. */
function startOfWeek(d: Date): Date {
  const x = startOfDay(d);
  const dow = (x.getDay() + 6) % 7; // 0 = Monday
  return addDays(x, -dow);
}

const MD = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const MDY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * "May 20 – May 26, 2024".
 *
 * Both endpoints are always shown, even when they fall on the same day. Collapsing to a
 * single date made a to-date range ("This month", read on the 1st) look like a one-day
 * selection, which is the opposite of what the control had just been set to.
 */
export function formatRangeLabel(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '';
  return `${MD.format(s)} – ${MDY.format(e)}`;
}

export const DATE_RANGE_KEYS: DateRangeKey[] = [
  'THIS_WEEK', 'LAST_WEEK', 'THIS_MONTH', 'LAST_30_DAYS', 'THIS_QUARTER',
];

/** The presets Analytics offers, in the order an operator narrows a question. */
export const ANALYTICS_RANGE_KEYS: DateRangeKey[] = [
  'TODAY', 'THIS_WEEK', 'THIS_MONTH', 'LAST_30_DAYS', 'LAST_90_DAYS', 'THIS_QUARTER',
  'YEAR_TO_DATE',
];

export const DATE_RANGE_NAMES: Record<DateRangeKey, string> = {
  TODAY: 'Today',
  THIS_WEEK: 'This week',
  LAST_WEEK: 'Last week',
  THIS_MONTH: 'This month',
  LAST_30_DAYS: 'Last 30 days',
  LAST_90_DAYS: 'Last 90 days',
  THIS_QUARTER: 'This quarter',
  YEAR_TO_DATE: 'Year to date',
  CUSTOM: 'Custom range',
};

export function buildDateRange(key: DateRangeKey, now = new Date()): DateRange {
  let start: Date;
  let end: Date;
  switch (key) {
    case 'LAST_WEEK':
      start = addDays(startOfWeek(now), -7);
      end = endOfDay(addDays(start, 6));
      break;
    case 'THIS_MONTH':
      start = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1));
      end = endOfDay(now);
      break;
    case 'LAST_30_DAYS':
      start = startOfDay(addDays(now, -29));
      end = endOfDay(now);
      break;
    case 'THIS_QUARTER':
      start = startOfDay(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1));
      end = endOfDay(now);
      break;
    case 'LAST_90_DAYS':
      start = startOfDay(addDays(now, -89));
      end = endOfDay(now);
      break;
    case 'YEAR_TO_DATE':
      start = startOfDay(new Date(now.getFullYear(), 0, 1));
      end = endOfDay(now);
      break;
    case 'TODAY':
      start = startOfDay(now);
      end = endOfDay(now);
      break;
    // A CUSTOM key reaching here means nobody supplied the dates it exists to carry; the
    // safest reading of "no dates" is the current week, not a silently empty period.
    case 'CUSTOM':
    case 'THIS_WEEK':
    default:
      start = startOfWeek(now);
      end = endOfDay(addDays(start, 6));
      break;
  }
  return {
    key,
    label: formatRangeLabel(start.toISOString(), end.toISOString()),
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

/** Inclusive containment test used by every "in the selected range" metric. */
export function withinRange(iso: string, range: DateRange): boolean {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  return t >= new Date(range.startIso).getTime() && t <= new Date(range.endIso).getTime();
}

/**
 * A period from two operator-chosen calendar dates, inclusive at both ends.
 *
 * Endpoints are normalised to the whole local days they name, so a range picked as
 * "1st to 7th" contains everything that happened on the 7th rather than stopping at midnight
 * as it began. Reversed dates are swapped rather than rejected — picking the end first is a
 * gesture, not an error.
 */
export function customDateRange(startDate: string, endDate: string): DateRange {
  const a = new Date(`${startDate}T12:00:00`);
  const b = new Date(`${endDate}T12:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return buildDateRange('THIS_WEEK');
  const [lo, hi] = a.getTime() <= b.getTime() ? [a, b] : [b, a];
  const start = startOfDay(lo);
  const end = endOfDay(hi);
  return {
    key: 'CUSTOM',
    label: formatRangeLabel(start.toISOString(), end.toISOString()),
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

/**
 * The equivalent period immediately before this one — the comparison baseline.
 *
 * Always an equal-length window ending the instant before the selected one starts, for every
 * preset including the calendar ones. A month-to-date read on the 9th therefore compares
 * against the nine days before it began, not against a whole previous month: comparing nine
 * days of work to thirty would show a collapse every month on the 1st. The label says which
 * dates it covers, so the choice is visible rather than assumed.
 */
export function previousRange(range: DateRange): DateRange {
  const startMs = new Date(range.startIso).getTime();
  const endMs = new Date(range.endIso).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return range;
  const span = endMs - startMs;
  const prevEnd = new Date(startMs - 1);
  const prevStart = new Date(startMs - 1 - span);
  return {
    key: range.key,
    label: formatRangeLabel(prevStart.toISOString(), prevEnd.toISOString()),
    startIso: prevStart.toISOString(),
    endIso: prevEnd.toISOString(),
  };
}
