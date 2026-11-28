import { describe, expect, it } from 'vitest';
import {
  BLR_LAT_MAX,
  BLR_LAT_MIN,
  BLR_LON_MAX,
  BLR_LON_MIN,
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
