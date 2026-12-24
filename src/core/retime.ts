import type { Arrival } from '../eta/parsers.ts';
import type { EtaResult } from '../eta/client.ts';
import { BOARD_SLACK, EXIT_SLACK, WORTH_CHANGING } from './raptor.ts';
import { hkDayStart, type Timetable } from './timetable.ts';
import type { Candidate, Leg, Network, Op } from './types.ts';

/**
 * live: a tracked vehicle. schedule: timetable or estimate.
 * unconfirmed: the timetable says it runs, but the live feed knows of nothing coming, or it may be past the last train.
 */
export type Source = 'live' | 'schedule' | 'unconfirmed';

export interface TimedLeg extends Leg {
  /** when the traveller is at the stop, ready to board */
  readyAt: number;
  boardAt: number;
  alightAt: number;
  source: Source;
  /** this vehicle and the ones after it */
  upcoming: Arrival[];
  /** the one to catch if this is missed; null if unknown */
  next: { t: number; source: Source } | null;
}

export interface Option {
  /** the sequence of routes, whichever end of the line each vehicle goes to; the same from one refresh to the next */
  key: string;
  legs: TimedLeg[];
  walkAfter: number;
  /** latest time to set off and still catch the first vehicle */
  departAt: number;
  arriveAt: number;
  confirmed: boolean;
  fastestBoard: boolean;
}

/** Live feeds look about this far ahead; silence about anything later means nothing. */
const FEED_HORIZON = 45 * 60;
/** A tracked bus is seldom further ahead of its timetable than this. */
const EARLY = 5 * 60;
/** Last trains leave from midnight on, at times MTR does not publish as data. */
const LAST_TRAINS_OVER = 5 * 3600;
/** Boards go on listing a vehicle for about this long while it stands at the stop. */
const STANDING = 60;
const MAX_SHOWN = 5;
/** With this many to choose from, one that gets there FAR_LATER than the best is no choice any more. */
const ENOUGH = 3;
const FAR_LATER = 20 * 60;
const TOO_LATE = 60 * 60;
const NOTICEABLE = 120;

/** How far a journey already started has got. */
export interface Progress {
  /** legs ridden, or being ridden now */
  done: TimedLeg[];
  /** the traveller is at the next stop, and was ready to board from this time */
  readySince?: number;
}

/** Works out real times for a journey, or null if some leg cannot be ridden. */
export function retime(c: Candidate, net: Network, tt: Timetable, now: number, eta: (leg: Leg) => EtaResult | undefined, { done, readySince }: Progress = { done: [] }): Option | null {
  const riding = done[done.length - 1];
  let t = riding ? Math.max(now, riding.alightAt + EXIT_SLACK[net.patterns[riding.pattern].op]) : now;
  const legs = [...done];
  for (const leg of c.legs.slice(done.length)) {
    const p = net.patterns[leg.pattern];
    let readyAt = t + leg.walkBefore + BOARD_SLACK[p.op];
    if (readySince !== undefined && legs.length === done.length) readyAt = Math.max(now - STANDING, Math.min(readyAt, readySince));
    const boarding = nextVehicle(leg, p.op, readyAt, tt, now, eta(leg));
    if (!boarding) return null;
    const alightAt = boarding.boardAt + p.off[leg.to] - p.off[leg.from];
    legs.push({ ...leg, readyAt, alightAt, ...boarding });
    t = alightAt + EXIT_SLACK[p.op];
  }
  return {
    key: legs.map((l) => `${net.patterns[l.pattern].op}:${net.patterns[l.pattern].route}`).join('>') || 'walk',
    legs,
    walkAfter: c.walkAfter,
    departAt: legs.length && !done.length && readySince === undefined ? Math.max(now, now + legs[0].boardAt - legs[0].readyAt) : now,
    arriveAt: t + c.walkAfter,
    confirmed: legs.every((l) => l.source !== 'unconfirmed'),
    fastestBoard: false,
  };
}

function nextVehicle(leg: Leg, op: Op, readyAt: number, tt: Timetable, now: number, live: EtaResult | undefined): Pick<TimedLeg, 'boardAt' | 'source' | 'upcoming' | 'next'> | null {
  const times = live?.ok ? live.times : [];
  const upcoming = times.filter((a) => a.t >= readyAt);
  const source = (a: Arrival) => (a.scheduled ? 'schedule' : 'live');
  const guess = (t: number): Source => ((op === 'mtr' || op === 'lrt') && t - hkDayStart(t) < LAST_TRAINS_OVER ? 'unconfirmed' : 'schedule');
  const estimate = (t: number | null) => (t === null ? null : { t, source: guess(t) });
  const early = (a: Arrival) => (a.scheduled ? 60 : EARLY);
  const after = (t: number, ahead?: number) => estimate(tt.after(leg.pattern, leg.from, t, ahead));

  if (upcoming.length) {
    const [first, second] = upcoming;
    return { boardAt: first.t, source: source(first), upcoming, next: second ? { t: second.t, source: source(second) } : after(first.t, early(first)) };
  }

  let from = readyAt;
  if (times.length) {
    // All the listed ones leave too soon: carry on from the last at the usual gap.
    const last = times[times.length - 1].t;
    from = Math.max(readyAt, last + early(times[times.length - 1]));
    const usual = tt.headway(leg.pattern, leg.from, last);
    // MTR publishes no timetable, so the spacing of the trains on the board says more than our assumption.
    const seen = op === 'mtr' && times.length > 2 ? Math.round((last - times[0].t) / (times.length - 1)) : 0;
    const gap = usual && (seen || usual);
    const running = (t: number) => tt.headway(leg.pattern, leg.from, t) !== null;
    const boardAt = gap ? last + Math.ceil((readyAt - last) / gap) * gap : 0;
    if (gap && running(boardAt)) {
      return { boardAt, source: guess(boardAt), upcoming, next: running(boardAt + gap) ? estimate(boardAt + gap) : after(boardAt) };
    }
  }
  const boardAt = tt.board(leg.pattern, leg.from, from, false);
  if (boardAt === null) return null;
  const silent = live?.ok && !times.length && boardAt - now < FEED_HORIZON;
  return { boardAt, source: silent ? 'unconfirmed' : guess(boardAt), upcoming, next: after(boardAt) };
}

const usesOnly = (a: string[], b: string[]) => {
  let i = 0;
  for (const x of b) if (x === a[i]) i++;
  return i === a.length;
};

/** Earliest arrival first, three to five of them, with the quickest one to board always among them. */
export function rank(options: Option[], now: number): Option[] {
  const sorted = options
    .map((o) => ({ ...o, fastestBoard: false }))
    .sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || a.arriveAt - b.arriveAt || a.legs.length - b.legs.length);
  if (!sorted.length) return [];

  const best = sorted[0];
  const kept: Option[] = [];
  for (const o of sorted) {
    if (o.arriveAt > best.arriveAt + TOO_LATE) continue;
    if (kept.some((k) => k.key === o.key)) continue;
    const routes = o.key.split('>');
    // The same journey with an extra vehicle that saves next to nothing, now that live times are in.
    const simpler = sorted.some((s) => s.legs.length > 0 && s.legs.length < o.legs.length && s.confirmed >= o.confirmed && s.arriveAt < o.arriveAt + WORTH_CHANGING && usesOnly(s.key.split('>'), routes));
    if (!simpler) kept.push(o);
  }

  const reasonable = now + (best.arriveAt - now) * 1.5;
  const quickest = kept
    .filter((o) => o.legs.length && o.confirmed && o.arriveAt <= reasonable)
    .reduce<Option | null>((q, o) => (!q || o.legs[0].boardAt < q.legs[0].boardAt ? o : q), null);
  const shown = kept.filter((o, i) => i < ENOUGH || o.arriveAt <= best.arriveAt + FAR_LATER).slice(0, MAX_SHOWN);
  if (quickest) {
    quickest.fastestBoard = true;
    if (!shown.includes(quickest)) shown[Math.min(shown.length, MAX_SHOWN - 1)] = quickest;
  }
  return shown;
}

/** A journey worth switching to from the one being followed, if there is one. */
export function fasterThan(mine: Option, options: Option[]): { option: Option; seconds: number } | null {
  const best = options[0];
  if (!best?.confirmed || best.key === mine.key) return null;
  const seconds = mine.arriveAt - best.arriveAt;
  return seconds >= NOTICEABLE ? { option: best, seconds } : null;
}
