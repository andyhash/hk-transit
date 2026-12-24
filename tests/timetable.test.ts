import { afterEach, expect, test } from 'vitest';
import { hkDayStart, Timetable } from '../src/core/timetable.ts';
import type { Freq } from '../src/core/types.ts';
import { hk, hms, network, pat } from './helpers.ts';

const table = (freq: Freq[] | null, now: number, off = [0, 300]) =>
  new Timetable(network([[0, 0], [0, 500]], [pat('kmb', '1', [0, 1], off, freq)]), now);
const TUE = '2026-12-22T'; // an ordinary Tuesday

test('expects half the gap between buses on a frequent route', () => {
  const now = hk(TUE + '10:00:00');
  expect(table([['wk', hms(6), hms(23), 600]], now).board(0, 0, now, false)).toBe(now + 300);
});

test('assumes the bus is already there when asked for the best case', () => {
  const now = hk(TUE + '10:00:00');
  expect(table([['wk', hms(6), hms(23), 600]], now).board(0, 0, now, true)).toBe(now);
});

test('uses actual departure times on an infrequent route', () => {
  const now = hk(TUE + '10:05:00');
  // hourly from 06:10 -> next is 10:10
  expect(table([['wk', hms(6, 10), hms(23), 3600]], now).board(0, 0, now, false)).toBe(hk(TUE + '10:10:00'));
});

test('does not invent a departure after the last one on an infrequent route', () => {
  const now = hk(TUE + '22:30:00'); // the 22:10 was the last; 23:10 would be past closing
  expect(table([['wk', hms(6, 10), hms(23), 3600]], now).board(0, 0, now, false)).toBe(hk('2026-12-23T06:10:00'));
});

test('waits for the first bus when service has not started', () => {
  const now = hk(TUE + '05:00:00');
  expect(table([['wk', hms(6), hms(23), 600]], now).board(0, 0, now, false)).toBe(hk(TUE + '06:00:00'));
});

test('allows for the time the bus takes to reach a later stop', () => {
  const now = hk(TUE + '05:00:00');
  expect(table([['wk', hms(6), hms(23), 600]], now).board(0, 1, now, false)).toBe(hk(TUE + '06:05:00'));
  const late = hk(TUE + '23:03:00'); // the 23:00 bus passes the second stop at 23:05
  expect(table([['wk', hms(6), hms(23), 600]], late).board(0, 1, late, true)).toBe(late);
});

test('points to tomorrow\'s first bus once the last one has gone', () => {
  const now = hk(TUE + '23:10:00');
  expect(table([['wk', hms(6), hms(23), 600]], now).board(0, 0, now, false)).toBe(hk('2026-12-23T06:00:00'));
});

test('returns nothing for a route that does not run today or tomorrow', () => {
  const now = hk(TUE + '10:00:00');
  expect(table([['sat', hms(6), hms(23), 600]], now).board(0, 0, now, false)).toBeNull();
});

test('finds yesterday\'s late-night departures after midnight', () => {
  const now = hk('2026-12-23T01:30:00');
  expect(table([['wk', hms(26, 20), hms(26, 20), 0]], now).board(0, 0, now, false)).toBe(hk('2026-12-23T02:20:00'));
});

test('finds tomorrow\'s early departures just before midnight', () => {
  const now = hk(TUE + '23:50:00');
  expect(table([['wk', hms(0, 15), hms(0, 15), 0]], now).board(0, 0, now, false)).toBe(hk('2026-12-23T00:15:00'));
});

test('runs the holiday service on Christmas Day, not the Friday one', () => {
  const now = hk('2026-12-25T10:00:00');
  const t = table([['wk', hms(6), hms(23), 600], ['sun', hms(12), hms(12), 0]], now);
  expect(t.board(0, 0, now, false)).toBe(hk('2026-12-25T12:00:00'));
});

test('runs Friday\'s last buses past midnight into a Saturday', () => {
  const now = hk('2026-12-19T00:20:00');
  expect(table([['wk', hms(24, 30), hms(24, 30), 0]], now).board(0, 0, now, false)).toBe(hk('2026-12-19T00:30:00'));
});

test('a route without a timetable is only usable in the best case', () => {
  const now = hk(TUE + '10:00:00');
  expect(table(null, now).board(0, 0, now, true)).toBe(now);
  expect(table(null, now).board(0, 0, now, false)).toBeNull();
});

test('reports the gap between buses at the time asked', () => {
  const now = hk(TUE + '08:00:00');
  const t = table([['wk', hms(6), hms(9), 300], ['wk', hms(9), hms(23), 900]], now);
  expect(t.headway(0, 0, now)).toBe(300);
  expect(t.headway(0, 0, hk(TUE + '12:00:00'))).toBe(900);
  expect(t.headway(0, 0, hk(TUE + '23:30:00'))).toBeNull();
});

const tz = process.env.TZ;
afterEach(() => { process.env.TZ = tz; });
test.each(['America/New_York', 'Pacific/Auckland', 'Asia/Hong_Kong'])('gives the same answer on a phone set to %s', (zone) => {
  process.env.TZ = zone;
  const now = hk('2026-12-23T07:30:00');
  expect(hkDayStart(now)).toBe(hk('2026-12-23T00:00:00'));
  expect(table([['wk', hms(8), hms(8), 0]], now).board(0, 0, now, false)).toBe(hk('2026-12-23T08:00:00'));
});

test('knows when the one after leaves, including after the last bus of the day', () => {
  const net = network([[0, 0], [5000, 0]], [
    pat('kmb', '1', [0, 1], [0, 600], [['all', hms(6), hms(23), 720]]),
    pat('ferry', 'F', [0, 1], [0, 600], [['all', hms(10), hms(10), 0], ['all', hms(12), hms(12), 0]]),
    pat('kmb', 'live only', [0, 1], [0, 600], null),
  ]);
  const day = (d: string, t: string) => hk(`2026-12-${d}T${t}:00`);
  const t = new Timetable(net, day('22', '09:00'));
  expect(t.after(0, 0, day('22', '10:14'))).toBe(day('22', '10:26'));
  expect(t.after(0, 0, day('22', '22:55'))).toBe(day('23', '06:00'));
  expect(t.after(1, 0, day('22', '10:00'))).toBe(day('22', '12:00'));
  expect(t.after(2, 0, day('22', '10:00'))).toBeNull();
});

test('trains keep the same hours at every station, not later the further along the line', () => {
  const rail = { ...pat('mtr', 'TWL', [0, 1, 2], [0, 1200, 2400], [['*', hms(5, 50), hms(24, 50), 240]]), allStops: true as const };
  const net = network([[0, 0], [5000, 0], [10000, 0]], [rail]);
  const early = hk('2026-12-22T05:30:00');
  expect(new Timetable(net, early).board(0, 1, early, true)).toBe(hk('2026-12-22T05:50:00'));
  const late = hk('2026-12-23T00:55:00');
  expect(new Timetable(net, late).board(0, 1, late, true)).toBe(hk('2026-12-23T05:50:00'));
  expect(new Timetable(net, late).headway(0, 1, late)).toBeNull();
  expect(new Timetable(net, hk('2026-12-23T00:40:00')).headway(0, 2, hk('2026-12-23T00:45:00'))).toBe(240);
});
