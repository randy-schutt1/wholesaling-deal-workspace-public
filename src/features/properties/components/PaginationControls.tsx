/**
 * Pagination: page size on the left, range and page buttons on the right.
 *
 * The page-number strip elides with "…" rather than growing without bound, always keeping
 * the first page, the last page, and a window around the current one — so the control is the
 * same width at page 2 of 6 as at page 40 of 400.
 */

import type { PageSize } from '../../../domain/propertyList';
import { PAGE_SIZES } from '../../../domain/propertyList';

/** Page numbers to render, with `null` standing for an elision gap. */
export function pageWindow(current: number, pageCount: number, span = 1): (number | null)[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const pages = new Set<number>([1, pageCount, current]);
  for (let d = 1; d <= span; d++) {
    if (current - d > 1) pages.add(current - d);
    if (current + d < pageCount) pages.add(current + d);
  }
  // Keep the strip a stable width near the ends, where the window is one-sided.
  if (current <= 3) { pages.add(2); pages.add(3); pages.add(4); }
  if (current >= pageCount - 2) { pages.add(pageCount - 1); pages.add(pageCount - 2); pages.add(pageCount - 3); }

  const sorted = [...pages].filter((p) => p >= 1 && p <= pageCount).sort((a, b) => a - b);
  const out: (number | null)[] = [];
  let previous = 0;
  for (const p of sorted) {
    if (previous && p - previous > 1) out.push(null);
    out.push(p);
    previous = p;
  }
  return out;
}

export function PaginationControls({ page, pageCount, pageSize, total, onPage, onPageSize }: {
  page: number;
  pageCount: number;
  pageSize: PageSize;
  total: number;
  onPage: (next: number) => void;
  onPageSize: (next: PageSize) => void;
}) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <nav className="pp-pagination" aria-label="Property list pagination">
      <div className="pp-page-size">
        <label htmlFor="pp-page-size">Show</label>
        <select
          id="pp-page-size" className="pp-select-inline" value={pageSize}
          onChange={(e) => onPageSize(Number(e.target.value) as PageSize)}
        >
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <span>per page</span>
      </div>

      <div className="pp-page-nav">
        <span className="pp-page-range" aria-live="polite">
          {total === 0 ? 'No results' : `${first}–${last} of ${total.toLocaleString('en-US')}`}
        </span>
        <div className="pp-page-buttons">
          <button type="button" className="pp-page-btn" disabled={page <= 1}
            onClick={() => onPage(page - 1)} aria-label="Previous page">‹</button>
          {pageWindow(page, pageCount).map((p, i) => (
            p === null
              ? <span key={`gap-${i}`} className="pp-page-gap" aria-hidden="true">…</span>
              : (
                <button
                  key={p} type="button" className="pp-page-btn"
                  aria-current={p === page ? 'page' : undefined}
                  aria-label={`Page ${p}`}
                  onClick={() => onPage(p)}
                >{p}</button>
              )
          ))}
          <button type="button" className="pp-page-btn" disabled={page >= pageCount}
            onClick={() => onPage(page + 1)} aria-label="Next page">›</button>
        </div>
      </div>
    </nav>
  );
}
