/**
 * Street View imagery for a property, fetched on demand.
 *
 * This is the workspace's one outbound call, and it is here by explicit owner decision
 * (2026-09-03) against the local-first rule in CLAUDE.md. What that costs is stated plainly
 * rather than buried:
 *
 *   - The property's address is sent to Google. Nothing else leaves — no operator name, no
 *     deal numbers, no offer, no contacts.
 *   - It needs a paid Google Maps key in `.env` as `VITE_GOOGLE_MAPS_API_KEY`. With no key
 *     the app behaves exactly as it did before: no request, no error, no broken image.
 *   - It is never automatic across the list. A photo is fetched for one property, when that
 *     property is opened or the operator asks, and it is stored locally afterwards — so a
 *     workspace of 856 leads costs 856 requests at most, spread over the months you work
 *     them, not 856 on one page load.
 *
 * The free metadata endpoint is always called first. It answers "is there imagery here" at no
 * charge, and returns the date the panorama was taken — which matters, because a photo from
 * four years ago is not evidence about the house today, and the provenance says so.
 */
import type { Property, Provenance, PropertyPhoto } from '../domain/types';
import { propertyFullAddress } from '../domain/factories';
import { blankProvenance } from '../domain/factories';
import { preparePhoto, photosForProperty, MAX_PHOTOS_PER_PROPERTY } from './photoService';
import { repos } from '../storage/repositories/repos';

const META = 'https://maps.googleapis.com/maps/api/streetview/metadata';
const IMAGE = 'https://maps.googleapis.com/maps/api/streetview';

/** Marks a photo this service produced, so it is fetched once and recognised later. */
export const STREET_VIEW_SOURCE = 'Google Street View';
const FILE_MARKER = 'street-view.jpg';

export function streetViewApiKey(): string {
  return (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';
}

export function streetViewConfigured(): boolean {
  return streetViewApiKey().length > 0;
}

export interface StreetViewMeta {
  /** Google's own status: OK, ZERO_RESULTS, NOT_FOUND, OVER_QUERY_LIMIT, REQUEST_DENIED. */
  status: string;
  /** When the panorama was captured, e.g. "2023-06". Absent on some panoramas. */
  date?: string;
  panoId?: string;
  location?: { lat: number; lng: number };
}

/**
 * Free availability check. Returns null when there is no key, so callers can treat "not
 * configured" and "no imagery" as the same non-event rather than an error to report.
 */
export async function streetViewAvailability(address: string): Promise<StreetViewMeta | null> {
  const key = streetViewApiKey();
  if (!key || !address.trim()) return null;
  const url = `${META}?location=${encodeURIComponent(address)}&key=${encodeURIComponent(key)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return { status: `HTTP_${res.status}` };
    const body = await res.json() as { status?: string; date?: string; pano_id?: string; location?: { lat: number; lng: number } };
    return {
      status: body.status ?? 'UNKNOWN',
      date: body.date,
      panoId: body.pano_id,
      location: body.location,
    };
  } catch {
    // Offline, blocked, or the key is refused: the workspace is local-first and keeps working.
    return { status: 'UNREACHABLE' };
  }
}

/** True when this property already holds a photo this service fetched. */
export async function hasStreetViewPhoto(propertyId: string): Promise<boolean> {
  const photos = await photosForProperty(propertyId);
  return photos.some((p) => p.sourceName === STREET_VIEW_SOURCE);
}

export interface StreetViewResult {
  photo: PropertyPhoto | null;
  /** Why nothing was saved, in words that name the actual cause. '' on success. */
  reason: string;
}

/**
 * Fetch and store the Street View image for a property, once.
 *
 * Returns `{ photo: null }` with a reason for every non-success — no key, no imagery, an
 * already-fetched property, a refused key — because each of those is a different thing for
 * the operator to do about it, and a bare null teaches nothing.
 */
export async function fetchStreetViewPhoto(
  property: Property, operatorId: string, size = '640x400',
): Promise<StreetViewResult> {
  const key = streetViewApiKey();
  if (!key) return { photo: null, reason: 'No Google Maps API key is configured.' };
  if (await hasStreetViewPhoto(property.id)) {
    return { photo: null, reason: 'This property already has a Street View photo.' };
  }
  const existing = await photosForProperty(property.id);
  if (existing.length >= MAX_PHOTOS_PER_PROPERTY) {
    return { photo: null, reason: 'This property is already at its photo limit.' };
  }

  const address = propertyFullAddress(property);
  const meta = await streetViewAvailability(address);
  if (!meta) return { photo: null, reason: 'No Google Maps API key is configured.' };
  if (meta.status === 'ZERO_RESULTS' || meta.status === 'NOT_FOUND') {
    return { photo: null, reason: 'Google has no Street View imagery for this address.' };
  }
  if (meta.status === 'REQUEST_DENIED') {
    return { photo: null, reason: 'Google refused the key — check that the Street View Static API is enabled for it.' };
  }
  if (meta.status !== 'OK') {
    return { photo: null, reason: `Street View is unavailable right now (${meta.status}).` };
  }

  const imageUrl = `${IMAGE}?size=${encodeURIComponent(size)}`
    + `&location=${encodeURIComponent(address)}&key=${encodeURIComponent(key)}`;
  let blob: Blob;
  try {
    const res = await fetch(imageUrl);
    if (!res.ok) return { photo: null, reason: `Street View returned HTTP ${res.status}.` };
    blob = await res.blob();
  } catch {
    return { photo: null, reason: 'Could not reach Google Street View.' };
  }
  if (blob.size < 1024) {
    // Google answers a missing panorama with a tiny grey placeholder rather than an error.
    return { photo: null, reason: 'Google returned a placeholder rather than a photo.' };
  }

  const provenance: Provenance = {
    ...blankProvenance(operatorId),
    evidenceStatus: 'REPORTED',
    sourceName: STREET_VIEW_SOURCE,
    sourceUrlOrReference: meta.panoId ? `Street View panorama ${meta.panoId}` : imageUrl.split('&key=')[0]!,
    // The capture date, not today: a 2019 panorama says nothing about the house in 2026, and
    // dating it to the fetch would assert exactly that.
    observedAt: meta.date ? `${meta.date}-01T12:00:00.000Z` : '',
    notes: meta.date
      ? `Google Street View imagery captured ${meta.date}. A street photograph, not an inspection — condition may have changed since.`
      : 'Google Street View imagery, capture date not published. A street photograph, not an inspection.',
  };

  const file = new File([blob], FILE_MARKER, { type: blob.type || 'image/jpeg' });
  const photo = await preparePhoto(file, property.id, operatorId, existing.length, provenance);
  // Cover only when nothing else claims it — an operator's own photo of the house always wins.
  photo.isCover = !existing.some((p) => p.isCover);
  photo.caption = meta.date ? `Street View · ${meta.date}` : 'Street View';
  await repos.propertyPhotos.put(photo);
  return { photo, reason: '' };
}

/* ------------------------------------------------------------------------------------------
 * Bulk backfill
 *
 * D-053 (owner, 2026-09-05) lifted the one-at-a-time restriction that D-044 had imposed. What
 * follows is still not a free-for-all, and the shape of it is the point:
 *
 *   - Each photo is written to IndexedDB the moment it arrives, so an interrupted run keeps
 *     every image it already fetched. There is no buffer to lose.
 *   - It is resumable by construction: a property that already holds a photo is skipped, so
 *     re-running after a cancel picks up where it stopped rather than re-billing what it did.
 *   - The free metadata endpoint still gates every billed image, so an address Google has no
 *     panorama for costs nothing.
 *   - Requests are spaced, and the run stops on the first sign the key itself is refused
 *     rather than grinding through hundreds of identical failures.
 * ---------------------------------------------------------------------------------------- */

export interface BackfillProgress {
  /** Properties considered so far, out of `total`. */
  examined: number;
  total: number;
  added: number;
  /** Already had a photo — the resumability path. */
  skipped: number;
  /** Google has no panorama there. Not a failure; some addresses simply have no imagery. */
  noImagery: number;
  /** No usable address to send. Nothing left the machine for these. */
  noAddress: number;
  failed: number;
  /** Address currently being fetched, for the progress line. */
  current: string;
}

export interface BackfillResult extends BackfillProgress {
  /** Set when the run ended early: a refused key, or the operator cancelling. */
  stoppedReason: string;
  /** First few real failures, so a report can say what went wrong rather than just a count. */
  failures: { address: string; reason: string }[];
}

/** Cooperative cancellation — the caller flips `cancelled` and the loop stops after the
 *  in-flight property finishes, so a photo is never half-written. */
export interface BackfillSignal { cancelled: boolean }

/**
 * Fetch a Street View photo for every property that has none.
 *
 * Skips any property that already holds a photo — the operator's own photo included — which is
 * both what the on-open path does and what makes this safe to re-run.
 */
export async function backfillStreetViewPhotos(
  operatorId: string,
  opts: {
    onProgress?: (p: BackfillProgress) => void;
    signal?: BackfillSignal;
    /** Spacing between properties. Google is fine with far more; this is deliberate restraint. */
    delayMs?: number;
    /** Restrict to these property ids. Omitted means every property with no photo. */
    propertyIds?: string[];
  } = {},
): Promise<BackfillResult> {
  const { onProgress, signal, delayMs = 120, propertyIds } = opts;
  if (!streetViewConfigured()) {
    throw new PhotoBackfillError('No Google Maps API key is configured, so nothing was fetched.');
  }

  const [allProperties, allPhotos] = await Promise.all([
    repos.properties.getAll(),
    repos.propertyPhotos.getAll(),
  ]);
  const hasPhoto = new Set(allPhotos.map((p) => p.propertyId));
  const wanted = propertyIds ? new Set(propertyIds) : null;
  const queue = allProperties.filter((p) => (wanted ? wanted.has(p.id) : true));

  const state: BackfillProgress = {
    examined: 0, total: queue.length, added: 0, skipped: 0,
    noImagery: 0, noAddress: 0, failed: 0, current: '',
  };
  const failures: { address: string; reason: string }[] = [];
  let stoppedReason = '';

  for (const property of queue) {
    if (signal?.cancelled) { stoppedReason = 'Cancelled — everything fetched so far is saved.'; break; }

    state.examined += 1;
    const address = propertyFullAddress(property);
    state.current = address || '(no address)';

    if (hasPhoto.has(property.id)) {
      state.skipped += 1;
      onProgress?.({ ...state });
      continue;
    }
    if (!address.trim()) {
      // Nothing is sent for these. Counted separately so the report never implies otherwise.
      state.noAddress += 1;
      onProgress?.({ ...state });
      continue;
    }

    try {
      const { photo, reason } = await fetchStreetViewPhoto(property, operatorId);
      if (photo) {
        state.added += 1;
      } else if (/no Street View imagery|placeholder/i.test(reason)) {
        state.noImagery += 1;
      } else if (/refused the key/i.test(reason)) {
        // Every subsequent request would fail identically. Stop rather than bill the rest.
        stoppedReason = reason;
        state.failed += 1;
        failures.push({ address, reason });
        onProgress?.({ ...state });
        break;
      } else if (reason) {
        state.failed += 1;
        if (failures.length < 10) failures.push({ address, reason });
      }
    } catch (e) {
      state.failed += 1;
      if (failures.length < 10) failures.push({ address, reason: e instanceof Error ? e.message : String(e) });
    }

    onProgress?.({ ...state });
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  }

  state.current = '';
  return { ...state, stoppedReason, failures };
}

export class PhotoBackfillError extends Error {}
