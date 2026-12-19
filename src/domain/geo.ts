// Distance between two points on the earth, in miles.
//
// Exists for one question a comp has to answer: how far away was it? A sale a mile away in
// the same subdivision and a sale a mile away across a highway are not the same evidence, and
// the number is the start of that judgement rather than the end of it.

const EARTH_RADIUS_MILES = 3958.8;

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Null when either point is unknown — an unknown distance is not a distance of zero. */
export function milesBetween(a: LatLng | null, b: LatLng | null): number | null {
  if (!a || !b) return null;
  if (!isFinitePoint(a) || !isFinitePoint(b)) return null;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const miles = 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
  // Tenths of a mile. Any more precision than that claims an accuracy the coordinates on a
  // listing card do not have.
  return Math.round(miles * 10) / 10;
}

function isFinitePoint(p: LatLng): boolean {
  return Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
    && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180;
}

/** The point a record carries, or null when it carries none. */
export function pointOf(
  latitude: number | null | undefined, longitude: number | null | undefined,
): LatLng | null {
  if (latitude === null || latitude === undefined) return null;
  if (longitude === null || longitude === undefined) return null;
  const point = { latitude, longitude };
  return isFinitePoint(point) ? point : null;
}
