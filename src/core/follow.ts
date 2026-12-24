import { distance } from './geo.ts';
import type { Option, TimedLeg } from './retime.ts';
import type { LatLng, Network, Stop } from './types.ts';

/** A journey someone is making, and how far along it they seem to be. */
export interface Following {
  option: Option;
  /** how many of its vehicles they have got on */
  boarded: number;
  /** when they were last at the stop for the next one; null until they get there */
  atStop: number | null;
  /** when they were found to be on the latest vehicle */
  onSince?: number;
  /** they told us they did not get on after all */
  missed?: boolean;
}

/** Metres from a stop at which someone counts as there. Stations are large, and positions poor inside them. */
const THERE = 150;
const THERE_MTR = 400;
/** A vehicle this close to due that drops off the board has been and gone. */
const DUE = 60;
/** The next one on the board has to be at least this much later: less is the same one running late. */
const ANOTHER = 120;
/** Metres from the stop that nobody drifts by accident, and a speed (m/s) nobody walks at. */
const LEFT = 250;
const RIDING = 3;
/** Over a longer stretch, where traffic slows vehicles down, anything above this (m/s) still beats walking. */
const STROLLING = 1.6;
/** Seconds a vehicle may be off its usual time, on top of half the ride so far. */
const ON_TIME = 240;
/** Between these many seconds after a bus was seen to leave, someone still at the stop is not on it. Later, the route may have looped back. */
const LEFT_BEHIND = [170, 420];
/** Someone within this distance of a stop on the route is passing it. */
const PASSING = 400;

export const start = (option: Option): Following => ({ option, boarded: 0, atStop: null });

/** Taken to be on a vehicle, but still waiting for one. */
export const notOn = (f: Following): Following => ({ option: f.option, boarded: f.boarded - 1, atStop: null, missed: true });

export const stopOf = (net: Network, leg: TimedLeg, end: 'from' | 'to'): Stop => net.stops[net.patterns[leg.pattern].stops[leg[end]]];

export const isAt = (net: Network, leg: TimedLeg, end: 'from' | 'to', here: LatLng): boolean =>
  distance(here, stopOf(net, leg, end)) <= (net.patterns[leg.pattern].op === 'mtr' ? THERE_MTR : THERE);

/** Whether the next vehicle has left with the traveller on it. board: what the stop now expects; undefined for nothing more today. */
export function gotOn(f: Following, net: Network, here: LatLng, now: number, board: TimedLeg | undefined): boolean {
  const leg = f.option.legs[f.boarded];
  if (!leg) return false;
  const away = distance(here, stopOf(net, leg, 'from'));
  if (f.atStop !== null) {
    if (leg.boardAt <= now + DUE && (!board || board.boardAt >= leg.boardAt + ANOTHER)) return true;
    if (away > LEFT && away > (now - f.atStop) * RIDING) return true;
  }
  // The phone may have been in a pocket all this time: see whether they are about where that vehicle should be.
  const { stops, off } = net.patterns[leg.pattern];
  const taken = now - leg.boardAt;
  return away > LEFT && away > taken * STROLLING && off.slice(0, leg.to + 1).some((t, i) =>
    i > leg.from && Math.abs(t - off[leg.from] - taken) <= ON_TIME + taken / 2 && distance(here, net.stops[stops[i]]) <= PASSING);
}

/** Whether someone taken to be on a bus never got on, because it was full, say. */
export function leftBehind(f: Following, net: Network, here: LatLng, now: number): boolean {
  const leg = f.option.legs[f.boarded - 1];
  if (!leg || f.onSince === undefined || net.patterns[leg.pattern].op === 'mtr') return false;
  const gone = now - f.onSince;
  return gone >= LEFT_BEHIND[0] && gone <= LEFT_BEHIND[1] && isAt(net, leg, 'from', here);
}

/** The leg being ridden, with the time it ends worked out from how far along the route the traveller is. */
export function underWay(leg: TimedLeg, net: Network, here: LatLng, now: number): TimedLeg {
  const { op, stops, off } = net.patterns[leg.pattern];
  if (op === 'mtr') return leg; // trains keep to time, and phones cannot place themselves in tunnels
  const taken = now - leg.boardAt + off[leg.from];
  let passing = -1;
  for (let i = leg.from; i <= leg.to; i++) {
    if (distance(here, net.stops[stops[i]]) > PASSING) continue;
    // Where a route doubles back, the time gone by tells the way out from the way home.
    if (passing < 0 || Math.abs(off[i] - taken) < Math.abs(off[passing] - taken)) passing = i;
  }
  return { ...leg, alightAt: passing < 0 ? Math.max(leg.alightAt, now + 60) : now + off[leg.to] - off[passing] };
}
