import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { expect, test } from 'vitest';
import { distance, toLatLng, toXY } from '../src/core/geo.ts';
import { parseTile, squaresIn } from '../src/map/tile.ts';
import { square } from './helpers.ts';

const TIMES_SQUARE = { lat: 22.2782, lng: 114.182 };

test('turns positions into metres and back', () => {
  const [x, y] = toXY(TIMES_SQUARE);
  expect(distance(toLatLng([x, y]), TIMES_SQUARE)).toBeLessThan(0.1);
  expect(distance(toLatLng([x + 300, y]), TIMES_SQUARE)).toBeCloseTo(300, 0);
  expect(distance(toLatLng([x, y + 300]), TIMES_SQUARE)).toBeCloseTo(300, 0);
});

test('names the squares that an area touches', () => {
  expect(squaresIn([39_950, 28_100], [40_050, 28_900])).toEqual(['39_28', '40_28']);
  expect(squaresIn([39_100, 28_100], [39_200, 28_200])).toEqual(['39_28']);
});

test('reads lines, names, outlines and labels', () => {
  const t = square('2_1', [['s', '長街', [2000, 1010], [2050.5, 1010], [2100, 1400]], ['fp', null, [2050.5, 1010], [2040, 1000]], ['s', '短街', [2100, 1400], [2101, 1400]]], [[[2010, 1020], [2020, 1020], [2020, 1030]]]);
  expect(t.ways).toEqual([
    { style: 's', foot: '', name: '長街', line: [2000, 1010, 2050.5, 1010, 2100, 1400] },
    { style: 's', foot: '', name: '短街', line: [2100, 1400, 2101, 1400] },
    { style: 'f', foot: 'p', name: null, line: [2050.5, 1010, 2040, 1000] },
  ]);
  expect(t.homes).toEqual([[2010, 1020, 2020, 1020, 2020, 1030]]);
  expect(t.green).toEqual([]);
  expect(t.labels).toEqual([{ at: [2050, 1020], size: 900, name: '測試大廈' }]);
});

const read = (id: string) => parseTile(id, JSON.parse(readFileSync(`public/map/${id}.json`, 'utf8')));

test('the map made for the page has the real streets in the right place', () => {
  const [x, y] = toXY(TIMES_SQUARE);
  const t = read(`${Math.floor(x / 1000)}_${Math.floor(y / 1000)}`);
  const far = Math.min(...t.ways.filter((w) => w.name === '羅素街').flatMap((w) => w.line.flatMap((_, i, l) => (i % 2 ? [] : Math.hypot(l[i] - x, l[i + 1] - y)))));
  expect(far).toBeLessThan(80);
  expect(t.homes.length).toBeGreaterThan(50);
  expect(t.labels.some((l) => l.name.includes('時代廣場'))).toBe(true);
});

test('every square can be read, keeps to its own ground, and meets the next one', () => {
  const ids = readdirSync('public/map').map((f) => f.replace('.json', ''));
  expect(ids.length).toBeGreaterThan(1000);
  const edges = new Map<string, Set<string>>();
  for (const id of ids) {
    const [x0, y0] = id.split('_').map((n) => +n * 1000);
    const { ways } = read(id);
    for (const { line, name } of ways) {
      if (line.some((v, i) => Number.isNaN(v) || (i % 2 ? v < y0 || v > y0 + 1000 : v < x0 || v > x0 + 1000))) throw new Error(`${id}: ${name} leaves its square`);
      for (const i of [0, line.length - 2]) {
        if (line[i] % 1000 && line[i + 1] % 1000) continue;
        const k = `${line[i]},${line[i + 1]}`;
        edges.set(k, (edges.get(k) ?? new Set()).add(id));
      }
    }
  }
  const crossings = [...edges.values()];
  expect(crossings.length).toBeGreaterThan(5000);
  expect(crossings.filter((s) => s.size > 1).length / crossings.length).toBeGreaterThan(0.98);
  expect(existsSync('public/map/index.html')).toBe(false);
});
