import { useEffect, useRef, useState } from 'preact/hooks';
import { toXY, type XY } from '../core/geo.ts';
import type { LatLng } from '../core/types.ts';
import { mapSquares } from '../map/store.ts';
import { squaresIn } from '../map/tile.ts';
import { streetAt, wayOnFoot, type OnFoot } from '../map/ways.ts';

/** Metres around the two ends in which a way between them may run. */
const AROUND = 400;
/** Metres someone may walk before the rest of the way is worked out again. */
const MOVED = 20;
/** How long to wait for the map before drawing a straight line instead. */
const PATIENCE_MS = 900;
const RETRY_MS = 8000;

const apart = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const near = (a: XY[], b: XY[]) => a.length === b.length && a.every((p, i) => apart(p, b[i]) < MOVED);
const around = (points: XY[], room: number) => {
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  return squaresIn([Math.min(...xs) - room, Math.min(...ys) - room], [Math.max(...xs) + room, Math.max(...ys) + room]);
};

/** As the crow flies between the two points that are closest together. */
function straight(from: XY[], to: XY[]): OnFoot {
  let best: OnFoot = { line: [from[0], to[0]], from: 0, to: 0 };
  from.forEach((a, i) => to.forEach((b, j) => { if (apart(a, b) < apart(best.line[0], best.line[1])) best = { line: [a, b], from: i, to: j }; }));
  return best;
}

/** The way on foot along the streets, from whichever of some points to whichever of others is easiest. null until it is known. */
export function useWay(from: XY[], to: XY[]): OnFoot | null {
  const [found, setFound] = useState<(OnFoot & { ends: string }) | null>(null);
  const [attempt, setAttempt] = useState(0);
  const start = useRef(from);
  if (!near(from, start.current)) start.current = from;
  const ends = JSON.stringify(to);

  useEffect(() => {
    let over = false;
    const starts = start.current;
    const show = (way: OnFoot) => { if (!over) setFound({ ...way, ends }); };
    const slow = setTimeout(() => show(straight(starts, to)), PATIENCE_MS);
    let again: ReturnType<typeof setTimeout> | undefined;
    mapSquares.load(around([...starts, ...to], AROUND)).then(({ tiles, complete }) => {
      clearTimeout(slow);
      if (over) return;
      show(wayOnFoot(tiles, starts, to) ?? straight(starts, to));
      if (!complete) again = setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
    });
    return () => { over = true; clearTimeout(slow); clearTimeout(again); };
  }, [start.current, ends, attempt]);

  return found?.ends === ends ? found : null;
}

/** Has the map of a walk on its way before anyone asks to see it. */
export function useReady(from: LatLng | null, to: LatLng | null) {
  useEffect(() => { if (from && to) mapSquares.load(around([toXY(from), toXY(to)], AROUND)); }, [to]);
}

/** The street that someone is on, looked up on the phone itself. */
export function useStreet(at: LatLng | null): string | null {
  const [street, setStreet] = useState<string | null>(null);
  const last = useRef<XY | null>(null);
  const here = at && toXY(at);
  if (!here || !last.current || apart(here, last.current) >= MOVED) last.current = here;
  const spot = last.current;
  useEffect(() => {
    if (!spot) return setStreet(null);
    let over = false;
    mapSquares.load(around([spot], 120)).then(({ tiles }) => { if (!over) setStreet(streetAt(tiles, spot)); });
    return () => { over = true; };
  }, [spot]);
  return street;
}
