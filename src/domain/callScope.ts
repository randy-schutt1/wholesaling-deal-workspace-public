/**
 * Calls views (D-150): which leads Calls prepares, as a predicate over the records — never a
 * stored list of leads.
 *
 * The rule the page states out loud: promised callbacks, due follow-ups, live deals and the
 * operator's own picks come from EVERY source; only NEW leads come from the chosen view. So
 * "call my PPL leads today" never quietly buries a seller who was promised a call back on
 * Tuesday. `strict` narrows the commitments too, and the ones it leaves out stay counted.
 *
 * Views overlap on purpose — PPL and Zillow FSBO are filters, not folders — and the combined
 * view is a UNION over one row set, so a lead that is both is listed and counted once.
 */

import type { CallingScope, CallingView, ContactRole } from './types';
import { EMPTY_IDENTITY, hasProvider, matchesIdentityView, type LeadIdentity } from './leadIdentity';

export const CALLING_VIEWS: readonly CallingView[] = ['ALL', 'DUE', 'PPL', 'ZILLOW_FSBO', 'PPL_ZILLOW_FSBO', 'REVIEW'];

export const CALLING_VIEW_LABELS: Record<CallingView, string> = {
  ALL: 'All leads',
  DUE: 'Due callbacks',
  PPL: 'PPL',
  ZILLOW_FSBO: 'Zillow FSBO',
  PPL_ZILLOW_FSBO: 'PPL + Zillow FSBO',
  REVIEW: 'Needs review',
};

export const CALLING_VIEW_HINTS: Record<CallingView, string> = {
  ALL: 'Every callable lead, in WDW’s order.',
  DUE: 'Only what is owed today: callbacks, due follow-ups, live deals and your picks. No new leads.',
  PPL: 'New leads you bought pay-per-lead, after everything owed today.',
  ZILLOW_FSBO: 'New for-sale-by-owner leads captured from Zillow, after everything owed today.',
  PPL_ZILLOW_FSBO: 'New leads that are PPL or Zillow FSBO (either — a lead that is both counts once), after everything owed today.',
  REVIEW: 'Leads whose contact role or listing type needs your answer before anyone calls.',
};

export const DEFAULT_SCOPE: CallingScope = { view: 'ALL' };

/** Read a stored scope defensively — an older config has none, a newer one may carry more. */
export function normalizeScope(raw: Partial<CallingScope> | undefined | null): CallingScope {
  const view = raw && CALLING_VIEWS.includes(raw.view as CallingView) ? raw.view as CallingView : 'ALL';
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    view,
    providers: strings(raw?.providers),
    markets: strings(raw?.markets),
    roles: strings(raw?.roles) as ContactRole[],
    search: typeof raw?.search === 'string' ? raw.search.slice(0, 120) : '',
    strict: raw?.strict === true,
    freshPplFirst: raw?.freshPplFirst === true,
  };
}

/** What the scope reads from a row. Every field optional so a hand-built test row still works. */
export interface ScopeRow {
  identity?: LeadIdentity;
  market?: string;
  address1?: string;
  city?: string;
  zip?: string;
  ownerName?: string;
  sellerName?: string;
}

/**
 * Does this lead belong to the view's NEW-lead pool? (Commitments are decided by the queue:
 * kept regardless unless `strict`.) The role narrowing is applied by the queue too, because
 * only it knows which contact it would ring.
 */
export function inScope(scope: CallingScope, row: ScopeRow): boolean {
  const identity = row.identity ?? EMPTY_IDENTITY;
  switch (scope.view) {
    case 'PPL': case 'ZILLOW_FSBO': case 'PPL_ZILLOW_FSBO': case 'REVIEW':
      if (!matchesIdentityView(identity, scope.view)) return false;
      break;
    default: break;
  }
  const providers = scope.providers ?? [];
  if (providers.length > 0 && !providers.some((p) => hasProvider(identity, p))) return false;
  const markets = scope.markets ?? [];
  if (markets.length > 0 && !markets.some((m) => m.toLowerCase() === (row.market ?? '').toLowerCase())) return false;
  const q = (scope.search ?? '').trim().toLowerCase();
  if (q && ![row.address1, row.city, row.zip, row.ownerName, row.sellerName].some((v) => (v ?? '').toLowerCase().includes(q))) {
    return false;
  }
  return true;
}

/** "PPL · LeadZolo · Palm Beach · seller · strict" — the scope in one line for the preview. */
export function describeScope(scope: CallingScope): string {
  const parts: string[] = [CALLING_VIEW_LABELS[scope.view]];
  if (scope.providers?.length) parts.push(scope.providers.map((p) => p || 'provider unknown').join(' / '));
  if (scope.markets?.length) parts.push(scope.markets.join(' / '));
  if (scope.roles?.length) parts.push(scope.roles.map((r) => (r === 'SELLER' ? 'sellers' : r === 'LISTING_AGENT' ? 'agents' : r.toLowerCase())).join(' / '));
  if (scope.search?.trim()) parts.push(`“${scope.search.trim()}”`);
  if (scope.freshPplFirst) parts.push('freshest PPL first');
  return parts.join(' · ');
}

/** The rule, stated plainly, for the preview. */
export function scopeRule(scope: CallingScope): string {
  if (scope.view === 'ALL') return 'Everything owed today first — callbacks, due follow-ups, live deals and your picks — then new leads in WDW’s order.';
  if (scope.view === 'DUE') return 'Only what is owed today, from every source. No new leads are added.';
  if (scope.strict) return `Only ${CALLING_VIEW_LABELS[scope.view]} leads — commitments from other sources are left out and counted below.`;
  return `Everything owed today from every source first, then new ${CALLING_VIEW_LABELS[scope.view]} leads.`;
}
