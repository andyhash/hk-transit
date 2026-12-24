import { distance, walkSeconds } from './geo.ts';
import { Timetable } from './timetable.ts';
import type { Candidate, LatLng, Leg, Network, Op, Pattern } from './types.ts';
import { Walks } from './walk.ts';

const MAX_LEGS = 3; // at most two changes
// Furthest walks, in metres along the streets.
const BUS_WALK = 1200;
const MTR_WALK = 1900;
const REMOTE_WALK = 3200; // used only where nothing is closer
const CHANGE_WALK = 560;
const WALK_ONLY_MAX = 40 * 60;
const KEEP_WITHIN = 45 * 60;
const MAX_SEARCHES = 12;
const MAX_CANDIDATES = 24;
/** The best few first vehicles are each tried with this many further ways to carry on from them. */
const FIRSTS_TO_EXTEND = 4;
const MORE_WAYS_ON = 2;
/** An extra vehicle has to save at least this much to be worth suggesting. */
export const WORTH_CHANGING = 180;
/** Nothing covers ground faster than this (m/s, straight line), so stops too far to make it can be skipped. */
const TOP_SPEED = 25;

const slack = (mtr: number, other: number): Record<Op, number> =>
  ({ kmb: other, ctb: other, gmb: other, nlb: other, mtrbus: other, lrt: other, mtr, tram: other, peak: other, ferry: other, resbus: other });
/** Seconds from arriving at the stop or station entrance to being ready to board. */
export const BOARD_SLACK = slack(120, 45);
/** Seconds from the vehicle stopping to being out on the street. */
export const EXIT_SLACK = slack(60, 0);

export const routeKey = (p: Pattern) => `${p.op}:${p.route}:${p.dest}`;

/** Says which routes a search must leave alone, by route number and by leg (1 = first). */
type Skip = (pattern: number, leg: number) => boolean;

interface Found { candidate: Candidate; arrive: number }

export class Router {
  readonly net: Network;
  private readonly walks: Walks;
  private readonly patternsAt: number[][];
  private readonly isMtr: Uint8Array;
  // Stops a short walk from each one and the seconds to get there, in turns. Worked out when first needed.
  private readonly changes: (Int32Array | undefined)[] = [];
  // Every route's stops and times laid end to end: scanning these is the hot loop.
  private readonly first: Int32Array; // first[p] .. first[p + 1] is route p
  private readonly stopOf: Int32Array;
  private readonly offOf: Int32Array;
  private readonly keys: string[];

  constructor(net: Network) {
    this.net = net;
    this.walks = new Walks(net.walk, net.stops);
    this.keys = net.patterns.map(routeKey);
    this.first = new Int32Array(net.patterns.length + 1);
    net.patterns.forEach((p, i) => { this.first[i + 1] = this.first[i] + p.stops.length; });
    this.stopOf = Int32Array.from(net.patterns.flatMap((p) => p.stops));
    this.offOf = Int32Array.from(net.patterns.flatMap((p) => p.off));
    this.patternsAt = net.stops.map(() => []);
    this.isMtr = new Uint8Array(net.stops.length);
    net.patterns.forEach((p, i) => {
      for (const s of new Set(p.stops)) this.patternsAt[s].push(i);
      if (p.op === 'mtr') for (const s of p.stops) this.isMtr[s] = 1;
    });
  }

  /** Seconds on foot from one place to another: Infinity where nobody would walk that far. */
  walk(from: LatLng, to: LatLng): number {
    return walkSeconds(this.walks.metres(from, to, REMOTE_WALK));
  }

  /** Stops someone would walk to or from, with the walk in seconds. */
  private access(p: LatLng): [number, number][] {
    let found = this.walks.stopsFrom(p, MTR_WALK).filter(([s, m]) => m <= BUS_WALK || this.isMtr[s]);
    if (!found.length) found = this.walks.stopsFrom(p, REMOTE_WALK);
    return found.map(([s, m]) => [s, walkSeconds(m)]);
  }

  /** Least possible seconds from every stop to the destination. */
  private floor(d: LatLng): Float64Array {
    return Float64Array.from(this.net.stops, (s) => distance(s, d) / TOP_SPEED);
  }

  private changesFrom(s: number): Int32Array {
    const known = this.changes[s];
    if (known) return known;
    const out: number[] = [];
    for (const [n, m] of this.walks.stopsFrom(this.net.stops[s], CHANGE_WALK)) if (n !== s) out.push(n, walkSeconds(m));
    return (this.changes[s] = new Int32Array(out));
  }

  /** Seconds on foot between two stops near enough to change at. */
  private change(from: number, to: number): number {
    const near = this.changesFrom(from);
    let x = 0;
    while (near[x] !== to) x += 2;
    return near[x + 1];
  }

  /** For every stop of every route: when the first vehicle someone could walk to left its first stop. */
  private direct(from: [number, number][], tt: Timetable, now: number): Float64Array {
    const { patterns } = this.net;
    const out = new Float64Array(this.stopOf.length).fill(Infinity);
    const walk = new Map(from);
    for (const pi of new Set(from.flatMap(([s]) => this.patternsAt[s]))) {
      const base = this.first[pi];
      let start = Infinity;
      for (let x = base; x < this.first[pi + 1]; x++) {
        const w = walk.get(this.stopOf[x]);
        const t = w === undefined ? Infinity : now + w + BOARD_SLACK[patterns[pi].op];
        if (t - this.offOf[x] < start) {
          const leave = tt.board(pi, x - base, t, true);
          if (leave !== null) start = Math.min(start, leave - this.offOf[x]);
        }
        out[x] = start;
      }
    }
    return out;
  }

  /** Best journeys with one, two and three legs, keeping an extra change only when it arrives earlier. */
  search(o: LatLng, d: LatLng, now: number, banned: Set<string>): Candidate[] {
    const from = this.access(o);
    const to = this.access(d);
    const tt = new Timetable(this.net, now);
    return this.run(from, to, this.floor(d), this.direct(from, tt, now), tt, now, (p, leg) => leg === 1 && banned.has(this.keys[p]), Infinity).map((f) => f.candidate);
  }

  private run(from: [number, number][], to: [number, number][], floor: Float64Array, direct: Float64Array, tt: Timetable, now: number, skip: Skip, limit: number): Found[] {
    const { patterns } = this.net;
    const { first, stopOf, offOf } = this;
    const n = this.net.stops.length;
    const egress = new Map(to);

    // ready[k][s]: when someone could be at stop s having taken k vehicles. via[k][s]: the stop they walked from.
    const ready: Float64Array[] = [new Float64Array(n).fill(Infinity)];
    const via: Int32Array[] = [new Int32Array(n).fill(-1)];
    const rode: { pattern: Int32Array; from: Int32Array; to: Int32Array }[] = [];
    const best = new Float64Array(n).fill(Infinity);
    let bestEnd = limit;
    let marked = new Set<number>();
    for (const [s, walk] of from) { ready[0][s] = now + walk; marked.add(s); }

    const found: Found[] = [];
    for (let k = 1; k <= MAX_LEGS && marked.size; k++) {
      const queued = new Uint8Array(patterns.length);
      for (const s of marked) for (const p of this.patternsAt[s]) queued[p] = 1;

      const prev = ready[k - 1];
      const cur = new Float64Array(n).fill(Infinity);
      const walkedFrom = new Int32Array(n).fill(-1);
      const ride = { pattern: new Int32Array(n).fill(-1), from: new Int32Array(n), to: new Int32Array(n) };
      const alighted = new Set<number>();
      let endStop = -1;
      let endTime = bestEnd;

      for (let pi = 0; pi < queued.length; pi++) {
        if (!queued[pi]) continue;
        const p = patterns[pi];
        if (skip(pi, k)) continue;
        const board = BOARD_SLACK[p.op];
        const exit = EXIT_SLACK[p.op];
        const base = first[pi];
        const last = first[pi + 1] - 1;
        let start = Infinity; // when the vehicle we are on left its first stop
        let boardedAt = -1;
        for (let x = base; x <= last; x++) {
          const s = stopOf[x];
          const off = offOf[x];
          // Changing onto a vehicle one could have walked to is no journey of its own, and would hide better changes.
          if (boardedAt >= 0 && (k === 1 || start < direct[x] - WORTH_CHANGING)) {
            const t = start + off + exit;
            if (t < best[s] && t + floor[s] < endTime) {
              best[s] = cur[s] = t;
              ride.pattern[s] = pi; ride.from[s] = boardedAt; ride.to[s] = x - base;
              alighted.add(s);
              const walk = egress.get(s);
              if (walk !== undefined && t + walk < endTime) { endTime = t + walk; endStop = s; }
            }
          }
          const t = prev[s] + board;
          if (t - off < start && x < last) {
            const leave = tt.board(pi, x - base, t, k === 1);
            if (leave !== null && leave - off < start) { start = leave - off; boardedAt = x - base; }
          }
        }
      }

      rode.push(ride);
      if (endStop >= 0) {
        bestEnd = endTime;
        found.push({ arrive: endTime, candidate: { legs: this.trace(endStop, k, rode, via, from), walkAfter: egress.get(endStop)! } });
      }

      if (k === MAX_LEGS) break; // no more changes, so where one could walk to from here does not matter

      marked = new Set(alighted);
      const reached = new Float64Array(cur);
      for (const s of alighted) {
        if (cur[s] + floor[s] >= bestEnd) continue; // nor can anywhere one could walk to from here
        const changes = this.changesFrom(s);
        for (let x = 0; x < changes.length; x += 2) {
          const near = changes[x];
          const t = cur[s] + changes[x + 1];
          if (t < reached[near] && t < best[near] && t + floor[near] < bestEnd) {
            reached[near] = t; walkedFrom[near] = s; marked.add(near);
          }
        }
      }
      ready.push(reached);
      via.push(walkedFrom);
    }
    return found;
  }

  private trace(end: number, k: number, rode: { pattern: Int32Array; from: Int32Array; to: Int32Array }[], via: Int32Array[], access: [number, number][]): Leg[] {
    const legs: Leg[] = [];
    let s = end;
    for (let r = k; r >= 1; r--) {
      const ride = rode[r - 1];
      const leg: Leg = { pattern: ride.pattern[s], from: ride.from[s], to: ride.to[s], walkBefore: 0 };
      const boardStop = this.net.patterns[leg.pattern].stops[leg.from];
      if (r === 1) leg.walkBefore = access.find(([a]) => a === boardStop)![1];
      else {
        const walked = via[r - 1][boardStop];
        if (walked >= 0) leg.walkBefore = this.change(walked, boardStop);
        s = walked >= 0 ? walked : boardStop;
      }
      legs.unshift(leg);
    }
    return legs;
  }

  /**
   * A spread of journeys to check against live arrivals. The first leg assumes a vehicle is pulling in,
   * so each one's time is the best it could possibly do.
   */
  candidates(o: LatLng, d: LatLng, now: number): Candidate[] {
    const from = this.access(o);
    const to = this.access(d);
    const floor = this.floor(d);
    const tt = new Timetable(this.net, now);
    const direct = this.direct(from, tt, now);
    const walk = this.walk(o, d);
    const banned = new Set<string>();
    let kept: Found[] = [];
    let limit = walk <= WALK_ONLY_MAX ? now + walk : Infinity; // never ride if walking gets there first
    const search = (skip: Skip) => {
      const found = this.run(from, to, floor, direct, tt, now, skip, limit);
      if (found.length) limit = Math.min(limit, found[found.length - 1].arrive + KEEP_WITHIN);
      kept = this.dropPointlessChanges([...kept, ...found]);
      return found;
    };
    const legKeys = (f: Found) => f.candidate.legs.map((l) => this.keys[l.pattern]);

    // Different ways to set off.
    for (let i = 0; i < MAX_SEARCHES && kept.length < MAX_CANDIDATES; i++) {
      const found = search((p, leg) => leg === 1 && banned.has(this.keys[p]));
      if (!found.length) break;
      for (const f of found) banned.add(legKeys(f)[0]);
    }
    // Different ways to carry on from the best of those: live arrivals may well favour the second or third.
    const firsts = new Set([...kept].sort((a, b) => a.arrive - b.arrive).filter((f) => f.candidate.legs.length > 1).map((f) => legKeys(f)[0]));
    for (const first of [...firsts].slice(0, FIRSTS_TO_EXTEND)) {
      const tried = new Set(kept.filter((f) => legKeys(f)[0] === first).flatMap((f) => legKeys(f).slice(1)));
      for (let i = 0; i < MORE_WAYS_ON; i++) {
        const found = search((p, leg) => (leg === 1 ? this.keys[p] !== first : tried.has(this.keys[p]))).flatMap((f) => legKeys(f).slice(1));
        if (!found.length) break;
        for (const key of found) tried.add(key);
      }
    }
    // Trains run often and to time, so going by MTR all the way is always worth a look.
    search((p) => this.net.patterns[p].op !== 'mtr');

    const seen = new Set<string>();
    kept = kept.filter((f) => {
      const id = JSON.stringify(f.candidate.legs);
      return !seen.has(id) && seen.add(id);
    });
    const out = kept.map((f) => f.candidate);
    if (walk <= WALK_ONLY_MAX) out.push({ legs: [], walkAfter: walk });
    return out;
  }

  /** Drops a journey that only adds a vehicle to a simpler one, unless that saves real time. */
  private dropPointlessChanges(found: Found[]): Found[] {
    const routes = found.map((f) => f.candidate.legs.map((l) => routeKey(this.net.patterns[l.pattern])));
    const within = (a: string[], b: string[]) => {
      let i = 0;
      for (const x of b) if (x === a[i]) i++;
      return i === a.length;
    };
    return found.filter((b, i) => !found.some((a, j) =>
      routes[j].length < routes[i].length && a.arrive <= b.arrive + WORTH_CHANGING && within(routes[j], routes[i])));
  }
}
