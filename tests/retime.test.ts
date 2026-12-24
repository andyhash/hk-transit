import { expect, test } from 'vitest';
import { fasterThan, rank, retime } from '../src/core/retime.ts';
import type { Option } from '../src/core/retime.ts';
import { Timetable } from '../src/core/timetable.ts';
import type { Candidate, Leg, Pattern } from '../src/core/types.ts';
import type { EtaResult } from '../src/eta/client.ts';
import { EVERY, hk, network, pat } from './helpers.ts';

const now = hk('2026-12-22T10:00:00');
const MIN = 60;
const leg = (pattern: number, walkBefore = 0): Leg => ({ pattern, from: 0, to: 1, walkBefore });
const live = (...minutes: number[]): EtaResult => ({ ok: true, times: minutes.map((m) => ({ t: now + m * MIN, scheduled: false })) });
const run = (patterns: Pattern[], c: Candidate, eta: (l: Leg) => EtaResult | undefined, at = now) => {
  const net = network([[0, 0], [5000, 0], [10000, 0]], patterns);
  return retime(c, net, new Timetable(net, at), at, eta);
};
const bus = (route = '1', freq = EVERY(600)) => pat('kmb', route, [0, 1], [0, 1200], freq);
const ride = (walk = 0): Candidate => ({ legs: [leg(0, walk)], walkAfter: 120 });

test('takes the first bus that can actually be reached', () => {
  // four minutes' walk plus 45 seconds: the bus in 3 minutes is missed
  const o = run([bus()], ride(240), () => live(3, 9, 20))!;
  expect(o.legs[0]).toMatchObject({ boardAt: now + 9 * MIN, alightAt: now + 29 * MIN, source: 'live' });
  expect(o.arriveAt).toBe(now + 31 * MIN);
  expect(o.departAt).toBe(now + 9 * MIN - 240 - 45);
});

test('lists the buses that follow', () => {
  expect(run([bus()], ride(), () => live(3, 9, 20))!.legs[0].upcoming.map((a) => (a.t - now) / MIN)).toEqual([3, 9, 20]);
  expect(run([bus()], ride(240), () => live(3, 9, 20))!.legs[0].upcoming.map((a) => (a.t - now) / MIN)).toEqual([9, 20]);
});

test('does not call a timetable entry live', () => {
  expect(run([bus()], ride(), () => ({ ok: true, times: [{ t: now + 300, scheduled: true }] }))!.legs[0].source).toBe('schedule');
});

test('estimates the bus after the last one listed when none can be reached', () => {
  const o = run([bus()], ride(20 * MIN), () => live(3, 13))!; // ready at 20:45
  expect(o.legs[0]).toMatchObject({ boardAt: now + 23 * MIN, source: 'schedule', upcoming: [] });
});

test('falls back to the timetable when the feed is down or absent', () => {
  for (const eta of [() => ({ ok: false, times: [] }), () => undefined]) {
    expect(run([bus()], ride(), eta)!.legs[0]).toMatchObject({ source: 'schedule', boardAt: now + 45 + 300 });
  }
});

test('flags a bus that should be running but that the feed knows nothing about', () => {
  const o = run([bus()], ride(), () => live())!;
  expect(o.legs[0].source).toBe('unconfirmed');
  expect(o.confirmed).toBe(false);
});

test('does not flag a service whose first departure is hours away', () => {
  const late = hk('2026-12-22T02:00:00');
  expect(run([bus()], ride(), () => live(), late)!.legs[0]).toMatchObject({ source: 'schedule', boardAt: hk('2026-12-22T05:00:00') });
});

test('drops a route that has neither a timetable nor live buses', () => {
  const p = pat('kmb', 'X', [0, 1], [0, 1200], null);
  expect(run([p], ride(), () => live())).toBeNull();
  expect(run([p], ride(), () => ({ ok: false, times: [] }))).toBeNull();
  expect(run([p], ride(), () => live(5))!.legs[0].source).toBe('live');
});

test('times the second leg from when the first one arrives', () => {
  const second = pat('mtr', 'TWL', [1, 2], [0, 600]);
  const c: Candidate = { legs: [leg(0), leg(1, 60)], walkAfter: 0 };
  // off the bus at 25:00, one minute's walk, two minutes into the station: ready at 28:00
  const o = run([bus(), second], c, (l) => (l.pattern === 0 ? live(5) : live(24, 27, 29)))!;
  expect(o.legs[1]).toMatchObject({ readyAt: now + 28 * MIN, boardAt: now + 29 * MIN, source: 'live' });
  expect(o.arriveAt).toBe(now + 39 * MIN + 60);
});

test('walking all the way needs no vehicle', () => {
  expect(run([bus()], { legs: [], walkAfter: 600 }, () => undefined)).toMatchObject({ key: 'walk', arriveAt: now + 600, confirmed: true });
});

// --- ranking ---
const option = (key: string, board: number, arrive: number, extra: Partial<Option> = {}): Option => ({
  key, walkAfter: 0, departAt: now, arriveAt: now + arrive * MIN, confirmed: true, fastestBoard: false,
  legs: key.split('>').map(() => ({ ...leg(0), readyAt: now, boardAt: now + board * MIN, alightAt: now, source: 'live', upcoming: [], next: null })),
  ...extra,
});
const keys = (o: Option[]) => o.map((x) => x.key);

test('the example agreed with the user: earliest arrival first, quickest boarding labelled', () => {
  const list = rank([option('甲', 2, 45), option('乙', 9, 35)], now);
  expect(keys(list)).toEqual(['乙', '甲']);
  expect(list.map((o) => o.fastestBoard)).toEqual([false, true]);
});

test('puts unconfirmed journeys after confirmed ones', () => {
  expect(keys(rank([option('a', 1, 20, { confirmed: false }), option('b', 5, 40)], now))).toEqual(['b', 'a']);
});

test('an unconfirmed journey never earns the quickest-boarding label', () => {
  expect(rank([option('a', 1, 20, { confirmed: false }), option('b', 5, 40)], now).find((o) => o.fastestBoard)?.key).toBe('b');
});

test('keeps only the best version of the same journey', () => {
  expect(rank([option('a', 1, 30), option('a', 2, 25)], now)).toHaveLength(1);
  expect(rank([option('a', 1, 30), option('a', 2, 25)], now)[0].arriveAt).toBe(now + 25 * MIN);
});

test('shows at most five, always including the quickest to board', () => {
  const list = rank([...[30, 31, 32, 33, 34, 35].map((a, i) => option(`r${i}`, 10 + i, a)), option('quick', 1, 40)], now);
  expect(list).toHaveLength(5);
  expect(list[4]).toMatchObject({ key: 'quick', fastestBoard: true });
});

test('does not push something quick to board but far slower overall', () => {
  const list = rank([...[30, 31, 32, 33, 34].map((a, i) => option(`r${i}`, 10 + i, a)), option('slow', 1, 50)], now);
  expect(keys(list)).not.toContain('slow');
});

test('hides journeys that arrive over an hour after the best', () => {
  expect(keys(rank([option('a', 1, 30), option('tomorrow', 300, 340)], now))).toEqual(['a']);
});

test('with three to choose from, leaves out what gets there more than twenty minutes after the best', () => {
  expect(keys(rank([43, 49, 57, 63, 64].map((a, i) => option(`r${i}`, 5 + i, a)), now))).toEqual(['r0', 'r1', 'r2', 'r3']);
  expect(keys(rank([30, 55, 70, 85].map((a, i) => option(`r${i}`, 5 + i, a)), now)), 'three are always worth having').toEqual(['r0', 'r1', 'r2']);
});

test('keeps the quickest to board even when it gets there much later', () => {
  const list = rank([option('a', 20, 80), option('b', 21, 82), option('c', 22, 84), option('d', 23, 110), option('quick', 2, 115)], now);
  expect(list.map((o) => [o.key, o.fastestBoard])).toEqual([['a', false], ['b', false], ['c', false], ['quick', true]]);
});

test('hides a journey that adds a change without arriving earlier', () => {
  expect(keys(rank([option('b', 5, 30), option('a>b', 1, 30)], now))).toEqual(['b']);
  expect(keys(rank([option('b', 5, 30), option('a>b', 1, 26)], now))).toEqual(['a>b', 'b']);
});

test('hides a journey that adds a vehicle to save less than three minutes', () => {
  // The first bus only takes someone to another stop of the second.
  expect(keys(rank([option('N216>N182', 6, 60), option('N182', 16, 61)], now))).toEqual(['N182']);
  expect(keys(rank([option('N216>N182', 6, 60), option('N182', 16, 63)], now))).toEqual(['N216>N182', 'N182']);
  expect(keys(rank([option('N216>N182', 6, 60), option('N281', 22, 61)], now)), 'another vehicle altogether').toEqual(['N216>N182', 'N281']);
});

test('walking never takes the quickest-boarding label', () => {
  const walk = option('walk', 0, 10, { legs: [] });
  expect(rank([walk, option('a', 3, 12)], now).find((o) => o.fastestBoard)?.key).toBe('a');
});

test('speaks up only when another journey is at least two minutes better', () => {
  const best = option('new', 1, 30);
  expect(fasterThan(option('mine', 1, 33), [best])).toMatchObject({ seconds: 180, option: { key: 'new' } });
  expect(fasterThan(option('close', 1, 31), [best])).toBeNull();
  expect(fasterThan(option('new', 1, 33), [best]), 'the same routes from another stop').toBeNull();
  expect(fasterThan(option('mine', 1, 33), [])).toBeNull();
  expect(fasterThan(option('mine', 1, 33), [option('new', 1, 30, { confirmed: false })])).toBeNull();
});

test('counts vehicles of one route as the same choice wherever they end', () => {
  const key = (dest: string) => run([{ ...bus('EAL'), dest }], ride(), () => live(3))!.key;
  expect(key('羅湖')).toBe(key('落馬洲'));
});

test('says which vehicle comes next if this one is missed', () => {
  const next = (eta: () => EtaResult | undefined, walk = 0) => run([bus('1', EVERY(720))], ride(walk), eta)!.legs[0].next;
  expect(next(() => live(3, 9, 20))).toEqual({ t: now + 9 * MIN, source: 'live' });
  expect(next(() => live(3))).toEqual({ t: now + 15 * MIN, source: 'schedule' });
  expect(next(() => live(3, 13), 20 * MIN)).toEqual({ t: now + 37 * MIN, source: 'schedule' }); // estimated 25, then 12 later
});

test('spaces MTR trains beyond the live board as the trains on it are spaced', () => {
  const mtr = pat('mtr', 'ISL', [0, 1], [0, 1200], EVERY(240));
  const o = run([mtr], ride(20 * MIN), () => live(2, 4, 6, 8))!; // ready at 22
  expect(o.legs[0]).toMatchObject({ boardAt: now + 22 * MIN, source: 'schedule', next: { t: now + 24 * MIN } });
});

test('does not invent a vehicle after the last one of the day', () => {
  const late = hk('2026-12-22T23:50:00');
  const lastBus = (walk: number) => run([bus('1', [['all', 5 * 3600, 23 * 3600 + 55 * 60, 600]])], ride(walk), () => ({ ok: true, times: [{ t: late + 4 * MIN, scheduled: false }] }), late)!.legs[0];
  const morning = hk('2026-12-23T05:00:00');
  expect(lastBus(0)).toMatchObject({ boardAt: late + 4 * MIN, next: { t: morning } });
  expect(lastBus(6 * MIN)).toMatchObject({ boardAt: morning });
});

const at = (n: number, m: number) => n * 3600 + m * 60;

test('does not offer an early bus again at the time it was due', () => {
  // due 10:03 and 10:33, tracked at 10:00: three minutes early
  const twice = bus('1', [['all', at(10, 3), at(10, 3), 0], ['all', at(10, 33), at(10, 33), 0]]);
  expect(run([twice], ride(60), () => live(0))!.legs[0].boardAt).toBe(now + 33 * MIN);
  expect(run([twice], ride(), () => live(1))!.legs[0]).toMatchObject({ boardAt: now + 1 * MIN, next: { t: now + 33 * MIN } });
});

test('still offers the next departure when a late bus has just gone', () => {
  const twice = bus('1', [['all', at(9, 45), at(9, 45), 0], ['all', at(10, 10), at(10, 10), 0]]);
  expect(run([twice], ride(60), () => live(1))!.legs[0].boardAt).toBe(now + 10 * MIN); // the 9:45, sixteen minutes late, is missed
});

test('after midnight a train that no live board vouches for may well not run', () => {
  const line: Pattern = { ...pat('mtr', 'TWL', [0, 1], [0, 1200], [['*', at(5, 50), at(25, 0), 240]]), allStops: true };
  const last = (clock: string, eta: () => EtaResult | undefined) => run([line], ride(), eta, hk(`2026-12-23T${clock}:00`))!.legs[0];
  const board = (clock: string): EtaResult => ({ ok: true, times: [{ t: hk(`2026-12-23T${clock}:00`), scheduled: false }] });
  expect(last('00:20', () => undefined).source).toBe('unconfirmed');
  expect(last('00:20', () => board('00:25'))).toMatchObject({ source: 'live', next: { source: 'unconfirmed' } });
  expect(last('23:20', () => undefined).source).toBe('schedule');
  expect(last('05:20', () => undefined).source).toBe('schedule');
});
