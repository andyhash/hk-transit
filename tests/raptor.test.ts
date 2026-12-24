import { expect, test } from 'vitest';
import { walkSeconds } from '../src/core/geo.ts';
import { BOARD_SLACK, EXIT_SLACK, routeKey, Router } from '../src/core/raptor.ts';
import type { Candidate, Network } from '../src/core/types.ts';
import { at, EVERY, hk, network, pat } from './helpers.ts';

const now = hk('2026-12-22T10:00:00');
const none = new Set<string>();
const routes = (net: Network, c: Candidate) => c.legs.map((l) => net.patterns[l.pattern].route);
const all = (net: Network, from: [number, number], to: [number, number], banned = none) =>
  new Router(net).search(at(...from), at(...to), now, banned).map((c) => routes(net, c).join('>'));

test('finds a direct route and the right stops', () => {
  const net = network([[0, 0], [2000, 0], [5000, 0], [9000, 0]], [pat('kmb', '1', [0, 1, 2, 3], [0, 300, 700, 1200])]);
  const [c] = new Router(net).search(at(100, 0), at(5000, 100), now, none);
  expect(c.legs).toEqual([{ pattern: 0, from: 0, to: 2, walkBefore: walkSeconds(100) }]);
  expect(c.walkAfter).toBe(walkSeconds(100));
});

test('never rides a route backwards', () => {
  const net = network([[0, 0], [5000, 0]], [pat('kmb', '1', [1, 0], [0, 700])]);
  expect(all(net, [0, 0], [5000, 0])).toEqual([]);
});

test('changes once when that is faster, and still offers the direct route', () => {
  const net = network([[0, 0], [3000, 0], [9000, 0]], [
    pat('kmb', 'slow', [0, 2], [0, 5000]),
    pat('kmb', 'A', [0, 1], [0, 400]),
    pat('kmb', 'B', [1, 2], [0, 600]),
  ]);
  expect(all(net, [0, 0], [9000, 0]).sort()).toEqual(['A>B', 'slow']);
});

test('allows two changes but not three', () => {
  const chain = (n: number) => network(
    Array.from({ length: n + 1 }, (_, i) => [i * 5000, 0] as [number, number]),
    Array.from({ length: n }, (_, i) => pat('kmb', `L${i}`, [i, i + 1], [0, 600])),
  );
  expect(all(chain(3), [0, 0], [15000, 0])).toEqual(['L0>L1>L2']);
  expect(all(chain(4), [0, 0], [20000, 0])).toEqual([]);
});

test('walks between nearby stops to change', () => {
  const net = network([[0, 0], [5000, 0], [5000, 540], [9000, 540]], [pat('kmb', 'A', [0, 1], [0, 600]), pat('ctb', 'B', [2, 3], [0, 600])]);
  const [c] = new Router(net).search(at(0, 0), at(9000, 540), now, none);
  expect(routes(net, c)).toEqual(['A', 'B']);
  expect(c.legs[1].walkBefore).toBe(walkSeconds(540));
});

test('says how long a walk takes, unless nobody would walk that far', () => {
  const router = new Router(network([[0, 0]], []));
  expect(router.walk(at(0, 0), at(3000, 0))).toBe(walkSeconds(3000));
  expect(router.walk(at(0, 0), at(3300, 0))).toBe(Infinity);
});

test('leaves out banned first routes only', () => {
  const net = network([[0, 0], [5000, 0]], [pat('kmb', '1', [0, 1], [0, 600]), pat('kmb', '2', [0, 1], [0, 900])]);
  expect(all(net, [0, 0], [5000, 0], new Set([routeKey(net.patterns[0])]))).toEqual(['2']);
});

test('gets off at the first pass of a stop that a circular route visits twice', () => {
  const net = network([[0, 0], [3000, 0], [6000, 0]], [pat('kmb', 'C', [0, 1, 2, 1, 0], [0, 300, 600, 900, 1200])]);
  const [c] = new Router(net).search(at(0, 0), at(3000, 0), now, none);
  expect(c.legs[0]).toMatchObject({ from: 0, to: 1 });
  const [back] = new Router(net).search(at(6000, 0), at(0, 0), now, none);
  expect(back.legs[0]).toMatchObject({ from: 2, to: 4 });
});

test('allows three minutes to change MTR lines inside a station', () => {
  expect(EXIT_SLACK.mtr + BOARD_SLACK.mtr).toBe(180);
});

test('a route without a timetable can only be the first leg', () => {
  const pts: [number, number][] = [[0, 0], [5000, 0], [10000, 0]];
  const first = network(pts, [pat('kmb', 'X', [0, 1], [0, 600], null), pat('kmb', 'B', [1, 2], [0, 600])]);
  expect(all(first, [0, 0], [10000, 0])).toEqual(['X>B']);
  const second = network(pts, [pat('kmb', 'A', [0, 1], [0, 600]), pat('kmb', 'X', [1, 2], [0, 600], null)]);
  expect(all(second, [0, 0], [10000, 0])).toEqual([]);
});

test('walks further to a station than to a bus stop, and further still when nothing is near', () => {
  const net = (op: 'kmb' | 'mtr', far: number) => network([[far, 0], [9000, 0], [100, 0], [100, 9000]], [pat(op, 'R', [0, 1], [0, 600]), pat('kmb', 'other', [2, 3], [0, 600])]);
  expect(all(net('kmb', 1150), [0, 0], [9000, 0])).toEqual(['R']);
  expect(all(net('kmb', 1250), [0, 0], [9000, 0])).toEqual([]);
  expect(all(net('mtr', 1850), [0, 0], [9000, 0])).toEqual(['R']);
  expect(all(net('mtr', 1950), [0, 0], [9000, 0])).toEqual([]);
  const remote = network([[3100, 0], [9000, 0]], [pat('kmb', 'R', [0, 1], [0, 600])]);
  expect(all(remote, [0, 0], [9000, 0])).toEqual(['R']);
});

test('prefers the more frequent of two equal second legs', () => {
  const net = network([[0, 0], [5000, 0], [10000, 0]], [
    pat('kmb', 'A', [0, 1], [0, 600]), pat('kmb', 'rare', [1, 2], [0, 600], EVERY(1100)), pat('kmb', 'often', [1, 2], [0, 600], EVERY(300)),
  ]);
  expect(all(net, [0, 0], [10000, 0])).toEqual(['A>often']);
});
