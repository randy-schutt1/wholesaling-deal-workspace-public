// The three-column call command centre.
//
// This component owns the live deal state and the derivation, and hands each card a slice of
// it plus a callback. That is what makes the page behave as one system rather than seven
// widgets: ticking Roof in the middle column and dragging the ARV multiplier on the right
// both land in `patch`, both re-derive `numbers`, and every card re-renders from the same
// object in the same frame.
//
// Column order is the owner's (2026-09-02): the evidence chain — Upgrade Needs, then the
// Repair Estimate it produces — occupies the wide middle column, with the resulting
// economics beside it on the right. Tasks / Next Action is not here: it moved into the page
// header (owner, 2026-09-02), where it is visible on every tab and sits beside the button
// that starts the call it is asking for.
//
//   Upgrade Needs → recommended $/sqft → repair estimate → Deal Analysis repairs → MAO
//
// Nothing in that chain waits for a Save button.

import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppConfiguration, Comp, Contact, DealWorkspaceState, FollowUpTask, Property,
  PropertyContactRole, ValuationInput,
} from '../../../domain/types';
import type { UpgradeCategory } from '../../../domain/upgradeNeeds';
import {
  costRateChangeSummary, deriveDealNumbers, latestRepairEstimateFor, loadDealWorkspaceState,
  repairRateChangeSummary, saveDealWorkspaceState, setUpgradeNeed,
} from '../../../services/dealWorkspaceService';
import {
  calculateRecommendedRepairRate, calculateUpgradeSeverity,
} from '../../../domain/upgradeNeeds';
import { resolveDealDefaults } from '../../../domain/dealMath';
import { formatBp, formatCents } from '../../../domain/money';
import { useQuery } from '../../../app/hooks';
import { repos } from '../../../storage/repositories/repos';
import { appendTimelineEvent } from '../../../services/timelineService';
import { appendOfferEvent } from '../../../services/analysisService';
import KeyFactsCard from './KeyFactsCard';
import MotivationCard from './MotivationCard';
import ContactsCard, { type ContactEntry } from './ContactsCard';
import DealAnalysisCard from './DealAnalysisCard';
import ComparableSalesCard from './ComparableSalesCard';
import RepairEstimateCard from './RepairEstimateCard';
import UpgradeNeedsCard from './UpgradeNeedsCard';
import PropertyNotes from './PropertyNotes';
import PropertyRealtorsCard from './PropertyRealtorsCard';
import PreForeclosureCard from './PreForeclosureCard';
import { preForeclosureFactsForProperty } from '../../../services/distressService';
import { listArvEstimate } from '../../../domain/preForeclosureFacts';
import { CompModal } from '../tabs/CompsArvTab';
import { setCompBasis } from '../../../services/compCaptureService';

export interface WorkspaceCallbacks {
  onEditProperty: () => void;
  onOpenAnalysis: () => void;
  onOpenRepairs: () => void;
  onOpenComps: () => void;
  onAddContact: () => void;
  onEditContact: (entry: ContactEntry) => void;
  onCallContact: (entry: ContactEntry) => void;
  onEmailContact: (entry: ContactEntry, email: string) => void;
  onScheduleContactFollowUp: (entry: ContactEntry) => void;
  onStartCall: () => void;
  onAddTask: () => void;
  onCompleteTask: (task: FollowUpTask) => void;
  onViewTasks: () => void;
  /** A box ticked or unticked by hand in Upgrade Needs, for the script's offer scope. */
  onUpgradeToggled?: (categoryId: string, needed: boolean) => void;
}

export default function DealWorkspace({
  property, config, operatorId, contacts, notesSignal, upgradeSignal, callbacks,
}: {
  property: Property;
  config: AppConfiguration;
  operatorId: string;
  contacts: ContactEntry[];
  /** Bumped by the parent when an external write (a call summary) changes property.notes. */
  notesSignal: number;
  /** Bumped when a call-script answer writes an Upgrade Need behind this card's back. */
  upgradeSignal: number;
  callbacks: WorkspaceCallbacks;
}) {
  const [state, setState] = useState<DealWorkspaceState | null>(null);
  const [error, setError] = useState('');
  const [addingComp, setAddingComp] = useState(false);

  // Load per property, and again whenever the parent says the record changed underneath us.
  // Still not a live query: a refetch on every unrelated store write would stamp over slider
  // positions the operator is mid-drag. `upgradeSignal` only moves when a script answer has
  // actually written a tick, which cannot happen in the same gesture as a drag.
  useEffect(() => {
    let cancelled = false;
    loadDealWorkspaceState(property, operatorId, config)
      .then((s) => { if (!cancelled) setState(s); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [property.id, upgradeSignal]);

  const { data: comps } = useQuery(async () =>
    (await repos.comps.getAll()).filter((c) => c.propertyId === property.id),
  [property.id], ['comps']);

  // The stored repair estimate the Repairs tab writes. The offer may be built from it instead
  // of the slider rate; either way the card has to be able to show both.
  const { data: repairEstimate } = useQuery(async () =>
    latestRepairEstimateFor(await repos.repairEstimates.getAll(), property.id) ?? null,
  [property.id], ['repairEstimates']);

  const { data: arvSources } = useQuery(async () => {
    const runs = (await repos.analysisRuns.getAll())
      .filter((r) => r.propertyId === property.id)
      .sort((a, b) => b.runNumber - a.runNumber);
    const opinions = (await repos.valuationInputs.getAll())
      .filter((v) => v.propertyId === property.id && v.arvLikelyCents !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      frozenArvCents: runs[0]?.selectedArvCents ?? null,
      latestOpinion: opinions[0] as ValuationInput | undefined,
    };
  }, [property.id], ['analysisRuns', 'valuationInputs']);

  // What a pre-foreclosure list said (D-132): the card reads it, and its ARV estimate is the last
  // rung of the ARV chain so a list lead opens with an offer instead of a blank.
  const { data: preForeclosure } = useQuery(
    () => preForeclosureFactsForProperty(property.id), [property.id], ['propertyLeadSources'],
  );

  // The offer actually made, beside the offer the numbers allow. Latest outbound offer or
  // counter wins; an inbound counter from the seller is their number, not ours.
  const { data: offerMade } = useQuery(async () => {
    const offers = (await repos.offerEvents.getAll())
      .filter((o) => o.propertyId === property.id && o.direction === 'OUTBOUND' && (o.kind === 'OFFER' || o.kind === 'COUNTER'))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    return offers[0] ?? null;
  }, [property.id], ['offerEvents']);

  /**
   * A date-only day becomes a timestamp at local midday (D-105).
   *
   * Midday rather than midnight so that the day survives the conversion into the operator's
   * configured timezone — which is what `dayKey` uses to decide which day an offer counts on.
   * Midnight would land on the wrong side of the boundary for any timezone offset at all.
   */
  const stampFor = useCallback((madeOn: string): string | undefined => {
    if (!madeOn) return undefined;
    const when = new Date(`${madeOn}T12:00:00`);
    return Number.isFinite(when.getTime()) ? when.toISOString() : undefined;
  }, []);

  const recordOffer = useCallback(async (amountCents: number, madeOn: string) => {
    const owner = contacts.find((e) => e.role.role === 'SELLER' || e.role.isPrimary) ?? contacts[0];
    await appendOfferEvent({
      propertyId: property.id, direction: 'OUTBOUND', channel: 'VERBAL', kind: 'OFFER', amountCents,
      terms: { earnestMoneyCents: null, dueDiligenceDays: null, closingDate: '', closingTimeframeDays: null,
        financingType: '', closingCompany: '', additionalTerms: '', contingencies: '' },
      analysisRunId: '', recommendedOfferId: '', contactId: owner?.contact.id ?? '',
      statusOrResponse: 'Recorded from Deal Analysis', operatorId,
      occurredAt: stampFor(madeOn),
    });
  }, [property.id, contacts, operatorId, stampFor]);

  /**
   * They refused to hear a number. Recorded where the offer would have been made, with no
   * amount — because there was none — and counted separately from offers (D-104).
   */
  const recordPreemptiveRejection = useCallback(async (madeOn: string) => {
    const owner = contacts.find((e) => e.role.role === 'SELLER' || e.role.isPrimary) ?? contacts[0];
    await appendOfferEvent({
      propertyId: property.id, direction: 'OUTBOUND', channel: 'VERBAL',
      kind: 'PREEMPTIVE_REJECTION', amountCents: 0,
      terms: { earnestMoneyCents: null, dueDiligenceDays: null, closingDate: '', closingTimeframeDays: null,
        financingType: '', closingCompany: '', additionalTerms: '', contingencies: '' },
      analysisRunId: '', recommendedOfferId: '', contactId: owner?.contact.id ?? '',
      statusOrResponse: 'Refused to hear an offer before one was presented',
      operatorId,
      occurredAt: stampFor(madeOn),
    });
  }, [property.id, contacts, operatorId, stampFor]);

  const defaults = useMemo(
    () => resolveDealDefaults(config.dealDefaults, property.market),
    [config.dealDefaults, property.market],
  );

  const numbers = useMemo(() => {
    if (!state) return null;
    return deriveDealNumbers({
      property,
      state,
      dealDefaults: defaults,
      frozenArvCents: arvSources?.frozenArvCents ?? null,
      latestOpinion: arvSources?.latestOpinion,
      comps: comps ?? [],
      latestRepairEstimate: repairEstimate ?? undefined,
      listArvEstimate: preForeclosure ? listArvEstimate(preForeclosure) : null,
    });
  }, [property, state, defaults, arvSources, comps, repairEstimate, preForeclosure]);

  /** Optimistic local update + persist. The UI must move with the slider, not after it. */
  const patch = useCallback(async (
    changes: Partial<DealWorkspaceState>,
    timelineSummary?: string,
  ) => {
    if (!state) return;
    const next = { ...state, ...changes };
    setState(next);
    try {
      await saveDealWorkspaceState(next, operatorId);
      if (timelineSummary) {
        await appendTimelineEvent({
          propertyId: property.id, operatorId, eventType: 'FIELD_VALUE_UPDATED',
          summary: timelineSummary, linkedEntityType: 'dealWorkspaceState', linkedEntityId: next.id,
        });
      }
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [state, operatorId, property.id]);

  const toggleUpgrade = useCallback(async (category: UpgradeCategory, needed: boolean) => {
    if (!state) return;
    // Mirror the service's rule locally so the dial and the rate move with the click.
    const upgradeNeeds = { ...state.upgradeNeeds };
    const upgradeNeedSources = { ...state.upgradeNeedSources };
    if (needed) {
      upgradeNeeds[category.id] = true;
      upgradeNeedSources[category.id] = 'Operator';
    } else {
      delete upgradeNeeds[category.id];
      delete upgradeNeedSources[category.id];
    }
    const recommended = calculateRecommendedRepairRate(calculateUpgradeSeverity(upgradeNeeds));
    setState({
      ...state,
      upgradeNeeds,
      upgradeNeedSources,
      repairRateCentsPerSqft: state.repairRateOverridden ? state.repairRateCentsPerSqft : recommended,
    });
    try {
      await setUpgradeNeed({ property, categoryId: category.id, needed, source: 'Operator', operatorId });
      setError('');
      callbacks.onUpgradeToggled?.(category.id, needed);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [state, property, operatorId, callbacks]);

  const saveNotes = useCallback(async (notes: string) => {
    const fresh = await repos.properties.getOrThrow(property.id);
    await repos.properties.put({ ...fresh, notes, updatedAt: new Date().toISOString(), updatedBy: operatorId });
  }, [property.id, operatorId]);

  if (error && !state) return <div className="notice error" role="alert">{error}</div>;
  if (!state || !numbers) return <p className="muted">Loading deal workspace…</p>;

  return (
    <div className="deal-grid">
      {error && <div className="notice error deal-grid-error" role="alert">{error}</div>}

      <div className="deal-col deal-col-left">
        {/* Keyed on the property so a half-typed inline edit is flushed against the record
            it was typed into, not the one the operator has just walked to. */}
        <KeyFactsCard key={property.id} property={property} numbers={numbers}
          operatorId={operatorId} onEdit={callbacks.onEditProperty} />
        {/* Directly under the facts and above the contacts, because it answers the question
            that comes between them: this is the house, this is why they might sell, now here
            is who to call about it (D-102). */}
        <MotivationCard property={property} operatorId={operatorId} />
        {preForeclosure && Object.keys(preForeclosure).length > 0 && (
          <PreForeclosureCard facts={preForeclosure} />
        )}
        <ContactsCard
          entries={contacts}
          operatorId={operatorId}
          propertyDnc={property.doNotContact}
          onCall={callbacks.onCallContact}
          onEmail={callbacks.onEmailContact}
          onEdit={callbacks.onEditContact}
          onAdd={callbacks.onAddContact}
          onFollowUp={callbacks.onScheduleContactFollowUp}
        />
        {/* The agents on this deal sit under Contacts because that is the same question —
            who do I call — asked of the other side of the relationship graph. Contacts are
            people attached to this transaction; Realtors are canonical records that outlive
            it, so this card references them rather than duplicating a name and a number. */}
        <PropertyRealtorsCard propertyId={property.id} />
      </div>

      <div className="deal-col deal-col-center">
        <UpgradeNeedsCard
          selection={state.upgradeNeeds}
          sources={state.upgradeNeedSources}
          severity={numbers.severity}
          recommendedRateCents={numbers.recommendedRepairRateCentsPerSqft}
          standardRateCents={numbers.standardRepairRateCentsPerSqft}
          onToggle={(category, needed) => void toggleUpgrade(category, needed)}
        />
        {/* Directly beneath Upgrade Needs, because it is the same act: the ticks above are
            the evidence, this is the dollar figure they produce. Split apart, the operator
            had to look away from the checkboxes to see what a click had just done to the
            repair line. */}
        <RepairEstimateCard
          numbers={numbers}
          onOpenRepairs={callbacks.onOpenRepairs}
          onRateChange={(cents) => void patch(
            { repairRateCentsPerSqft: cents, repairRateOverridden: true },
            repairRateChangeSummary(state.repairRateCentsPerSqft, cents, true),
          )}
          onUseRecommended={() => {
            // Clearing the override hands the rate back to the derivation, which floors the
            // recommendation at the standard — so the number stored and the number reported
            // must be that floored value, not the raw recommendation it may sit below.
            const applied = Math.max(
              numbers.standardRepairRateCentsPerSqft,
              numbers.recommendedRepairRateCentsPerSqft,
            );
            void patch(
              { repairRateCentsPerSqft: applied, repairRateOverridden: false },
              repairRateChangeSummary(state.repairRateCentsPerSqft, applied, false),
            );
          }}
          onBasisChange={(basis) => void patch(
            { repairBasis: basis },
            basis === 'ESTIMATE'
              ? 'Offer now uses the stored repair estimate rather than the rate'
              : 'Offer now uses the rate x sqft rather than the stored repair estimate',
          )}
        />
        <PropertyNotes
          key={`${property.id}:${notesSignal}`}
          propertyId={property.id}
          notes={property.notes}
          onSave={saveNotes}
        />
      </div>

      <div className="deal-col deal-col-right">
        <DealAnalysisCard
          numbers={numbers}
          defaultMultiplierBp={defaults.multiplierBp}
          offerMade={offerMade ?? null}
          onRecordOffer={recordOffer}
          onRecordPreemptiveRejection={recordPreemptiveRejection}
          onOpenAnalysis={callbacks.onOpenAnalysis}
          onMultiplierChange={(bp) => void patch(
            { multiplierBp: bp },
            `ARV multiplier ${formatBp(state.multiplierBp)} → ${formatBp(bp)}`,
          )}
          onArvChange={(cents) => void patch(
            { arvOverrideCents: cents },
            `Working ARV set to ${cents === null ? 'auto' : formatCents(cents)} in the call workspace`,
          )}
          onFeeChange={(cents) => void (cents === null
            ? patch(
              { assignmentFeeOverridden: false },
              `Estimated assignment fee ${formatCents(numbers.assignmentFeeCents)} → default ${numbers.assignmentFeeBp / 100}% of ARV`,
            )
            : patch(
              { assignmentFeeCents: cents, assignmentFeeOverridden: true },
              `Estimated assignment fee ${formatCents(numbers.assignmentFeeCents)} → ${formatCents(cents)}`,
            ))}
          onClosingCostChange={(bp) => void patch(
            { closingCostBp: bp, closingCostOverridden: true },
            costRateChangeSummary('Closing costs', numbers.closingCostBp, bp),
          )}
          onExitStrategyChange={(exit) => void patch(
            { exitStrategy: exit },
            `Priced as ${exit === 'DOUBLE_CLOSE' ? 'a double close' : 'an assignment'}`,
          )}
          onCarryingCostChange={(bp) => void patch(
            { carryingCostBp: bp, carryingCostOverridden: true },
            costRateChangeSummary('Carrying costs', numbers.carryingCostBp, bp),
          )}
        />
        <ComparableSalesCard comps={comps ?? []} property={property} onViewAll={callbacks.onOpenComps}
          onAdd={() => setAddingComp(true)}
          onSetBasis={(comp, basis) => void setCompBasis(comp, basis, operatorId)} />
        {addingComp && (
          <CompModal propertyId={property.id} operatorId={operatorId} onClose={() => setAddingComp(false)} />
        )}
        {/* Matched buyers moved to the Disposition mode (D-080). The eye-line that kept it
            here — the ARV, repairs and fee it is scored against — travelled with it as a
            read-only strip above the card, rather than being lost to the move. */}
      </div>
    </div>
  );
}

export type { ContactEntry, Comp, Contact, PropertyContactRole };
