import { pack, packLines, signed } from '../scripts/lib/streets.ts';
import { toXY, type XY } from '../src/core/geo.ts';
import type { Freq, Network, Op, Pattern, WalkMap } from '../src/core/types.ts';
import { parseTile, type Tile } from '../src/map/tile.ts';

/** Hong Kong wall-clock time to epoch seconds, independent of the machine's time zone. */
export const hk = (iso: string) => Date.parse(`${iso}+08:00`) / 1000;

export const SERVICES = { wk: '01111100', sat: '00000010', sun: '10000001', all: '11111111' };
export const hms = (h: number, m = 0) => h * 3600 + m * 60;
export const EVERY = (headway: number): Freq[] => [['all', hms(5), hms(24), headway]];

export const pat = (op: Op, route: string, stops: number[], off: number[], freq: Freq[] | null = EVERY(600), extra: Partial<Pattern> = {}): Pattern =>
  ({ op, route, dest: `往${stops[stops.length - 1]}`, stops, off, freq, ...extra });

/** Stops are laid out by [north metres, east metres] from Tsim Sha Tsui. */
export const network = (points: [number, number][], patterns: Pattern[]): Network => ({
  builtAt: '2026-12-22T00:00:00Z',
  holidays: ['20261225'],
  services: SERVICES,
  stops: points.map((xy, i) => ({ id: `S${i}`, name: `站${i}`, ...at(...xy) })),
  patterns,
});
export const at = (north: number, east: number) => ({ lat: 22.3 + north / 111195, lng: 114.17 + east / 102880 });

/** Streets to walk along, each drawn through points in metres [north, east] of Tsim Sha Tsui, as `at` has them. */
export const streets = (...lines: [number, number][][]): WalkMap =>
  ({ unit: 1, lines: packLines(lines.map((line) => line.map(([north, east]) => toXY(at(north, east)).map(Math.round) as XY))) });

/** Streets from a drawing, north at the top: one runs between every two # that touch, 25 m apart. corner: metres [north, east] of the bottom left. */
export function streetsOf(rows: string[], [north, east]: [number, number]): WalkMap {
  const open = (x: number, y: number) => rows[rows.length - 1 - y]?.[x] === '#';
  const spot = (x: number, y: number): [number, number] => [north + (y + 0.5) * 25, east + (x + 0.5) * 25];
  const lines: [number, number][][] = [];
  rows.forEach((row, y) => [...row].forEach((_, x) => {
    if (open(x, y)) for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) if (open(x + dx, y + dy)) lines.push([spot(x, y), spot(x + dx, y + dy)]);
  }));
  return streets(...lines);
}

/** A square of the street map, drawn in metres from the south-west corner of the whole map. Each way: kind, name, points. */
export function square(id: string, ways: [kind: string, name: string | null, ...points: [number, number][]][], homes: [number, number][][] = []): Tile {
  const corner = id.split('_').map((n) => +n * 2000);
  const names = [...new Set(ways.flatMap(([, name]) => name ?? []))];
  const text: Record<string, string> = {};
  const route = (points: [number, number][], at: number[]) => points.flatMap(([x, y]) => {
    const step = [signed(x * 2 - at[0]), signed(y * 2 - at[1])];
    at[0] = x * 2; at[1] = y * 2;
    return step;
  });
  const ends: Record<string, number[]> = {};
  for (const [kind, name, ...points] of ways) {
    const at = (ends[kind] ??= [...corner]);
    text[kind] = (text[kind] ?? '') + pack([name ? names.indexOf(name) + 1 : 0, points.length, ...route(points, at)]);
  }
  const at = [...corner];
  return parseTile(id, { names, ways: text, homes: pack(homes.flatMap((ring) => [ring.length, ...route(ring, at)])), labels: [[100, 40, 900, '測試大廈']] });
}
