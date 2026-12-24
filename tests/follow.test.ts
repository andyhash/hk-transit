import { expect, test } from 'vitest';
import { gotOn, isAt, leftBehind, start, underWay, type Following } from '../src/core/follow.ts';
import type { Option, TimedLeg } from '../src/core/retime.ts';
import type { Network } from '../src/core/types.ts';
import { at, hk, network, pat } from './helpers.ts';

const now = hk('2026-12-22T10:00:00');
const MIN = 60;
// A bus north along the coast calling every kilometre, and a train from the third stop.
const net: Network = network([0, 1000, 2000, 3000, 4000].map((n) => [n, 0]), [pat('kmb', '1', [0, 1, 2, 3, 4], [0, 180, 360, 540, 720]), pat('mtr', 'TWL', [2, 4], [0, 300])]);
const timed = (pattern: number, from: number, to: number, boardAt: number, extra: Partial<TimedLeg> = {}): TimedLeg => {
  const { off } = net.patterns[pattern];
  return { pattern, from, to, walkBefore: 60, readyAt: boardAt - 60, boardAt, alightAt: boardAt + off[to] - off[from], source: 'live', upcoming: [], next: null, ...extra };
};
const journey = (...legs: TimedLeg[]): Option =>
  ({ key: 'kmb:1', legs, walkAfter: 60, departAt: now, arriveAt: legs[legs.length - 1].alightAt + 60, confirmed: true, fastestBoard: false });
const waiting = (boardAt: number, atStop: number | null = now - 30): Following => ({ option: journey(timed(0, 0, 4, boardAt)), boarded: 0, atStop });

test('starts out with nothing boarded', () => {
  expect(start(journey(timed(0, 0, 4, now)))).toMatchObject({ boarded: 0, atStop: null });
});

test('knows when someone is at a stop, allowing more room around a station', () => {
  expect(isAt(net, timed(0, 0, 4, now), 'from', at(100, 0))).toBe(true);
  expect(isAt(net, timed(0, 0, 4, now), 'from', at(300, 0))).toBe(false);
  expect(isAt(net, timed(1, 0, 1, now), 'from', at(2300, 0))).toBe(true);
  expect(isAt(net, timed(1, 0, 1, now), 'to', at(2300, 0))).toBe(false);
});

test('someone waiting got on when their bus was due and the board has moved to the next one', () => {
  const next = timed(0, 0, 4, now + 9 * MIN);
  expect(gotOn(waiting(now + 20), net, at(0, 0), now, next)).toBe(true);
  expect(gotOn(waiting(now + 20), net, at(0, 0), now, undefined), 'nothing more today').toBe(true);
});

test('someone waiting has not got on while their bus is still coming', () => {
  expect(gotOn(waiting(now + 20), net, at(0, 0), now, timed(0, 0, 4, now + 50)), 'a little late').toBe(false);
  expect(gotOn(waiting(now + 5 * MIN), net, at(0, 0), now, timed(0, 0, 4, now + 9 * MIN)), 'not due yet').toBe(false);
});

test('someone who never reached the stop missed it', () => {
  expect(gotOn(waiting(now - 20, null), net, at(600, 0), now, timed(0, 0, 4, now + 9 * MIN))).toBe(false);
});

test('leaving the stop faster than anyone walks means they got on, whatever the board says', () => {
  const later = timed(0, 0, 4, now + 5 * MIN);
  expect(gotOn(waiting(now + 5 * MIN), net, at(400, 0), now, later), '400 m in 30 seconds').toBe(true);
  expect(gotOn(waiting(now + 5 * MIN, now - 6 * MIN), net, at(400, 0), now, later), '400 m in six minutes').toBe(false);
  expect(gotOn(waiting(now + 5 * MIN), net, at(180, 0), now, later), 'still close by').toBe(false);
});

test('finds them on board when the phone has been in a pocket since before the stop', () => {
  const asleep = (boardAt: number) => waiting(boardAt, null);
  const later = timed(0, 0, 4, now + 5 * MIN);
  expect(gotOn(asleep(now - 6 * MIN), net, at(2100, 0), now, later), 'where that bus should be by now').toBe(true);
  expect(gotOn(asleep(now - 9 * MIN), net, at(2100, 0), now, later), 'the bus is running slow').toBe(true);
  expect(gotOn(asleep(now - 6 * MIN), net, at(-1500, 0), now, later), 'somewhere else altogether').toBe(false);
  expect(gotOn(asleep(now - 6 * MIN), net, at(200, 0), now, later), 'still at the stop').toBe(false);
  expect(gotOn(asleep(now + 2 * MIN), net, at(2100, 0), now, later), 'before the bus has come').toBe(false);
  expect(gotOn(asleep(now - 40 * MIN), net, at(1000, 0), now, later), 'long after: they may as well have walked').toBe(false);
});

test('someone still at the stop minutes after the bus has gone was left behind', () => {
  // The bus was due five minutes ago, but came late: what counts is when it was seen to leave.
  const thought = (minutes: number, leg = timed(0, 0, 4, now - 5 * MIN)): Following => ({ option: journey(leg), boarded: 1, atStop: null, onSince: now - minutes * MIN });
  expect(leftBehind(thought(3), net, at(60, 0), now)).toBe(true);
  expect(leftBehind(thought(1), net, at(60, 0), now), 'it may only just be pulling out').toBe(false);
  expect(leftBehind(thought(3), net, at(700, 0), now), 'on the way').toBe(false);
  expect(leftBehind(thought(10), net, at(60, 0), now), 'a route that loops back past the stop').toBe(false);
  expect(leftBehind(thought(3, timed(1, 0, 1, now - 5 * MIN)), net, at(2000, 0), now), 'phones do not notice trains leaving').toBe(false);
  expect(leftBehind(waiting(now), net, at(0, 0), now), 'not on anything yet').toBe(false);
});

test('reads the time left on a bus from how far along its route it is', () => {
  const leg = timed(0, 0, 4, now - 10 * MIN); // should be nearly there, but the traffic is bad
  expect(underWay(leg, net, at(1000, 50), now).alightAt).toBe(now + 540);
  const quick = timed(0, 0, 4, now - 2 * MIN);
  expect(underWay(quick, net, at(2000, 0), now).alightAt).toBe(now + 360);
});

test('tells the way out from the way back on a road used twice', () => {
  const there = network([0, 1000, 2000, 1000, 0].map((n, i) => [n, i > 2 ? 40 : 0]), [pat('kmb', '1', [0, 1, 2, 3, 4], [0, 180, 360, 540, 720])]);
  const leg = (minutes: number): TimedLeg => ({ ...timed(0, 0, 4, now - minutes * MIN) });
  expect(underWay(leg(3), there, at(1000, 20), now).alightAt).toBe(now + 540);
  expect(underWay(leg(9), there, at(1000, 20), now).alightAt).toBe(now + 180);
});

test('between far-apart stops, trusts the clock but never says they have already got off', () => {
  const leg = timed(0, 0, 4, now - 5 * MIN);
  expect(underWay(leg, net, at(1500, 0), now).alightAt).toBe(leg.alightAt);
  expect(underWay(timed(0, 0, 4, now - 30 * MIN), net, at(1500, 0), now).alightAt).toBe(now + 60);
});

test('trains keep to time, and positions underground mean nothing', () => {
  const leg = timed(1, 0, 1, now - 2 * MIN);
  expect(underWay(leg, net, at(2000, 0), now)).toBe(leg);
});
