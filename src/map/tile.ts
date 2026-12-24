import type { XY } from '../core/geo.ts';
import { readLines } from '../core/lines.ts';

/**
 * How a way is drawn: h highway, m main road, s street, v service road, w pedestrian street, f path,
 * i path indoors or underground, u steps, c cycle track, t road in a tunnel, r railway, l light rail or tram.
 */
export type Style = 'h' | 'm' | 's' | 'v' | 'w' | 'f' | 'i' | 'u' | 'c' | 't' | 'r' | 'l';

export interface Way {
  style: Style;
  /** who may walk there: '' anyone, p residents and the like, x nobody */
  foot: '' | 'p' | 'x';
  name: string | null;
  /** east, north, east, north… */
  line: number[];
}

/** One square kilometre of the map, called by how many kilometres east and north it is: 40_31. */
export interface Tile {
  id: string;
  ways: Way[];
  green: number[][];
  sand: number[][];
  water: number[][];
  pier: number[][];
  /** buildings */
  homes: number[][];
  labels: { at: XY; size: number; name: string }[];
}

type Outlines = 'green' | 'sand' | 'water' | 'pier' | 'homes';
export type RawTile = { names?: string[]; ways?: Record<string, string>; labels?: [number, number, number, string][] } & { [k in Outlines]?: string };

// Keep in step with scripts/map-tiles.py.
const SIDE = 1000;
const UNIT = 0.5; // metres that the numbers in the files count in

/** The squares that touch the area between two corners. */
export function squaresIn([west, south]: XY, [east, north]: XY): string[] {
  const ids: string[] = [];
  for (let y = Math.floor(south / SIDE); y <= Math.floor(north / SIDE); y++) {
    for (let x = Math.floor(west / SIDE); x <= Math.floor(east / SIDE); x++) ids.push(`${x}_${y}`);
  }
  return ids;
}

export function parseTile(id: string, raw: RawTile): Tile {
  const [x, y] = id.split('_').map((n) => +n * SIDE);
  const outlines = (kind: Outlines) => readLines(raw[kind], [x, y], UNIT, 0).map((l) => l.line);
  return {
    id,
    ways: Object.entries(raw.ways ?? {}).flatMap(([kind, text]) =>
      readLines(text, [x, y], UNIT, 1).map(({ head, line }): Way => ({ style: kind[0] as Style, foot: (kind[1] ?? '') as Way['foot'], name: head ? raw.names![head - 1] : null, line }))),
    green: outlines('green'), sand: outlines('sand'), water: outlines('water'), pier: outlines('pier'), homes: outlines('homes'),
    labels: (raw.labels ?? []).map(([east, north, size, name]) => ({ at: [x + east * UNIT, y + north * UNIT], size, name })),
  };
}
