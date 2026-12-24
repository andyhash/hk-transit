import type { XY } from '../core/geo.ts';

/** What part of the map is on screen: the place in the middle, and pixels to a metre. */
export interface View { x: number; y: number; scale: number }
export interface Size { width: number; height: number }
/** Pixels at each side that something else covers. */
export interface Room { top: number; right: number; bottom: number; left: number }

const FURTHEST = 0.06;
const CLOSEST = 4;
/** Square metres that may be on screen at once, however large the screen. */
const MOST_GROUND = 8e7;
/** Closer than this shows a few walls and no idea of where they are. */
const CLOSE_ENOUGH = 1.4;

const within = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const furthest = ({ width, height }: Size) => Math.max(FURTHEST, Math.sqrt((width * height) / MOST_GROUND));

/** Shows all the points, as large as will fit in the room there is. */
export function fit(points: XY[], size: Size, room: Room): View {
  const [west, east] = [Math.min(...points.map((p) => p[0])), Math.max(...points.map((p) => p[0]))];
  const [south, north] = [Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[1]))];
  const across = Math.max(1, size.width - room.left - room.right);
  const down = Math.max(1, size.height - room.top - room.bottom);
  const scale = within(Math.min(across / (east - west || 1), down / (north - south || 1)), furthest(size), CLOSE_ENOUGH);
  return {
    x: (west + east) / 2 + (room.right - room.left) / 2 / scale,
    y: (south + north) / 2 + (room.top - room.bottom) / 2 / scale,
    scale,
  };
}

export const toScreen = (v: View, { width, height }: Size, [x, y]: XY): XY => [width / 2 + (x - v.x) * v.scale, height / 2 - (y - v.y) * v.scale];
export const toMap = (v: View, { width, height }: Size, [x, y]: XY): XY => [v.x + (x - width / 2) / v.scale, v.y - (y - height / 2) / v.scale];

export const pan = (v: View, dx: number, dy: number): View => ({ ...v, x: v.x - dx / v.scale, y: v.y + dy / v.scale });

/** Zooms by a factor around a point on the screen. */
export function zoomAt(v: View, size: Size, at: XY, factor: number): View {
  const scale = within(v.scale * factor, furthest(size), CLOSEST);
  const [x, y] = toMap(v, size, at);
  return { x: x - (at[0] - size.width / 2) / scale, y: y + (at[1] - size.height / 2) / scale, scale };
}

/** How far a street may bend away from its name, for the length of the name. */
const BEND = 0.06;

/** The middle of the longest straight stretch of a line on screen, if text this long fits there. */
export function spot(line: number[], length: number): { x: number; y: number; angle: number } | null {
  let best: { x: number; y: number; angle: number } | null = null;
  let longest = length;
  for (let i = 0; i < line.length - 2; i += 2) {
    // Let the stretch grow for as long as the points in between stay close to it.
    for (let j = i + 2; j < line.length; j += 2) {
      const [dx, dy] = [line[j] - line[i], line[j + 1] - line[i + 1]];
      const far = Math.hypot(dx, dy);
      let straight = true;
      for (let k = i + 2; k < j && straight; k += 2) straight = Math.abs((line[k] - line[i]) * dy - (line[k + 1] - line[i + 1]) * dx) <= far * length * BEND;
      if (!straight) break;
      if (far <= longest) continue;
      longest = far;
      const [a, b] = dx < 0 || (dx === 0 && dy > 0) ? [-dy, -dx] : [dy, dx];
      best = { x: (line[i] + line[j]) / 2, y: (line[i + 1] + line[j + 1]) / 2, angle: Math.atan2(a, b) };
    }
  }
  return best;
}

export interface Box { left: number; top: number; right: number; bottom: number }

/** Pixels from one dot of the way to the next. */
const DOTS = 9;

/** Whether the name of a point goes below it rather than above: where it hides less of the way, and nothing in `taken`. name: its size, with the gap to the point. */
export function goesBelow([x, y]: XY, name: Size, way: XY[], size: Size, taken: Box[]): boolean {
  const hides = (top: number) => {
    const b: Box = { left: x - name.width / 2, right: x + name.width / 2, top, bottom: top + name.height };
    let cost = b.top < 0 || b.bottom > size.height ? 1000 : 0;
    for (const t of taken) if (b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top) cost += 1000;
    for (let i = 1; i < way.length; i++) {
      const [[x0, y0], [x1, y1]] = [way[i - 1], way[i]];
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / DOTS);
      for (let k = 0; k < steps; k++) {
        const [px, py] = [x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps];
        if (px > b.left && px < b.right && py > b.top && py < b.bottom) cost++;
      }
    }
    return cost;
  };
  return hides(y) < hides(y - name.height);
}
