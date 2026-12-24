import { expect, test } from 'vitest';
import { distance } from '../src/core/geo.ts';
import type { Exit } from '../src/core/types.ts';
import { Walks } from '../src/core/walk.ts';
import { at, streets } from './helpers.ts';

/** Two streets 125 m apart that meet only at their southern ends, and one more that meets neither. Metres north, then east. */
const map = streets([[200, 0], [0, 0], [0, 125], [100, 125], [200, 125]], [[100, 125], [100, 160]], [[0, 400], [200, 400]]);
const walks = new Walks(map);

test('without a map, the way on foot is the straight line', () => {
  const [a, b] = [at(0, 0), at(550, 100)];
  expect(new Walks().metres(a, b, 1000)).toBeCloseTo(distance(a, b), 3);
  expect(new Walks().metres(a, b, 500)).toBe(Infinity);
});

test('follows the streets round a gap', () => {
  expect(walks.metres(at(200, 0), at(200, 125), 1000)).toBeCloseTo(525, -1);
  expect(walks.metres(at(50, 0), at(100, 160), 1000)).toBeCloseTo(310, -1); // turns off halfway up
  expect(walks.metres(at(180, 0), at(60, 0), 1000)).toBeCloseTo(120, -1);
});

test('says there is no way on foot between streets that never meet', () => {
  expect(walks.metres(at(100, 125), at(100, 400), 1000)).toBe(Infinity);
});

test('gives up beyond the limit', () => {
  expect(walks.metres(at(200, 0), at(200, 125), 500)).toBe(Infinity);
  expect(walks.metres(at(200, 0), at(200, 125), 550)).toBeLessThan(550);
});

test('a spot beside a street starts from the nearest part of it', () => {
  expect(walks.metres(at(100, -20), at(0, 60), 1000)).toBeCloseTo(180, -1);
  expect(walks.metres(at(0, 60), at(100, -20), 1000)).toBeCloseTo(180, -1);
});

test('is never shorter than the straight line, and is exact close by', () => {
  const a = at(40, 0);
  for (const b of [at(40, 10), at(70, 0), at(100, 3), at(0, 90)]) expect(walks.metres(a, b, 1000)).toBeGreaterThanOrEqual(distance(a, b) - 0.01);
  expect(walks.metres(a, at(52, 9), 1000)).toBeCloseTo(15, 0); // no matter where the streets are
});

test('does not go out to the street and back between two bays of a large terminus', () => {
  const [a, b] = [at(100, 275), at(110, 280)]; // over 100 metres from every street
  expect(walks.metres(a, b, 1000)).toBeCloseTo(distance(a, b), 1);
});

test('passes over a path that leads nowhere for a street a little further off', () => {
  const stub = new Walks(streets([[0, 0], [0, 500]], [[30, 100], [30, 120]]));
  expect(stub.metres(at(32, 110), at(0, 400), 1000)).toBeCloseTo(322, -1);
});

test('goes into and out of a station by whichever exit makes the way shortest', () => {
  const exit = (label: string, north: number, east: number): Exit => { const p = at(north, east); return [label, p.lat, p.lng]; };
  const station = { ...at(200, 0), exits: [exit('A', 170, 0), exit('B', 170, 125)] };
  const shop = at(60, 125);
  const metres = walks.metres(shop, station, 1000);
  expect(metres).toBeCloseTo(110 + Math.hypot(30, 125), -1); // up the street to exit B, and the rest inside
  expect(walks.metres(station, shop, 1000)).toBeCloseTo(metres, 0);
  expect(walks.metres(shop, at(200, 0), 1000), 'without the exits').toBeGreaterThan(350);
  expect(walks.metres(shop, station, 230), 'too far, counting the way inside').toBe(Infinity);
  expect(walks.metres(at(210, 0), station, 1000), 'no going out to come back in').toBeCloseTo(10, 0);
});

test('somewhere with no street within reach cannot be walked to or from', () => {
  const far = at(2000, 0);
  expect(walks.metres(far, at(0, 0), 5000)).toBe(Infinity);
  expect(walks.metres(at(0, 0), far, 5000)).toBe(Infinity);
});

test('finds every stop within the limit, as far as it really is on foot', () => {
  const stops = [at(200, 0), at(200, 125), at(100, 400), at(-5, 60), at(60, 4), { ...at(300, 300), exits: [['A', at(150, 125).lat, at(150, 125).lng] as Exit] }];
  for (const from of [at(50, 0), at(0, 60), stops[5]]) {
    for (const limit of [100, 300, 1000]) {
      const metres = stops.map((s) => walks.metres(from, s, limit));
      const found = new Walks(map, stops).stopsFrom(from, limit);
      expect(found.map(([s]) => s).sort()).toEqual(metres.flatMap((m, i) => (m < Infinity ? [i] : [])));
      for (const [s, m] of found) expect(m).toBeCloseTo(metres[s], 0);
    }
  }
  expect(new Walks(undefined, stops).stopsFrom(at(50, 0), 160).map(([s]) => s)).toEqual([0, 3, 4]);
});
