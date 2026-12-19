// Address / phone / value normalization and duplicate keys — spec §6.4, §17.3.

const STREET_ABBREVIATIONS: Record<string, string> = {
  street: 'st', avenue: 'ave', boulevard: 'blvd', drive: 'dr', lane: 'ln', road: 'rd',
  court: 'ct', circle: 'cir', place: 'pl', terrace: 'ter', trail: 'trl', parkway: 'pkwy',
  highway: 'hwy', square: 'sq', north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw', apartment: 'apt',
  suite: 'ste',
};

export function normalizeStreet(address1: string): string {
  return address1
    .toLowerCase()
    .replace(/[.,#]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => STREET_ABBREVIATIONS[w] ?? w)
    .join(' ');
}

export function normalizeUnit(unit: string): string {
  return unit
    .toLowerCase()
    .replace(/^(unit|apt|apartment|suite|ste|#)\s*/i, '')
    .replace(/[.\s#]/g, '');
}

export function normalizeZip(zip: string): string {
  const digits = zip.trim().split('-')[0].replace(/\D/g, '');
  return digits.slice(0, 5);
}

/** Duplicate key: normalized street + ZIP + normalized unit. Distinct units stay distinct. */
export function normalizedAddressKey(address1: string, zip: string, unit: string): string {
  return `${normalizeStreet(address1)}|${normalizeZip(zip)}|${normalizeUnit(unit)}`;
}

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return digits;
}

export function formatPhone(phone: string): string {
  const d = normalizePhone(phone);
  if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return phone;
}

export function parseNumberLoose(input: string): number | null {
  const cleaned = input.trim().replace(/[,\s]/g, '');
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Excel serial or string date → ISO date (yyyy-mm-dd) or ''. Never invents.
 *
 * The string branch reads the date back on the clock the parse produced it on. `new Date()`
 * resolves an unambiguous ISO date as UTC midnight but a human format like `3/15/2026` — which
 * is what a county export or a portal download actually contains — as LOCAL midnight, and
 * reading that back through `toISOString()` returns the previous day everywhere east of
 * Greenwich. An import run in Sydney was shifting every non-ISO date in the file back a day.
 *
 * An already-ISO date is returned verbatim rather than round-tripped, which is both faster and
 * the only way to be certain the value that came in is the value that goes out.
 */
export function parseDateLoose(input: string | number): string {
  if (typeof input === 'number' && Number.isFinite(input) && input > 20000 && input < 80000) {
    // Excel serials convert to a UTC epoch, so this one is read back in UTC on purpose.
    const ms = Math.round((input - 25569) * 86400 * 1000);
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  }
  const s = String(input).trim();
  if (s === '') return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Number.isFinite(Date.parse(s)) ? s : '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  // A bare ISO date parsed as UTC midnight must be read in UTC; anything else was parsed on
  // the local clock and has to be read there.
  const utcMidnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0
    && /^\d{4}-\d{1,2}-\d{1,2}/.test(s);
  const pad = (n: number) => String(n).padStart(2, '0');
  return utcMidnight
    ? d.toISOString().slice(0, 10)
    : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Placeholder strings that mean "this source had no value", collapsed to blank.
 *
 * Source lists write absence in prose, not as an empty cell: a public-records export whose
 * ZIP column says `Unknown` for a third of its rows would otherwise store the literal word
 * "Unknown" as a ZIP, pass a not-empty check, and quietly poison both the address and every
 * duplicate key built from it. Only MAPPED values are collapsed — the raw cell is preserved
 * verbatim in the source record, because "Unknown - source not accessible" is itself
 * information about why the field is empty.
 */
const SENTINEL_BLANKS = new Set([
  '', '-', '--', '—', 'n/a', 'na', 'n.a.', 'none', 'null', 'nil', 'unknown', 'unk', 'tbd',
  'not available', 'not provided', 'not recorded', 'no data', 'not verified',
]);

export function blankSentinel(value: string): string {
  const trimmed = value.trim();
  if (SENTINEL_BLANKS.has(trimmed.toLowerCase())) return '';
  // A sentinel carrying its own explanation, e.g.
  // "Unknown - source not accessible (see README)" or "N/A — paid search required".
  if (/^(unknown|n\/a|none|tbd|not verified)\s*[-–—:(]/i.test(trimmed)) return '';
  return trimmed;
}

/**
 * Duplicate key for a parcel number. Punctuation varies by source for the same parcel —
 * Palm Beach County writes `00-42-47-06-02-002-0120`, an export of the same parcel may write
 * it unpunctuated — so only the alphanumerics identify it.
 */
export function normalizeApn(apn: string): string {
  return apn.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}
