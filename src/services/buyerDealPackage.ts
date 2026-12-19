/**
 * Assembling a deal package for a buyer.
 *
 * The package is built from what the property ACTUALLY knows. A field with no evidence is
 * omitted, and the package says so — a disposition email that quotes an ARV nobody
 * established is how a buyer stops trusting the next twenty packages you send them.
 *
 * What this module does not do is send anything. It produces text and a summary; the
 * operator hands it to their own client, and `buyerService.sendDealToBuyer` records that it
 * went out. That split is the V1 communications rule, and it is why every status this app
 * reports about an email is one it can actually stand behind.
 */

import type { DealPackageSummary } from './buyerService';
import type { BuyerDealPreference } from '../domain/types';
import { BUYER_DEAL_PREFERENCE_LABELS } from '../domain/buyer';
import type { PropertyListRow } from '../domain/propertyList';
import { formatCents } from '../domain/money';
import { repos } from '../storage/repositories/repos';

/** One line of the package. `value` is null when the fact is not established. */
export interface PackageLine {
  label: string;
  value: string | null;
  /** Why it is missing — shown to the operator, never sent to the buyer as a number. */
  missingNote?: string;
}

export interface DealPackage {
  summary: DealPackageSummary;
  lines: PackageLine[];
  /** Facts the buyer has said they require that this property cannot supply yet. */
  unmetRequirements: string[];
  subject: string;
  body: string;
}

/** Deal preferences that demand a specific fact before a package is worth sending. */
const REQUIREMENT_CHECKS: {
  preference: BuyerDealPreference;
  satisfied: (p: PropertyListRow, photoCount: number) => boolean;
}[] = [
  { preference: 'REQUIRES_REPAIR_ESTIMATE', satisfied: (p) => p.hasRepairEstimate },
  { preference: 'REQUIRES_ARV_COMPS', satisfied: (p) => p.hasComps && p.hasArv },
  { preference: 'REQUIRES_PHOTOS', satisfied: (_p, photos) => photos > 0 },
  { preference: 'ANALYZED_DEALS_ONLY', satisfied: (p) => p.offerCalculated },
];

/**
 * Estimated profit for the BUYER, not for us: ARV less what they pay and less the repairs.
 *
 * Returns null unless every input is established. A "profit" computed from an unknown repair
 * bill is not an estimate, it is a guess with a dollar sign in front of it.
 */
export function estimatedBuyerProfitCents(p: PropertyListRow): number | null {
  if (p.arvCents === null || p.askingPriceCents === null || p.repairEstimateCents === null) {
    return null;
  }
  return p.arvCents - p.askingPriceCents - p.repairEstimateCents;
}

export async function buildDealPackage(input: {
  property: PropertyListRow;
  buyerName: string;
  dealPreferences: BuyerDealPreference[];
  /** Included only when the buyer has asked for the fee to be disclosed up front. */
  discloseFee: boolean;
}): Promise<DealPackage> {
  const p = input.property;
  const photos = (await repos.propertyPhotos.getAll())
    .filter((photo) => photo.propertyId === p.id);
  // The list row carries no listing URL; the property record does. One extra read rather
  // than a link the buyer cannot open.
  const listingUrl = (await repos.properties.get(p.id))?.listingUrl ?? '';

  const profit = estimatedBuyerProfitCents(p);
  const money = (cents: number | null) => (cents === null ? null : formatCents(cents));

  const lines: PackageLine[] = [
    { label: 'Address', value: p.fullAddress || p.address1 || null },
    { label: 'Property type', value: p.propertyType.replace(/_/g, ' ').toLowerCase() },
    {
      label: 'Beds / baths / sqft',
      value: [p.beds, p.baths, p.sqft].every((v) => v === null)
        ? null
        : `${p.beds ?? '—'} bed / ${p.baths ?? '—'} bath / ${p.sqft ?? '—'} sqft`,
      missingNote: 'No physical details recorded',
    },
    { label: 'Year built', value: p.yearBuilt === null ? null : String(p.yearBuilt) },
    {
      label: 'Asking / assignment price', value: money(p.askingPriceCents),
      missingNote: 'No asking price set — the package cannot quote one',
    },
    { label: 'ARV', value: money(p.arvCents), missingNote: 'ARV not established from comps yet' },
    {
      label: 'Repair estimate', value: money(p.repairEstimateCents),
      missingNote: 'No repair estimate recorded',
    },
    {
      label: 'Estimated buyer profit', value: money(profit),
      missingNote: 'Needs ARV, price and repairs before this can be stated',
    },
    { label: 'Occupancy', value: p.occupancy ? p.occupancy.replace(/_/g, ' ').toLowerCase() : null },
    { label: 'HOA', value: p.hasHoa ? 'Yes' : null, missingNote: 'No HOA recorded' },
    { label: 'Photos', value: photos.length > 0 ? `${photos.length} on file` : null,
      missingNote: 'No photos uploaded' },
    { label: 'Days on market', value: p.daysOnMarket === null ? null : String(p.daysOnMarket) },
    { label: 'Listing', value: p.onMarket ? 'On market' : 'Off market' },
  ];

  if (input.discloseFee) {
    lines.push({
      label: 'Our assignment fee', value: money(p.estimatedAssignmentFeeCents),
      missingNote: 'Deal not analysed — no fee to disclose yet',
    });
  }

  const unmetRequirements = REQUIREMENT_CHECKS
    .filter(({ preference, satisfied }) => (
      input.dealPreferences.includes(preference) && !satisfied(p, photos.length)
    ))
    .map(({ preference }) => BUYER_DEAL_PREFERENCE_LABELS[preference]);

  const subject = p.askingPriceCents !== null
    ? `${p.address1 || 'Off-market deal'} — ${formatCents(p.askingPriceCents)}`
    : `${p.address1 || 'Off-market deal'} — off-market opportunity`;

  const body = [
    `Hi${input.buyerName ? ` — ${input.buyerName}` : ''},`,
    '',
    'Here is a property I think fits what you buy:',
    '',
    ...lines
      .filter((l) => l.value !== null)
      .map((l) => `${l.label}: ${l.value}`),
    '',
    ...(listingUrl ? [`Listing: ${listingUrl}`, ''] : []),
    'Let me know if you want photos, comps or a walkthrough and I will get them over.',
    '',
  ].join('\n');

  return {
    summary: {
      propertyId: p.id,
      address: p.fullAddress || p.address1,
      askingCents: p.askingPriceCents,
      arvCents: p.arvCents,
      repairEstimateCents: p.repairEstimateCents,
      estimatedBuyerProfitCents: profit,
      assignmentFeeCents: input.discloseFee ? p.estimatedAssignmentFeeCents : null,
      closeByDate: '',
      emdRequirement: '',
      notes: '',
    },
    lines,
    unmetRequirements,
    subject,
    body,
  };
}
