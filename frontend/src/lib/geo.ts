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

/** Great-circle distance in km between two [lat, lon] pairs. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const rKm = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * rKm * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Total length in km of a backend [lat, lon] polyline. */
export function pathLengthKm(coordinates: readonly (readonly [number, number])[] | null | undefined): number {
  if (!coordinates || coordinates.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < coordinates.length - 1; i++) {
    const a = sanitizeLatLng(coordinates[i][0], coordinates[i][1]);
    const b = sanitizeLatLng(coordinates[i + 1][0], coordinates[i + 1][1]);
    if (a && b) total += haversineKm(a, b);
  }
  return total;
}

/** Position and tangent along a [lat, lon] path, parameterized by distance. */
export function positionAlongPath(path: LatLng[], fraction: number): { point: LatLng; bearing: number } {
  const lengths = path.slice(1).map((p, i) => haversineKm(path[i], p));
  let remaining = lengths.reduce((sum, n) => sum + n, 0) * Math.max(0, Math.min(1, fraction));
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i];
    if (length === 0) continue;
    if (remaining <= length || i === lengths.length - 1) {
      const t = Math.min(1, remaining / length);
      const a = path[i], b = path[i + 1];
      const bearing = (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI + 360) % 360;
      return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], bearing };
    }
    remaining -= length;
  }
  return { point: path[path.length - 1], bearing: 0 };
}
