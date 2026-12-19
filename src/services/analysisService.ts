// Analysis runs, recommendations and offer events (spec §7.3, §7.4, §9).

import type {
  AnalysisRun, DealStructure, OfferChannel, OfferEvent, OfferKind, OfferTerms, Property, Provenance,
  RecommendedOffer, ScenarioCell,
} from '../domain/types';
import { computeMatrix } from '../domain/calculator';
import { audit, touch } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import { getConfig } from './configService';
import { appendTimelineEvent } from './timelineService';
import { WorkflowRuleError } from './propertyService';
import { formatCents } from '../domain/money';
import { nowIso, uuid } from '../utils/util';

export class LandAnalysisBlockedError extends Error {
  constructor() {
    super(
      'This property is LAND. The house repair/ARV offer model must not be used for land. ' +
      'Land requires a separate feasibility and valuation workflow (planned for a future ' +
      'release); analysis is blocked for this record.',
    );
  }
}

export function assertHouseAnalysisAllowed(property: Property): void {
  if (property.propertyType === 'LAND') throw new LandAnalysisBlockedError();
}

export async function saveAnalysisRun(input: {
  propertyId: string;
  selectedArvCents: number;
  arvProvenance: Provenance;
  arvValuationInputId: string;
  selectedSqft: number;
  sqftProvenance: Provenance;
  selectedCell: { multiplierBp: number; repairRateCentsPerSqft: number } | null;
  customCells?: ScenarioCell[];
  /** Deducted from every cell. Defaults to 0 — the pre-2026-09-01 two-term formula. */
  assignmentFeeCents?: number;
  warnings?: string[];
  unresolvedInputs?: string[];
  operatorId: string;
}): Promise<AnalysisRun> {
  const property = await repos.properties.getOrThrow(input.propertyId);
  assertHouseAnalysisAllowed(property);
  const cfg = await getConfig();
  const assignmentFeeCents = Math.max(0, Math.round(input.assignmentFeeCents ?? 0));
  const matrix = computeMatrix(input.selectedArvCents, input.selectedSqft, cfg.calculator, assignmentFeeCents);
  const cells = [...matrix.cells, ...(input.customCells ?? [])];
  if (input.selectedCell) {
    const found = cells.find(
      (c) => c.multiplierBp === input.selectedCell!.multiplierBp
        && c.repairRateCentsPerSqft === input.selectedCell!.repairRateCentsPerSqft,
    );
    if (!found) throw new WorkflowRuleError('Selected cell is not part of this run.');
  }
  const existing = (await repos.analysisRuns.getAll()).filter((r) => r.propertyId === input.propertyId);
  const run: AnalysisRun = {
    id: uuid(),
    propertyId: input.propertyId,
    runNumber: existing.reduce((m, r) => Math.max(m, r.runNumber), 0) + 1,
    selectedArvCents: input.selectedArvCents,
    arvProvenance: input.arvProvenance,
    arvValuationInputId: input.arvValuationInputId,
    selectedSqft: input.selectedSqft,
    sqftProvenance: input.sqftProvenance,
    multiplierOptionsBp: matrix.multiplierOptionsBp,
    repairRateOptionsCents: matrix.repairRateOptionsCents,
    assignmentFeeCents,
    cells,
    selectedCell: input.selectedCell,
    recommendedOfferId: '',
    configurationVersion: cfg.configurationVersion,
    warnings: input.warnings ?? [],
    unresolvedInputs: input.unresolvedInputs ?? [],
    frozen: true, // immutable from the moment it is saved
    ...audit(input.operatorId),
  };
  await repos.analysisRuns.put(run);
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'ANALYSIS_RUN_SAVED',
    summary: `Analysis run #${run.runNumber} saved — ARV ${formatCents(run.selectedArvCents)} (${run.arvProvenance.evidenceStatus}), ${run.selectedSqft} sqft (${run.sqftProvenance.evidenceStatus}), assignment fee ${formatCents(assignmentFeeCents)}`,
    linkedEntityType: 'analysisRun', linkedEntityId: run.id,
  });
  return run;
}

export async function saveRecommendation(input: {
  propertyId: string;
  analysisRunId: string;
  selectedFormulaOfferCents: number | null;
  recommendedAmountCents: number;
  overrideReason: string;
  rationale: string;
  risks: string;
  reviewStatus: 'DRAFT' | 'REVIEWED';
  fullEconomicsNotes: string;
  operatorId: string;
}): Promise<RecommendedOffer> {
  if (!input.rationale.trim()) throw new WorkflowRuleError('A recommendation requires a rationale.');
  if (!Number.isInteger(input.recommendedAmountCents) || input.recommendedAmountCents <= 0) {
    throw new WorkflowRuleError('A recommended offer must be a positive dollar amount (only calculated formula results may be negative).');
  }
  // The linked run must belong to this property, and a claimed formula offer must be a
  // cell of that frozen run — a recommendation cannot cite analysis it did not come from.
  if (input.analysisRunId) {
    const run = await repos.analysisRuns.getOrThrow(input.analysisRunId);
    if (run.propertyId !== input.propertyId) {
      throw new WorkflowRuleError('The linked analysis run belongs to a different property.');
    }
    if (input.selectedFormulaOfferCents !== null
      && !run.cells.some((c) => c.formulaOfferCents === input.selectedFormulaOfferCents)) {
      throw new WorkflowRuleError('The selected formula offer does not match any cell of the linked analysis run.');
    }
  }
  const differs = input.selectedFormulaOfferCents !== null
    && input.recommendedAmountCents !== input.selectedFormulaOfferCents;
  if (differs && !input.overrideReason.trim()) {
    throw new WorkflowRuleError(
      `The recommended amount (${formatCents(input.recommendedAmountCents)}) differs from the selected formula offer (${formatCents(input.selectedFormulaOfferCents)}). An override reason is required; both values stay visible.`,
    );
  }
  const rec: RecommendedOffer = {
    id: uuid(),
    propertyId: input.propertyId,
    analysisRunId: input.analysisRunId,
    selectedFormulaOfferCents: input.selectedFormulaOfferCents,
    recommendedAmountCents: input.recommendedAmountCents,
    overrideReason: differs ? input.overrideReason : '',
    rationale: input.rationale,
    risks: input.risks,
    reviewStatus: input.reviewStatus,
    fullEconomicsNotes: input.fullEconomicsNotes,
    ...audit(input.operatorId),
  };
  await repos.recommendedOffers.put(rec);
  // Pointer update only — history (prior recommendations) is preserved.
  const property = await repos.properties.getOrThrow(input.propertyId);
  await repos.properties.put(touch({ ...property, currentRecommendedOfferId: rec.id }, input.operatorId));
  if (input.analysisRunId) {
    const run = await repos.analysisRuns.get(input.analysisRunId);
    if (run && !run.recommendedOfferId) {
      // Linking the recommendation id is the one guard-permitted post-freeze annotation.
      await repos.analysisRuns.put({ ...run, recommendedOfferId: rec.id });
    }
  }
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'RECOMMENDATION_SAVED',
    summary: `Recommended offer saved: ${formatCents(rec.recommendedAmountCents)}${rec.overrideReason ? ` (override of ${formatCents(rec.selectedFormulaOfferCents)}: ${rec.overrideReason})` : ''}`,
    linkedEntityType: 'recommendedOffer', linkedEntityId: rec.id,
  });
  return rec;
}

export async function appendOfferEvent(input: {
  propertyId: string;
  direction: 'OUTBOUND' | 'INBOUND';
  channel: OfferChannel;
  kind: OfferKind;
  amountCents: number;
  terms: OfferTerms;
  analysisRunId: string;
  recommendedOfferId: string;
  contactId: string;
  statusOrResponse: string;
  operatorId: string;
  occurredAt?: string;
  dealStructure?: DealStructure;
}): Promise<OfferEvent> {
  // A pre-emptive rejection is the one event here with no amount — they refused to hear a
  // number, so there is none (D-104). Every other kind still requires a positive one.
  // This guard rejected it outright when D-104 shipped, which made the button throw.
  const isPreemptive = input.kind === 'PREEMPTIVE_REJECTION';
  if (isPreemptive) {
    if (input.amountCents !== 0) {
      throw new WorkflowRuleError('A pre-emptive rejection has no offer amount.');
    }
  } else if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new WorkflowRuleError('An offer amount must be a positive dollar amount.');
  }

  /**
   * When the offer was actually made, which is not always when it was typed in (D-105).
   *
   * Recording Saturday's offers on Sunday morning used to stamp them Sunday, so Saturday read
   * zero and a met daily goal looked missed. A date in the future is refused: an offer that has
   * not happened yet is not an offer.
   */
  if (input.occurredAt) {
    const when = new Date(input.occurredAt);
    if (!Number.isFinite(when.getTime())) {
      throw new WorkflowRuleError('That is not a real date.');
    }
    // A day of slack, so a clock a few hours ahead of the operator's timezone is not an error.
    if (when.getTime() > Date.now() + 86_400_000) {
      throw new WorkflowRuleError('An offer cannot be dated in the future.');
    }
  }
  const event: OfferEvent = {
    id: uuid(),
    propertyId: input.propertyId,
    direction: input.direction,
    channel: input.channel,
    kind: input.kind,
    amountCents: input.amountCents,
    terms: input.terms,
    analysisRunId: input.analysisRunId,
    recommendedOfferId: input.recommendedOfferId,
    contactId: input.contactId,
    statusOrResponse: input.statusOrResponse,
    // Omitted stays omitted. An offer nobody was asked about is unstated, not an assignment.
    ...(input.dealStructure ? { dealStructure: input.dealStructure } : {}),
    occurredAt: input.occurredAt ?? nowIso(),
    operatorId: input.operatorId,
    ...audit(input.operatorId),
  };
  await repos.offerEvents.put(event); // append-only
  await appendTimelineEvent({
    propertyId: input.propertyId, operatorId: input.operatorId, eventType: 'OFFER_EVENT',
    summary: isPreemptive
      ? 'Refused to hear an offer before one was presented'
      : `${input.direction === 'OUTBOUND' ? 'Offer' : 'Counter/response'} ${input.kind} (${input.channel}): ${formatCents(input.amountCents)}`,
    occurredAt: event.occurredAt,
    linkedEntityType: 'offerEvent', linkedEntityId: event.id,
  });
  // Stage bookkeeping: first outbound offer moves active pre-offer stages to OFFER_MADE.
  const property = await repos.properties.getOrThrow(input.propertyId);
  if (input.direction === 'OUTBOUND' && input.kind === 'OFFER'
    && ['RESEARCH', 'READY_TO_CALL', 'CONTACT_ATTEMPTED', 'CONTACTED', 'QUALIFIED', 'ANALYSIS'].includes(property.stage)) {
    const { changeStage } = await import('./propertyService');
    await changeStage(property.id, 'OFFER_MADE', input.operatorId);
  }
  return event;
}
