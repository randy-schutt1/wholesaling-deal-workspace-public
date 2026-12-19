// Property photos — local-only image capture so an operator can recognise a house at a
// glance. Images never leave the device: they are downscaled in the browser and stored as
// Blobs in IndexedDB like any other record.
//
// Photos were a V2 item in the spec (§2.2, "File/photo storage"); the owner pulled them
// into V1 on 2026-09-01. See docs/decision-log.md D-017 for the size/backup consequences.

import type { PropertyPhoto, Provenance } from '../domain/types';
import { audit, blankProvenance } from '../domain/factories';
import { repos } from '../storage/repositories/repos';
import { appendTimelineEvent } from './timelineService';
import { uuid } from '../utils/util';

/** Long-edge limit for the slideshow image. Keeps a typical photo in the 100–300 KB range. */
export const MAX_IMAGE_EDGE = 1600;
/** Long-edge limit for grid/list thumbnails. */
export const MAX_THUMB_EDGE = 400;
export const IMAGE_QUALITY = 0.82;
export const THUMB_QUALITY = 0.72;

/** Rejected before decoding — a 50 MB original would stall the tab before downscaling. */
export const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
/** Photos per property. A soft product limit that also bounds backup size. */
export const MAX_PHOTOS_PER_PROPERTY = 40;

/** Formats every target browser can decode. HEIC is intentionally excluded — Chrome cannot. */
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'];
export const ACCEPT_ATTRIBUTE = ACCEPTED_TYPES.join(',');

export class PhotoError extends Error {}

/**
 * Scale (w, h) to fit within `maxEdge`, preserving aspect ratio. Never upscales — a small
 * photo is stored at its original size rather than being blown up and re-encoded.
 */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge || longest === 0) return { width, height };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Human-readable byte size for storage disclosures. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Validates a picked file before any decoding work happens. */
export function validateSourceFile(file: { name: string; type: string; size: number }): string | null {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    const label = file.type || 'unknown type';
    return `${file.name}: ${label} is not a supported image format. Use JPEG, PNG, WebP, GIF, AVIF, or BMP — a HEIC photo must be converted first.`;
  }
  if (file.size > MAX_SOURCE_BYTES) {
    return `${file.name}: ${formatBytes(file.size)} exceeds the ${formatBytes(MAX_SOURCE_BYTES)} limit for a single image.`;
  }
  if (file.size === 0) return `${file.name}: the file is empty.`;
  return null;
}

async function encode(bitmap: ImageBitmap, maxEdge: number, quality: number): Promise<{ blob: Blob; width: number; height: number }> {
  const { width, height } = fitWithin(bitmap.width, bitmap.height, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PhotoError('This browser could not prepare the image for storage.');
  ctx.drawImage(bitmap, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new PhotoError('This browser could not encode the image.');
  return { blob, width, height };
}

/**
 * Decode, downscale, and re-encode one picked file into a storable photo record.
 * Everything happens in this tab; no network request is made.
 */
export async function preparePhoto(
  file: File, propertyId: string, operatorId: string, sortOrder: number, provenance?: Provenance,
): Promise<PropertyPhoto> {
  const problem = validateSourceFile(file);
  if (problem) throw new PhotoError(problem);

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PhotoError(`${file.name}: the image could not be read. It may be corrupt or in a format this browser cannot open.`);
  }
  try {
    const full = await encode(bitmap, MAX_IMAGE_EDGE, IMAGE_QUALITY);
    const thumb = await encode(bitmap, MAX_THUMB_EDGE, THUMB_QUALITY);
    return {
      id: uuid(),
      propertyId,
      caption: '',
      sortOrder,
      image: full.blob,
      thumbnail: thumb.blob,
      mimeType: 'image/jpeg',
      width: full.width,
      height: full.height,
      byteSize: full.blob.size + thumb.blob.size,
      isCover: false,
      originalFileName: file.name,
      originalByteSize: file.size,
      ...(provenance ?? {
        ...blankProvenance(operatorId),
        evidenceStatus: 'REPORTED',
        notes: 'Photo added by the operator; not an inspection or appraisal record.',
      }),
      ...audit(operatorId),
    };
  } finally {
    bitmap.close();
  }
}

export async function photosForProperty(propertyId: string): Promise<PropertyPhoto[]> {
  const all = await repos.propertyPhotos.getAll();
  return all
    .filter((p) => p.propertyId === propertyId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
}

export interface AddPhotosResult { added: PropertyPhoto[]; errors: string[] }

/**
 * Add picked files to a property. Each file is saved as it finishes, so a failure partway
 * through keeps the photos that already succeeded and reports the rest.
 */
export async function addPhotos(propertyId: string, files: File[], operatorId: string): Promise<AddPhotosResult> {
  const existing = await photosForProperty(propertyId);
  const room = MAX_PHOTOS_PER_PROPERTY - existing.length;
  const errors: string[] = [];
  if (room <= 0) {
    return { added: [], errors: [`This property already has the maximum of ${MAX_PHOTOS_PER_PROPERTY} photos. Remove one before adding another.`] };
  }
  const accepted = files.slice(0, room);
  if (files.length > room) {
    errors.push(`Only ${room} more photo${room === 1 ? '' : 's'} can be added (limit ${MAX_PHOTOS_PER_PROPERTY} per property); ${files.length - room} file${files.length - room === 1 ? ' was' : 's were'} skipped.`);
  }

  const added: PropertyPhoto[] = [];
  let nextOrder = existing.length ? Math.max(...existing.map((p) => p.sortOrder)) + 1 : 0;
  for (const file of accepted) {
    try {
      const photo = await preparePhoto(file, propertyId, operatorId, nextOrder);
      // The first photo on a property becomes its cover automatically.
      photo.isCover = existing.length === 0 && added.length === 0;
      await repos.propertyPhotos.put(photo);
      added.push(photo);
      nextOrder += 1;
    } catch (error) {
      errors.push(error instanceof PhotoError ? error.message : `${file.name}: ${String(error)}`);
    }
  }

  if (added.length > 0) {
    await appendTimelineEvent({
      propertyId, operatorId, eventType: 'FIELD_VALUE_UPDATED',
      summary: `${added.length} photo${added.length === 1 ? '' : 's'} added (${formatBytes(added.reduce((sum, p) => sum + p.byteSize, 0))} stored locally)`,
      linkedEntityType: 'propertyPhoto', linkedEntityId: added[0].id,
    });
  }
  return { added, errors };
}

/** Exactly one cover per property; setting a new one clears the previous. */
export async function setCoverPhoto(propertyId: string, photoId: string): Promise<void> {
  const photos = await photosForProperty(propertyId);
  for (const photo of photos) {
    const shouldBeCover = photo.id === photoId;
    if (photo.isCover !== shouldBeCover) {
      await repos.propertyPhotos.put({ ...photo, isCover: shouldBeCover });
    }
  }
}

/** Move a photo one slot earlier or later, renumbering the whole property compactly. */
export async function movePhoto(propertyId: string, photoId: string, direction: -1 | 1): Promise<void> {
  const photos = await photosForProperty(propertyId);
  const index = photos.findIndex((p) => p.id === photoId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= photos.length) return;
  [photos[index], photos[target]] = [photos[target], photos[index]];
  for (const [order, photo] of photos.entries()) {
    if (photo.sortOrder !== order) await repos.propertyPhotos.put({ ...photo, sortOrder: order });
  }
}

/**
 * Delete a photo. Unlike offers, analyses, and timeline entries, a photo is not part of the
 * decision record, so removing a mistaken upload is allowed — but it is logged.
 */
export async function deletePhoto(photo: PropertyPhoto, operatorId: string): Promise<void> {
  await repos.propertyPhotos.delete(photo.id);
  if (photo.isCover) {
    const remaining = await photosForProperty(photo.propertyId);
    if (remaining.length > 0) await setCoverPhoto(photo.propertyId, remaining[0].id);
  }
  await appendTimelineEvent({
    propertyId: photo.propertyId, operatorId, eventType: 'CORRECTION',
    summary: `Photo removed: ${photo.originalFileName || 'untitled'}${photo.caption ? ` — ${photo.caption}` : ''}`,
    linkedEntityType: 'propertyPhoto', linkedEntityId: photo.id,
  });
}

/** Total bytes of stored photos, for the storage disclosures in Settings and the tab. */
export async function photoStorageTotals(): Promise<{ count: number; bytes: number }> {
  const all = await repos.propertyPhotos.getAll();
  return { count: all.length, bytes: all.reduce((sum, p) => sum + (p.byteSize || 0), 0) };
}
