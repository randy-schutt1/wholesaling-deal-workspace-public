// Applies the owner-requested Zillow/Redfin research packet to the current Zillow workspace.
// The packet is validated before mutation, backed up first, and rolled back on failure.

import type { Comp, Provenance, RepairEstimate, ValuationInput } from '../domain/types';
import { audit, touch } from '../domain/factories';
import { normalizedAddressKey } from '../domain/normalize';
import { repos } from '../storage/repositories/repos';
import { createBackup, restoreBackup, serializeBackup } from '../storage/backup/backup';
import { notifyAll } from '../storage/notify';
import { appendTimelineEvent } from './timelineService';
import { currentOperatorId, updateConfig } from './configService';
import { saveAnalysisRun, saveRecommendation } from './analysisService';
import { downloadTextFile, nowIso, uuid } from '../utils/util';
import { toSafeExternalUrl } from '../utils/url';

export const RESEARCH_REFERENCE = 'zillow-redfin-research-2026-08-31';
export const RESEARCH_AUDIT_REFERENCE = 'comp-methodology-audit-2026-09-01';
const OBSERVED_AT = '2026-08-31T12:00:00.000Z';

interface ResearchComp {
  address: string; city: string; zip: string; price: number; beds: number | null;
  baths: number | null; sqft: number; ppsf: number; distanceMiles: number | null; url: string;
}

interface ResearchProperty {
  order: number; address: string; city: string; zip: string; beds: number; baths: number;
  sqft: number; year: number; type: string; asking: number; condition: 'Light' | 'Medium' | 'Heavy';
  roofAdder: number; subjectZillowUrl: string; subjectMatch: boolean; arv: number;
  arvPpsf: number; arvConfidence: 'LOW' | 'MEDIUM'; repairRate: number; repairs: number;
  assignmentFee: number; mao: number; redfinActivePpsf: number | null; redfinActiveCount: number;
  arvNote?: string; comps: ResearchComp[];
}

interface ResearchPacket { asOf: string; methodology: Record<string, string>; properties: ResearchProperty[] }

export interface ResearchEnrichmentStatus {
  appliedProperties: number;
  totalProperties: number;
  complete: boolean;
}

export interface ResearchAuditStatus {
  auditedProperties: number;
  excludedComps: number;
  complete: boolean;
}

export async function getResearchEnrichmentStatus(): Promise<ResearchEnrichmentStatus> {
  const valuations = await repos.valuationInputs.getAll();
  const appliedProperties = new Set(
    valuations.filter((v) => v.sourceUrlOrReference === RESEARCH_REFERENCE).map((v) => v.propertyId),
  ).size;
  return { appliedProperties, totalProperties: 28, complete: appliedProperties === 28 };
}

export async function getResearchAuditStatus(): Promise<ResearchAuditStatus> {
  const [valuations, comps] = await Promise.all([repos.valuationInputs.getAll(), repos.comps.getAll()]);
  const auditedProperties = new Set(
    valuations.filter((v) => v.sourceUrlOrReference === RESEARCH_AUDIT_REFERENCE).map((v) => v.propertyId),
  ).size;
  const excludedComps = comps.filter((c) => c.sourceName === 'Zillow preliminary recently-sold candidate'
    && c.inclusionReason.startsWith('Excluded from ARV — sale date')).length;
  return { auditedProperties, excludedComps, complete: auditedProperties === 28 };
}

async function loadPacket(): Promise<ResearchPacket> {
  const response = await fetch(`${import.meta.env.BASE_URL}workspaces/zillow-wholesale-research-2026-08-31.json`);
  if (!response.ok) throw new Error('The research packet could not be loaded. Current data is untouched.');
  const packet = await response.json() as ResearchPacket;
  if (packet.asOf !== '2026-08-31' || packet.properties?.length !== 28
    || packet.properties.some((p) => p.comps?.length !== 3 || !p.arv || !p.repairs || !p.mao)) {
    throw new Error('The research packet failed validation. Current data is untouched.');
  }
  return packet;
}

export async function applyResearchEnrichment(): Promise<ResearchEnrichmentStatus> {
  const [packet, properties, existing, operatorId] = await Promise.all([
    loadPacket(), repos.properties.getAll(), repos.valuationInputs.getAll(), currentOperatorId(),
  ]);
  if (existing.some((v) => v.sourceUrlOrReference === RESEARCH_REFERENCE)) {
    throw new Error('This research packet has already been applied to at least one property. No duplicates were added.');
  }

  const propertyByKey = new Map(properties.map((p) => [p.normalizedAddressKey, p]));
  const matched = packet.properties.map((item) => ({
    item,
    property: propertyByKey.get(normalizedAddressKey(item.address, item.zip, '')),
  }));
  const missing = matched.filter((x) => !x.property).map((x) => x.item.address);
  if (properties.length !== 28 || missing.length > 0) {
    throw new Error(`Research requires the 28-property Zillow workspace. Missing matches: ${missing.join(', ') || 'none'}, current property count: ${properties.length}.`);
  }

  const pre = await createBackup();
  downloadTextFile(`wdw-before-research-${nowIso().replace(/[:.]/g, '-')}.json`, serializeBackup(pre));
  try {
    for (const { item, property } of matched) {
      if (!property) continue; // fully validated above
      const baseProv: Provenance = {
        evidenceStatus: 'REPORTED',
        sourceName: 'Zillow recently-sold search via connected Zillow app',
        sourceUrlOrReference: RESEARCH_REFERENCE,
        observedAt: OBSERVED_AT,
        enteredBy: operatorId,
        notes: 'Connector did not expose sale date or renovated condition. Verify MLS/title record and physical comparability before offering.',
      };
      // Fill in the subject's listing link only when the record has none — never overwrite
      // a URL the operator already recorded.
      const subjectUrl = toSafeExternalUrl(item.subjectZillowUrl);
      if (subjectUrl && !toSafeExternalUrl(property.listingUrl)) {
        await repos.properties.put(touch({ ...property, listingUrl: subjectUrl }, operatorId));
      }

      const compIds: string[] = [];
      for (const [index, source] of item.comps.entries()) {
        const included = item.order !== 20;
        const comp: Comp = {
          id: uuid(), propertyId: property.id, address: `${source.address}, ${source.city}, FL ${source.zip}`,
          distanceMiles: source.distanceMiles, saleDate: '', salePriceCents: source.price * 100,
          sqft: source.sqft, beds: source.beds, baths: source.baths, features: '',
          adjustmentsNotes: `Reported $${source.ppsf}/sqft. Sale date and renovation condition unavailable.`,
          included,
          inclusionReason: included
            ? `Closest same-ZIP, similar-size Zillow recently-sold result (rank ${index + 1}).`
            : 'Research context only; insufficient same-type multifamily set for ARV.',
          listingUrl: toSafeExternalUrl(source.url) ?? '',
          // The connector exposed no renovation condition, so neither headline value may
          // claim these — the operator tags them after checking each listing.
          compBasis: 'UNKNOWN',
          ...baseProv, sourceUrlOrReference: source.url, ...audit(operatorId),
        };
        await repos.comps.put(comp);
        compIds.push(comp.id);
        await appendTimelineEvent({
          propertyId: property.id, operatorId, eventType: 'FIELD_VALUE_UPDATED',
          summary: `Research comp added: ${source.address} (${baseProv.evidenceStatus}; sale date/condition unresolved)`,
          linkedEntityType: 'comp', linkedEntityId: comp.id,
        });
      }

      const adjustedValues = item.comps.map((c) => c.ppsf * item.sqft);
      const valuationProv: Provenance = {
        evidenceStatus: 'ESTIMATED', sourceName: 'Zillow comp research model',
        sourceUrlOrReference: RESEARCH_REFERENCE, observedAt: OBSERVED_AT, enteredBy: operatorId,
        notes: item.arvNote || 'Median reported sale price per sqft from three selected results; sale dates and renovated condition unavailable.',
      };
      const valuation: ValuationInput = {
        id: uuid(), propertyId: property.id, method: item.order === 20 ? 'OPERATOR_ESTIMATE' : 'COMPS',
        arvLowCents: item.order === 20 ? null : Math.round(Math.min(...adjustedValues) / 1000) * 100_000,
        arvLikelyCents: item.arv * 100,
        arvHighCents: item.order === 20 ? null : Math.round(Math.max(...adjustedValues) / 1000) * 100_000,
        compIds: item.order === 20 ? [] : compIds,
        confidence: item.arvConfidence,
        ...valuationProv, ...audit(operatorId),
      };
      await repos.valuationInputs.put(valuation);
      await appendTimelineEvent({
        propertyId: property.id, operatorId, eventType: 'FIELD_VALUE_UPDATED',
        summary: `Research ARV opinion added: $${item.arv.toLocaleString()} (${item.arvConfidence}; ESTIMATED)`,
        linkedEntityType: 'valuationInput', linkedEntityId: valuation.id,
      });

      const baseRehabCents = item.repairs * 100 - item.roofAdder * 100;
      const repair: RepairEstimate = {
        id: uuid(), propertyId: property.id, method: 'ITEMIZED', sqftValue: item.sqft,
        sqftSourceNote: `${property.sqft.evidenceStatus}: ${property.sqft.sourceName || 'imported list'}`,
        ratePerSqftCents: null,
        lineItems: [
          { id: uuid(), category: 'Scenario rehab', description: `$${item.repairRate}/sqft × ${item.sqft} sqft including 10% contingency`, amountCents: baseRehabCents },
          ...(item.roofAdder ? [{ id: uuid(), category: 'Roof allowance', description: 'Existing workbook roof adder; verify roof age and scope', amountCents: item.roofAdder * 100 }] : []),
        ],
        contingencyPct: null, totalCents: item.repairs * 100,
        estimatorName: 'Scenario model — not a contractor bid',
        evidenceStatus: 'ESTIMATED', sourceName: 'Condition-tier repair model',
        sourceUrlOrReference: RESEARCH_REFERENCE, observedAt: OBSERVED_AT, enteredBy: operatorId,
        notes: 'Platform-aligned $35/$45/$50 per sqft assumption. Verify through walkthrough, photos, systems ages, permits, and contractor scope.',
        ...audit(operatorId),
      };
      await repos.repairEstimates.put(repair);
      await appendTimelineEvent({
        propertyId: property.id, operatorId, eventType: 'FIELD_VALUE_UPDATED',
        summary: `Research repair estimate added: $${item.repairs.toLocaleString()} (ESTIMATED; not a contractor bid)`,
        linkedEntityType: 'repairEstimate', linkedEntityId: repair.id,
      });

      const sqftProv: Provenance = {
        evidenceStatus: property.sqft.evidenceStatus,
        sourceName: property.sqft.sourceName,
        sourceUrlOrReference: property.sqft.sourceUrlOrReference,
        observedAt: property.sqft.observedAt,
        enteredBy: property.sqft.enteredBy || operatorId,
        notes: property.sqft.notes,
      };
      const run = await saveAnalysisRun({
        propertyId: property.id, selectedArvCents: item.arv * 100,
        arvProvenance: valuationProv, arvValuationInputId: valuation.id,
        selectedSqft: item.sqft, sqftProvenance: sqftProv,
        selectedCell: { multiplierBp: 7000, repairRateCentsPerSqft: item.repairRate * 100 },
        warnings: [
          'ARV is estimated; comp sale dates and renovated condition were not available from the connector.',
          'Selected matrix cell excludes the separate 10% contingency, roof allowance, and assignment fee.',
          'Repair estimate is not a contractor bid.',
        ],
        unresolvedInputs: ['Verify comp sale dates and condition', 'Verify roof/HVAC/permits', 'Confirm buyer economics and assignment fee'],
        operatorId,
      });
      const selectedFormula = run.cells.find((c) => c.multiplierBp === 7000 && c.repairRateCentsPerSqft === item.repairRate * 100)?.formulaOfferCents ?? null;
      await saveRecommendation({
        propertyId: property.id, analysisRunId: run.id, selectedFormulaOfferCents: selectedFormula,
        recommendedAmountCents: item.mao * 100,
        overrideReason: 'Adjusted for 10% repair contingency, roof allowance where applicable, and $15,000 target assignment fee; these are outside the selected matrix cell.',
        rationale: '70% of estimated comp-based ARV less the research repair estimate and a $15,000 target assignment fee.',
        risks: 'Comp dates and renovated condition unresolved; repairs are a scenario, not a bid; title, permits, liens, occupancy, buyer demand, and assignment legality/economics remain unverified.',
        reviewStatus: 'DRAFT',
        fullEconomicsNotes: `ARV $${item.arv.toLocaleString()}; repairs $${item.repairs.toLocaleString()}; target assignment fee $${item.assignmentFee.toLocaleString()}; resulting acquisition ceiling $${item.mao.toLocaleString()}. Redfin active cross-check: ${item.redfinActivePpsf ? `$${item.redfinActivePpsf}/sqft (${item.redfinActiveCount} candidates)` : 'unavailable'}.`,
        operatorId,
      });
    }
    await updateConfig({ lastBackupAt: nowIso() });
    notifyAll();
    return getResearchEnrichmentStatus();
  } catch (error) {
    await restoreBackup(pre);
    notifyAll();
    throw error;
  }
}

/**
 * A conservative, non-destructive evidence audit of the preliminary research packet.
 * Historical comps, ARV opinions, runs, and recommendations remain intact.  The audit
 * removes only their eligibility for a new ARV because the packet itself did not carry
 * verifiable sale dates or condition evidence, and clears the current recommendation
 * pointer so an earlier draft cannot be mistaken for a current acquisition ceiling.
 */
export async function applyResearchEvidenceAudit(): Promise<ResearchAuditStatus> {
  const [properties, existingComps, existingVals, operatorId] = await Promise.all([
    repos.properties.getAll(), repos.comps.getAll(), repos.valuationInputs.getAll(), currentOperatorId(),
  ]);
  if (properties.length !== 28) {
    throw new Error(`Evidence audit requires the 28-property Zillow workspace; found ${properties.length}. Current data is untouched.`);
  }
  if (existingVals.some((v) => v.sourceUrlOrReference === RESEARCH_AUDIT_REFERENCE)) {
    throw new Error('The September 1 evidence audit has already been applied. No duplicate audit records were added.');
  }
  // One historical property deliberately retained three context comps without linking
  // them to its prior valuation. Audit all 84 preliminary candidate records, not only
  // the 81 referenced by historical ValuationInput.compIds.
  const historicalCompIds = new Set(existingComps.filter((c) =>
    c.sourceName === 'Zillow recently-sold search via connected Zillow app').map((c) => c.id));
  if (historicalCompIds.size !== 81 && historicalCompIds.size !== 84) {
    throw new Error(`Expected 81 or 84 preliminary comp records, found ${historicalCompIds.size}. Current data is untouched.`);
  }

  const pre = await createBackup();
  downloadTextFile(`wdw-before-comp-audit-${nowIso().replace(/[:.]/g, '-')}.json`, serializeBackup(pre));
  try {
    for (const comp of existingComps.filter((c) => historicalCompIds.has(c.id))) {
      await repos.comps.put(touch({
        ...comp,
        included: false,
        sourceName: 'Zillow preliminary recently-sold candidate',
        evidenceStatus: 'REPORTED',
        observedAt: nowIso(),
        inclusionReason: 'Excluded from ARV — sale date and condition were not verified in the preliminary packet; re-check source record and physical comparability before use.',
        adjustmentsNotes: `${comp.adjustmentsNotes} September 1 audit: preserved as a candidate only; not eligible for the current ARV.`,
      }, operatorId));
    }
    for (const property of properties) {
      const valuation: ValuationInput = {
        id: uuid(), propertyId: property.id, method: 'OTHER', arvLowCents: null,
        arvLikelyCents: null, arvHighCents: null, compIds: [], confidence: 'LOW',
        evidenceStatus: 'UNKNOWN', sourceName: 'September 1 comparable-sales evidence audit',
        sourceUrlOrReference: RESEARCH_AUDIT_REFERENCE, observedAt: nowIso(), enteredBy: operatorId,
        notes: 'No current ARV selected. The preserved August 31 draft used preliminary candidate records without verified sale dates and condition comparability. Obtain at least two strong, date-verified, arm\'s-length closed-sale comps before creating a new ARV opinion or acquisition ceiling.',
        ...audit(operatorId),
      };
      await repos.valuationInputs.put(valuation);
      await repos.properties.put(touch({ ...property, currentRecommendedOfferId: '' }, operatorId));
      await appendTimelineEvent({
        propertyId: property.id, operatorId, eventType: 'CORRECTION',
        summary: 'Comparable-sales audit completed: 3 preliminary candidates excluded from current ARV; new ARV/acquisition ceiling withheld pending verified comps.',
        linkedEntityType: 'valuationInput', linkedEntityId: valuation.id,
      });
    }
    await updateConfig({ lastBackupAt: nowIso() });
    notifyAll();
    return getResearchAuditStatus();
  } catch (error) {
    await restoreBackup(pre);
    notifyAll();
    throw error;
  }
}
