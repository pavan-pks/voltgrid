/**
 * Geospatial guards for Bengaluru fleet rendering.
 *
 * AGENTS.md requires normalizing/guarding Bengaluru coordinates
 * (lat 12.80..13.20, lon 77.45..77.80) so out-of-range or malformed test
 * messages never break map rendering.
 */

export const BLR_LAT_MIN = 12.8;
export const BLR_LAT_MAX = 13.2;
export const BLR_LON_MIN = 77.45;
export const BLR_LON_MAX = 77.8;

export type LngLat = [number, number]; // [longitude, latitude]
export type LatLng = [number, number]; // [latitude, longitude]

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Sanitize a raw (lat, lon) pair for map rendering.
 *
 * Returns null when either coordinate is missing or non-finite (the caller
 * should skip rendering that point); otherwise returns the pair clamped into
 * the Bengaluru operational bounding box so rendering can never break.
 */
export function sanitizeLatLng(lat: unknown, lon: unknown): LatLng | null {
  if (lat == null || lon == null || lat === '' || lon === '' || typeof lat === 'boolean' || typeof lon === 'boolean') {
    return null;
  }
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return null;
  return [clamp(la, BLR_LAT_MIN, BLR_LAT_MAX), clamp(lo, BLR_LON_MIN, BLR_LON_MAX)];
}

/**
 * Convert backend [lat, lon] polyline coordinates to MapLibre [lng, lat]
 * coordinates, dropping any malformed points along the way.
 */
export function toMaplibreLine(coordinates: readonly (readonly [number, number])[] | null | undefined): LngLat[] {
  if (!coordinates) return [];
  const out: LngLat[] = [];
  for (const pt of coordinates) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const sanitized = sanitizeLatLng(pt[0], pt[1]);
    if (sanitized) out.push([sanitized[1], sanitized[0]]);
  }
  return out;
}
