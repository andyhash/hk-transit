import { useEffect, useRef, useState } from 'preact/hooks';
import { distance } from '../core/geo.ts';
import type { LatLng } from '../core/types.ts';
import type { Planner, PlanResult } from '../planner.ts';
import type { Place } from '../search/places.ts';
import { oneAtATime } from './oneAtATime.ts';
import type { Own, Saved } from './saved.ts';
import { seconds, useMoved } from './useLocation.ts';

export interface Results extends Omit<PlanResult, 'followed'> { at: number; live: boolean }
/** What was found last for home or work. results: null when it could not be worked out. */
interface Seen { place: Place; from: LatLng; results: Results | null; at: number }
export type Glances = Partial<Record<Own, Seen>>;

const EVERY_MS = 60_000;
/** Seconds and metres after which an answer says nothing about now. */
const OLD = 100;
const ELSEWHERE = 500;
/** Metres from where the last look was that are worth another, well before its answer stops counting. */
const MOVED = 250;

/** The latest answer for a place, unless it is about another time, start or place. */
export function current(seen: Seen | undefined, place: Place, from: LatLng, now: number): Seen | null {
  return seen && seen.place === place && now - seen.at < OLD && distance(seen.from, from) < ELSEWHERE ? seen : null;
}

/** Keeps an eye on the ways home and to work while `active`. One is searched for after the other, so that a search someone asks for never waits behind both. */
export function useGlances(planner: Planner | null, origin: LatLng | null, { home, work }: Saved, active: boolean, renew: (() => Promise<LatLng | null>) | null): Glances {
  const [glances, setGlances] = useState<Glances>({});
  const latest = useRef(origin);
  latest.current = origin;
  const placed = origin !== null;
  const byPhone = renew !== null;
  const again = useRef<() => void>(() => {});
  const looked = useRef<{ from: LatLng; at: number } | null>(null);

  useEffect(() => {
    if (!planner || !placed || !active || !(home || work)) return;
    let over = false;
    const look = oneAtATime(async () => {
      const both: Promise<void>[] = [];
      for (const [own, place] of [['home', home], ['work', work]] as const) {
        const from = latest.current;
        if (over || document.hidden || !place || !from) continue;
        const at = seconds();
        looked.current = { from, at };
        const say = (results: Results | null) => { if (!over) setGlances((g) => ({ ...g, [own]: { place, from, results, at } })); };
        await new Promise<void>((searched) => {
          const plan = planner.plan(from, place, at, {
            onEarly: (options) => {
              searched();
              // The timetable will do until the live times are in, but never in place of live times.
              if (!over && options.length) setGlances((g) => (current(g[own], place, from, at) ? g : { ...g, [own]: { place, from, results: { options, feedsDown: [], notices: [], at, live: false }, at } }));
            },
          });
          both.push(plan.then((found) => say({ ...found, at, live: true }), () => say(null)).then(searched));
        });
      }
      await Promise.all(both);
    });
    again.current = look;
    look();
    let timer = setInterval(look, EVERY_MS);
    const onVisible = async () => {
      clearInterval(timer);
      if (document.hidden) return;
      timer = setInterval(look, EVERY_MS);
      if (renew) latest.current = (await renew()) ?? latest.current;
      look();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => { over = true; again.current = () => {}; looked.current = null; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [planner, placed, active, home, work, byPhone, byPhone ? null : origin]);
  useMoved(origin, looked, again, MOVED);

  return glances;
}
