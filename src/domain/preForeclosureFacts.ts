/**
 * What a pre-foreclosure list said about the case and the money (D-132).
 *
 * Pure and derived, the same shape as the foreclosure clock (D-128): the facts already sit on the
 * lead-source records the importer preserved, so nothing is stored, nothing is migrated, and a
 * refreshed list re-imported under a new name moves every figure the moment it lands.
 *
 * Rules:
 *  1. **The newest list that states a fact wins, per fact.** A newer list with a blank cell said
 *     nothing, and does not erase an older list's figure (unknown is not no).
 *  2. **Every money figure is the list's ESTIMATE, and says so.** A modelled balance is never a
 *     payoff; an equity percentage built on it is never verified.
 *  3. **Only named columns are read.** Each fact lists the spellings the owner's lists use
 *     (Broward snake_case, Polk upper-case). A column that is not listed here is not read, and
 *     `domain/importEvidence` keeps exactly these columns on import.
 */

export interface FactSource {
  id?: string;
  leadSource: string;
  sourceDate: string;
  importedAt: string;
  sourceTier?: string;
  rawSourceData: Record<string, string> | null;
}

/** Fact → the column spellings that carry it, in order of preference within one list. */
export const PRE_FORECLOSURE_COLUMNS = {
  status: ['foreclosure_status', 'ACTIONABILITY_STATUS'],
  statusReason: ['foreclosure_status_reason', 'PRIORITY_REASON'],
  statusBasis: ['status_basis', 'AUCTION_STATUS_SOURCE'],
  stage: ['FORECLOSURE_STAGE'],
  plaintiff: ['plaintiff_lender', 'LENDER_PLAINTIFF'],
  defendants: ['named_person_defendants', 'DEFENDANTS'],
  coOwner: ['owner_2'],
  caseNumber: ['case_number', 'CASE_NUMBER'],
  filingDate: ['filing_date'],
  filingLatestPossible: ['filing_date_latest_possible'],
  filingAgeMinDays: ['days_since_filing_min'],
  firstNoticeDate: ['first_notice_date', 'NOTICE_PUB_DATE'],
  judgmentDate: ['judgment_date', 'JUDGMENT_DATE'],
  judgmentAmount: ['judgment_amount'],
  estimatedArv: ['estimated_arv', 'ESTIMATED_ARV'],
  arvConfidence: ['arv_confidence', 'ARV_CONFIDENCE'],
  arvMethod: ['arv_method', 'ARV_METHOD'],
  estimatedDebt: ['estimated_total_debt', 'EST_SECURED_DEBT'],
  debtLow: ['debt_range_low', 'DEBT_RANGE_LOW'],
  debtHigh: ['debt_range_high', 'DEBT_RANGE_HIGH'],
  debtMethod: ['debt_estimate_method', 'DEBT_METHOD'],
  equityPercent: ['estimated_equity_percent', 'EST_EQUITY_PCT', 'Estimated Equity %'],
  equityPercentLow: ['equity_percent_range_low', 'EQUITY_PCT_LOW'],
  equityStatus: ['equity_status', 'EQUITY_BAND'],
  homestead: ['homestead_status', 'HOMESTEAD'],
  yearsOwned: ['years_owned', 'OWNERSHIP_YEARS'],
  lastSaleDate: ['last_sale_date', 'LAST_SALE_DATE'],
  lastSalePrice: ['last_sale_price', 'LAST_SALE_PRICE'],
  offerLow: ['prelim_seller_contract_low'],
  offerHigh: ['prelim_seller_contract_high'],
  offerCoversDebt: ['offer_covers_estimated_debt'],
  priority: ['priority_bucket', 'PRIORITY'],
  priorityRule: ['priority_rule'],
  manualReviewReason: ['manual_review_reason'],
  dataConfidence: ['data_confidence', 'DATA_CONFIDENCE'],
} as const;

export type PreForeclosureFactKey = keyof typeof PRE_FORECLOSURE_COLUMNS;

export interface StatedFact {
  value: string;
  /** The list that stated it and when that list observed it. */
  sourceName: string;
  observedAt: string;
  column: string;
}

export type PreForeclosureFacts = Partial<Record<PreForeclosureFactKey, StatedFact>>;

/** Every column this module reads, for the import keep-list. */
export const PRE_FORECLOSURE_EVIDENCE_COLUMNS: readonly string[] =
  Object.values(PRE_FORECLOSURE_COLUMNS).flat();

function blank(value: string | undefined): boolean {
  const v = (value ?? '').trim().toLowerCase();
  return !v || v === 'unknown' || v === 'n/a' || v === 'none' || v.startsWith('unknown');
}

const observed = (s: FactSource) => (s.sourceDate || s.importedAt || '').slice(0, 10);

export function readPreForeclosureFacts(sources: FactSource[]): PreForeclosureFacts {
  const newestFirst = [...sources].sort((a, b) =>
    observed(b).localeCompare(observed(a)) || (b.importedAt || '').localeCompare(a.importedAt || ''));
  const out: PreForeclosureFacts = {};
  for (const [fact, columns] of Object.entries(PRE_FORECLOSURE_COLUMNS) as [PreForeclosureFactKey, readonly string[]][]) {
    for (const source of newestFirst) {
      const raw = source.rawSourceData ?? {};
      // A list that grades its own equity UNKNOWN has disowned the percentage beside it — the
      // Broward pipeline downgrades a figure built only on assessed value, which runs below market.
      // Reading the number anyway would state as an estimate what the source said it could not
      // estimate (D-135).
      if ((fact === 'equityPercent' || fact === 'equityPercentLow') && /^unknown/i.test((raw.equity_status ?? '').trim())) continue;
      const column = columns.find((c) => !blank(raw[c]));
      if (column) {
        out[fact] = { value: raw[column].trim(), sourceName: source.leadSource, observedAt: observed(source), column };
        break;
      }
    }
  }
  // A list may map its priority onto the source record's tier instead of leaving it raw.
  if (!out.priority && Object.keys(out).length > 0) {
    const tiered = newestFirst.find((s) => !blank(s.sourceTier));
    if (tiered) out.priority = { value: tiered.sourceTier!.trim(), sourceName: tiered.leadSource, observedAt: observed(tiered), column: 'sourceTier' };
  }
  return out;
}

/** '$412,000' / '412000.0' → cents; anything unreadable → null, never 0. */
export function factCents(fact: StatedFact | undefined): number | null {
  if (!fact) return null;
  const n = Number(fact.value.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

export function factNumber(fact: StatedFact | undefined): number | null {
  if (!fact) return null;
  const n = Number(fact.value.replace(/[%,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * The list's ARV estimate, as the last rung of the ARV chain (D-132).
 *
 * Below the operator's entry, a frozen run, a recorded opinion and renovated comps — any real
 * valuation outranks a list's model. Always provisional: the offer computes from it, and every
 * screen showing it says it is the list's estimate, not a valuation.
 */
export function listArvEstimate(facts: PreForeclosureFacts): { cents: number; label: string } | null {
  const cents = factCents(facts.estimatedArv);
  if (cents === null) return null;
  const conf = facts.arvConfidence?.value;
  return {
    cents,
    label: `List estimate (${facts.estimatedArv!.sourceName}, ${facts.estimatedArv!.observedAt}${conf ? `, ${conf.toLowerCase()} confidence` : ''}) — run comps`,
  };
}
