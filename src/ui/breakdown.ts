import { EXIT_SLACK } from '../core/raptor.ts';
import type { Option } from '../core/retime.ts';
import type { Network } from '../core/types.ts';

export interface Breakdown {
  /** minutes for each vehicle: getting to it, waiting for it, riding it */
  legs: { walk: number; wait: number; ride: number }[];
  /** minutes on foot at the end */
  last: number;
  walk: number;
  wait: number;
  ride: number;
  total: number;
}

const NO_WALK = 30; // seconds; changing within one stop or station

/** Whole minutes that always add up to the clock times on screen. */
export function breakdown(o: Option, net: Network, now: number): Breakdown {
  const minute = (t: number) => Math.floor(t / 60);
  const between = (a: number, b: number) => Math.max(0, minute(b) - minute(a));
  let at = now;
  let leaving = 0; // getting out of the station just used
  const legs = o.legs.map((l) => {
    const gap = between(at, l.boardAt);
    const walk = l.walkBefore < NO_WALK ? 0 : Math.min(gap, Math.ceil((l.walkBefore + leaving) / 60));
    const ride = between(Math.max(at, l.boardAt), l.alightAt); // what is left of it, if already on board
    at = Math.max(at, l.alightAt);
    leaving = EXIT_SLACK[net.patterns[l.pattern].op];
    return { walk, wait: gap - walk, ride };
  });
  const last = between(at, o.arriveAt);
  const sum = (f: (l: (typeof legs)[number]) => number) => legs.reduce((s, l) => s + f(l), 0);
  const walk = sum((l) => l.walk) + last;
  const wait = sum((l) => l.wait);
  const ride = sum((l) => l.ride);
  return { legs, last, walk, wait, ride, total: walk + wait + ride };
}
