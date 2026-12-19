/**
 * Fictional realtor demo data (spec §2.1 item 17, NFR-004).
 *
 * No real agents, brokerages, licence numbers, phone numbers or email addresses. Every phone
 * number is in the 555 range and every domain is `.invalid`, which is reserved by RFC 2606
 * and can never resolve — a seed record can therefore never cause a real person to be
 * contacted by mistake.
 *
 * The set is deliberately uneven: some agents have full working preferences and some have
 * almost none, because that is what a real agent database looks like after a month of use,
 * and it is the state the "Unknown" handling has to look right in.
 */

import type { Realtor, RealtorPropertyRelationshipType } from '../domain/types';
import { newRealtor } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import {
  appendRealtorActivity, linkRealtorToProperty, resolveBrokerage,
} from '../services/realtorService';

interface RealtorSpec {
  first: string;
  last: string;
  display: string;
  brokerage: string;
  license: string;
  status: Realtor['status'];
  agentTypes: Realtor['agentTypes'];
  specialties: Realtor['specialties'];
  markets: string[];
  zips: string[];
  propertyTypes: Realtor['propertyTypes'];
  dealTypes: Realtor['dealTypes'];
  minPrice: number | null;
  maxPrice: number | null;
  phone: string;
  officePhone: string;
  email: string;
  officeEmail: string;
  website: string;
  assistant: string;
  bestTime: string;
  preferred: Realtor['preferredContactMethod'];
  respondsBy: Realtor['respondsBestBy'];
  deals: number | null;
  responseHours: number | null;
  leadSource: string;
  coverageNotes: string;
  notes: string;
  /** Only the preferences this agent has actually been asked about. */
  preferences: Partial<Realtor['preferences']>;
}

const SPECS: RealtorSpec[] = [
  {
    first: 'Sarah', last: 'Mitchell', display: 'Sarah Mitchell Realty',
    brokerage: 'Mitchell Realty Group', license: 'SL0000001', status: 'PREFERRED',
    agentTypes: ['LISTING_AGENT'],
    specialties: ['LISTING', 'INVESTOR', 'RESIDENTIAL'],
    markets: ['Palm Beach County', 'Broward County', 'Treasure Coast'],
    zips: ['33461', '33460', '33406'],
    propertyTypes: ['SINGLE_FAMILY', 'MULTI_FAMILY'],
    dealTypes: ['ON_MARKET', 'OFF_MARKET_REFERRAL'],
    minPrice: 9_000_000, maxPrice: 45_000_000,
    phone: '(555) 555-0142', officePhone: '(555) 555-0100',
    email: 'sarah@example.invalid', officeEmail: 'office@example.invalid',
    website: 'example.invalid', assistant: 'Jenna Lee', bestTime: '9am – 6pm',
    preferred: ['TEXT', 'EMAIL'], respondsBy: ['TEXT', 'EMAIL'],
    deals: 18, responseHours: 2.4, leadSource: 'MLS Listing',
    coverageNotes: 'Strong in coastal and inland areas of PBC and Broward.',
    notes: 'Demo record (fictional). Investor-friendly agent for Palm Beach County listings. '
      + 'Responds quickly by text. Comfortable with fixer opportunities and cash buyers. Good '
      + 'source for on-market leads and agent relationships.',
    preferences: {
      investorFriendly: 'YES', cashBuyersOkay: 'YES', assignmentsFamiliar: 'YES',
      fixerUppersOkay: 'YES', mlsOnly: 'NO', prefersFastClosings: 'YES',
      openToAsIsDeals: 'YES', canProvideComps: 'YES', hasInvestorBuyers: 'YES',
    },
  },
  {
    first: 'Devon', last: 'Reyes', display: 'Coastal Key Realty Group',
    brokerage: 'Coastal Key Realty', license: 'SL0000002', status: 'ACTIVE',
    agentTypes: ['LISTING_AGENT'],
    specialties: ['LISTING', 'INVESTOR'],
    markets: ['Palm Beach County'],
    zips: ['33401', '33405'],
    propertyTypes: ['SINGLE_FAMILY'],
    dealTypes: ['ON_MARKET'],
    minPrice: 12_000_000, maxPrice: 60_000_000,
    phone: '(555) 555-0143', officePhone: '',
    email: 'devon@example.invalid', officeEmail: '',
    website: '', assistant: '', bestTime: 'Weekday mornings',
    preferred: ['CALL'], respondsBy: ['CALL'],
    deals: 6, responseHours: 5, leadSource: 'Referral',
    coverageNotes: 'Coastal Palm Beach; does not work inland.',
    notes: 'Demo record (fictional). Reliable on-market source, slower to reply than most.',
    preferences: {
      investorFriendly: 'YES', cashBuyersOkay: 'YES', fixerUppersOkay: 'YES',
      mlsOnly: 'YES', assignmentsFamiliar: 'UNKNOWN',
    },
  },
  {
    first: 'Marcus', last: 'Alvarez', display: 'Marcus Alvarez, EXP Realty',
    brokerage: 'EXP Demo Brokerage', license: 'SL0000003', status: 'ACTIVE',
    agentTypes: ['BUYER_AGENT'],
    specialties: ['BUYER', 'RESIDENTIAL'],
    markets: ['Broward County'],
    zips: ['33301', '33311'],
    propertyTypes: ['CONDO', 'SINGLE_FAMILY'],
    dealTypes: ['ON_MARKET'],
    minPrice: null, maxPrice: 30_000_000,
    phone: '(555) 555-0144', officePhone: '',
    email: 'marcus@example.invalid', officeEmail: '',
    website: '', assistant: '', bestTime: '',
    preferred: ['EMAIL'], respondsBy: ['EMAIL'],
    deals: 3, responseHours: null, leadSource: 'Networking Event',
    coverageNotes: '',
    notes: 'Demo record (fictional). Buyer-side; has an investor list worth testing.',
    preferences: {
      investorFriendly: 'YES', hasInvestorBuyers: 'YES', assignmentsFamiliar: 'NO',
      mlsOnly: 'YES',
    },
  },
  {
    first: 'Priya', last: 'Nandel', display: 'Seaside Property Advisors',
    brokerage: 'Seaside Property Advisors', license: '', status: 'NEW',
    agentTypes: ['LISTING_AGENT', 'LAND_AGENT'],
    specialties: ['LAND', 'LISTING'],
    markets: ['Treasure Coast'],
    zips: ['34953'],
    propertyTypes: ['LAND', 'SINGLE_FAMILY'],
    dealTypes: [],
    minPrice: null, maxPrice: null,
    phone: '(555) 555-0145', officePhone: '',
    email: '', officeEmail: '',
    website: '', assistant: '', bestTime: '',
    preferred: [], respondsBy: [],
    deals: null, responseHours: null, leadSource: 'Cold Call',
    coverageNotes: '',
    // Deliberately almost empty: this is what a just-added agent looks like, and the profile
    // has to read honestly in that state rather than showing a wall of implied "No".
    notes: 'Demo record (fictional). Met once — nothing established yet.',
    preferences: {},
  },
  {
    first: 'Dana', last: 'Lopez', display: 'Dana Lopez, KW Commercial',
    brokerage: 'KW Demo Commercial', license: 'SL0000005', status: 'PREFERRED',
    agentTypes: ['COMMERCIAL_AGENT', 'BROKER'],
    specialties: ['COMMERCIAL', 'MULTIFAMILY'],
    markets: ['Miami-Dade', 'Broward County'],
    zips: ['33125', '33172'],
    propertyTypes: ['MULTI_FAMILY', 'OTHER'],
    dealTypes: ['OFF_MARKET_REFERRAL', 'POCKET_LISTING'],
    minPrice: 40_000_000, maxPrice: 250_000_000,
    phone: '(555) 555-0146', officePhone: '(555) 555-0101',
    email: 'dana@example.invalid', officeEmail: 'commercial@example.invalid',
    website: '', assistant: 'Rafa Ortiz', bestTime: '10am – 4pm',
    preferred: ['EMAIL', 'CALL'], respondsBy: ['EMAIL'],
    deals: 9, responseHours: 12, leadSource: 'REIA',
    coverageNotes: 'Small multifamily and mixed-use only.',
    notes: 'Demo record (fictional). Best source for small multifamily off-market looks.',
    preferences: {
      investorFriendly: 'YES', cashBuyersOkay: 'YES', assignmentsFamiliar: 'YES',
      doubleCloseFamiliar: 'YES', canSendPocketListings: 'YES', mlsOnly: 'NO',
      fixerUppersOkay: 'NO', prefersFastClosings: 'UNKNOWN',
    },
  },
  {
    first: 'Ellis', last: 'Vance', display: 'Palm Grove Realty',
    brokerage: 'Palm Grove Realty', license: 'SL0000006', status: 'ACTIVE',
    agentTypes: ['LISTING_AGENT'],
    specialties: ['LISTING', 'PROBATE', 'RESIDENTIAL'],
    markets: ['Palm Beach County'],
    zips: ['33461', '33463'],
    propertyTypes: ['SINGLE_FAMILY'],
    dealTypes: ['ON_MARKET', 'OFF_MARKET_REFERRAL'],
    minPrice: 8_000_000, maxPrice: 28_000_000,
    phone: '(555) 555-0147', officePhone: '',
    email: 'ellis@example.invalid', officeEmail: '',
    website: '', assistant: '', bestTime: 'Afternoons',
    preferred: ['CALL', 'TEXT'], respondsBy: ['CALL'],
    deals: null, responseHours: 3.5, leadSource: 'Zillow',
    coverageNotes: 'Probate and estate sales in central PBC.',
    notes: 'Demo record (fictional). Probate specialist — worth a standing monthly check-in.',
    preferences: {
      investorFriendly: 'YES', fixerUppersOkay: 'YES', openToAsIsDeals: 'YES',
      cashBuyersOkay: 'UNKNOWN', mlsOnly: 'NO',
    },
  },
];

const SOURCE_NOTE = 'Fictional demo data — not a real agent, brokerage, licence, phone number or address.';

/**
 * Write the demo realtors, link a couple of them to whatever properties exist, and record a
 * few history events so the activity feed is not empty on first look.
 *
 * Idempotent by display name: running it twice does not duplicate an agent, so the Settings
 * button is safe to press again.
 */
export async function seedDemoRealtors(operatorId: string): Promise<{ added: number; skipped: number }> {
  const existing = await repos.realtors.getAll();
  const seen = new Set(existing.map((r) => r.displayName.trim().toLowerCase()));
  const properties = await repos.properties.getAll();
  let added = 0;
  let skipped = 0;
  const created: Realtor[] = [];

  for (const spec of SPECS) {
    if (seen.has(spec.display.trim().toLowerCase())) { skipped++; continue; }
    const brokerage = await resolveBrokerage(spec.brokerage, operatorId, {
      officePhone: spec.officePhone, officeEmail: spec.officeEmail, markets: spec.markets,
      notes: SOURCE_NOTE,
    });
    const realtor = newRealtor(operatorId, {
      firstName: spec.first, lastName: spec.last, displayName: spec.display,
      brokerageId: brokerage?.id ?? '', brokerageName: spec.brokerage,
      licenseNumber: spec.license,
      mobilePhone: spec.phone, officePhone: spec.officePhone,
      email: spec.email, officeEmail: spec.officeEmail, website: spec.website,
      assistantName: spec.assistant, bestTimeToCall: spec.bestTime,
      preferredContactMethod: spec.preferred, respondsBestBy: spec.respondsBy,
      agentTypes: spec.agentTypes, specialties: spec.specialties,
      markets: spec.markets, zipCodes: spec.zips,
      propertyTypes: spec.propertyTypes, dealTypes: spec.dealTypes,
      minPriceCents: spec.minPrice, maxPriceCents: spec.maxPrice,
      coverageNotes: spec.coverageNotes,
      status: spec.status,
      preferences: spec.preferences as Realtor['preferences'],
      dealsTogether: spec.deals,
      averageResponseMinutes: spec.responseHours === null ? null : Math.round(spec.responseHours * 60),
      leadSource: spec.leadSource,
      tags: ['demo'],
      notes: spec.notes,
    });
    await repos.realtors.put(realtor);
    await appendRealtorActivity({
      realtorId: realtor.id, activityType: 'REALTOR_CREATED', operatorId,
      summary: `Realtor record created — source: ${spec.leadSource}`,
      details: SOURCE_NOTE,
    });
    created.push(realtor);
    added++;
  }

  // Link the first two demo agents to whatever properties this workspace has, so the
  // Related Properties card and the property workspace's Realtors card both have something
  // real to show. Nothing is invented: if there are no properties, nothing is linked.
  const linkTypes: RealtorPropertyRelationshipType[] = ['LISTING_AGENT', 'REFERRAL_SOURCE', 'COMP_SOURCE'];
  for (const [index, realtor] of created.slice(0, 2).entries()) {
    const slice = properties.slice(index * 2, index * 2 + 3);
    for (const [i, property] of slice.entries()) {
      await linkRealtorToProperty({
        realtorId: realtor.id,
        propertyId: property.id,
        relationshipType: linkTypes[i % linkTypes.length]!,
        isPrimary: i === 0,
        notes: SOURCE_NOTE,
        operatorId,
      });
      // One recorded conversation on the first linked property, so "Contacted" and the
      // Share Update action have a truthful basis rather than being styled at random.
      if (i === 0) {
        await appendRealtorActivity({
          realtorId: realtor.id, propertyId: property.id,
          activityType: 'CALL_COMPLETED', operatorId,
          summary: `Spoke about ${property.address1 || 'a property'}`,
          details: SOURCE_NOTE,
        });
      }
    }
  }

  return { added, skipped };
}

export const DEMO_REALTOR_COUNT = SPECS.length;
