// The live call-command workspace: one working state per property, and the derivation that
// turns it plus the property record into the numbers on screen.
//
// This is the module that makes the page behave as one connected system. A component never
// computes ARV, repairs, or MAO itself — it renders `DealNumbers` and calls a patch function.
// Ticking Roof, dragging a slider, and typing an assignment fee all land here, and every one
// of them re-derives the same object.

import type {
  AppConfiguration, Comp, DealWorkspaceState, Property, RepairBasis, RepairEstimate,
  ValuationInput,
} from '../domain/types';
import {
  ASSIGNMENT_FEE_DEFAULT_BP, CARRYING_COST_DEFAULT_BP, CLOSING_COST_DEFAULT_BP, GLOBAL_DEAL_DEFAULTS,
  LEGACY_ASSIGNMENT_FEE_DEFAULTS_CENTS, LEGACY_DEAL_DEFAULTS,
  calculateMAO, calculateRepairEstimate, clampCostRateBp, clampMultiplierBp,
  SECOND_CLOSING_COST_DEFAULT_BP, TRANSACTIONAL_FUNDING_FEE_DEFAULT_CENTS,
  clampRepairRateCents, resolveDealDefaults, type DealDefaults, type ExitStrategy,
  type MaoResult,
} from '../domain/dealMath';
import { applyBp } from '../domain/money';
import { listArvEstimate, readPreForeclosureFacts } from '../domain/preForeclosureFacts';
import {
  DEFAULT_UPGRADE_WEIGHT_MODEL, calculateRecommendedRepairRate, calculateUpgradeSeverity,
  normalizeUpgradeSelection, type UpgradeSelection, type UpgradeSeverity,
} from '../domain/upgradeNeeds';
import {
  conditionEffect, isCallDerivedSource, type ConditionEffect,
} from '../domain/scriptConditions';
import { valueFromComps } from '../domain/compValuation';
import { audit, touch } from '../domain/factories';
import { formatBp, formatCents } from '../domain/money';
import { repos } from '../storage/repositories/repos';
import { createWriteQueue } from '../utils/writeQueue';
import { appendTimelineEvent } from './timelineService';
import { getConfig } from './configService';

// ---------- state ----------

export function blankDealWorkspaceState(
  propertyId: string,
  defaults: DealDefaults,
  operatorId: string,
): DealWorkspaceState {
  return {
    id: propertyId,
    propertyId,
    arvOverrideCents: null,
    multiplierBp: defaults.multiplierBp,
    repairRateCentsPerSqft: defaults.repairRateCentsPerSqft,
    repairRateOverridden: false,
    // Inheriting (overridden false) means the fee is the configured % of ARV, resolved when the
    // deal is priced (D-130). This stored figure is only read once somebody types a dollar amount.
    assignmentFeeCents: 0,
    // Every deal opens as an assignment. Costing an exit nobody chose would be the same error
    // in the other direction from the one D-103 fixed.
    exitStrategy: 'WHOLESALE_ASSIGNMENT',
    secondClosingCostBp: defaults.secondClosingCostBp ?? SECOND_CLOSING_COST_DEFAULT_BP,
    transactionalFundingFeeCents:
      defaults.transactionalFundingFeeCents ?? TRANSACTIONAL_FUNDING_FEE_DEFAULT_CENTS,
    closingCostBp: defaults.closingCostBp,
    carryingCostBp: defaults.carryingCostBp,
    // A new deal is following the configured defaults until somebody says otherwise.
    assignmentFeeOverridden: false,
    closingCostOverridden: false,
    carryingCostOverridden: false,
    upgradeNeeds: {},
    upgradeNeedSources: {},
    weightModelVersion: DEFAULT_UPGRADE_WEIGHT_MODEL.version,
    ...audit(operatorId),
  };
}

/**
 * The stored state, or a fresh one built from configuration. Nothing is written here — a
 * property the operator only looked at must not gain a record.
 */
export async function loadDealWorkspaceState(
  property: Property,
  operatorId: string,
  cfg?: AppConfiguration,
): Promise<DealWorkspaceState> {
  const config = cfg ?? await getConfig();
  const defaults = resolveDealDefaults(config.dealDefaults, property.market);
  const existing = await repos.dealWorkspaceStates.get(property.id);
  if (!existing) return blankDealWorkspaceState(property.id, defaults, operatorId);
  // Records written before a range change are clamped on read rather than rejected: the
  // operator's intent survives even when the configured window moves under it.
  //
  // Whether a stored number is the operator's own or an inherited default is now recorded on
  // the record (D-075) rather than guessed from its value. `true` is theirs and is never
  // substituted; `false` is still following configuration and moves with it. Only a record
  // written before the flags existed falls back to the old guess — a value identical to the
  // pre-D-069 shipped numbers was almost certainly never typed, since D-069 shipped the same
  // day those records were made and the defaults changed with it.
  const inherits = (flag: boolean | undefined, matchesLegacy: boolean) =>
    flag === undefined ? matchesLegacy : !flag;
  const feeInherits = inherits(
    existing.assignmentFeeOverridden,
    // $15,000 (pre-D-069) and $5,000 (D-069) were both shipped flat defaults. An unflagged
    // record holding either was inherited, so it moves to the percentage with every other deal.
    LEGACY_ASSIGNMENT_FEE_DEFAULTS_CENTS.includes(existing.assignmentFeeCents),
  );
  const closingInherits = inherits(
    existing.closingCostOverridden,
    existing.closingCostBp === LEGACY_DEAL_DEFAULTS.closingCostBp,
  );
  const carryingInherits = inherits(
    existing.carryingCostOverridden,
    existing.carryingCostBp === LEGACY_DEAL_DEFAULTS.carryingCostBp,
  );
  return {
    ...blankDealWorkspaceState(property.id, defaults, operatorId),
    ...existing,
    multiplierBp: clampMultiplierBp(existing.multiplierBp),
    repairRateCentsPerSqft: clampRepairRateCents(existing.repairRateCentsPerSqft),
    assignmentFeeCents: feeInherits ? 0 : existing.assignmentFeeCents,
    assignmentFeeOverridden: !feeInherits,
    // A state predating D-040 has no cost rates. It falls to the configured defaults, not to
    // 0% — an absent field is a field nobody has answered, and reading it as "this deal has
    // no closing costs" would raise every offer on every property already in the workspace.
    closingCostBp: existing.closingCostBp === undefined || closingInherits
      ? defaults.closingCostBp : clampCostRateBp(existing.closingCostBp, defaults.closingCostBp),
    carryingCostBp: existing.carryingCostBp === undefined || carryingInherits
      ? defaults.carryingCostBp : clampCostRateBp(existing.carryingCostBp, defaults.carryingCostBp),
    // Ticks recorded under a renamed category id are carried across rather than dropped.
    upgradeNeeds: normalizeUpgradeSelection(existing.upgradeNeeds),
    upgradeNeedSources: normalizeUpgradeSelection(existing.upgradeNeedSources),
  };
}

export async function saveDealWorkspaceState(
  state: DealWorkspaceState,
  operatorId: string,
  cfg?: AppConfiguration,
): Promise<DealWorkspaceState> {
  const existing = await repos.dealWorkspaceStates.get(state.id);
  // The origin flags are settled here rather than trusted from the caller (D-075).
  //
  // A number that differs from the configured default was chosen by somebody, whether or not
  // the writer remembered to say so. Deriving it at the point of the write means the value
  // and its flag can never disagree in storage — and a disagreement would be silently
  // destructive, because the reader would discard a real number as an inherited one.
  //
  // Inference is safe here in a way it never was on read: this compares against the default
  // in force at the moment of writing, not against a number that used to be a default years
  // of deals ago. The UI still marks an explicit edit `true`, which is what preserves a
  // deliberately typed value that happens to equal the current default.
  const config = cfg ?? await getConfig();
  const property = await repos.properties.get(state.propertyId);
  const defaults = resolveDealDefaults(config.dealDefaults, property?.market ?? '');
  const origin = {
    // Explicit only (D-130): with a percentage default there is no single dollar figure a stored
    // fee could be compared against, and the UI marks every typed amount `true`.
    assignmentFeeOverridden: state.assignmentFeeOverridden === true,
    closingCostOverridden: state.closingCostOverridden === true
      || (state.closingCostBp !== undefined && state.closingCostBp !== defaults.closingCostBp),
    carryingCostOverridden: state.carryingCostOverridden === true
      || (state.carryingCostBp !== undefined && state.carryingCostBp !== defaults.carryingCostBp),
  };
  const withOrigin = { ...state, ...origin };
  const next = existing ? touch(withOrigin, operatorId) : { ...withOrigin, ...audit(operatorId) };
  await repos.dealWorkspaceStates.put(next);
  return next;
}

/**
 * Apply a patch and record it on the property timeline when it moves money.
 *
 * The Activity Feed is gone from the visible page, but the audit trail behind it is not:
 * repair-rate, multiplier, fee and ARV changes are exactly the events a later reviewer needs
 * to explain why an offer was what it was.
 */
export async function patchDealWorkspaceState(input: {
  property: Property;
  patch: Partial<DealWorkspaceState>;
  operatorId: string;
  /** Timeline summary. Omit for high-frequency edits (upgrade ticks) that log their own. */
  timelineSummary?: string;
}): Promise<DealWorkspaceState> {
  const current = await loadDealWorkspaceState(input.property, input.operatorId);
  const next = await saveDealWorkspaceState({ ...current, ...input.patch }, input.operatorId);
  if (input.timelineSummary) {
    await appendTimelineEvent({
      propertyId: input.property.id,
      operatorId: input.operatorId,
      eventType: 'FIELD_VALUE_UPDATED',
      summary: input.timelineSummary,
      linkedEntityType: 'dealWorkspaceState',
      linkedEntityId: next.id,
    });
  }
  return next;
}

// ---------- upgrade ticks ----------

/**
 * One in-flight chain per property, so read-modify-write on the tick map cannot interleave.
 *
 * Both entry points below load the whole state, change one key, and save it back. Two of
 * those overlapping loses a tick outright: answer Roof and then HVAC quickly enough and the
 * second save is built on a snapshot taken before the first landed, so Roof silently
 * disappears. The Upgrade Needs card and the call script are different components writing
 * the same map, which makes the overlap easy to hit and impossible to see.
 */
const queueUpgradeWrite = createWriteQueue();

/**
 * Tick or untick one component. Called from the Upgrade Needs card and from confirmed call
 * answers, which is why the source string is a parameter rather than a constant.
 */
export async function setUpgradeNeed(input: {
  property: Property;
  categoryId: string;
  needed: boolean;
  source: string;
  operatorId: string;
}): Promise<DealWorkspaceState> {
  return queueUpgradeWrite(input.property.id, () => setUpgradeNeedUnqueued(input));
}

/** The body of `setUpgradeNeed`, for callers already holding the property's write slot. */
async function setUpgradeNeedUnqueued(input: {
  property: Property;
  categoryId: string;
  needed: boolean;
  source: string;
  operatorId: string;
}): Promise<DealWorkspaceState> {
  const current = await loadDealWorkspaceState(input.property, input.operatorId);
  const upgradeNeeds = { ...current.upgradeNeeds, [input.categoryId]: input.needed };
  const upgradeNeedSources = { ...current.upgradeNeedSources };
  if (input.needed) upgradeNeedSources[input.categoryId] = input.source;
  else delete upgradeNeedSources[input.categoryId];
  if (!input.needed) delete upgradeNeeds[input.categoryId];

  // The recommendation always tracks the evidence. The *applied* rate only follows it while
  // the operator has not taken manual control.
  const severity = calculateUpgradeSeverity(upgradeNeeds);
  const recommended = calculateRecommendedRepairRate(severity);
  const repairRateCentsPerSqft = current.repairRateOverridden
    ? current.repairRateCentsPerSqft : recommended;

  return saveDealWorkspaceState(
    { ...current, upgradeNeeds, upgradeNeedSources, repairRateCentsPerSqft },
    input.operatorId,
  );
}

/**
 * Apply one building-system condition answer from the call script to Upgrade Needs.
 *
 * Returns what it did, so the drawer can say so where the operator is actually looking —
 * the checkbox it moved is in another column and may be behind another tab. Returns null
 * when the answer carries no signal, which is most of them.
 *
 * The asymmetry is deliberate. A "NEEDS REPAIR" answer always marks the category, but a
 * "GOOD" answer only clears a tick that this rule made: an operator who ticked Roof from the
 * listing photos has formed a judgement, and an agent saying otherwise on the phone is new
 * information for them to weigh, not grounds for the script to quietly overrule them. Their
 * tick keeps its own source and stays put.
 */
export type ConditionOutcome =
  /** The category was ticked (or re-sourced) because of this answer. */
  | 'MARKED'
  /** This answer's tick was taken back. */
  | 'CLEARED'
  /** Already ticked by this same answer; nothing written. */
  | 'ALREADY_MARKED'
  /** Ticked by the operator's own hand, so the answer was not allowed to untick it. */
  | 'KEPT_MANUAL'
  /** Not ticked to begin with; nothing to clear. */
  | 'NOT_MARKED';

export interface ConditionApplication {
  effect: ConditionEffect;
  outcome: ConditionOutcome;
  /** True only when the stored record actually changed. */
  changed: boolean;
}

export async function applyConditionAnswer(input: {
  property: Property;
  itemId: string;
  answer: unknown;
  operatorId: string;
}): Promise<ConditionApplication | null> {
  const effect = conditionEffect(input.itemId, input.answer);
  if (!effect) return null;

  // The whole decision runs inside the property's write slot. Reading "is it already ticked,
  // and who ticked it" outside the queue would answer from a snapshot that a tick landing
  // half a millisecond later invalidates — and the visible symptom is the script overruling
  // a manual tick it was supposed to protect.
  return queueUpgradeWrite(input.property.id, async () => {
    const current = await loadDealWorkspaceState(input.property, input.operatorId);
    const isTicked = !!current.upgradeNeeds[effect.categoryId];
    const source = current.upgradeNeedSources[effect.categoryId];

    if (effect.kind === 'CLEAR') {
      if (!isTicked) return { effect, outcome: 'NOT_MARKED' as const, changed: false };
      if (!isCallDerivedSource(source)) return { effect, outcome: 'KEPT_MANUAL' as const, changed: false };
      await setUpgradeNeedUnqueued({
        property: input.property, categoryId: effect.categoryId, needed: false,
        source: '', operatorId: input.operatorId,
      });
      return { effect, outcome: 'CLEARED' as const, changed: true };
    }

    // Already marked by this same answer: nothing to write, and re-saving would churn the
    // record every time the drawer re-sends an unchanged value.
    if (isTicked && source === effect.source) {
      return { effect, outcome: 'ALREADY_MARKED' as const, changed: false };
    }
    await setUpgradeNeedUnqueued({
      property: input.property, categoryId: effect.categoryId, needed: true,
      source: effect.source, operatorId: input.operatorId,
    });
    return { effect, outcome: 'MARKED' as const, changed: true };
  });
}

// ---------- derivation ----------

export interface ArvBasis {
  cents: number | null;
  /** Where the working ARV came from, in plain words for the operator. */
  label: string;
  source: 'OVERRIDE' | 'ANALYSIS_RUN' | 'OPINION' | 'COMPS' | 'LIST_ESTIMATE' | 'NONE';
  /**
   * True when the figure is a placeholder standing in for a valuation nobody has done.
   * The offer still computes from it — that is the point — but every screen showing the
   * number has to say what it is, and it must never be mistaken for evidence.
   */
  provisional?: boolean;
}

export interface DealNumbers {
  arv: ArvBasis;
  sqft: number | null;
  multiplierBp: number;
  repairRateCentsPerSqft: number;
  recommendedRepairRateCentsPerSqft: number;
  /** The floor under the recommendation — what an unassessed deal is priced at (D-114). */
  standardRepairRateCentsPerSqft: number;
  repairRateOverridden: boolean;
  repairsCents: number | null;
  /** Which figure `repairsCents` came from, and what the alternative would have been. */
  repairBasis: RepairBasisResolution;
  /** The fee deducted: the operator's dollar amount, or `assignmentFeeBp` of ARV (D-130). */
  assignmentFeeCents: number;
  assignmentFeeBp: number;
  /** True when the fee is the configured share of ARV rather than a typed amount. */
  assignmentFeeFromDefault: boolean;
  /** Basis points of ARV, resolved from the deal state or the configured default. */
  closingCostBp: number;
  carryingCostBp: number;
  /** Which exit this deal is priced for, and therefore which costs it carries. */
  exitStrategy: ExitStrategy;
  mao: MaoResult;
  severity: UpgradeSeverity;
}

export interface DealInputs {
  property: Property;
  state: DealWorkspaceState;
  /**
   * The deal defaults in force for this property's market. Absent reads as the shipped
   * global defaults — the same fallback the cost rates use — so a caller that has no config
   * still prices a deal at the standard rather than at nothing.
   */
  dealDefaults?: DealDefaults;
  /** Latest frozen analysis run's ARV, when there is one. */
  frozenArvCents: number | null;
  latestOpinion: ValuationInput | undefined;
  comps: Comp[];
  /**
   * The most recently updated `RepairEstimate` on file, when there is one. Absent means the
   * Repairs tab has never been used on this property, and the rate is the only figure there
   * is — which is the case for all but a handful of records.
   */
  latestRepairEstimate?: RepairEstimate;
  /**
   * The ARV a pre-foreclosure list estimated (D-132), read from its lead sources. The last rung:
   * every real valuation outranks it. Absent when the caller has no lead sources to hand.
   */
  listArvEstimate?: { cents: number; label: string } | null;
}

/**
 * What the offer's repair figure is, where it came from, and what else was available.
 *
 * The card reads all of it: an operator deciding whether to switch needs to see both numbers,
 * not just the one in force.
 */
export interface RepairBasisResolution {
  kind: RepairBasis;
  /** Plain words for the basis in force — "Rate x sqft", "Itemised scope". */
  label: string;
  /** The rate-derived total. Null when no square footage is recorded. */
  rateCents: number | null;
  /** The stored estimate's total. Null when no estimate is on file, or it has no total. */
  estimateCents: number | null;
  /** How the stored estimate was built, when there is one. */
  estimateMethod: RepairEstimate['method'] | null;
  /**
   * True when both figures exist and differ by more than a dollar. The card says so — two
   * repair numbers on one property is exactly the state that used to pass unremarked.
   */
  disagrees: boolean;
}

/**
 * ARV precedence: what the operator typed, then the last frozen analysis run, then the most
 * recent recorded opinion, then the comp median, and last the asking price.
 *
 * The asking-price rung is the owner's call (2026-09-03) and is a deliberate weakening of the
 * old rule that this function never guesses. The reason is that a workspace fed by bulk
 * listing imports has hundreds of properties with no comps and no opinion, and every one of
 * them showed a blank offer — which sorts, filters and triages exactly as badly as no lead at
 * all. An asking price is a real, sourced number and a defensible starting point.
 *
 * It is still not a valuation. Asking price is what a seller wants for the house as it
 * stands; ARV is what it is worth after the work. On a distressed listing those differ by the
 * whole repair budget, and this rung will read LOW. So it comes last, after every real
 * source, it is marked `provisional`, and it says what it is wherever it appears. Recording a
 * comp or an opinion silently retires it.
 */
export function deriveArv(input: DealInputs): ArvBasis {
  if (input.state.arvOverrideCents !== null) {
    return { cents: input.state.arvOverrideCents, label: 'Operator entry (this workspace)', source: 'OVERRIDE' };
  }
  if (input.frozenArvCents !== null) {
    return { cents: input.frozenArvCents, label: 'Latest frozen analysis run', source: 'ANALYSIS_RUN' };
  }
  const opinion = input.latestOpinion;
  if (opinion?.arvLikelyCents != null) {
    return {
      cents: opinion.arvLikelyCents,
      label: `Recorded ARV opinion (${opinion.method}${opinion.sourceName ? ` · ${opinion.sourceName}` : ''})`,
      source: 'OPINION',
    };
  }
  const fromComps = valueFromComps(input.comps, 'RENOVATED', input.property.sqft.value);
  if (fromComps.valueCents !== null) {
    return {
      cents: fromComps.valueCents,
      label: `Median of ${fromComps.usableComps.length} renovated comp${fromComps.usableComps.length === 1 ? '' : 's'}`,
      source: 'COMPS',
    };
  }
  // The list's own model (D-132). Below comps on purpose: a figure a list computed from the
  // appraiser's neighbourhood sales is a starting point for a call, not a valuation, and the
  // moment the operator adds a renovated comp or records an opinion, theirs wins.
  if (input.listArvEstimate) {
    return { cents: input.listArvEstimate.cents, label: input.listArvEstimate.label, source: 'LIST_ESTIMATE', provisional: true };
  }
  // The list price used to sit here, and it was the one rung of this chain that measured the
  // wrong thing (owner decision, 2026-09-12, D-115).
  //
  // Every source above answers "what is this worth REPAIRED". A distressed listing's asking
  // price answers "what is it worth as it stands, today, broken" — so deducting the cost of
  // the repairs from it charged the property for its condition twice. The error was invisible
  // while repairs defaulted to $0 and produced an offer that was too high; the $40 standard
  // (D-114) turned it into an offer that was far too low. Both were wrong, and only one looked
  // it.
  //
  // Nothing replaces it. A property with no comps, no opinion and no frozen run now reports no
  // ARV and no offer, which is true, and the capture path exists to make that state short:
  // comparable sales come off a sold search in one click.
  return {
    cents: null,
    label: 'No ARV yet — add renovated comps or record an opinion',
    source: 'NONE',
  };
}

/**
 * Two figures differing by less than a dollar are the same figure. Rounding between a rate
 * times a square footage and a sum of line items should not raise a disagreement.
 */
const REPAIR_AGREEMENT_TOLERANCE_CENTS = 100;

/**
 * Which repair figure this deal uses, and what the other one says.
 *
 * `RATE` unless the operator has explicitly chosen otherwise — an absent `repairBasis` is
 * every deal written before the field existed, and reading it as RATE is what keeps their
 * offers at the number they were priced with.
 */
export function resolveRepairBasis(
  state: DealWorkspaceState,
  rateCents: number | null,
  estimate: RepairEstimate | undefined,
): RepairBasisResolution {
  const estimateCents = estimate?.totalCents ?? null;
  const kind: RepairBasis = state.repairBasis === 'ESTIMATE' ? 'ESTIMATE' : 'RATE';
  const usingEstimate = kind === 'ESTIMATE' && estimateCents !== null;
  return {
    kind,
    label: usingEstimate
      ? (estimate!.method === 'ITEMIZED' ? 'Itemised scope' : 'Stored rate estimate')
      : 'Rate x sqft',
    rateCents,
    estimateCents,
    estimateMethod: estimate?.method ?? null,
    disagrees: rateCents !== null && estimateCents !== null
      && Math.abs(rateCents - estimateCents) > REPAIR_AGREEMENT_TOLERANCE_CENTS,
  };
}

/** The latest estimate on file for a property — the one the basis can point at. */
export function latestRepairEstimateFor(
  estimates: RepairEstimate[], propertyId: string,
): RepairEstimate | undefined {
  return estimates
    .filter((r) => r.propertyId === propertyId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

/** The single derivation every card on the page reads from. */
export function deriveDealNumbers(input: DealInputs): DealNumbers {
  const { state, property } = input;
  const arv = deriveArv(input);
  const sqft = property.sqft.value;
  const severity = calculateUpgradeSeverity(state.upgradeNeeds ?? {});
  const recommendedRepairRateCentsPerSqft = calculateRecommendedRepairRate(severity);
  /**
   * The standard rate, and what it is for (owner-set 2026-09-12, D-114).
   *
   * A deal used to open at $0/sqft, because the rate was purely the Upgrade Needs
   * recommendation and nothing ticked scores zero. That is honest about evidence and useless
   * before a call: the MAO it produced was the highest the formula can return, off an
   * assessment nobody had done.
   *
   * So the standard rate is a FLOOR, not a starting point that assessment overwrites. The
   * applied rate is whichever is higher, and the consequences are deliberate in both
   * directions: a deal is priced for a quick offer the moment it is opened, and assessment
   * can only make the repair deduction WORSE, never quietly better. A property that really is
   * lighter than standard needs the operator to drag the slider, which is a deliberate act
   * rather than a side effect of half-finishing a checklist.
   *
   * Still derived rather than stored, for the reason it always was: a stored rate left behind
   * by an earlier weight model, shown next to a recommendation it no longer matches with no
   * override badge to explain the gap, is the one way this card could lie.
   */
  const standardRepairRateCentsPerSqft = clampRepairRateCents(
    (input.dealDefaults ?? GLOBAL_DEAL_DEFAULTS).repairRateCentsPerSqft,
  );
  const repairRateCentsPerSqft = state.repairRateOverridden
    ? clampRepairRateCents(state.repairRateCentsPerSqft)
    : Math.max(standardRepairRateCentsPerSqft, recommendedRepairRateCentsPerSqft);
  const rateCents = calculateRepairEstimate({ ratePerSqftCents: repairRateCentsPerSqft, sqft });
  const repairBasis = resolveRepairBasis(state, rateCents, input.latestRepairEstimate);
  // An ESTIMATE basis with no usable total falls back to the rate rather than pricing the
  // deal at nothing: a missing number is not a finding of zero repairs.
  const repairs = repairBasis.kind === 'ESTIMATE' && repairBasis.estimateCents !== null
    ? repairBasis.estimateCents
    : rateCents;
  const closingCostBp = clampCostRateBp(state.closingCostBp ?? CLOSING_COST_DEFAULT_BP, CLOSING_COST_DEFAULT_BP);
  const carryingCostBp = clampCostRateBp(state.carryingCostBp ?? CARRYING_COST_DEFAULT_BP, CARRYING_COST_DEFAULT_BP);
  // The exit decides whether the double-close stack applies at all. An assignment — which is
  // every deal that has not been told otherwise, including every deal written before D-103 —
  // passes nothing, so `calculateMAO` deducts nothing and the number is unchanged.
  const exitStrategy: ExitStrategy = state.exitStrategy === 'DOUBLE_CLOSE'
    ? 'DOUBLE_CLOSE' : 'WHOLESALE_ASSIGNMENT';
  const doubleClose = exitStrategy === 'DOUBLE_CLOSE';
  // The fee: a dollar amount the operator typed, or the configured share of ARV (D-130). With no
  // ARV there is no share to take, and MAO is already null for the same reason.
  const assignmentFeeBp = (input.dealDefaults ?? GLOBAL_DEAL_DEFAULTS).assignmentFeeBp ?? ASSIGNMENT_FEE_DEFAULT_BP;
  const assignmentFeeFromDefault = state.assignmentFeeOverridden !== true;
  const assignmentFeeCents = assignmentFeeFromDefault
    ? (arv.cents !== null && arv.cents > 0 ? applyBp(arv.cents, assignmentFeeBp) : 0)
    : Math.max(0, Math.round(state.assignmentFeeCents));
  const mao = calculateMAO({
    arvCents: arv.cents,
    multiplierBp: state.multiplierBp,
    repairsCents: repairs,
    assignmentFeeCents,
    closingCostBp,
    carryingCostBp,
    secondClosingCostBp: doubleClose
      ? (state.secondClosingCostBp ?? SECOND_CLOSING_COST_DEFAULT_BP) : 0,
    transactionalFundingFeeCents: doubleClose
      ? (state.transactionalFundingFeeCents ?? TRANSACTIONAL_FUNDING_FEE_DEFAULT_CENTS) : 0,
  });
  return {
    arv,
    sqft,
    multiplierBp: state.multiplierBp,
    repairRateCentsPerSqft,
    recommendedRepairRateCentsPerSqft,
    standardRepairRateCentsPerSqft,
    repairRateOverridden: !!state.repairRateOverridden,
    repairsCents: repairs,
    repairBasis,
    assignmentFeeCents,
    assignmentFeeBp,
    assignmentFeeFromDefault,
    closingCostBp,
    carryingCostBp,
    exitStrategy,
    mao,
    severity,
  };
}

/** One-line audit summary of a cost-rate change, for the timeline. */
export function costRateChangeSummary(
  label: 'Closing costs' | 'Carrying costs', fromBp: number, toBp: number,
): string {
  return `${label} ${formatBp(fromBp)} → ${formatBp(toBp)} of ARV`;
}

/** One-line audit summary of a repair-rate change, for the timeline. */
export function repairRateChangeSummary(
  fromCents: number, toCents: number, overridden: boolean,
): string {
  return `Repair rate ${formatCents(fromCents, true)}/sqft → ${formatCents(toCents, true)}/sqft`
    + (overridden ? ' (manual override of the Upgrade Needs recommendation)' : ' (Upgrade Needs recommendation)');
}

export type { UpgradeSelection };

/** Shared saved-page calculation for email/offer preparation; no independent formula. */
export async function loadSavedDealNumbers(property: Property, operatorId: string): Promise<DealNumbers | null> {
  if (property.propertyType === 'LAND') return null;
  const [state, runs, opinions, comps, estimates, config, leadSources] = await Promise.all([
    loadDealWorkspaceState(property, operatorId), repos.analysisRuns.getAll(), repos.valuationInputs.getAll(),
    repos.comps.getAll(), repos.repairEstimates.getAll(), getConfig(), repos.propertyLeadSources.getAll(),
  ]);
  return deriveDealNumbers({ property, state,
    listArvEstimate: listArvEstimate(readPreForeclosureFacts(leadSources.filter((s) => s.propertyId === property.id))),
    dealDefaults: resolveDealDefaults(config.dealDefaults, property.market),
    latestRepairEstimate: latestRepairEstimateFor(estimates, property.id),
    frozenArvCents: runs.filter(r=>r.propertyId===property.id).sort((a,b)=>b.runNumber-a.runNumber)[0]?.selectedArvCents ?? null,
    latestOpinion: opinions.filter(v=>v.propertyId===property.id && v.arvLikelyCents!==null).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0],
    comps: comps.filter(c=>c.propertyId===property.id),
  });
}
