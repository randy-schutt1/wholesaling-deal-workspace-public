/**
 * Distress signals — why an owner might sell (D-102).
 *
 * Pure rules, no storage. The derivation reads what a lead source already recorded and says
 * what it evidences; `services/distressService` does the reading and writing.
 *
 * One rule governs everything here, and it is the workspace's oldest:
 *
 *   **A source that says "Unknown" has said nothing, and nothing is not "No".**
 *
 * The owner's code-violation list is unusually honest about this — it distinguishes
 * `"Yes"` from `"No"` from `"Unknown - source not accessible (see README)"`, and it marks its
 * own weak inferences as `"Possible - ... (weak proxy)"`. Every one of those distinctions
 * survives into the evidence status of the signal it produces, or into no signal at all.
 */

import type { DistressSignalKind, EvidenceStatus } from './types';

export const DISTRESS_KINDS: DistressSignalKind[] = [
  'PRE_FORECLOSURE', 'TAX_DELINQUENCY', 'CODE_VIOLATION', 'CODE_LIEN', 'EVICTION',
  'VACANT', 'ABSENTEE_OWNER', 'OUT_OF_STATE_OWNER', 'PROBATE_INHERITED', 'TIRED_LANDLORD',
  'MAJOR_REPAIRS', 'DIVORCE', 'FINANCIAL_DISTRESS', 'RELOCATING', 'LONG_DAYS_ON_MARKET',
  'PRICE_REDUCED', 'HIGH_EQUITY', 'FREE_AND_CLEAR', 'LONG_TERM_OWNER', 'FAILED_LISTING',
  'OTHER',
];

export const DISTRESS_LABELS: Record<DistressSignalKind, string> = {
  PRE_FORECLOSURE: 'Pre-foreclosure',
  TAX_DELINQUENCY: 'Tax delinquent',
  CODE_VIOLATION: 'Code violation',
  CODE_LIEN: 'Code lien / fine',
  EVICTION: 'Eviction',
  VACANT: 'Vacant',
  ABSENTEE_OWNER: 'Absentee owner',
  OUT_OF_STATE_OWNER: 'Out-of-state owner',
  PROBATE_INHERITED: 'Probate / inherited',
  TIRED_LANDLORD: 'Tired landlord',
  MAJOR_REPAIRS: 'Major repairs',
  DIVORCE: 'Divorce',
  FINANCIAL_DISTRESS: 'Financial distress',
  RELOCATING: 'Relocating',
  LONG_DAYS_ON_MARKET: 'Long days on market',
  PRICE_REDUCED: 'Price reduced',
  HIGH_EQUITY: 'High equity',
  FREE_AND_CLEAR: 'Free and clear',
  LONG_TERM_OWNER: 'Long-term owner',
  FAILED_LISTING: 'Failed / expired listing',
  OTHER: 'Other',
};

/**
 * How much each signal moves the motivation read, when nothing better is known.
 *
 * Deliberately coarse and deliberately declared in one object, the same way the Upgrade Needs
 * weights are: this is a triage aid, not a calibrated model, and the UI says so. A signal
 * carrying weaker evidence counts for less, which is handled by the caller rather than baked
 * in here.
 */
export const DISTRESS_WEIGHT: Record<DistressSignalKind, number> = {
  PRE_FORECLOSURE: 10, TAX_DELINQUENCY: 9, EVICTION: 7, CODE_LIEN: 7, PROBATE_INHERITED: 7,
  VACANT: 6, FINANCIAL_DISTRESS: 6, DIVORCE: 5, CODE_VIOLATION: 5, MAJOR_REPAIRS: 4,
  RELOCATING: 4, TIRED_LANDLORD: 4, FAILED_LISTING: 4, ABSENTEE_OWNER: 3,
  OUT_OF_STATE_OWNER: 3, FREE_AND_CLEAR: 3, HIGH_EQUITY: 2, LONG_DAYS_ON_MARKET: 2,
  PRICE_REDUCED: 2, LONG_TERM_OWNER: 1, OTHER: 1,
};

/** Evidence quality discounts the weight. An estimate is not an observation. */
const EVIDENCE_FACTOR: Record<EvidenceStatus, number> = {
  VERIFIED: 1, REPORTED: 0.8, ESTIMATED: 0.5, UNKNOWN: 0.25,
};

export interface MotivationRead {
  band: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
  score: number;
  /** How many active signals the band is based on — shown, never hidden. */
  signalCount: number;
}

/**
 * A motivation band derived from the signals on file.
 *
 * `UNKNOWN` when there are no signals, which is the honest answer for most of a fresh list —
 * not `LOW`. "We have found no reason yet" and "we looked and there is none" are different
 * claims, and only the first is true of a property nobody has researched.
 */
export function readMotivation(
  signals: { kind: DistressSignalKind; evidenceStatus: EvidenceStatus; status: string }[],
): MotivationRead {
  const active = signals.filter((s) => s.status === 'ACTIVE');
  if (active.length === 0) return { band: 'UNKNOWN', score: 0, signalCount: 0 };
  // Counted by KIND, not by record. A property on a code-violation list, a stacked-distress
  // list and a pre-foreclosure list that all report the same absentee owner has one reason to
  // sell and three sources for it — and the Distress Stack count is the operator's headline
  // number, so it has to answer "how many reasons", not "how many rows". The provenance that
  // makes the three records worth keeping separately is on the records themselves.
  //
  // The strongest evidence for a kind is the one that scores it: a county record that VERIFIES
  // a lien is not weakened by a second list that merely REPORTS it.
  const strongestByKind = new Map<DistressSignalKind, EvidenceStatus>();
  for (const signal of active) {
    const held = strongestByKind.get(signal.kind);
    if (!held || EVIDENCE_FACTOR[signal.evidenceStatus] > EVIDENCE_FACTOR[held]) {
      strongestByKind.set(signal.kind, signal.evidenceStatus);
    }
  }
  const score = [...strongestByKind.entries()].reduce(
    (sum, [kind, evidence]) => sum + DISTRESS_WEIGHT[kind] * EVIDENCE_FACTOR[evidence], 0,
  );
  // Calibrated against what the bands have to mean on real list data, where REPORTED (0.8) is
  // the common case:
  //   absentee alone            2.4  LOW     — where the owner lives is not a reason to sell
  //   one verified violation    5.0  MEDIUM  — a real case, worth a look
  //   one pre-foreclosure       8.0  MEDIUM  — strong, but a single unconfirmed signal
  //   violation+vacant+absentee 11.2 HIGH    — three things agreeing is the point
  //   pre-foreclosure + vacant  12.8 HIGH
  // Corroboration is what moves a lead to HIGH, not any one number being large.
  const band = score >= 10 ? 'HIGH' : score >= 5 ? 'MEDIUM' : 'LOW';
  return { band, score: Math.round(score * 10) / 10, signalCount: strongestByKind.size };
}

// ---------------------------------------------------------------------------
// Derivation from what a lead source already recorded
// ---------------------------------------------------------------------------

export interface DerivedSignal {
  kind: DistressSignalKind;
  detail: string;
  evidenceStatus: EvidenceStatus;
  /** Uniquely identifies the input, so a re-run produces no duplicates. */
  derivedFrom: string;
  sourceName: string;
  observedAt: string;
}

/**
 * A cell that reports an absence rather than an answer.
 *
 * The owner's lists write these out in full — "Unknown - source not accessible (see README)" —
 * and reading one as a negative would manufacture 341 properties with confirmed-clean tax
 * status out of a column nobody could access.
 */
function isUnknown(value: string): boolean {
  const v = value.trim().toLowerCase();
  return !v || v === 'unknown' || v === 'n/a' || v === 'na' || v.startsWith('unknown');
}

function isYes(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v === 'yes' || v === 'y' || v === 'true' || v.startsWith('yes ') || v.startsWith('yes-');
}

/** A source that says "Possible …" has offered a proxy, not a finding. */
function isPossible(value: string): boolean {
  return /^possible\b/i.test(value.trim());
}

/**
 * A source that labelled its own finding as an inference rather than an observation.
 *
 * The stacked-distress and Polk lists both write this out — "INFERRED — owner of record is an
 * estate/heirs", "Tired-landlord profile (INFERRED: non-homestead, absentee, long hold)". The
 * label is the source's own confidence statement, and it becomes ESTIMATED rather than being
 * rounded up to a finding.
 */
function isInferred(value: string): boolean {
  return /\binferred\b/i.test(value);
}

/** A source that confirmed something against a record it actually read. */
function isConfirmed(value: string): boolean {
  return /^confirmed\b/i.test(value.trim());
}

/**
 * A cell that says the thing was looked for and not found.
 *
 * Polk writes `NO_EVIDENCE` and `NO`; both are real negatives and neither is a signal. This
 * exists so a reader can tell them apart from `UNKNOWN`, which is the case `isUnknown` covers
 * and which also produces nothing — the two differ in what they mean, not in what they emit.
 */
function isNegative(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v === 'no' || v === 'no_evidence' || v === 'none' || v === 'false' || v === 'n';
}

/**
 * A cell whose own text disclaims the thing it appears to report.
 *
 * The stacked-distress list's pre-foreclosure column is the case this exists for. Nearly every
 * row is `UNKNOWN — Clerk lis pendens index returns HTTP 403`, but eleven rows read
 * `HISTORICAL ONLY (2008) — old city code-case foreclosure status, NOT a current
 * pre-foreclosure`. That cell is not blank and not unknown, and reading it as a finding would
 * put eleven properties on a foreclosure call list on the strength of a 2008 record the source
 * went out of its way to say does not mean that.
 */
function isDisclaimed(value: string): boolean {
  return /\bhistorical only\b|\bnot a current\b|\bno longer\b/i.test(value);
}

/**
 * The source says the foreclosure completed and title moved to someone else (D-124).
 *
 * Exported because two readers depend on it — the distress derivation, which must not record
 * PRE_FORECLOSURE on a finished case, and the foreclosure countdown, which must not count down
 * to an auction that already happened. One implementation, so they can never disagree.
 */
export function titleTransferredIn(raw: Record<string, string> | null | undefined): boolean {
  const r = raw ?? {};
  return /SOLD_THIRD_PARTY|\bREO\b/i.test(r.AUCTION_STATUS ?? '')
    || /title already transferred/i.test(r.BLOCKERS ?? '')
    // Broward pre-foreclosure list: a Certificate of Title on the appraiser's deed history.
    || /^SOLD_AT_FORECLOSURE$/i.test((r.foreclosure_status ?? '').trim());
}

/**
 * The source says the case ended WITHOUT a foreclosure sale — dismissed on the docket, or the
 * owner sold the house themselves (a priced deed during the case). Same D-124 rule: a column that
 * disclaims the foreclosure the list's name implies. The clock reads it as RESOLVED, not as a
 * transferred title, because nobody bought it at auction.
 */
export function foreclosureEndedIn(raw: Record<string, string> | null | undefined): boolean {
  return /^(DISMISSED|RESOLVED_RELEASED)$/i.test((raw?.foreclosure_status ?? '').trim());
}

/** Signal strength, used to collapse two columns of one list that said the same thing. */
const EVIDENCE_RANK: Record<EvidenceStatus, number> = {
  VERIFIED: 3, REPORTED: 2, ESTIMATED: 1, UNKNOWN: 0,
};

/**
 * One finding per kind per source record.
 *
 * A single list that says "absentee" in its occupancy column and again in its signal-summary
 * column has found ONE reason to sell, not two, and the Distress Stack count is only
 * meaningful if it counts reasons. The best-evidenced statement wins; ties keep the first,
 * which is the more specific column because the readers below run specific-before-generic.
 *
 * This collapses within ONE source only. The same property appearing on three lists keeps
 * three separate records, because which list said it is exactly the provenance that must
 * survive.
 */
function oneSignalPerKind(signals: DerivedSignal[]): DerivedSignal[] {
  const best = new Map<DistressSignalKind, DerivedSignal>();
  for (const signal of signals) {
    const held = best.get(signal.kind);
    if (!held || EVIDENCE_RANK[signal.evidenceStatus] > EVIDENCE_RANK[held.evidenceStatus]) {
      best.set(signal.kind, signal);
    }
  }
  return [...best.values()];
}

/**
 * What one lead source record evidences about the owner's situation.
 *
 * Reads the raw columns the importer preserved on the SOURCE record — which is exactly why
 * they were preserved there — plus the source's own name. Returns nothing for a column that
 * said nothing.
 */
export function deriveFromLeadSource(source: {
  id: string;
  leadSource: string;
  sourceDate: string;
  importedAt: string;
  rawSourceData: Record<string, string> | null;
}): DerivedSignal[] {
  const raw = source.rawSourceData ?? {};
  const out: DerivedSignal[] = [];
  const observedAt = source.sourceDate || source.importedAt || '';
  const sourceName = source.leadSource || 'Lead source';
  const cell = (key: string): string => (raw[key] ?? '').trim();
  const add = (
    kind: DistressSignalKind, detail: string, evidenceStatus: EvidenceStatus, column: string,
  ) => {
    // The rule enforced in one place rather than trusted to every call site: a detail that is
    // itself an absence marker ("Unknown - source not accessible") records nothing. Each
    // branch below already refuses its own input; this is the backstop that means a new branch
    // added later cannot quietly turn an unreadable column into a finding.
    if (isUnknown(detail)) return;
    out.push({
      kind, detail, evidenceStatus, sourceName, observedAt,
      derivedFrom: `leadSource:${source.id}:${column}`,
    });
  };

  /**
   * The foreclosure finished and the property changed hands.
   *
   * A pre-foreclosure list is a list of people who might sell under pressure. Once the
   * Certificate of Title is issued, the person under pressure is gone and the roll shows the
   * NEW owner — so 34 of the owner's 183 Polk rows name a bank or the auction buyer, and 19 of
   * those are institutions. `842 OSCEOLA AVE` reads US BANK TRUST NATIONAL ASSOCIATION.
   *
   * Recording PRE_FORECLOSURE on those would put a lender at the top of a motivated-seller
   * call list. The source already worked this out and says so in its own words — "title
   * already transferred (REO) - the defendant no longer owns this property" — so this is the
   * same rule as `isDisclaimed`, applied to a column that disclaims a DIFFERENT column.
   */
  const titleTransferred = titleTransferredIn(raw) || foreclosureEndedIn(raw);

  // --- what the list is, on its own ---
  const key = source.leadSource.trim().toLowerCase();
  if (/code violation/.test(key)) {
    const violation = cell('Primary Code Violation');
    const status = cell('Code Case Status');
    // The case reference is what an operator cites on the call, so it travels in the detail.
    const caseNo = blankOr(cell('Code Case Number'));
    // A county hearing agenda is a public record of the case, not an inference from it.
    add('CODE_VIOLATION',
      [violation, status, caseNo && `case ${caseNo}`].filter(Boolean).join(' — ') || 'On a code violation list',
      violation || status ? 'VERIFIED' : 'REPORTED',
      'Primary Code Violation');
  }
  if (/pre.?foreclosure|foreclosure|lis pendens/.test(key) && !titleTransferred) {
    add('PRE_FORECLOSURE', 'On a pre-foreclosure list', 'REPORTED', 'leadSource');
  }
  if (/tax (delinquen|lien)/.test(key)) {
    add('TAX_DELINQUENCY', 'On a tax delinquency list', 'REPORTED', 'leadSource');
  }
  if (/probate|estate|heir/.test(key)) {
    add('PROBATE_INHERITED', 'On a probate list', 'REPORTED', 'leadSource');
  }

  // --- explicit indicator columns ---
  const lien = cell('Code Lien / Fine');
  if (isYes(lien)) add('CODE_LIEN', lien, 'REPORTED', 'Code Lien / Fine');

  const vacancy = cell('Vacancy Indicator');
  if (isPossible(vacancy)) {
    // The source labelled its own confidence; that label is the finding, quoted whole.
    add('VACANT', vacancy, 'ESTIMATED', 'Vacancy Indicator');
  } else if (isYes(vacancy)) {
    add('VACANT', vacancy, 'REPORTED', 'Vacancy Indicator');
  }

  const tax = cell('Tax Delinquency Indicator');
  if (isYes(tax)) add('TAX_DELINQUENCY', tax, 'REPORTED', 'Tax Delinquency Indicator');

  const eviction = cell('Eviction Indicator');
  if (isYes(eviction)) add('EVICTION', eviction, 'REPORTED', 'Eviction Indicator');

  const absentee = cell('Absentee Owner');
  if (isYes(absentee)) {
    add('ABSENTEE_OWNER', 'Owner does not live at the property', 'REPORTED', 'Absentee Owner');
  }

  const outOfState = cell('Out-of-State Owner');
  if (isYes(outOfState)) {
    add('OUT_OF_STATE_OWNER', 'Owner mails to another state', 'REPORTED', 'Out-of-State Owner');
  }

  // --- stacked-distress vocabulary (PBC Campaign #3) -------------------------------------
  // A second list, a second set of column names for the same underlying facts. Read here
  // rather than renamed at import time, because the raw cell is the evidence and the column
  // name is half of what it means.

  const codeViolation = cell('Code Violation');
  if (isYes(codeViolation)) {
    const details = cell('Code Violation Details');
    const cases = cell('Code Case Numbers');
    add('CODE_VIOLATION',
      blankOr(details) || blankOr(cases) || 'Open code violation case',
      'VERIFIED', 'Code Violation');
  }

  const municipal = cell('Municipal Liens');
  if (isConfirmed(municipal)) {
    add('CODE_LIEN', municipal, 'VERIFIED', 'Municipal Liens');
  } else if (/^fine imposed/i.test(municipal)) {
    add('CODE_LIEN', municipal, 'REPORTED', 'Municipal Liens');
  }

  // The source marks these as inferences from the owner of record, not as a filed case.
  const probate = cell('Probate / Estate');
  if (isInferred(probate)) add('PROBATE_INHERITED', probate, 'ESTIMATED', 'Probate / Estate');

  // Same column name as the code-violation list, different vocabulary: this one writes
  // "INFERRED — REQUIRES VERIFICATION" where the other writes "Possible — …". The branch above
  // has already handled the "Possible"/"Yes" spellings and returns nothing for this one.
  const vacancyInferred = cell('Vacancy Indicator');
  if (isInferred(vacancyInferred)) {
    add('VACANT', vacancyInferred, 'ESTIMATED', 'Vacancy Indicator');
  }

  // "Tired-landlord profile (INFERRED: non-homestead, absentee, long hold)" — the source has
  // done the pairing this module refuses to do on its own, and says so in the cell. Recording
  // the source's stated conclusion with its stated confidence is not the same as inventing it.
  const landlord = cell('Eviction / Landlord Distress');
  if (/tired.landlord/i.test(landlord)) {
    add('TIRED_LANDLORD', landlord, 'ESTIMATED', 'Eviction / Landlord Distress');
  } else if (isYes(landlord) || isConfirmed(landlord)) {
    add('EVICTION', landlord, 'REPORTED', 'Eviction / Landlord Distress');
  }

  const occupancy = cell('Owner Occupied / Absentee');
  if (/^absentee/i.test(occupancy)) {
    add('ABSENTEE_OWNER', 'Owner does not live at the property', 'REPORTED',
      'Owner Occupied / Absentee');
  }

  const residency = cell('In-State / Out-of-State');
  if (/^out.of.state/i.test(residency)) {
    add('OUT_OF_STATE_OWNER', 'Owner mails to another state', 'REPORTED',
      'In-State / Out-of-State');
  }

  // Capacity to accept a cash number, not a reason to sell — which is why these weigh little
  // and why the free-and-clear read is separated from the merely-high-equity one. The source
  // grades its own confidence in the cell and the grade is preserved verbatim.
  const equity = cell('Free-and-Clear Indicator');
  if (/^high\b/i.test(equity)) {
    add('FREE_AND_CLEAR', equity, 'ESTIMATED', 'Free-and-Clear Indicator');
  } else if (/^moderate/i.test(equity)) {
    add('HIGH_EQUITY', equity, 'ESTIMATED', 'Free-and-Clear Indicator');
  }

  // Only where the source read real damage out of the violation text. "Minor/administrative"
  // is a filing problem, not a repair bill.
  const visual = cell('Visual Distress Indicator');
  if (/^(severe|moderate)/i.test(visual)) {
    add('MAJOR_REPAIRS', visual, 'ESTIMATED', 'Visual Distress Indicator');
  }

  // Deliberately NOT derived from this list: its "Pre-Foreclosure / Lis Pendens" column. 344
  // of 360 rows say the Clerk index returned HTTP 403, and the remaining rows say
  // "HISTORICAL ONLY (2008) … NOT a current pre-foreclosure" in their own words. `isDisclaimed`
  // is the guard, and the column is read here only so that guard is visible rather than
  // implied by the absence of a reader.
  const lisPendens = cell('Pre-Foreclosure / Lis Pendens');
  if (!isDisclaimed(lisPendens) && (isYes(lisPendens) || isConfirmed(lisPendens))) {
    add('PRE_FORECLOSURE', lisPendens, 'REPORTED', 'Pre-Foreclosure / Lis Pendens');
  }

  // --- SIG_* flag vocabulary (Polk Campaign #4) -------------------------------------------
  // This list separates its findings from its evidence: a SIG_ column is YES, NO,
  // NO_EVIDENCE or UNKNOWN, and the detail lives in a neighbouring column. Only YES produces
  // anything; the other three are the same non-answer for different reasons.

  const flag = (
    column: string, kind: DistressSignalKind, detail: string, evidence: EvidenceStatus = 'REPORTED',
  ) => {
    const value = cell(column);
    if (!isYes(value) || isNegative(value) || isUnknown(value)) return;
    add(kind, detail, evidence, column);
  };

  flag('SIG_VACANT', 'VACANT', blankOr(cell('VACANCY_CONFIDENCE')) || 'Reported vacant');
  flag('SIG_TAX_DELINQUENT', 'TAX_DELINQUENCY',
    blankOr(cell('TAX_AMOUNT_DUE_CURRENT_YEAR')) || 'Reported tax delinquent');
  flag('SIG_OPEN_CODE_VIOLATION', 'CODE_VIOLATION',
    blankOr(cell('CODE_DETAILS')) || 'Open code violation');
  flag('SIG_MUNICIPAL_LIEN', 'CODE_LIEN', 'Municipal lien recorded');
  flag('SIG_EVICTION', 'EVICTION', blankOr(cell('EVICTION_ACTIVITY')) || 'Eviction activity');
  flag('SIG_PROBATE_INHERITED', 'PROBATE_INHERITED',
    blankOr(cell('PROBATE_XREF')) || 'Owner of record is an estate or heir');
  flag('SIG_ABSENTEE', 'ABSENTEE_OWNER', 'Owner does not live at the property');
  flag('SIG_OUT_OF_STATE', 'OUT_OF_STATE_OWNER', 'Owner mails to another state');
  flag('SIG_LANDLORD', 'TIRED_LANDLORD', 'Non-homestead rental held by an absentee owner',
    'ESTIMATED');
  flag('SIG_FAILED_LISTING', 'FAILED_LISTING',
    blankOr(cell('LISTING_OUTCOME')) || 'Previously listed and did not sell');
  flag('SIG_PRICE_REDUCTION', 'PRICE_REDUCED',
    blankOr(cell('PRICE_REDUCTION_PERCENT')) || 'Price reduced while listed');
  flag('SIG_MULTIPLE_LIENS', 'FINANCIAL_DISTRESS',
    `Liens recorded by ${blankOr(cell('MULTIPLE_LIEN_PARTY_COUNT')) || 'multiple'} separate parties`);

  // The source asserts the long hold itself, in its own column. That is different from this
  // module measuring "Years Owned" and deciding what counts as long — the refusal recorded
  // below still stands.
  if (isYes(cell('SIG_OWNERSHIP_15_PLUS'))) {
    add('LONG_TERM_OWNER', 'Owned 15+ years', 'REPORTED', 'SIG_OWNERSHIP_15_PLUS');
  } else if (isYes(cell('SIG_OWNERSHIP_10_PLUS'))) {
    add('LONG_TERM_OWNER', 'Owned 10+ years', 'REPORTED', 'SIG_OWNERSHIP_10_PLUS');
  }

  // A graded band, not a flag. Only the two grades that mean the owner can move.
  const equityBand = cell('EQUITY_BAND');
  if (/^(exceptional|strong)$/i.test(equityBand)) {
    add('HIGH_EQUITY', `Equity band: ${equityBand}`, 'ESTIMATED', 'EQUITY_BAND');
  }

  // The foreclosure stage this list was built from, which is more specific than the
  // "on a pre-foreclosure list" statement the list NAME produces above. Both are true; the
  // collapse below keeps this one, because it is the better-evidenced statement of the two.
  const stage = cell('FORECLOSURE_STAGE');
  if (stage && !isUnknown(stage) && !isDisclaimed(stage) && !titleTransferred) {
    const auction = blankOr(cell('AUCTION_DATE'));
    add('PRE_FORECLOSURE',
      [stage.replace(/^\d+_/, '').replace(/_/g, ' ').toLowerCase(),
        auction ? `auction ${auction}` : ''].filter(Boolean).join(' — '),
      'VERIFIED', 'FORECLOSURE_STAGE');
  }

  // --- snake_case vocabulary (Broward pre-foreclosure pipeline) ----------------------------
  // `foreclosure_status` is the pipeline's own case status and `status_basis` says how it knows:
  // CLERK_VERIFIED means the operator read the docket; PUBLISHED_NOTICE means a statutory notice
  // was read but dismissal was not checked. `distress_tags` lists only what was FOUND — a
  // signal that could not be checked is absent from the list and stays absent here.
  const bStatus = cell('foreclosure_status').toUpperCase();
  if (bStatus && !titleTransferred) {
    const basis = cell('status_basis').toUpperCase();
    const sale = blankOr(cell('foreclosure_sale_date'));
    const detail = [blankOr(cell('foreclosure_status_reason')) || bStatus.toLowerCase().replace(/_/g, ' '),
      sale && bStatus === 'SALE_SCHEDULED' ? `auction ${sale}` : ''].filter(Boolean).join(' — ');
    if (bStatus === 'ACTIVE' || bStatus === 'SALE_SCHEDULED') {
      add('PRE_FORECLOSURE', detail, basis === 'CLERK_VERIFIED' ? 'VERIFIED' : 'REPORTED', 'foreclosure_status');
    } else if (bStatus === 'UNKNOWN_REQUIRES_REVIEW' || bStatus === 'BANKRUPTCY_OTHER_HOLD') {
      add('PRE_FORECLOSURE', detail, 'ESTIMATED', 'foreclosure_status');
    }
  }
  const tagEvidence: Record<string, [DistressSignalKind, EvidenceStatus, string]> = {
    ABSENTEE_OWNER: ['ABSENTEE_OWNER', 'REPORTED', 'Owner mails elsewhere (appraiser roll)'],
    '15_PLUS_YEARS_OWNED': ['LONG_TERM_OWNER', 'REPORTED', 'Owned 15+ years'],
    '10_PLUS_YEARS_OWNED': ['LONG_TERM_OWNER', 'REPORTED', 'Owned 10+ years'],
    PROBATE: ['PROBATE_INHERITED', 'REPORTED', 'Probate notice names an owner of record'],
    ESTATE: ['PROBATE_INHERITED', 'ESTIMATED', 'Estate / heirs named on the case or the roll'],
    TIRED_LANDLORD: ['TIRED_LANDLORD', 'ESTIMATED', 'INFERRED: non-homestead, absentee, 5+ years held'],
    TAX_DELINQUENT: ['TAX_DELINQUENCY', 'REPORTED', 'On the 2026 advertised delinquent-tax list'],
    CODE_VIOLATION: ['CODE_VIOLATION', 'VERIFIED', 'Open municipal code case'],
    MULTIPLE_LIENS: ['FINANCIAL_DISTRESS', 'REPORTED', 'Several lienholders named as defendants'],
    MULTIPLE_FORECLOSURE_CASES: ['FINANCIAL_DISTRESS', 'REPORTED', 'More than one foreclosure case on the parcel'],
  };
  const tagDetail = cell('distress_detail');
  for (const tag of cell('distress_tags').split('|').map((t) => t.trim().toUpperCase()).filter(Boolean)) {
    const mapped = tagEvidence[tag];
    if (!mapped) continue; // TRUST, SALE_DATE_SCHEDULED: facts about the owner or the case, not reasons
    const specific = tagDetail.split('||').map((d) => d.trim()).find((d) => d.toUpperCase().startsWith(`${tag}:`));
    add(mapped[0], specific ? specific.slice(tag.length + 1).trim() : mapped[2], mapped[1], `distress_tags:${tag}`);
  }
  if (cell('equity_status').toUpperCase() === 'MEANINGFUL_35_PLUS') {
    add('HIGH_EQUITY', `Estimated equity ${cell('estimated_equity_percent')}% (modelled debt)`, 'ESTIMATED', 'equity_status');
  }

  // Deliberately NOT derived: Homestead Status "No" on its own. It is a tax-exemption fact
  // that correlates with absentee ownership and evidences no motivation by itself, and the
  // absentee column already says the thing that matters.
  //
  // Also deliberately not derived: "Estimated Years Owned" / "Years Owned" as a NUMBER. A long
  // hold is not distress. Pairing it with absentee to invent TIRED_LANDLORD would be a guess
  // wearing a record's clothes — that signal stays something an operator records after a
  // conversation, or something a source states in its own words and signs its name to.

  // No blanket filter here on purpose: every `add` above has already refused its own input
  // when the column said nothing. A second, looser pass over the results would be one more
  // place for the "unknown is not no" rule to be got wrong. The collapse below is a different
  // operation — it removes REPETITION, never a finding.
  return oneSignalPerKind(out);
}

/** '' for a cell that only reports an absence, so `a || b` falls through to the next source. */
function blankOr(value: string): string {
  return isUnknown(value) || isNegative(value) ? '' : value.trim();
}
