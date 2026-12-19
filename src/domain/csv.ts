// CSV export with formula-injection mitigation — spec NFR-011.

/** Escape a cell that could be interpreted as a formula by spreadsheet software. */
export function escapeFormulaInjection(value: string): string {
  if (/^[=+\-@\t\r]/.test(value)) return `'${value}`;
  return value;
}

function csvQuote(value: string): string {
  const escaped = escapeFormulaInjection(value);
  if (/[",\n\r]/.test(escaped)) return `"${escaped.replace(/"/g, '""')}"`;
  return escaped;
}

export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const lines = [headers.map(csvQuote).join(',')];
  for (const row of rows) {
    lines.push(row.map((c) => csvQuote(c === null || c === undefined ? '' : String(c))).join(','));
  }
  return lines.join('\r\n');
}
