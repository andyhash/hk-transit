import type { XY } from '../../src/core/geo.ts';
import type { WalkMap } from '../../src/core/types.ts';
import type { Tile } from '../../src/map/tile.ts';
import { Queue, walkable } from '../../src/map/ways.ts';

type Line = XY[];

/** Metres that points are rounded to. */
const UNIT = 8;
/** Metres a street may lie away from the line that stands for it. */
const SLACK = 16;
/** Dead ends with fewer metres than this are left out. */
const STUB = 50;
/** Streets that meet no others are joined to the nearest one within this many metres: the map lacks a gate there, or a few steps. */
const GAP = 100;
/** With this many metres of street they are an island, and stay one. */
const ISLAND = 20_000;
/** A street is left out where another way beside it is at most so many times as long and so many metres longer, and never further off than this. */
const TIMES = 1.25;
const LONGER = 40;
const BESIDE = 45;
/** Side in metres of the squares that streets are looked up by. */
const CELL = 100;

/**
 * The network that walks are counted on: the streets of the map and where they meet, less everything that makes
 * no difference to how far it is from one place to another. The whole of it is small enough to send to a phone.
 */
export function walkMap(tiles: Tile[]): WalkMap {
  const streets = tiles.flatMap((t) => t.ways.filter(walkable).map(({ line }) => line.flatMap((_, i) => (i % 2 ? [] : [[line[i], line[i + 1]] as XY]))));
  const whole = trimmed(chains(joined(streets)));
  let lines = chains(whole.map((l) => simplified(l, SLACK).map(([x, y]): XY => [Math.round(x / UNIT), Math.round(y / UNIT)])));
  for (let round = 0; round < 2; round++) lines = chains(thinned(lines)); // the second time finds longer ones
  // The last chains() leaves out loops that have shrunk to a point.
  return { unit: UNIT, lines: packLines(trails(chains(lines.map((l) => simplified(l, SLACK / UNIT))))) };
}

const key = ([x, y]: XY) => x * 2 * 0x100000 + y * 2; // points are half metres apart at least
const apart = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const length = (line: Line) => line.reduce((sum, p, i) => (i ? sum + apart(p, line[i - 1]) : 0), 0);
const ends = (line: Line) => [line[0], line[line.length - 1]];

/** The point nearest to `p` on the stretch from a to b. */
function foot(p: XY, a: XY, b: XY): XY {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const share = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return [a[0] + dx * share, a[1] + dy * share];
}

/** Points along a line, no further from one to the next than `step`. */
function along(line: Line, step: number): XY[] {
  return line.flatMap((b, i) => {
    const a = line[i - 1];
    const n = i ? Math.max(1, Math.ceil(apart(a, b) / step)) : 1;
    return Array.from({ length: n }, (_, k): XY => (k === n - 1 ? b : [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n]));
  });
}

/** Numbers points, giving the same number to the same place. */
function numbering() {
  const known = new Map<number, number>();
  return (p: XY) => {
    const k = key(p);
    let i = known.get(k);
    if (i === undefined) known.set(k, (i = known.size));
    return i;
  };
}

/** Adds a line from each part that meets no other to the nearest one, if that is near enough. */
function joined(lines: Line[]): Line[] {
  const number = numbering();
  const up: number[] = [];
  const part = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const metres: number[] = [];
  for (const line of lines) {
    for (const p of line) { const i = number(p); if (i === up.length) { up.push(i); metres.push(0); } }
    const [first, ...rest] = line.map((p) => part(number(p)));
    for (const i of rest) if (part(i) !== part(first)) { metres[part(first)] += metres[part(i)]; up[part(i)] = part(first); }
    metres[part(first)] += length(line);
  }

  /** A stretch of a line: the one that ends at its point `i`. */
  interface Stretch { line: Line; i: number }
  const cell = ([x, y]: XY, dx = 0, dy = 0) => (Math.floor(y / CELL) + dy) * 10_000 + Math.floor(x / CELL) + dx;
  const near = new Map<number, Stretch[]>();
  const parts = new Map<number, XY[]>();
  for (const line of lines) {
    const own = part(number(line[0]));
    if (metres[own] < ISLAND) parts.set(own, [...(parts.get(own) ?? []), ...line]);
    for (let i = 1; i < line.length; i++) for (const c of new Set(along([line[i - 1], line[i]], CELL / 2).map((p) => cell(p)))) {
      const listed = near.get(c);
      if (listed) listed.push({ line, i });
      else near.set(c, [{ line, i }]);
    }
  }

  const links: Line[] = [];
  const met = new Map<Line, { i: number; at: XY }[]>(); // points that lines gain where another now joins them
  for (const [own, points] of [...parts].sort((a, b) => metres[a[0]] - metres[b[0]])) {
    if (metres[part(own)] >= ISLAND) continue; // others have joined it since
    let gap = GAP;
    let link: { from: XY; at: XY; line: Line; i: number } | null = null;
    for (const p of points) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) for (const { line, i } of near.get(cell(p, dx, dy)) ?? []) {
      const [x, y] = foot(p, line[i - 1], line[i]);
      if (apart(p, [x, y]) >= gap || part(number(line[i])) === part(own)) continue;
      gap = apart(p, [x, y]);
      link = { from: p, at: [Math.round(x * 2) / 2, Math.round(y * 2) / 2], line, i };
    }
    if (!link) continue;
    links.push([link.from, link.at]);
    met.set(link.line, [...(met.get(link.line) ?? []), link]);
    const [from, to] = [part(own), part(number(link.line[0]))];
    metres[to] += metres[from];
    up[from] = to;
  }
  const whole = lines.map((line) => line.flatMap((p, i) => {
    const gained = (met.get(line) ?? []).filter((m) => m.i === i).map((m) => m.at);
    return [...gained.sort((a, b) => apart(a, line[i - 1]) - apart(b, line[i - 1])), p];
  }));
  return [...whole, ...links];
}

/** Cuts and joins lines so that each runs from one junction or dead end to the next. What is there twice is kept once. */
function chains(lines: Line[]): Line[] {
  const number = numbering();
  const points: XY[] = [];
  const next: number[][] = [];
  const point = (p: XY) => { const i = number(p); if (i === points.length) { points.push(p); next.push([]); } return i; };
  for (const line of lines) for (let i = 1; i < line.length; i++) {
    const [a, b] = [point(line[i - 1]), point(line[i])];
    if (a !== b && !next[a].includes(b)) { next[a].push(b); next[b].push(a); }
  }
  const found: Line[] = [];
  const passed = new Uint8Array(points.length);
  const follow = (from: number, to: number) => {
    const line = [from, to];
    for (let at = to; next[at].length === 2 && at !== from; line.push(at)) {
      passed[at] = 1;
      at = next[at][next[at][0] === line[line.length - 2] ? 1 : 0];
    }
    // Every line is met from both of its ends.
    const [last, end] = line.slice(-2);
    if (from < end || (from === end && to < last)) found.push(line.map((i) => points[i]));
  };
  next.forEach((to, i) => { if (to.length !== 2) for (const t of to) follow(i, t); });
  next.forEach((to, i) => { if (to.length === 2 && !passed[i]) for (const t of to) follow(i, t); }); // rings that meet nothing
  return found;
}

/** Leaves out short dead ends, and then those that were only made longer by one. */
function trimmed(lines: Line[]): Line[] {
  for (let round = 0; round < 2; round++) {
    const meeting = new Map<number, number>();
    for (const line of lines) for (const p of ends(line)) meeting.set(key(p), (meeting.get(key(p)) ?? 0) + 1);
    lines = chains(lines.filter((line) => ends(line).filter((p) => meeting.get(key(p)) === 1).length !== 1 || length(line) >= STUB));
  }
  return lines;
}

/** Leaves out points without which a line still runs within `slack` of where it did. */
function simplified(line: Line, slack: number): Line {
  let far = slack;
  let at = 0;
  const [a, b] = ends(line);
  for (let i = 1; i < line.length - 1; i++) {
    const off = apart(line[i], foot(line[i], a, b));
    if (off > far) [far, at] = [off, i];
  }
  return at ? [...simplified(line.slice(0, at + 1), slack), ...simplified(line.slice(at), slack).slice(1)] : [a, b];
}

/** Leaves out every street that another way beside it can stand for. Points count in UNIT. */
function thinned(lines: Line[]): Line[] {
  const number = numbering();
  const next: { to: number; metres: number; line: Line }[][] = [];
  const kept: Line[] = [];
  const sized = lines.map((line) => ({ line, metres: length(line) * UNIT })).sort((a, b) => a.metres - b.metres);
  for (const { line, metres } of sized) {
    const [from, to] = ends(line).map(number);
    while (next.length <= Math.max(from, to)) next.push([]);
    if (from === to && metres < LONGER) continue;
    const other = from === to ? null : shortest(next, from, to, metres * TIMES + LONGER);
    const beside = (p: XY) => other!.some((l) => l.some((b, i) => i > 0 && apart(p, foot(p, l[i - 1], b)) * UNIT <= BESIDE));
    if (other && along(line, 25 / UNIT).every(beside)) continue;
    kept.push(line);
    next[from].push({ to, metres, line });
    next[to].push({ to: from, metres, line });
  }
  return kept;
}

/** The lines of the shortest way between two points, if it is within the limit. */
function shortest(next: { to: number; metres: number; line: Line }[][], from: number, to: number, limit: number): Line[] | null {
  const cost = new Map([[from, 0]]);
  const via = new Map<number, { from: number; line: Line }>();
  const queue = new Queue();
  queue.add(from, 0);
  for (let p = queue.take(); p !== undefined && p !== to; p = queue.take()) {
    for (const step of next[p]) {
      const far = cost.get(p)! + step.metres;
      if (far > limit || far >= (cost.get(step.to) ?? Infinity)) continue;
      cost.set(step.to, far);
      via.set(step.to, { from: p, line: step.line });
      queue.add(step.to, far);
    }
  }
  if (!via.has(to)) return null;
  const way: Line[] = [];
  for (let p = to; p !== from; p = via.get(p)!.from) way.push(via.get(p)!.line);
  return way;
}

/** Runs lines on into one another, so that fewer of them have to say where they start, and lays them out by neighbourhood. */
function trails(lines: Line[]): Line[] {
  const at = new Map<number, Line[]>();
  for (const line of lines) for (const p of ends(line)) at.set(key(p), [...(at.get(key(p)) ?? []), line]);
  const used = new Set<Line>();
  const found = lines.flatMap((first) => {
    if (used.has(first)) return [];
    used.add(first);
    let trail = [...first];
    for (let side = 0; side < 2; side++) {
      for (;;) {
        const end = trail[trail.length - 1];
        const line = at.get(key(end))!.find((l) => !used.has(l));
        if (!line) break;
        used.add(line);
        trail.push(...(key(line[0]) === key(end) ? line : [...line].reverse()).slice(1));
      }
      trail = trail.reverse();
    }
    return [trail];
  });
  const place = ([[x, y]]: Line) => { const row = Math.floor(y / 64); return row * 100_000 + (row % 2 ? -x : x); };
  return found.sort((a, b) => place(a) - place(b));
}

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Whole numbers as text, six bits a letter: five of the number, lowest first, and one to say that more follow. Read by src/core/lines.ts. */
export const pack = (numbers: number[]) => numbers.map((n) => {
  let out = '';
  for (; n > 31; n = Math.floor(n / 32)) out += DIGITS[32 | (n % 32)];
  return out + DIGITS[n];
}).join('');
export const signed = (n: number) => (n >= 0 ? n * 2 : -n * 2 - 1);

/** Lines as text: how many points, then the steps to each from the one before. */
export function packLines(lines: Line[]): string {
  let at: XY = [0, 0];
  return pack(lines.flatMap((line) => [line.length, ...line.flatMap((p) => {
    const step = [signed(p[0] - at[0]), signed(p[1] - at[1])];
    at = p;
    return step;
  })]));
}
