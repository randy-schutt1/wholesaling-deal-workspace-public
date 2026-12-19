export function uuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  // Fallback (test environments)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Today's calendar date in the OPERATOR'S timezone, not UTC.
 *
 * Every caller uses this as the `min` floor on a `datetime-local` input, and those inputs are
 * local by definition — so reading the date off toISOString() put the floor a day ahead every
 * evening after UTC rolled over (8pm Eastern, 5pm Pacific), quietly refusing to schedule
 * anything for tonight at exactly the hour an operator is finishing their calls.
 */
export function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The local calendar date an instant falls on, as `YYYY-MM-DD`.
 *
 * Use this wherever a stored timestamp has to become a date — a `<input type="date">` value, a
 * comparison against a date the operator picked. The tempting `iso.slice(0, 10)` reads the
 * **UTC** date out of the string, and a timestamp written on the local clock is a different
 * calendar day in UTC for part of every day. Where the two disagree the value renders as
 * yesterday, and a date input that renders yesterday and is then saved walks the date
 * backwards one day per visit.
 *
 * Only for instants. A value already stored as date-only is returned untouched, because
 * re-parsing it would reintroduce exactly the conversion this exists to avoid.
 */
export function localDateOnly(iso: string | ''): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatDateTime(iso: string | ''): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function formatDate(iso: string | ''): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function downloadTextFile(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * "9:15 AM" today, "Yesterday", then "N days ago" — matches how an operator talks about it.
 *
 * Lived in the dashboard's demo dataset until that was removed; it was always a real
 * formatting helper that the live provider happened to import from there.
 */
export function relativeStamp(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const startToday = new Date(now); startToday.setHours(0, 0, 0, 0);
  const startYesterday = new Date(startToday.getTime() - 86_400_000);
  if (d >= startToday) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (d >= startYesterday) return 'Yesterday';
  // Whole calendar days between the two dates, not elapsed hours: an event at 00:07 and one
  // at 23:00 on the same day are both "2 days ago". Comparing raw instants made the first
  // round up to 3 and the second down to 1. Math.round absorbs 23/25-hour DST days.
  const startEvent = new Date(d); startEvent.setHours(0, 0, 0, 0);
  const days = Math.round((startToday.getTime() - startEvent.getTime()) / 86_400_000);
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
