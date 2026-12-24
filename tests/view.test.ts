import { expect, test } from 'vitest';
import type { XY } from '../src/core/geo.ts';
import { KEEP } from '../src/map/store.ts';
import { squaresIn } from '../src/map/tile.ts';
import { fit, goesBelow, pan, spot, toMap, toScreen, zoomAt } from '../src/map/view.ts';

const size = { width: 390, height: 252 };
const room = { top: 64, right: 40, bottom: 84, left: 40 };

test('shows every point clear of what lies over the map', () => {
  const points: XY[] = [[39_800, 28_880], [39_810, 29_400], [39_400, 29_100]];
  const v = fit(points, size, room);
  for (const p of points) {
    const [x, y] = toScreen(v, size, p);
    expect(x).toBeGreaterThanOrEqual(39.99); expect(x).toBeLessThanOrEqual(350.01);
    expect(y).toBeGreaterThanOrEqual(63.99); expect(y).toBeLessThanOrEqual(168.01);
  }
  // North is up, and the longer side fills the room there is.
  const ys = points.map((p) => toScreen(v, size, p)[1]);
  expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(104, 0);
  expect(toScreen(v, size, points[1])[1]).toBeLessThan(toScreen(v, size, points[0])[1]);
});

test('does not zoom in on a single spot further than the map has detail for, nor out to all of Hong Kong', () => {
  expect(fit([[39_800, 28_880]], size, room).scale).toBeLessThanOrEqual(1.6);
  expect(fit([[0, 0], [70_000, 50_000]], size, room).scale).toBeGreaterThanOrEqual(0.05);
});

test('keeps the place under the fingers still while zooming, and stops at the limits', () => {
  const v = fit([[39_800, 28_880], [39_810, 29_400]], size, room);
  const under = toMap(v, size, [300, 40]);
  const closer = zoomAt(v, size, [300, 40], 2);
  expect(closer.scale).toBeCloseTo(v.scale * 2, 6);
  expect(toScreen(closer, size, under)[0]).toBeCloseTo(300, 6);
  expect(toScreen(closer, size, under)[1]).toBeCloseTo(40, 6);
  expect(zoomAt(v, size, [0, 0], 1e6).scale).toBe(zoomAt(v, size, [0, 0], 1e7).scale);
  expect(zoomAt(v, size, [0, 0], 1e-6).scale).toBeGreaterThan(0);
});

test('never shows more ground than there is room in memory for', () => {
  for (const [width, height] of [[390, 252], [844, 390], [2560, 400], [1472, 1080], [3392, 2160]]) {
    const large = { width, height };
    const v = zoomAt({ x: 40_999, y: 30_999, scale: 1 }, large, [width / 2, height / 2], 1e-6);
    const edge = 500; // metres drawn beyond each side
    const [west, north] = toMap(v, large, [0, 0]);
    const [east, south] = toMap(v, large, [width, height]);
    expect(squaresIn([west - edge, south - edge], [east + edge, north + edge]).length, `${width} × ${height}`).toBeLessThanOrEqual(KEEP);
  }
});

test('moves with the finger', () => {
  const v = fit([[39_800, 28_880], [39_810, 29_400]], size, room);
  const at = toMap(v, size, [100, 100]);
  expect(toScreen(pan(v, 30, -20), size, at)).toEqual([expect.closeTo(130, 6), expect.closeTo(80, 6)]);
});

test('finds where along a street its name fits, reading left to right', () => {
  // Straight for 200 with a kink at the end; upside down when followed from its start.
  expect(spot([200, 0, 0, 0, 0, 30], 80)).toEqual({ x: 100, y: 0, angle: expect.closeTo(0, 6) });
  const steep = spot([0, 0, 100, 100], 60)!;
  expect(steep.angle).toBeCloseTo(Math.PI / 4, 6);
  expect(spot([0, 0, 50, 0], 80)).toBeNull();
  expect(spot([0, 0, 40, 0, 40, 40, 0, 40], 80), 'no room on a bend').toBeNull();
});

test('puts a name where it hides neither the way nor the buttons', () => {
  const name = { width: 80, height: 42 };
  const fromSouth: XY[] = [[200, 220], [200, 120]];
  const fromNorth: XY[] = [[200, 20], [200, 120]];
  expect(goesBelow([200, 120], name, fromSouth, size, [])).toBe(false);
  expect(goesBelow([200, 120], name, fromNorth, size, [])).toBe(true);
  const button = { left: 268, top: 170, right: 378, bottom: 214 };
  expect(goesBelow([300, 150], name, [[300, 20], [300, 150]], size, [button])).toBe(false);
  expect(goesBelow([200, 120], name, [], size, []), 'above when it makes no difference').toBe(false);
  expect(goesBelow([200, 20], name, [], size, []), 'no room above').toBe(true);
  const back = { left: 12, top: 12, right: 100, bottom: 100 };
  expect(goesBelow([90, 145], name, [], size, [back]), 'just clear of the button').toBe(false);
  expect(goesBelow([90, 145], { width: 80, height: 70 }, [], size, [back]), 'large letters would touch it').toBe(true);
});
