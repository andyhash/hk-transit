import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { walkSeconds } from '../src/core/geo.ts';
import { Router } from '../src/core/raptor.ts';
import type { Network, Pattern } from '../src/core/types.ts';
import { at, EVERY, hk, network, pat, streetsOf } from './helpers.ts';

const now = hk('2026-12-22T10:00:00');

test('collects alternatives that start with different routes', () => {
  const net = network([[0, 0], [5000, 0]], ['1', '2', '3', '4'].map((r, i) => pat('kmb', r, [0, 1], [0, 600 + i * 60])));
  const found = new Router(net).candidates(at(0, 0), at(5000, 0), now).map((c) => c.legs.map((l) => net.patterns[l.pattern].route).join());
  expect(found.sort()).toEqual(['1', '2', '3', '4']);
});

test('drops alternatives that could not arrive within 45 minutes of the best', () => {
  const net = network([[0, 0], [5000, 0]], [pat('kmb', '1', [0, 1], [0, 600]), pat('kmb', 'far', [0, 1], [0, 600 + 46 * 60])]);
  expect(new Router(net).candidates(at(0, 0), at(5000, 0), now)).toHaveLength(1);
});

test('offers walking when the place is close, and only walking next door', () => {
  const net = network([[0, 0], [1500, 0]], [pat('kmb', '1', [0, 1], [0, 300])]);
  expect(new Router(net).candidates(at(0, 0), at(1500, 0), now).some((c) => c.legs.length === 0)).toBe(true);
  expect(new Router(net).candidates(at(0, 0), at(50, 0), now)).toEqual([{ legs: [], walkAfter: walkSeconds(50) }]);
});

test('does not suggest a one-stop feeder that barely saves any time', () => {
  // walking to the main stop takes two minutes, so riding there first is pointless
  const near = network([[0, 0], [100, 0], [8000, 0]], [pat('kmb', 'feeder', [0, 1], [0, 30]), pat('kmb', 'main', [1, 2], [0, 900])]);
  const names = (net: Network) => new Router(net).candidates(at(0, 0), at(8000, 0), now).map((c) => c.legs.map((l) => net.patterns[l.pattern].route).join('>'));
  expect(names(near)).toEqual(['main']);
  const far = network([[0, 0], [850, 0], [8000, 0]], [pat('kmb', 'feeder', [0, 1], [0, 120], EVERY(120)), pat('kmb', 'main', [1, 2], [0, 900], EVERY(120))]);
  expect(names(far).sort()).toEqual(['feeder>main', 'main']);
});

test('finds a useful change even when hopping on the direct bus further along would be quicker', () => {
  const net = network([[0, 0], [3000, 0], [9000, 0], [12000, 0], [0, 300]], [
    pat('mtr', 'A', [0, 1, 2], [0, 180, 1800]),
    pat('mtr', 'B', [2, 3], [0, 180]),
    pat('kmb', 'direct', [4, 1, 3], [0, 120, 900]),
  ]);
  const found = new Router(net).candidates(at(0, 0), at(12000, 0), now).map((c) => c.legs.map((l) => net.patterns[l.pattern].route).join('>'));
  expect(found.sort()).toEqual(['A>B', 'direct']);
});

const routesOf = (net: Network, north: number) =>
  new Router(net).candidates(at(0, 0), at(north, 0), now).map((c) => c.legs.map((l) => net.patterns[l.pattern].route).join('>'));

test('keeps other ways on from the same first vehicle, not just the quickest', () => {
  const net = network([[0, 0], [9000, 0], [16000, 0]], [
    pat('kmb', 'A', [0, 1], [0, 900]),
    pat('kmb', 'X', [1, 2], [0, 600]), pat('kmb', 'Y', [1, 2], [0, 700]), pat('kmb', 'Z', [1, 2], [0, 800]),
  ]);
  expect(routesOf(net, 16000).sort()).toEqual(['A>X', 'A>Y', 'A>Z']);
});

test('always checks going by MTR all the way, however many buses look a little quicker', () => {
  const net = network([[0, 0], [9000, 0], [16000, 0]], [
    pat('mtr', 'A', [0, 1], [0, 600]), pat('mtr', 'B', [1, 2], [0, 900]),
    ...[1, 2, 3, 4, 5].map((n) => pat('kmb', `X${n}`, [1, 2], [0, 600 + n])),
  ]);
  expect(routesOf(net, 16000)).toContain('A>B');
});

test('does not suggest walking across the city', () => {
  const net = network([[0, 0], [5000, 0]], [pat('kmb', '1', [0, 1], [0, 600])]);
  expect(new Router(net).candidates(at(0, 0), at(5000, 0), now).every((c) => c.legs.length > 0)).toBe(true);
});

// Two shores 700 m apart. The helpers put [0, 0] at Tsim Sha Tsui, so the drawing starts there too.
const harbour = (rows: string[], points: [number, number][], patterns: Pattern[]): Network =>
  ({ ...network(points, patterns), walk: streetsOf(rows, [-25, -25]) });
const water = (width: number) => Array.from({ length: 26 }, () => '.'.repeat(width));
const shore = (width: number) => '#'.repeat(width);

test('never walks across water, and does not let that walk hide the ferry', () => {
  const net = harbour([shore(40), ...water(40), shore(40)], [[0, 400], [675, 400]], [pat('ferry', 'F', [0, 1], [0, 1500], EVERY(600))]);
  const found = new Router(net).candidates(at(0, 0), at(675, 0), now);
  expect(found.map((c) => c.legs.length)).toEqual([1]);
});

test('walks round by the bridge when there is one', () => {
  const bridge = water(40).map((row) => `${row.slice(0, 30)}#${row.slice(31)}`);
  const net = harbour([shore(40), ...bridge, shore(40)], [[0, 400], [675, 400]], [pat('ferry', 'F', [0, 1], [0, 3000], EVERY(600))]);
  const [walk] = new Router(net).candidates(at(0, 0), at(675, 0), now).filter((c) => !c.legs.length);
  expect(walk.walkAfter).toBeGreaterThan(walkSeconds(1600));
  expect(walk.walkAfter).toBeLessThan(walkSeconds(2300));
});

test('does not change between stops on opposite shores', () => {
  const stops: [number, number][] = [[0, -9000], [0, 0], [300, 0], [300, 9000]];
  const lines = [pat('kmb', 'A', [0, 1], [0, 900]), pat('kmb', 'B', [2, 3], [0, 900])];
  const from = (net: Network) => new Router(net).search(at(0, -9000), at(300, 9000), now, new Set());
  const land = Array.from({ length: 14 }, () => shore(730));
  const sea = land.map((row, i) => (i > 3 && i < 10 ? '.'.repeat(730) : row));
  const drawn = (rows: string[]): Network => ({ ...network(stops, lines), walk: streetsOf(rows, [-25, -9050]) });
  expect(from(drawn(land))).toHaveLength(1);
  expect(from(drawn(sea))).toHaveLength(0);
});

const real = 'public/data/network.json';
test.runIf(existsSync(real))('real network: Tsim Sha Tsui to Central includes the Tsuen Wan line and is quick', () => {
  const net: Network = JSON.parse(readFileSync(real, 'utf8'));
  const router = new Router(net);
  const t0 = performance.now();
  const found = router.candidates({ lat: 22.2977, lng: 114.1722 }, { lat: 22.2822, lng: 114.1577 }, now);
  expect(performance.now() - t0).toBeLessThan(3000);
  expect(found.some((c) => net.patterns[c.legs[0]?.pattern]?.route === 'TWL')).toBe(true);
  expect(found.length).toBeGreaterThanOrEqual(5);
});

test.runIf(existsSync(real))('real network: Tai Po to Causeway Bay includes the East Rail line and a change to the Island line', () => {
  const net: Network = JSON.parse(readFileSync(real, 'utf8'));
  const found = new Router(net).candidates({ lat: 22.4445, lng: 114.1705 }, { lat: 22.2803, lng: 114.185 }, hk('2026-12-23T09:40:00'));
  expect(found.map((c) => c.legs.map((l) => net.patterns[l.pattern].route).join('>'))).toContain('EAL>ISL');
});

test.runIf(existsSync(real))('real network: walks over the Shing Mun River bridges but not over the harbour', () => {
  const router = new Router(JSON.parse(readFileSync(real, 'utf8')));
  const onFoot = (o: [number, number], d: [number, number]) =>
    router.candidates({ lat: o[0], lng: o[1] }, { lat: d[0], lng: d[1] }, now).some((c) => !c.legs.length);
  expect(onFoot([22.2937, 114.1687], [22.2873, 114.1612])).toBe(false); // Star Ferry to Central
  expect(onFoot([22.2893, 114.237], [22.279, 114.229])).toBe(false); // Lei Yue Mun to Shau Kei Wan
  expect(onFoot([22.3817, 114.187], [22.3745, 114.1865])).toBe(true); // Sha Tin centre to Che Kung Temple
  expect(onFoot([22.243, 114.1555], [22.248, 114.1545])).toBe(true); // Ap Lei Chau to Aberdeen
});
