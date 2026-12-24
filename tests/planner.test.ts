import { expect, test } from 'vitest';
import { Router } from '../src/core/raptor.ts';
import { start, type Following } from '../src/core/follow.ts';
import type { LatLng } from '../src/core/types.ts';
import { Planner } from '../src/planner.ts';
import { at, hk, network, pat, streetsOf } from './helpers.ts';

const now = hk('2026-12-22T10:00:00');
const net = network([[0, 0], [5000, 0], [10000, 0]], [
  pat('kmb', 'slow', [0, 2], [0, 3000], undefined, { bound: 'O', svc: '1' }),
  pat('kmb', 'A', [0, 1], [0, 600], undefined, { bound: 'O', svc: '1' }),
  pat('ctb', 'B', [1, 2], [0, 600], undefined, { bound: 'O' }),
]);
const iso = (minutes: number) => new Date((now + minutes * 60) * 1000).toISOString();
const router = new Router(net);
const planner = (minutes: Record<string, number[] | 'down'>, asked: string[] = []) =>
  new Planner(net, router, async (url) => {
    asked.push(url);
    const m = minutes[Object.keys(minutes).find((r) => url.includes(`/${r}`))!];
    if (m === 'down') return new Response('', { status: 503 });
    return new Response(JSON.stringify({ data: m.map((x) => ({ dir: 'O', seq: 1, eta: iso(x), rmk_tc: '' })) }));
  });

test('uses live arrivals on every leg to pick the winner', async () => {
  const { options } = await planner({ slow: [1], A: [2], B: [14] }).plan(at(0, 0), at(10000, 0), now);
  expect(options[0].key).toBe('kmb:A>ctb:B');
  expect(options[0].legs.map((l) => l.source)).toEqual(['live', 'live']);
  expect(options[0].arriveAt).toBe(now + 24 * 60);
});

test('changes its mind when live data shows a long wait', async () => {
  const { options } = await planner({ slow: [1], A: [55], B: [14] }).plan(at(0, 0), at(10000, 0), now);
  expect(options[0].key).toBe('kmb:slow');
});

test('still plans when one company is down, and says which', async () => {
  const result = await planner({ slow: 'down', A: 'down', B: [14] }).plan(at(0, 0), at(10000, 0), now);
  expect(result.options.length).toBeGreaterThan(0);
  expect(result.feedsDown).toEqual(['kmb']);
});

test('shows timetable results first, then live ones', async () => {
  const seen: string[] = [];
  await planner({ slow: [1], A: [2], B: [14] }).plan(at(0, 0), at(10000, 0), now, { onEarly: (options) => seen.push(options[0].legs[0].source) });
  expect(seen[0]).toBe('schedule');
});

test('returns nothing when there is no way to get there', async () => {
  expect((await planner({}).plan(at(0, 0), at(90000, 0), now)).options).toEqual([]);
});

const plan = (minutes: Record<string, number[] | 'down'>, o = at(0, 0), follow?: Following, here?: LatLng, t = now) =>
  planner(minutes).plan(o, at(10000, 0), t, { follow, here });
const slow = async () => start((await plan({ slow: [1], A: [2], B: [14] })).options.find((o) => o.key === 'kmb:slow')!);
const both = async () => start((await plan({ slow: [1], A: [2], B: [14] })).options[0]);

test('keeps timing a followed journey that has become far too slow to list', async () => {
  const { options, followed } = await plan({ slow: [95], A: [2], B: [14] }, undefined, await slow());
  expect(options.some((o) => o.key === 'kmb:slow')).toBe(false);
  expect(followed!.option.legs[0]).toMatchObject({ boardAt: now + 95 * 60, source: 'live' });
});

test('checks the connections of a followed journey, however slow', async () => {
  const { followed } = await plan({ slow: [1], A: [2], B: [50] }, undefined, await both());
  expect(followed!.option.legs[1]).toMatchObject({ boardAt: now + 50 * 60, source: 'live' });
});

test('measures the walk of a followed journey from where the person is now', async () => {
  const { followed } = await plan({ slow: [1, 30], A: [2], B: [14] }, at(400, 0), await slow());
  expect(followed!.option.legs[0].walkBefore).toBeGreaterThan(300);
  expect(followed!.option.legs[0].boardAt).toBe(now + 30 * 60);
});

test('says nothing about a followed journey when none is being followed', async () => {
  expect((await plan({ slow: [1], A: [2], B: [14] })).followed).toBeNull();
});

test('drops a followed journey once its first stop is across the water', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => (i > 5 && i < 20 ? '.' : '#').repeat(60));
  const island = { ...net, walk: streetsOf(rows, [-25, -25]) };
  const islander = new Router(island);
  const quiet = new Planner(island, { candidates: () => [], walk: (a, b) => islander.walk(a, b) }, async () => new Response(JSON.stringify({ data: [] })));
  const follow = await slow();
  expect((await quiet.plan(at(100, 0), at(10000, 0), now, { follow })).followed).not.toBeNull();
  expect((await quiet.plan(at(650, 0), at(10000, 0), now, { follow })).followed).toBeNull();
});

test('does not give up on a bus pulling in while the person stands at the stop', async () => {
  const there = await plan({ slow: [1, 30], A: [2], B: [14] }, at(0, 0), await slow(), at(0, 0));
  // half a minute later it is 20 seconds away: too close to walk to, but they are already there
  const { followed } = await plan({ slow: [0.8, 30], A: [2], B: [14] }, at(0, 0), there.followed!, at(0, 0), now + 28);
  expect(followed!.option.legs[0].boardAt).toBe(now + 48);
  expect(followed!.boarded).toBe(0);
});

test('once the bus has come and gone, counts from it and keeps the connection up to date', async () => {
  const there = await plan({ slow: [40], A: [0.9, 20], B: [14, 24] }, at(0, 0), await both(), at(0, 0));
  const { followed } = await plan({ slow: [40], A: [20], B: [16, 24] }, at(150, 0), there.followed!, at(150, 0), now + 60);
  expect(followed).toMatchObject({ boarded: 1, onSince: now + 60 });
  expect(followed!.option.legs[0]).toMatchObject({ boardAt: now + 54 });
  expect(followed!.option.legs[1]).toMatchObject({ boardAt: now + 16 * 60, source: 'live' });
});

test('waits for the next bus when the last one was too full to board', async () => {
  const thought = { ...(await both()), boarded: 1, onSince: now + 3 * 60 };
  const { followed } = await plan({ slow: [40], A: [20], B: [40] }, at(30, 0), thought, at(30, 0), now + 6 * 60);
  expect(followed).toMatchObject({ boarded: 0, atStop: now + 6 * 60, onSince: undefined });
  expect(followed!.option.legs[0].boardAt).toBe(now + 20 * 60);
});

test('after getting off, walks from where the person is to the next stop', async () => {
  const riding = { ...(await both()), boarded: 1 };
  const { followed } = await plan({ slow: [40], A: [40], B: [14, 24] }, at(4950, 0), riding, at(4950, 0), now + 12 * 60);
  expect(followed!.option.legs[1].walkBefore).toBeLessThan(150);
  expect(followed!.option.legs[1].boardAt).toBe(now + 14 * 60);
});

test('a starting point typed in is not where the person is, so nothing is taken as boarded', async () => {
  const there = await plan({ slow: [40], A: [0.9, 20], B: [14, 24] }, at(0, 0), await both());
  const { followed } = await plan({ slow: [40], A: [20], B: [40] }, at(0, 0), there.followed!, undefined, now + 60);
  expect(followed).toMatchObject({ boarded: 0, atStop: null });
  expect(followed!.option.legs[0].boardAt).toBe(now + 20 * 60);
});

test('when told the bus was missed, waits for the next and does not assume again straight away', async () => {
  const there = await plan({ slow: [40], A: [0.9, 20], B: [14, 24] }, at(0, 0), await both(), at(0, 0));
  const { followed } = await plan({ slow: [40], A: [20], B: [40] }, at(0, 0), { ...there.followed!, missed: true }, at(0, 0), now + 60);
  expect(followed).toMatchObject({ boarded: 0 });
  expect(followed!.missed).toBeFalsy();
  expect(followed!.option.legs[0].boardAt).toBe(now + 20 * 60);
});

test('says which MTR lines are not running normally', async () => {
  const rail = network([[0, 0], [5000, 0]], [pat('mtr', 'TWL', [0, 1], [0, 600])]);
  const asks = (body: object) => new Planner(rail, new Router(rail), async () => new Response(JSON.stringify(body))).plan(at(0, 0), at(5000, 0), now);
  const normal = { status: 1, isdelay: 'N', data: { 'TWL-S0': { UP: [{ dest: 'S1', valid: 'Y', time: '2026-12-22 10:05:00' }] } } };
  expect((await asks(normal)).notices).toEqual([]);
  expect((await asks({ ...normal, isdelay: 'Y' })).notices).toEqual([{ line: 'TWL', kind: 'delay' }]);
  const special = await asks({ status: 0, message: 'Special train services arrangements are now in place on this line.', url: 'x' });
  expect(special.notices).toEqual([{ line: 'TWL', kind: 'special' }]);
  expect(special.options[0]).toMatchObject({ confirmed: false });
  expect(special.feedsDown).toEqual([]);
});
