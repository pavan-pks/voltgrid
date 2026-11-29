import { describe, expect, it } from 'vitest';
import {
  BLR_LAT_MAX,
  BLR_LAT_MIN,
  BLR_LON_MAX,
  BLR_LON_MIN,
  haversineKm,
  pathLengthKm,
  sanitizeLatLng,
  toMaplibreLine,
} from './geo';

describe('sanitizeLatLng', () => {
  it('passes through valid in-bounds coordinates unchanged', () => {
    expect(sanitizeLatLng(12.955, 77.61)).toEqual([12.955, 77.61]);
  });

  it('clamps out-of-bounds coordinates into the Bengaluru box', () => {
    expect(sanitizeLatLng(13.55, 77.7)).toEqual([BLR_LAT_MAX, 77.7]);
    expect(sanitizeLatLng(12.5, 77.7)).toEqual([BLR_LAT_MIN, 77.7]);
    expect(sanitizeLatLng(12.95, 78.5)).toEqual([12.95, BLR_LON_MAX]);
    expect(sanitizeLatLng(12.95, 76.5)).toEqual([12.95, BLR_LON_MIN]);
  });

  it('returns null for non-finite or missing coordinates', () => {
    expect(sanitizeLatLng(NaN, 77.6)).toBeNull();
    expect(sanitizeLatLng(12.9, Infinity)).toBeNull();
    expect(sanitizeLatLng(null, 77.6)).toBeNull();
    expect(sanitizeLatLng(12.9, undefined)).toBeNull();
    expect(sanitizeLatLng('not-a-number', 77.6)).toBeNull();
  });

  it('accepts numeric strings', () => {
    expect(sanitizeLatLng('12.95', '77.61')).toEqual([12.95, 77.61]);
  });
});

describe('toMaplibreLine', () => {
  it('converts [lat, lon] points to MapLibre [lng, lat]', () => {
    expect(toMaplibreLine([[12.9, 77.6], [13.0, 77.7]])).toEqual([
      [77.6, 12.9],
      [77.7, 13.0],
    ]);
  });

  it('drops malformed points and clamps out-of-range ones', () => {
    const input: unknown[] = [[12.9, 77.6], [NaN, 77.6], [13.9, 77.6], 'junk'];
    expect(toMaplibreLine(input as never)).toEqual([
      [77.6, 12.9],
      [77.6, BLR_LAT_MAX],
    ]);
  });

  it('returns an empty array for null or undefined input', () => {
    expect(toMaplibreLine(null)).toEqual([]);
    expect(toMaplibreLine(undefined)).toEqual([]);
  });
});

describe('haversineKm', () => {
  it('returns 0 for identical points', () => {
    expect(haversineKm([12.95, 77.6], [12.95, 77.6])).toBe(0);
  });

  it('measures a known short distance', () => {
    // 0.01 deg of latitude ≈ 1.112 km
    const d = haversineKm([12.95, 77.6], [12.96, 77.6]);
    expect(d).toBeGreaterThan(1.05);
    expect(d).toBeLessThan(1.17);
  });
});

describe('pathLengthKm', () => {
  it('sums consecutive legs of a polyline', () => {
    const len = pathLengthKm([
      [12.95, 77.6],
      [12.96, 77.6],
      [12.97, 77.6],
    ]);
    expect(len).toBeGreaterThan(2.1);
    expect(len).toBeLessThan(2.35);
  });

  it('returns 0 for null, short, or malformed input', () => {
    expect(pathLengthKm(null)).toBe(0);
    expect(pathLengthKm([[12.95, 77.6]])).toBe(0);
    expect(pathLengthKm([])).toBe(0);
    expect(pathLengthKm([[NaN, NaN], [12.9, 77.6]])).toBe(0);
  });
});

describe('route-following animation', () => {
  it('follows the corner rather than cutting diagonally', async () => {
    const { positionAlongPath } = await import('./geo');
    const path: [number, number][] = [[12.95, 77.60], [12.951, 77.60], [12.951, 77.601]];
    const first = positionAlongPath(path, 0.25).point;
    const second = positionAlongPath(path, 0.75).point;
    expect(first[1]).toBeCloseTo(77.60, 7);
    expect(second[0]).toBeCloseTo(12.951, 7);
  });
});
