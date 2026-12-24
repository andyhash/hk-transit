import type { Network } from './types.ts';

const DAY = 86400;
const HK_OFFSET = 8 * 3600; // Hong Kong has no daylight saving

/** From this gap upwards people catch a specific departure instead of turning up at random. */
const EXACT_FROM = 1200;

/** Epoch second of the most recent midnight in Hong Kong. */
export const hkDayStart = (t: number) => Math.floor((t + HK_OFFSET) / DAY) * DAY - HK_OFFSET;

const hkDate = (dayStart: number) => new Date((dayStart + HK_OFFSET) * 1000).toISOString().slice(0, 10).replaceAll('-', '');
const hkWeekday = (dayStart: number) => new Date((dayStart + HK_OFFSET) * 1000).getUTCDay();

interface Window { start: number; end: number; headway: number }

/** Resolves timetables around one moment. Build a new one per search. */
export class Timetable {
  private readonly net: Network;
  private readonly days: { start: number; flag: number }[];
  private readonly from: number;
  /** Per route: start, end, headway of each window, flattened. Called over a million times per search. */
  private readonly cache: (Float64Array | undefined)[] = [];

  constructor(net: Network, now: number) {
    this.net = net;
    this.from = now;
    const today = hkDayStart(now);
    // Yesterday's service day still runs after midnight; tomorrow's starts before long.
    this.days = [today - DAY, today, today + DAY].map((start) => ({
      start,
      flag: net.holidays.includes(hkDate(start)) ? 7 : hkWeekday(start),
    }));
  }

  private windows(p: number): Float64Array {
    let flat = this.cache[p];
    if (!flat) {
      const { freq, off } = this.net.patterns[p];
      const earliest = this.from - off[off.length - 1];
      const w: Window[] = [];
      for (const day of this.days) {
        for (const [service, start, end, headway] of freq ?? []) {
          if (service !== '*' && this.net.services[service]?.[day.flag] !== '1') continue;
          if (day.start + end >= earliest) w.push({ start: day.start + start, end: day.start + end, headway });
        }
      }
      w.sort((a, b) => a.start - b.start);
      flat = Float64Array.from(w.flatMap((x) => [x.start, x.end, x.headway]));
      this.cache[p] = flat;
    }
    return flat;
  }

  /** Seconds between a timetable's times and the vehicle reaching stop `stopIdx`. */
  private shift(p: number, stopIdx: number): number {
    const { off, allStops } = this.net.patterns[p];
    return allStops ? 0 : off[stopIdx];
  }

  /**
   * When someone reaching stop `stopIdx` at `t` would leave on this route, or null if it no longer runs.
   * optimistic = assume a bus is just pulling in, giving a lower bound that live data then corrects.
   */
  board(p: number, stopIdx: number, t: number, optimistic: boolean): number | null {
    if (!this.net.patterns[p].freq) return optimistic ? t : null;
    const off = this.shift(p, stopIdx);
    const want = t - off; // the time to look up
    let best = Infinity;
    const w = this.windows(p);
    for (let i = 0; i < w.length; i += 3) {
      const start = w[i];
      if (start >= best) break;
      const end = w[i + 1];
      const headway = w[i + 2];
      let depart: number;
      if (want <= start) depart = start;
      else if (headway === 0 || want > end) continue;
      else if (headway >= EXACT_FROM) {
        depart = start + Math.ceil((want - start) / headway) * headway;
        if (depart > end) continue;
      } else depart = optimistic ? want : want + headway / 2;
      if (depart < best) best = depart;
    }
    return best === Infinity ? null : best + off;
  }

  /**
   * When the vehicle after the one leaving stop `stopIdx` at `t` goes, even if that is the next morning; null if unknown.
   * early: how far ahead of its timetable that one might be running.
   */
  after(p: number, stopIdx: number, t: number, early = 60): number | null {
    const gap = this.headway(p, stopIdx, t);
    const next = t + (gap ?? early);
    return gap && this.headway(p, stopIdx, next) ? next : this.board(p, stopIdx, next, false);
  }

  /** Seconds between services at stop `stopIdx` around time `t`; null when not running. */
  headway(p: number, stopIdx: number, t: number): number | null {
    const want = t - this.shift(p, stopIdx);
    const w = this.windows(p);
    for (let i = 0; i < w.length; i += 3) if (w[i + 2] > 0 && want >= w[i] && want < w[i + 1]) return w[i + 2];
    return null;
  }
}
