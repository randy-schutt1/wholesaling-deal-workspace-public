/**
 * Reference demo set for the Properties screen — eight fictional records that exercise
 * every column the master property database can show.
 *
 * Why it exists: the workspace's other datasets are early-stage leads, so Est. Offer,
 * Est. Fee and ARV are legitimately blank on most rows. That is honest, but it makes the
 * page impossible to evaluate — you cannot judge a triage table whose triage columns are
 * all em dashes. This set carries a property through to a reviewed offer so the whole row
 * populates.
 *
 * Everything written here is FICTIONAL and stamped as such: every sourced value carries
 * `sourceName: 'Fictional demo data'`, and the derived numbers come from the same services
 * the real records use rather than being hard-coded into the row. Nothing is presented as
 * observed. Addresses, owners and prices are invented (spec §2.1 item 17, NFR-004).
 *
 * The assignment fee is derived, not stored: `propertyListService` computes it as the
 * as-is comp value less the reviewed offer. To make a row show a $15,000 fee we seed one
 * as-is comparable whose price-per-square-foot, applied to the subject's own square
 * footage, lands on offer + fee. That is the real calculation running on real records —
 * not a display value smuggled in.
 */

import type {
  Comp, Property, PropertyType, RecommendedOffer, RepairEstimate, Stage, ValuationInput,
} from '../domain/types';
import { audit, blankProvenance, newContact, newProperty, sourced } from '../domain/factories';
import { linkContact, saveProperty } from '../services/propertyService';
import { repos } from '../storage/repositories/repos';
import { nowIso, uuid } from '../utils/util';

const SOURCE_NOTE = 'Fictional demo data — not an observed value.';

/** One row of the reference set, in the units the screen displays. */
interface Spec {
  address1: string;
  city: string;
  state: string;
  zip: string;
  county: string;
  owner: [first: string, last: string];
  stage: Stage;
  propertyType: PropertyType;
  source: string;
  /** Whole dollars — converted to cents on write. */
  asking: number;
  offer: number | null;
  fee: number | null;
  arv: number | null;
  repair: number | null;
  sqft: number;
  beds: number;
  baths: number;
  yearBuilt: number;
  daysOnMarket: number | null;
  /** Original list price in whole dollars, when the listing has been reduced. */
  originalPrice?: number;
  remarks: string;
  /** Hours since the record was last touched, so "Last Updated" reads realistically. */
  updatedHoursAgo: number;
}

const SPECS: Spec[] = [
  {
    address1: '1001 Example Ave', city: 'Demoville', state: 'FL', zip: '33400',
    county: 'Palm Beach', owner: ['John', 'Smith'], stage: 'READY_TO_CALL',
    propertyType: 'SINGLE_FAMILY', source: 'Zillow',
    asking: 95_000, offer: 65_000, fee: 15_000, arv: 150_000, repair: 32_000,
    sqft: 1_000, beds: 3, baths: 2, yearBuilt: 1974, daysOnMarket: 12,
    remarks: 'Estate sale, sold as-is. Investor special, cash only. Needs work throughout.',
    updatedHoursAgo: 3,
  },
  {
    address1: '2205 Pine Rd', city: 'Lake Worth', state: 'FL', zip: '33461',
    county: 'Palm Beach', owner: ['Mary', 'Johnson'], stage: 'ANALYSIS',
    propertyType: 'SINGLE_FAMILY', source: 'Redfin',
    asking: 105_000, offer: 72_000, fee: 18_000, arv: 160_000, repair: 28_500,
    sqft: 1_200, beds: 3, baths: 2, yearBuilt: 1968, daysOnMarket: 18,
    originalPrice: 119_000,
    remarks: 'Motivated seller, bring all offers. Handyman opportunity, TLC needed.',
    updatedHoursAgo: 4,
  },
  {
    address1: '712 Palm St', city: 'Lake Worth', state: 'FL', zip: '33460',
    county: 'Palm Beach', owner: ['Robert', 'Davis'], stage: 'FOLLOW_UP',
    propertyType: 'SINGLE_FAMILY', source: 'Direct Mail',
    asking: 130_000, offer: 91_000, fee: 11_000, arv: 175_000, repair: 24_000,
    sqft: 1_450, beds: 4, baths: 2, yearBuilt: 1981, daysOnMarket: 26,
    remarks: 'Owner relocating. Roof replaced 2021, interior dated.',
    updatedHoursAgo: 22,
  },
  {
    address1: '428 Lake Ave', city: 'Lake Worth', state: 'FL', zip: '33460',
    county: 'Palm Beach', owner: ['Linda', 'Brown'], stage: 'CONTACTED',
    propertyType: 'SINGLE_FAMILY', source: 'Cold Call',
    // Deliberately unanalysed: this row is the em-dash case the UI must handle gracefully.
    asking: 150_000, offer: null, fee: null, arv: null, repair: null,
    sqft: 1_600, beds: 4, baths: 3, yearBuilt: 1990, daysOnMarket: 9,
    remarks: 'Spoke with owner briefly; asked to call back after the holidays.',
    updatedHoursAgo: 29,
  },
  {
    address1: '3320 Kirk Rd', city: 'West Palm Beach', state: 'FL', zip: '33406',
    county: 'Palm Beach', owner: ['William', 'Wilson'], stage: 'OFFER_MADE',
    propertyType: 'SINGLE_FAMILY', source: 'Driving for Dollars',
    asking: 110_000, offer: 70_000, fee: 14_000, arv: 165_000, repair: 35_000,
    sqft: 1_100, beds: 3, baths: 2, yearBuilt: 1972, daysOnMarket: 15,
    originalPrice: 124_900,
    remarks: 'Contractor special. Vacant, boarded rear window. Cash only.',
    updatedHoursAgo: 96,
  },
  {
    address1: '902 Lake Worth Rd', city: 'Lake Worth', state: 'FL', zip: '33461',
    county: 'Palm Beach', owner: ['Patricia', 'Miller'], stage: 'FOLLOW_UP',
    propertyType: 'SINGLE_FAMILY', source: 'Referral',
    asking: 98_000, offer: 64_000, fee: 12_000, arv: 148_000, repair: 26_000,
    sqft: 950, beds: 2, baths: 1, yearBuilt: 1962, daysOnMarket: 7,
    remarks: 'Seller wants a quick close. As-is, no repairs.',
    updatedHoursAgo: 120,
  },
  {
    address1: '1650 Ocean Dr', city: 'Riviera Beach', state: 'FL', zip: '33404',
    county: 'Palm Beach', owner: ['Thomas', 'Anderson'], stage: 'OFFER_MADE',
    propertyType: 'SINGLE_FAMILY', source: 'Probate',
    asking: 120_000, offer: 78_000, fee: 16_000, arv: 170_000, repair: 30_000,
    sqft: 1_300, beds: 3, baths: 2, yearBuilt: 1979, daysOnMarket: 3,
    remarks: 'Probate sale. Personal representative appointed. Investment opportunity.',
    updatedHoursAgo: 144,
  },
  {
    address1: '305 4th Ave N', city: 'Lake Worth Beach', state: 'FL', zip: '33460',
    county: 'Palm Beach', owner: ['Barbara', 'Taylor'], stage: 'OFFER_MADE',
    propertyType: 'SINGLE_FAMILY', source: 'Code Violation',
    asking: 115_000, offer: 75_000, fee: 17_500, arv: 162_500, repair: 27_500,
    sqft: 1_250, beds: 3, baths: 2, yearBuilt: 1958, daysOnMarket: null,
    remarks: 'Open code violation on the detached garage. Owner motivated to resolve.',
    updatedHoursAgo: 168,
  },
];

const dollars = (n: number) => Math.round(n * 100);

function isoHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

function demoProvenance(operatorId: string) {
  return {
    ...blankProvenance(operatorId),
    evidenceStatus: 'ESTIMATED' as const,
    sourceName: 'Fictional demo data',
    observedAt: nowIso(),
    notes: SOURCE_NOTE,
  };
}

/**
 * Writes the eight reference records. Idempotent by address: running it twice does not
 * duplicate a row, so the Settings button is safe to press again.
 */
export async function seedReferenceProperties(operatorId: string): Promise<{ added: number; skipped: number }> {
  const existing = await repos.properties.getAll();
  const seen = new Set(existing.map((p) => `${p.address1.toLowerCase()}|${p.zip}`));
  const prov = demoProvenance(operatorId);
  let added = 0;
  let skipped = 0;

  for (const spec of SPECS) {
    if (seen.has(`${spec.address1.toLowerCase()}|${spec.zip}`)) { skipped++; continue; }

    const property: Property = newProperty(operatorId, {
      address1: spec.address1, city: spec.city, state: spec.state, zip: spec.zip,
      county: spec.county, propertyType: spec.propertyType, source: spec.source,
      stage: spec.stage,
      askingPriceCents: sourced(dollars(spec.asking), prov, 'USD cents'),
      sqft: sourced(spec.sqft, prov, 'sqft'),
      beds: sourced(spec.beds, prov),
      baths: sourced(spec.baths, prov),
      yearBuilt: sourced(spec.yearBuilt, prov),
      occupancyStatus: sourced(spec.remarks.toLowerCase().includes('vacant') ? 'VACANT' : 'UNKNOWN', prov),
      market: 'Palm Beach County',
      campaign: 'Reference demo',
      notes: SOURCE_NOTE,
      tags: ['demo'],
    });
    const saved = await saveProperty(property, operatorId, true);

    await linkContact({
      propertyId: saved.id,
      contact: newContact(operatorId, {
        firstName: spec.owner[0], lastName: spec.owner[1],
        phones: [{ label: 'Mobile', number: '(555) 010-0000' }],
        emails: [{ label: 'Primary', email: 'owner@example.invalid' }],
        preferredChannel: 'PHONE',
        provenance: prov,
        notes: SOURCE_NOTE,
      }),
      role: 'SELLER',
      isPrimary: true,
      operatorId,
    });

    // Listing record: supplies Days on Market, the price-drop columns, and the remarks the
    // investor-keyword filter reads.
    if (spec.daysOnMarket !== null || spec.originalPrice) {
      await repos.listingRecords.put({
        id: uuid(), propertyId: saved.id, listingUrl: '', listingSource: spec.source,
        mlsOrReferenceId: '', listingAgentContactId: '',
        originalPriceCents: dollars(spec.originalPrice ?? spec.asking),
        currentPriceCents: dollars(spec.asking),
        status: 'Active', daysOnMarket: spec.daysOnMarket,
        priceHistory: spec.originalPrice
          ? [{ priceCents: dollars(spec.originalPrice), date: isoHoursAgo(spec.daysOnMarket ? spec.daysOnMarket * 24 : 720), note: 'Original list price' }]
          : [],
        remarks: spec.remarks,
        ...prov,
        ...audit(operatorId),
      });
    }

    if (spec.arv !== null) {
      const valuation: ValuationInput = {
        id: uuid(), propertyId: saved.id, method: 'OPERATOR_ESTIMATE',
        arvLowCents: null, arvLikelyCents: dollars(spec.arv), arvHighCents: null,
        compIds: [], confidence: 'LOW',
        ...prov,
        ...audit(operatorId),
      };
      await repos.valuationInputs.put(valuation);
    }

    if (spec.repair !== null) {
      const repair: RepairEstimate = {
        id: uuid(), propertyId: saved.id, method: 'RATE_PER_SQFT',
        sqftValue: spec.sqft, sqftSourceNote: SOURCE_NOTE,
        ratePerSqftCents: Math.round(dollars(spec.repair) / spec.sqft),
        lineItems: [], contingencyPct: null, totalCents: dollars(spec.repair),
        estimatorName: 'Fictional demo data',
        ...prov,
        ...audit(operatorId),
      };
      await repos.repairEstimates.put(repair);
    }

    if (spec.offer !== null) {
      const recommended: RecommendedOffer = {
        id: uuid(), propertyId: saved.id, analysisRunId: '',
        selectedFormulaOfferCents: dollars(spec.offer),
        recommendedAmountCents: dollars(spec.offer),
        overrideReason: '',
        rationale: 'Fictional demo figure for interface evaluation. Not a reviewed offer.',
        risks: SOURCE_NOTE,
        reviewStatus: 'DRAFT',
        fullEconomicsNotes: SOURCE_NOTE,
        ...audit(operatorId),
      };
      await repos.recommendedOffers.put(recommended);
      await repos.properties.put({
        ...saved, currentRecommendedOfferId: recommended.id,
        updatedAt: isoHoursAgo(spec.updatedHoursAgo), updatedBy: operatorId,
      });

      // One as-is comparable, sized to the subject, so the derived assignment fee lands on
      // the intended figure through the ordinary comp valuation path.
      if (spec.fee !== null) {
        const comp: Comp = {
          id: uuid(), propertyId: saved.id,
          address: `Nearby as-is sale near ${spec.address1}`,
          distanceMiles: 0.4, saleDate: isoHoursAgo(45 * 24),
          salePriceCents: dollars(spec.offer + spec.fee),
          sqft: spec.sqft, beds: spec.beds, baths: spec.baths,
          features: 'Unrenovated, sold as-is',
          adjustmentsNotes: SOURCE_NOTE,
          included: true, inclusionReason: 'Fictional demo comparable',
          listingUrl: '', compBasis: 'AS_IS',
          ...prov,
          ...audit(operatorId),
        };
        await repos.comps.put(comp);
      }
    } else {
      await repos.properties.put({
        ...saved, updatedAt: isoHoursAgo(spec.updatedHoursAgo), updatedBy: operatorId,
      });
    }

    seen.add(`${spec.address1.toLowerCase()}|${spec.zip}`);
    added++;
  }

  return { added, skipped };
}

/** Row count this seed writes, for messaging before it runs. */
export const REFERENCE_PROPERTY_COUNT = SPECS.length;
