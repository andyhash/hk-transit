import type { XY } from '../core/geo.ts';
import type { Style, Tile, Way } from './tile.ts';

/** How long a metre feels on each kind of way. People keep off the ones left out. */
const EFFORT: Partial<Record<Style, number>> = { f: 1, w: 1, i: 1.1, s: 1.15, v: 1.2, m: 1.4, u: 1.4, c: 1.6 };
const PRIVATE = 1.6;
/** Whether people may walk along a way. */
export const walkable = ({ style, foot }: Way) => EFFORT[style] !== undefined && foot !== 'x';
/** Getting to the first street, over ground the map says nothing about. */
const ROUGH = 2;
/** Metres from any street at which there is nothing sensible to draw. */
const REACH = 200;
/** Streets this many metres further off than the nearest one are worth trying too: the nearest may lead nowhere. */
const SPARE = 40;

/** A way on foot, from one of the starting points to one of the ends. */
export interface OnFoot { line: XY[]; from: number; to: number }

/** Streets as points joined to one another. */
interface Streets { x: number[]; y: number[]; a: number[]; b: number[]; cost: number[]; next: number[][] }
/** Where a point meets a street: part of the way along the stretch with that number. */
interface Joint { stretch: number; along: number; at: XY; gap: number }

function join(tiles: Tile[]): Streets {
  const s: Streets = { x: [], y: [], a: [], b: [], cost: [], next: [] };
  const known = new Map<number, number>();
  const point = (x: number, y: number) => {
    const key = x * 2 * 0x100000 + y * 2;
    let i = known.get(key);
    if (i === undefined) {
      known.set(key, (i = s.x.length));
      s.x.push(x); s.y.push(y); s.next.push([]);
    }
    return i;
  };
  for (const { ways } of tiles) for (const way of ways) {
    if (!walkable(way)) continue;
    const { style, foot, line } = way;
    let a = point(line[0], line[1]);
    for (let i = 2; i < line.length; i += 2) {
      const b = point(line[i], line[i + 1]);
      const stretch = s.a.length;
      s.a.push(a); s.b.push(b);
      s.cost.push(Math.hypot(s.x[a] - s.x[b], s.y[a] - s.y[b]) * EFFORT[style]! * (foot === 'p' ? PRIVATE : 1));
      s.next[a].push(stretch); s.next[b].push(stretch);
      a = b;
    }
  }
  return s;
}

/** The nearest point on a stretch between two places. */
function nearest(x: number, y: number, ax: number, ay: number, bx: number, by: number): { along: number; at: XY; gap: number } {
  const [dx, dy] = [bx - ax, by - ay];
  const along = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  const at: XY = [ax + dx * along, ay + dy * along];
  return { along, at, gap: Math.hypot(at[0] - x, at[1] - y) };
}

function joints(s: Streets, [x, y]: XY): Joint[] {
  const found: Joint[] = [];
  let closest = REACH;
  for (let i = 0; i < s.a.length; i++) {
    const [a, b] = [s.a[i], s.b[i]];
    const reach = closest + SPARE;
    if (Math.min(s.x[a], s.x[b]) > x + reach || Math.max(s.x[a], s.x[b]) < x - reach || Math.min(s.y[a], s.y[b]) > y + reach || Math.max(s.y[a], s.y[b]) < y - reach) continue;
    const near = nearest(x, y, s.x[a], s.y[a], s.x[b], s.y[b]);
    if (near.gap > reach || near.gap > REACH) continue;
    closest = Math.min(closest, near.gap);
    found.push({ stretch: i, ...near });
  }
  return found.filter((j) => j.gap <= closest + SPARE);
}

/** The easiest way on foot along the streets of these squares, or null if there is none. */
export function wayOnFoot(tiles: Tile[], from: XY[], to: XY[]): OnFoot | null {
  const s = join(tiles);
  const starts = from.flatMap((p, i) => joints(s, p).map((j) => ({ ...j, i })));
  const ends = to.flatMap((p, i) => joints(s, p).map((j) => ({ ...j, i })));
  if (!starts.length || !ends.length) return null;

  const cost = new Float64Array(s.x.length).fill(Infinity);
  const via = new Int32Array(s.x.length).fill(-1); // the point before; below -1, the start
  const queue = new Queue();
  const reach = (p: number, c: number, before: number) => { if (c < cost[p]) { cost[p] = c; via[p] = before; queue.add(p, c); } };
  starts.forEach((j, i) => {
    reach(s.a[j.stretch], j.gap * ROUGH + s.cost[j.stretch] * j.along, -2 - i);
    reach(s.b[j.stretch], j.gap * ROUGH + s.cost[j.stretch] * (1 - j.along), -2 - i);
  });

  let best = Infinity;
  let start = starts[0];
  let end = ends[0];
  let last = -1; // the point before the end; -1 when both ends are on one stretch
  const arrivals = new Map<number, { end: (typeof ends)[number]; rest: number }[]>();
  for (const e of ends) {
    for (const st of starts) {
      if (st.stretch !== e.stretch) continue;
      const c = (st.gap + e.gap) * ROUGH + Math.abs(st.along - e.along) * s.cost[e.stretch];
      if (c < best) [best, start, end, last] = [c, st, e, -1];
    }
    for (const [p, share] of [[s.a[e.stretch], e.along], [s.b[e.stretch], 1 - e.along]]) {
      const at = arrivals.get(p) ?? [];
      at.push({ end: e, rest: s.cost[e.stretch] * share + e.gap * ROUGH });
      arrivals.set(p, at);
    }
  }
  const done = new Uint8Array(s.x.length);
  for (let p = queue.take(); p !== undefined && cost[p] < best; p = queue.take()) {
    if (done[p]) continue;
    done[p] = 1;
    for (const { end: e, rest } of arrivals.get(p) ?? []) if (cost[p] + rest < best) [best, end, last] = [cost[p] + rest, e, p];
    for (const i of s.next[p]) reach(s.a[i] === p ? s.b[i] : s.a[i], cost[p] + s.cost[i], p);
  }
  if (best === Infinity) return null;

  const line: XY[] = [to[end.i], end.at];
  let p = last;
  for (; p >= 0; p = via[p]) line.push([s.x[p], s.y[p]]);
  if (last >= 0) start = starts[-2 - p];
  line.push(start.at, from[start.i]);
  return { line: line.reverse().filter(([x, y], i, l) => !i || x !== l[i - 1][0] || y !== l[i - 1][1]), from: start.i, to: end.i };
}

/** Gives back whatever was added with the lowest cost. */
export class Queue {
  private readonly items: number[] = [];
  private readonly costs: number[] = [];
  add(item: number, cost: number) {
    const { items, costs } = this;
    let i = items.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (costs[up] <= cost) break;
      items[i] = items[up]; costs[i] = costs[up];
      i = up;
    }
    items[i] = item; costs[i] = cost;
  }
  take(): number | undefined {
    const { items, costs } = this;
    if (!items.length) return undefined;
    const top = items[0];
    const item = items.pop()!;
    const cost = costs.pop()!;
    if (items.length) {
      let i = 0;
      for (;;) {
        let down = 2 * i + 1;
        if (down >= items.length) break;
        if (down + 1 < items.length && costs[down + 1] < costs[down]) down++;
        if (costs[down] >= cost) break;
        items[i] = items[down]; costs[i] = costs[down];
        i = down;
      }
      items[i] = item; costs[i] = cost;
    }
    return top;
  }
}

/** Kinds of way whose name says where someone is. */
const PLACES = new Set<Style>(['m', 's', 'v', 'w', 'f']);
const BESIDE = 120; // metres
const CHINESE = /[\u3400-\u9fff]/;

/** The name of the street that someone is on or beside. */
export function streetAt(tiles: Tile[], [x, y]: XY): string | null {
  let best = BESIDE;
  let street: string | null = null;
  for (const { ways } of tiles) for (const { style, name, line } of ways) {
    if (!name || !PLACES.has(style) || !CHINESE.test(name)) continue;
    for (let i = 2; i < line.length; i += 2) {
      const { gap } = nearest(x, y, line[i - 2], line[i - 1], line[i], line[i + 1]);
      if (gap < best) [best, street] = [gap, name];
    }
  }
  return street;
}
