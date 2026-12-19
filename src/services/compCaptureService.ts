// Attach comparable sales captured from a portal's results page to a subject property — D-115.
//
// The whole point of this path is that the arithmetic it feeds ALREADY EXISTS: comps become an
// ARV through `domain/compValuation.valueFromComps` — the median price per square foot of the
// included RENOVATED comps, multiplied by the subject's square footage — and that value is
// already a rung of `deriveArv`. Nothing here computes a valuation. It moves evidence in, and
// the evidence does the rest.
//
// What it will not do:
//
//   * It will not classify a comp. Captured comps land UNKNOWN, which supports neither the
//     after-repair value nor the as-is one, so importing twelve sales cannot move an ARV by
//     itself. Whether a house was renovated before it sold is a judgement made from the
//     photographs, and the operator makes it.
//   * It will not add the same sale twice, however many times a results page is captured.
//   * It will not touch a comp already on the property. A comp the operator edited, excluded
//     or classified stays exactly as they left it.

import type { Comp, CompBasis, Property } from '../domain/types';
import { normalizeCompCapture, type NormalizedComp } from '../domain/compCapture';
import { CaptureValidationError } from '../domain/listingCapture';
import { BASIS_LABELS, valueFromComps } from '../domain/compValuation';
import { milesBetween, pointOf, type LatLng } from '../domain/geo';
import { audit, blankProvenance, touch } from '../domain/factories';
import { normalizeStreet, normalizeZip } from '../domain/normalize';
import { getConfig } from './configService';
import { appendTimelineEvent } from './timelineService';
import { repos } from '../storage/repositories/repos';
import { uuid } from '../utils/util';

export interface CompIngestResult {
  status: 'ok';
  subjectPropertyId: string;
  subjectAddress: string;
  /** Comps written by this capture. */
  added: number;
  /** Rows already on the property, left untouched. */
  duplicates: number;
  /** Rows this gate refused — no address, or no sale price. */
  refused: number;
  /** What the property's comp-derived ARV is now, so the popup can report it immediately. */
  arv: {
    renovatedCount: number;
    medianPpsfCents: number | null;
    valueCents: number | null;
    /** True when comps exist but none is classified renovated yet — the usual first state. */
    awaitingClassification: boolean;
  };
}

/** Compare listing links without being fooled by tracking parameters or a trailing slash. */
function canonicalUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.hostname.replace(/^www\./i, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

/** Loose identity for a sale: its link, or failing that its street and ZIP. */
function compKeys(comp: { listingUrl?: string; address?: string }): string[] {
  const keys: string[] = [];
  if (comp.listingUrl) keys.push(`url:${canonicalUrl(comp.listingUrl)}`);
  const address = (comp.address ?? '').trim();
  if (address) {
    const [street, ...rest] = address.split(',');
    const zip = normalizeZip(rest.join(',').match(/\b\d{5}\b/)?.[0] ?? '');
    keys.push(`addr:${normalizeStreet(street ?? '')}|${zip}`);
  }
  return keys;
}

function subjectPoint(property: Property): LatLng | null {
  return pointOf(property.latitude ?? null, property.longitude ?? null);
}

/** One captured row as a `Comp` on the subject. */
function toComp(
  captured: NormalizedComp, property: Property, operatorId: string, capturedAt: string,
): Comp {
  const distanceMiles = milesBetween(
    subjectPoint(property), pointOf(captured.latitude, captured.longitude),
  );
  return {
    id: uuid(),
    propertyId: property.id,
    address: captured.address,
    distanceMiles,
    saleDate: captured.saleDate,
    salePriceCents: captured.salePriceCents,
    sqft: captured.sqft,
    beds: captured.beds,
    baths: captured.baths,
    features: '',
    adjustmentsNotes: '',
    // Included, but UNKNOWN — it counts as evidence on the property without supporting either
    // valuation until somebody says which kind of sale it was.
    included: true,
    inclusionReason: captured.status
      ? `Captured from a Zillow results page (${captured.status.replace(/_/g, ' ').toLowerCase()}).`
      : 'Captured from a Zillow results page.',
    listingUrl: captured.url,
    compBasis: captured.basis,
    ...blankProvenance(operatorId),
    evidenceStatus: 'REPORTED',
    sourceName: 'Zillow sold results (captured)',
    sourceUrlOrReference: captured.url,
    observedAt: capturedAt,
    notes: '',
    ...audit(operatorId),
  };
}

/**
 * Say what a comparable evidences — the one thing a capture cannot decide.
 *
 * A results page does not report whether a house was renovated before it sold, so every
 * captured comp arrives UNKNOWN and supports no valuation. This is how it stops being
 * UNKNOWN, and it lives beside the capture rather than in a form because the classification
 * is done comp by comp with the photographs open in another tab.
 */
export async function setCompBasis(
  comp: Comp, basis: CompBasis, operatorId: string,
): Promise<Comp> {
  const current = await repos.comps.get(comp.id);
  if (!current) throw new CaptureValidationError('That comp is no longer on file.');
  if ((current.compBasis ?? 'UNKNOWN') === basis) return current;
  const next = touch({ ...current, compBasis: basis }, operatorId);
  await repos.comps.put(next);
  await appendTimelineEvent({
    propertyId: current.propertyId,
    operatorId,
    eventType: 'FIELD_VALUE_UPDATED',
    summary: `Comp classified ${BASIS_LABELS[basis].toLowerCase()}: ${current.address || '(no address)'}`,
    linkedEntityType: 'comp',
    linkedEntityId: current.id,
  });
  return next;
}

/**
 * Write a captured batch of comps onto its subject property.
 *
 * Called by the extension bridge with an untrusted payload; validation is part of the job.
 */
export async function ingestCapturedComps(raw: unknown): Promise<CompIngestResult> {
  const capture = normalizeCompCapture(raw);
  const property = await repos.properties.get(capture.subjectPropertyId);
  if (!property) {
    throw new CaptureValidationError('That property is no longer in the workspace. Pick another one.');
  }
  if (property.propertyType === 'LAND') {
    throw new CaptureValidationError('Land is blocked from house analysis, so it takes no comps.');
  }
  const config = await getConfig();
  const operatorId = config.currentOperatorId;

  const existing = (await repos.comps.getAll()).filter((c) => c.propertyId === property.id);
  const seen = new Set(existing.flatMap((c) => compKeys(c)));

  let added = 0;
  let duplicates = 0;
  for (const captured of capture.comps) {
    const keys = compKeys({ listingUrl: captured.url, address: captured.address });
    if (keys.some((k) => seen.has(k))) { duplicates++; continue; }
    const comp = toComp(captured, property, operatorId, capture.capturedAt);
    await repos.comps.put(comp);
    for (const key of keys) seen.add(key);
    added++;
  }

  if (added > 0) {
    await appendTimelineEvent({
      propertyId: property.id,
      operatorId,
      eventType: 'FIELD_VALUE_UPDATED',
      summary: `${added} comparable sale${added === 1 ? '' : 's'} captured from Zillow`
        + (duplicates > 0 ? `; ${duplicates} already on file` : '')
        + '. Unclassified until marked renovated or as-is, so the ARV is unchanged for now.',
      linkedEntityType: 'property',
      linkedEntityId: property.id,
      metadata: { source: 'browser-extension', added, duplicates, refused: capture.refused },
    });
  }

  const all = (await repos.comps.getAll()).filter((c) => c.propertyId === property.id);
  const renovated = valueFromComps(all, 'RENOVATED', property.sqft.value);
  return {
    status: 'ok',
    subjectPropertyId: property.id,
    subjectAddress: [property.address1, property.city].filter(Boolean).join(', '),
    added,
    duplicates,
    refused: capture.refused,
    arv: {
      renovatedCount: renovated.usableComps.length,
      medianPpsfCents: renovated.medianPpsfCents,
      valueCents: renovated.valueCents,
      awaitingClassification: all.length > 0 && renovated.usableComps.length === 0,
    },
  };
}
