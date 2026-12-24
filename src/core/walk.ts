import { distance, toXY } from './geo.ts';
import { readLines } from './lines.ts';
import type { Exit, LatLng, WalkMap } from './types.ts';

/** Metres from every street and path at which there is no saying how someone would walk out. */
const REACH = 500;
/** Streets this many metres further off than the nearest one count too: the nearest may lead nowhere. */
const SPARE = 40;
/** Metres within which two places count as beside each other, whatever the streets say. */
const BESIDE = 30;
/** Side in metres of the squares that streets are looked up by, and how far outside its squares a street may stray. */
const CELL = 100;
const STRAY = CELL / 4;
const FAR = 0x7fffffff;

/** A spot, or the middle of a station with its exits. */
type Place = LatLng & { exits?: Exit[] };

/** Where a place meets a street: the stretch, how many metres along it, and how many to get there. */
interface Joint { stretch: number; along: number; gap: number }

/** Distances on foot, along real streets and paths. */
export class Walks {
  private readonly map?: WalkMap;
  private readonly stops: Place[];
  private readonly known = new WeakMap<Place, Joint[]>();
  // Laid out when first needed.
  private streets?: Streets;
  private atStops?: StopsAt;

  /** Without a map every way is a straight line. */
  constructor(map?: WalkMap, stops: Place[] = []) {
    this.map = map;
    this.stops = stops;
  }

  /** Metres on foot from one place to another: Infinity if that is over `limit` or there is no way. An exit counts where it saves going round. */
  metres(a: Place, b: Place, limit: number): number {
    const straight = distance(a, b);
    let metres = this.map ? Infinity : straight;
    if (this.map) {
      const streets = (this.streets ??= new Streets(this.map));
      const starts = this.joints(a, streets);
      const left = new Map<number, number>(); // metres from a point to b
      for (const joint of this.joints(b, streets)) {
        for (const start of starts) metres = Math.min(metres, alongOne(start, joint));
        for (const [point, rest] of streets.ends(joint)) left.set(point, Math.min(rest, left.get(point) ?? Infinity));
      }
      streets.spread(starts, limit, (point, far) => { metres = Math.min(metres, far + (left.get(point) ?? Infinity)); });
    }
    metres = settle(metres, straight);
    return metres <= limit ? metres : Infinity;
  }

  /** The stops within `limit` metres on foot of a place, by number, and the metres to each. Hot when a search looks for changes. */
  stopsFrom(a: Place, limit: number): [stop: number, metres: number][] {
    const { map, stops } = this;
    const all = (list: [number, number][]) => list.map(([stop, metres]): [number, number] => [stop, settle(metres, distance(a, stops[stop]))]).filter(([, metres]) => metres <= limit);
    if (!map) return all(stops.map((s, i) => [i, distance(a, s)]));
    const streets = (this.streets ??= new Streets(map));
    const at = (this.atStops ??= new StopsAt(streets, stops.map((s) => this.joints(s, streets))));
    const starts = this.joints(a, streets);
    return all(at.collect((meet) => {
      for (const start of starts) at.onStretch(start.stretch, streets.a[start.stretch], (stop, joint) => meet(stop, alongOne(start, joint)));
      streets.spread(starts, limit, (point, far) => {
        for (let i = at.first[point]; i < at.first[point + 1]; i++) meet(at.stop[i], far + at.rest[i]);
      });
    }));
  }

  private joints(place: Place, streets: Streets): Joint[] {
    let found = this.known.get(place);
    if (!found) {
      found = streets.near(place);
      for (const [, lat, lng] of place.exits ?? []) {
        const inside = distance(place, { lat, lng });
        for (const joint of streets.near({ lat, lng })) found.push({ ...joint, gap: joint.gap + inside });
      }
      this.known.set(place, found);
    }
    return found;
  }
}

/** Metres between two joints on the same stretch. */
const alongOne = (a: Joint, b: Joint) => (a.stretch === b.stretch ? a.gap + b.gap + Math.abs(a.along - b.along) : Infinity);

/** What to make of a distance along the streets, which are known to within a few metres, given that in a straight line. */
const settle = (metres: number, straight: number) => (straight <= BESIDE ? straight : Math.max(straight, metres));

/** Sorts things into numbered groups laid end to end: `first` receives where each group begins, `put` where each thing goes. */
function lay(first: Int32Array, groups: ArrayLike<number>, put: (i: number, at: number) => void) {
  for (let i = 0; i < groups.length; i++) first[groups[i] + 1]++;
  for (let g = 1; g < first.length; g++) first[g] += first[g - 1];
  const next = first.slice();
  for (let i = 0; i < groups.length; i++) put(i, next[groups[i]]++);
}

/** Streets and paths as stretches between points. Lengths are in whole metres. */
class Streets {
  // Stretch i runs from point a[i] to point b[i].
  readonly a: number[] = [];
  readonly b: number[] = [];
  readonly points: number;
  private readonly length: number[] = [];
  private readonly x: number[] = [];
  private readonly y: number[] = [];
  // From point p one can walk to[i] in metres[i], for i from first[p] up to first[p + 1].
  private readonly first: Int32Array;
  private readonly to: Int32Array;
  private readonly metres: Int32Array;
  // Square c has the stretches crossing[i], for i from cells[c] up to cells[c + 1].
  private readonly columns: number;
  private readonly cells: Int32Array;
  private readonly crossing: Int32Array;
  // Empty between walks.
  private readonly reached: Int32Array;
  private readonly queues: number[][] = [];

  constructor({ unit, lines }: WalkMap) {
    const { a, b, x, y, length } = this;
    const known = new Map<number, number>();
    for (const { line } of readLines(lines, [0, 0], unit, 0)) {
      let last = -1;
      for (let i = 0; i < line.length; i += 2) {
        const key = (line[i] / unit) * 0x4000 + line[i + 1] / unit; // small enough to be looked up fast
        let p = known.get(key);
        if (p === undefined) {
          known.set(key, (p = x.length));
          x.push(line[i]);
          y.push(line[i + 1]);
        }
        if (last >= 0) {
          a.push(last);
          b.push(p);
          length.push(Math.round(Math.hypot(x[last] - x[p], y[last] - y[p])));
        }
        last = p;
      }
    }
    this.points = x.length;
    this.reached = new Int32Array(x.length).fill(FAR);

    const n = a.length;
    this.first = new Int32Array(x.length + 1);
    this.to = new Int32Array(2 * n);
    this.metres = new Int32Array(2 * n);
    lay(this.first, a.concat(b), (i, at) => {
      this.to[at] = i < n ? b[i] : a[i - n];
      this.metres[at] = length[i % n];
    });

    this.columns = Math.floor(x.reduce((most, east) => Math.max(most, east), 0) / CELL) + 1;
    const squares: number[] = [];
    const inside: number[] = [];
    for (let i = 0; i < n; i++) {
      const steps = Math.max(1, Math.ceil(length[i] / (2 * STRAY)));
      let last = -1;
      for (let k = 0; k <= steps; k++) {
        const east = x[a[i]] + ((x[b[i]] - x[a[i]]) * k) / steps;
        const north = y[a[i]] + ((y[b[i]] - y[a[i]]) * k) / steps;
        const square = Math.floor(north / CELL) * this.columns + Math.floor(east / CELL);
        if (square === last) continue;
        squares.push(square);
        inside.push(i);
        last = square;
      }
    }
    this.cells = new Int32Array(squares.reduce((most, square) => Math.max(most, square), 0) + 2);
    this.crossing = new Int32Array(squares.length);
    lay(this.cells, squares, (i, at) => { this.crossing[at] = inside[i]; });
  }

  /** Where a spot meets the streets around it. */
  near(spot: LatLng): Joint[] {
    const { a, b, x, y, length, cells, crossing, columns } = this;
    const [east, north] = toXY(spot);
    const [column, row] = [Math.floor(east / CELL), Math.floor(north / CELL)];
    const found: Joint[] = [];
    let closest = REACH;
    let room = REACH; // nothing further off than this is of use
    for (let ring = 0; (ring - 1) * CELL <= room + STRAY; ring++) {
      for (let r = row - ring; r <= row + ring; r++) {
        const step = Math.abs(r - row) === ring ? 1 : 2 * ring;
        for (let c = column - ring; c <= column + ring; c += step) {
          const square = r * columns + c;
          if (r < 0 || c < 0 || c >= columns || square + 1 >= cells.length) continue;
          if (Math.hypot(Math.max(0, c * CELL - east, east - (c + 1) * CELL), Math.max(0, r * CELL - north, north - (r + 1) * CELL)) > room + STRAY) continue;
          for (let i = cells[square]; i < cells[square + 1]; i++) {
            const stretch = crossing[i];
            const [p, q] = [a[stretch], b[stretch]];
            const [dx, dy] = [x[q] - x[p], y[q] - y[p]];
            const share = Math.max(0, Math.min(1, ((east - x[p]) * dx + (north - y[p]) * dy) / (dx * dx + dy * dy)));
            const gap = Math.hypot(x[p] + dx * share - east, y[p] + dy * share - north);
            if (gap > room || found.some((j) => j.stretch === stretch)) continue;
            closest = Math.min(closest, gap);
            room = Math.min(REACH, closest + SPARE);
            found.push({ stretch, along: share * length[stretch], gap });
          }
        }
      }
    }
    return found.filter((j) => j.gap <= room);
  }

  /** The points at both ends of a joint's stretch, and the metres from each to the place it is for. */
  ends({ stretch, along, gap }: Joint): [point: number, metres: number][] {
    return [[this.a[stretch], gap + along], [this.b[stretch], gap + this.length[stretch] - along]];
  }

  /** Walks out along the streets from some joints, nearest first, telling of every point within the limit. */
  spread(starts: Joint[], limit: number, tell: (point: number, metres: number) => void) {
    const { reached, queues, first, to, metres } = this;
    const passed: number[] = [];
    const reach = (p: number, far: number) => {
      if (far >= reached[p] || far > limit) return;
      reached[p] = far;
      (queues[far] ??= []).push(p);
    };
    for (const joint of starts) for (const [p, m] of this.ends(joint)) reach(p, Math.round(m));
    for (let far = 0; far <= limit; far++) {
      const queue = queues[far];
      if (!queue?.length) continue;
      for (const p of queue) {
        if (reached[p] !== far) continue; // got there sooner some other way
        passed.push(p);
        tell(p, far);
        for (let i = first[p]; i < first[p + 1]; i++) reach(to[i], far + metres[i]);
      }
      queue.length = 0;
    }
    for (const p of passed) reached[p] = FAR;
  }
}

/** The stops one can get to from each point of the streets. */
class StopsAt {
  // From point p there are the stops stop[i], rest[i] metres on, for i from first[p] up to first[p + 1].
  readonly first: Int32Array;
  readonly stop: Int32Array;
  readonly rest: Float64Array;
  private readonly joint: Joint[];
  // Empty between walks.
  private readonly best: Float64Array;

  constructor(streets: Streets, stops: Joint[][]) {
    const [points, whose, rests, joined]: [number[], number[], number[], Joint[]] = [[], [], [], []];
    stops.forEach((joints, stop) => {
      for (const joint of joints) for (const [point, rest] of streets.ends(joint)) {
        points.push(point);
        whose.push(stop);
        rests.push(rest);
        joined.push(joint);
      }
    });
    this.first = new Int32Array(streets.points + 1);
    this.stop = new Int32Array(points.length);
    this.rest = new Float64Array(points.length);
    this.joint = new Array(points.length);
    lay(this.first, points, (i, at) => {
      this.stop[at] = whose[i];
      this.rest[at] = rests[i];
      this.joint[at] = joined[i];
    });
    this.best = new Float64Array(stops.length).fill(Infinity);
  }

  /** Tells of the stops on a stretch, given the point it starts from. */
  onStretch(stretch: number, start: number, tell: (stop: number, joint: Joint) => void) {
    for (let i = this.first[start]; i < this.first[start + 1]; i++) if (this.joint[i].stretch === stretch) tell(this.stop[i], this.joint[i]);
  }

  /** The least metres to each stop, out of all that `look` comes up with. */
  collect(look: (meet: (stop: number, metres: number) => void) => void): [stop: number, metres: number][] {
    const { best } = this;
    const met: number[] = [];
    look((stop, metres) => {
      if (metres >= best[stop]) return;
      if (best[stop] === Infinity) met.push(stop);
      best[stop] = metres;
    });
    return met.map((stop) => {
      const found: [number, number] = [stop, best[stop]];
      best[stop] = Infinity;
      return found;
    });
  }
}
