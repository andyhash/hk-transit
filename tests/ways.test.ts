import { expect, test } from 'vitest';
import type { XY } from '../src/core/geo.ts';
import { streetAt, wayOnFoot } from '../src/map/ways.ts';
import { square } from './helpers.ts';

const metres = (line: XY[]) => line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0);
/** A block 200 m wide and 100 m deep with a street on every side. */
const block = square('0_0', [['s', '南街', [100, 100], [300, 100]], ['s', '北街', [100, 200], [300, 200]], ['s', '西街', [100, 100], [100, 200]], ['s', '東街', [300, 100], [300, 200]]]);

test('goes round a block, not through it', () => {
  const way = wayOnFoot([block], [[150, 95]], [[150, 205]])!;
  expect(way.line[0]).toEqual([150, 95]);
  expect(way.line.at(-1)).toEqual([150, 205]);
  expect(way.line).toContainEqual([100, 100]);
  expect(way.line).toContainEqual([100, 200]);
  expect(metres(way.line)).toBeCloseTo(210, 0);
});

test('stays on one street when both ends are along it', () => {
  expect(wayOnFoot([block], [[150, 95]], [[250, 105]])!.line).toEqual([[150, 95], [150, 100], [250, 100], [250, 105]]);
});

test('keeps off highways, tunnels and anything closed to walkers', () => {
  for (const kind of ['hx', 'tx', 'mx', 'fx', 'r', 'l']) {
    const shortcut = square('0_0', [['s', '南街', [100, 100], [300, 100]], ['s', '北街', [100, 200], [300, 200]], ['s', '東街', [300, 100], [300, 200]], [kind, null, [100, 100], [100, 200]]]);
    expect(wayOnFoot([shortcut], [[110, 100]], [[110, 200]])!.line, kind).toContainEqual([300, 100]);
  }
});

test('takes the footpath beside a main road, and private ground only when it saves a lot', () => {
  const beside = square('0_0', [['m', '大路', [100, 100], [500, 100]], ['f', null, [100, 100], [110, 110], [490, 110], [500, 100]]]);
  expect(wayOnFoot([beside], [[100, 100]], [[500, 100]])!.line).toContainEqual([490, 110]);
  const estate = (deep: number) => square('0_0', [['s', '街', [100, 100], [100, 100 + deep], [200, 100 + deep], [200, 100]], ['vp', null, [100, 100], [200, 100]]]);
  expect(wayOnFoot([estate(10)], [[100, 100]], [[200, 100]])!.line).toContainEqual([100, 110]);
  expect(wayOnFoot([estate(200)], [[100, 100]], [[200, 100]])!.line).not.toContainEqual([100, 300]);
});

test('chooses the way in that is quickest to reach, not the nearest on the map', () => {
  // The second exit is just across the block, with no way through.
  const way = wayOnFoot([block], [[200, 100]], [[300, 150], [200, 200]])!;
  expect(way.to).toBe(0);
  expect(wayOnFoot([block], [[300, 150], [200, 200]], [[200, 100]])!.from).toBe(0);
});

test('carries on from one square into the next', () => {
  const west = square('0_0', [['f', null, [900, 500], [1000, 500]]]);
  const east = square('1_0', [['s', '街', [1000, 500], [1100, 540]]]);
  expect(wayOnFoot([west, east], [[900, 500]], [[1100, 540]])!.line).toEqual([[900, 500], [1000, 500], [1100, 540]]);
});

test('gives up rather than guess when no street is near or the streets do not meet', () => {
  expect(wayOnFoot([block], [[150, 100]], [[900, 900]])).toBeNull();
  const apart = square('0_0', [['s', '甲', [100, 100], [200, 100]], ['s', '乙', [100, 400], [200, 400]]]);
  expect(wayOnFoot([apart], [[150, 100]], [[150, 400]])).toBeNull();
  expect(wayOnFoot([], [[150, 100]], [[150, 400]])).toBeNull();
});

test('crosses to a path nearby when the nearest one leads nowhere', () => {
  // A stub of a path beside the building, and the street a little further off.
  const t = square('0_0', [['f', null, [100, 104], [120, 104]], ['s', '街', [50, 110], [400, 110]]]);
  const way = wayOnFoot([t], [[110, 100]], [[400, 110]])!;
  expect(metres(way.line)).toBeLessThan(310);
});

test('names the street someone is on, passing over highways and nameless paths', () => {
  const t = square('0_0', [['hx', '大埔公路', [100, 100], [300, 100]], ['f', null, [100, 105], [300, 105]], ['s', '長街', [100, 130], [300, 130]], ['s', 'Long Road', [100, 118], [300, 118]]]);
  expect(streetAt([t], [200, 102])).toBe('長街');
  expect(streetAt([t], [200, 600])).toBeNull();
  expect(streetAt([], [200, 100])).toBeNull();
});
