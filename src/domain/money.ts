// Currency-safe money math. Representation: integer cents (number, must stay within
// Number.MAX_SAFE_INTEGER) for amounts; basis points (integer, 10000 = 1.00) for
// multipliers. All multiplication/division goes through BigInt with documented
// HALF-UP rounding (ties away from zero is equivalent here because operands are
// rounded on |value|, sign reapplied — documented rule: "round half up on the
// absolute value, keep the sign").

export const MAX_SAFE_CENTS = 90_000_000_000_000; // $900 billion — documented safe bound

export class MoneyError extends Error {}

export function assertSafeCents(cents: number, label = 'amount'): void {
  if (!Number.isFinite(cents) || !Number.isInteger(cents)) {
    throw new MoneyError(`${label} must be an integer number of cents`);
  }
  if (Math.abs(cents) > MAX_SAFE_CENTS) {
    throw new MoneyError(`${label} exceeds the documented safe bound`);
  }
}

/** (n * num) / den with half-up rounding on |result|, sign preserved. Pure integers. */
export function mulDivHalfUp(n: number, num: number, den: number): number {
  if (den === 0) throw new MoneyError('division by zero');
  const bn = BigInt(n) * BigInt(num);
  const bden = BigInt(den);
  const negative = bn < 0n !== bden < 0n;
  const abs = (bn < 0n ? -bn : bn);
  const babs = (bden < 0n ? -bden : bden);
  const q = abs / babs;
  const r = abs % babs;
  const rounded = r * 2n >= babs ? q + 1n : q;
  const result = negative ? -rounded : rounded;
  if (result > BigInt(Number.MAX_SAFE_INTEGER) || result < BigInt(-Number.MAX_SAFE_INTEGER)) {
    throw new MoneyError('result exceeds safe integer range');
  }
  return Number(result);
}

/** cents × basis points → cents (half-up). E.g. applyBp(10_000_000, 7000) = 7_000_000. */
export function applyBp(cents: number, bp: number): number {
  assertSafeCents(cents);
  if (!Number.isInteger(bp)) throw new MoneyError('basis points must be an integer');
  return mulDivHalfUp(cents, bp, 10_000);
}

/** rate (cents/sqft) × sqft → cents. sqft may be fractional; exact via hundredths. */
export function repairsCents(ratePerSqftCents: number, sqft: number): number {
  assertSafeCents(ratePerSqftCents, 'repair rate');
  if (!Number.isFinite(sqft) || sqft <= 0) throw new MoneyError('sqft must be > 0');
  const sqftHundredths = Math.round(sqft * 100);
  return mulDivHalfUp(ratePerSqftCents, sqftHundredths, 100);
}

/** Round cents to the nearest whole dollar (half-up on |value|), returned as cents. */
export function roundCentsToWholeDollars(cents: number): number {
  assertSafeCents(cents);
  return mulDivHalfUp(cents, 1, 100) * 100;
}

// ---------- parsing / formatting ----------

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const USD_CENTS = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatCents(cents: number | null | undefined, withCents = false): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  return withCents ? USD_CENTS.format(cents / 100) : USD.format(Math.round(cents / 100));
}

/** Parse a user-entered currency string to integer cents. Returns null when blank/invalid. */
export function parseCurrencyToCents(input: string): number | null {
  const cleaned = input.trim().replace(/[$,\s]/g, '');
  if (cleaned === '') return null;
  if (!/^-?\d*(\.\d{0,2})?$/.test(cleaned) || cleaned === '-' || cleaned === '.') return null;
  const negative = cleaned.startsWith('-');
  const body = negative ? cleaned.slice(1) : cleaned;
  const [whole = '0', frac = ''] = body.split('.');
  const cents = BigInt(whole || '0') * 100n + BigInt((frac + '00').slice(0, 2) || '0');
  if (cents > BigInt(MAX_SAFE_CENTS)) return null;
  const n = Number(cents);
  return negative ? -n : n;
}

/** Multiplier display: 7000 bp → "0.70". */
export function formatBp(bp: number): string {
  return (bp / 10_000).toFixed(2);
}

export function bpFromDecimalString(s: string): number | null {
  const t = s.trim();
  if (!/^\d*(\.\d{1,4})?$/.test(t) || t === '' || t === '.') return null;
  const [whole = '0', frac = ''] = t.split('.');
  return Number(BigInt(whole || '0') * 10_000n + BigInt((frac + '0000').slice(0, 4)));
}
