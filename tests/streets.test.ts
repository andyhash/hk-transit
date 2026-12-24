import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { walkMap } from '../scripts/lib/streets.ts';
import { distance, toLatLng, toXY, type XY } from '../src/core/geo.ts';
import type { Network, Stop } from '../src/core/types.ts';
import { Walks } from '../src/core/walk.ts';
import { parseTile, squaresIn, type Tile } from '../src/map/tile.ts';
import { wayOnFoot } from '../src/map/ways.ts';
import { square } from './helpers.ts';

/** Metres on foot between two spots, given in metres on the map, by the network made from some squares of it. */
const metres = (tiles: Tile[], a: XY, b: XY) => new Walks(walkMap(tiles)).metres(toLatLng(a), toLatLng(b), 5000);

test('keeps the streets and where they meet, across the edges of squares too', () => {
  const west = square('0_0', [['s', '長街', [200, 500], [600, 500], [1000, 500]], ['f', null, [600, 500], [600, 900]]]);
  const east = square('1_0', [['s', '長街', [1000, 500], [1400, 500]]]);
  expect(metres([west, east], [600, 900], [1400, 500])).toBeCloseTo(1200, -2);
  expect(metres([west, east], [200, 500], [600, 900])).toBeCloseTo(800, -2);
});

test('two streets one above the other do not meet, however close they run', () => {
  const slope = square('0_0', [['s', '上街', [100, 300], [500, 300], [900, 250]], ['s', '下街', [100, 240], [500, 240], [900, 250]]]);
  expect(metres([slope], [100, 300], [100, 240])).toBeGreaterThan(1500);
});

test('leaves out a pavement that only runs beside its street, but not a loop that leads somewhere else', () => {
  const beside = square('0_0', [['m', '大路', [100, 100], [900, 100]], ['f', null, [100, 100], [110, 112], [890, 112], [900, 100]]]);
  const alone = square('0_0', [['m', '大路', [100, 100], [900, 100]]]);
  expect(walkMap([beside]).lines.length).toBeLessThanOrEqual(walkMap([alone]).lines.length + 1);
  const loop = square('0_0', [['s', '街', [100, 100], [700, 100]], ['s', '山路', [100, 100], [100, 400], [700, 400], [700, 100]]]);
  expect(metres([loop], [400, 400], [400, 100])).toBeCloseTo(900, -2);
});

test('takes a path that stops just short of a street to join it, but makes no way over a wide gap', () => {
  const gap = (wide: number) => square('0_0', [['s', '街', [0, 100], [900, 100]], ['f', '邨內', [400, 100 + wide], [400, 600]], ['f', null, [400, 600], [600, 600]]]);
  for (const [far, end] of [[1000, 100], [1200, 900]]) expect(metres([gap(15)], [600, 600], [end, 100])).toBeCloseTo(far, -2);
  expect(metres([gap(200)], [600, 600], [100, 100])).toBe(Infinity);
});

test('a turning circle at the end of a street, too small to keep, does not cut off what is beside it', () => {
  const end = square('0_0', [['s', '街', [200, 504], [600, 504]], ['s', null, [600, 504], [618, 504], [600, 522], [600, 504]]]);
  expect(metres([end], [620, 510], [200, 504])).toBeCloseTo(420, -2);
});

test('keeps off anything closed to walkers', () => {
  for (const kind of ['hx', 'tx', 'mx', 'r']) expect(metres([square('0_0', [['s', '甲', [100, 100], [100, 200]], ['s', '乙', [900, 100], [900, 200]], [kind, null, [100, 100], [900, 100]]])], [100, 200], [900, 200]), kind).toBe(Infinity);
});

const real = 'public/data/network.json';
test.runIf(existsSync(real))('real network: walks between stops are as long as the way drawn on the map', () => {
  const net: Network = JSON.parse(readFileSync(real, 'utf8'));
  const walks = new Walks(net.walk);
  const here = new Set(readdirSync('public/map'));
  const length = (line: XY[]) => line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0);
  const off: number[] = [];
  for (let i = 0; off.length < 80; i += 97) {
    const a = net.stops[i];
    const b = net.stops.find((s: Stop, j) => j > (i * 31) % net.stops.length && distance(a, s) > 100 && distance(a, s) < 500);
    if (!b || a.exits || b.exits) continue;
    const [p, q] = [toXY(a), toXY(b)];
    const ids = squaresIn([Math.min(p[0], q[0]) - 500, Math.min(p[1], q[1]) - 500], [Math.max(p[0], q[0]) + 500, Math.max(p[1], q[1]) + 500]).map((id) => `${id}.json`).filter((f) => here.has(f));
    const way = wayOnFoot(ids.map((f) => parseTile(f.replace('.json', ''), JSON.parse(readFileSync(`public/map/${f}`, 'utf8')))), [p], [q]);
    if (way) off.push(Math.abs(walks.metres(a, b, 5000) - length(way.line)));
  }
  off.sort((x, y) => x - y);
  expect(off[40]).toBeLessThan(25);
  expect(off[72], 'nine in ten').toBeLessThan(120);
});
