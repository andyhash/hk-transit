import { expect, test } from 'vitest';
import { distance, hk80ToWgs84, walkSeconds } from '../src/core/geo.ts';

const STATIONS: Record<string, { lat: number; lng: number }> = {
  TUM: { lat: 22.39511, lng: 113.97319 },
  TUC: { lat: 22.28918, lng: 113.94127 },
  CHW: { lat: 22.26458, lng: 114.23711 },
  CIO: { lat: 22.38296, lng: 114.20363 },
};

test('converts a Lands Department grid reference to the real location of Times Square', () => {
  expect(distance(hk80ToWgs84(836808, 815492), { lat: 22.2783, lng: 114.1822 })).toBeLessThan(60);
});

test('converts the grid origin to its published WGS84 position', () => {
  // 22°18'43.68"N 114°10'42.80"E on HK80, shifted -5.5" / +8.8" to WGS84
  expect(distance(hk80ToWgs84(836694.05, 819069.8), { lat: 22.310606, lng: 114.181 })).toBeLessThan(5);
});

// grid references published by the Lands Department against the station positions in the route data
test.each([
  ['屯門', 815294, 828442, 'TUM'],
  ['東涌', 811989, 816716, 'TUC'],
  ['柴灣', 842476, 813975, 'CHW'],
  ['第一城', 839023, 827083, 'CIO'],
])('places %s MTR station within a few metres', (_name, e, n, id) => {
  expect(distance(hk80ToWgs84(e, n), STATIONS[id])).toBeLessThan(5);
});

test('allows a little over 13 minutes for a kilometre on foot', () => {
  expect(walkSeconds(1000)).toBe(833);
  expect(walkSeconds(0)).toBe(0);
});
