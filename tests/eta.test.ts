import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { EtaClient, hasLive } from '../src/eta/client.ts';
import * as parse from '../src/eta/parsers.ts';
import { hk, network, pat } from './helpers.ts';

const load = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}.json`, 'utf8'));
const now = hk('2026-12-23T00:40:00');
const live = (iso: string) => ({ t: hk(`2026-12-23T${iso}`), scheduled: false });
const planned = (iso: string) => ({ t: hk(`2026-12-23T${iso}`), scheduled: true });

test('KMB: reads arrivals and marks timetable-only ones', () => {
  expect(parse.kmb(load('kmb_1'), { bound: 'O', seq: 21, passes: [21] })).toEqual([live('00:46:21'), live('01:03:00'), planned('01:23:44')]);
});

test('KMB: ignores the opposite direction', () => {
  expect(parse.kmb(load('kmb_1'), { bound: 'I', seq: 21, passes: [21] })).toEqual([]);
});

const e = (seq: number, eta: string | null, dir = 'O') => ({ dir, seq, eta, rmk_tc: '' });

test('KMB: separates the two passes of a circular route at one stop', () => {
  const json = { data: [e(1, '2026-12-23T00:50:00+08:00'), e(30, '2026-12-23T00:45:00+08:00'), e(30, null)] };
  expect(parse.kmb(json, { bound: 'O', seq: 1, passes: [1, 30] })).toEqual([live('00:50:00')]);
  expect(parse.kmb(json, { bound: 'O', seq: 30, passes: [1, 30] })).toEqual([live('00:45:00')]);
});

test('a circular bus on its way in to finish is not one to board', () => {
  const finishing = { data: [e(33, '2026-12-23T00:45:00+08:00')] };
  expect(parse.kmb(finishing, { bound: 'O', seq: 1, passes: [1, 33] })).toEqual([]);
  // Citybus 95C: some of its runs list the stop once, but the feed still numbers the far end 35
  expect(parse.ctb({ data: [e(35, '2026-12-23T00:45:00+08:00', 'I')] }, { bound: 'OI', seq: 2, passes: [2] })).toEqual([]);
});

test('a few stops more or fewer on another version of the route still count', () => {
  // Citybus 6X at our stop 8: the feed says 6 for some buses and 11 for others
  const json = { data: [e(6, '2026-12-23T00:45:00+08:00', 'I'), e(11, '2026-12-23T00:52:00+08:00', 'I')] };
  expect(parse.ctb(json, { bound: 'I', seq: 8, passes: [8] })).toEqual([live('00:45:00'), live('00:52:00')]);
});

test('Citybus: reads arrivals and skips slots that belong to the partner company', () => {
  expect(parse.ctb(load('ctb_1'), { bound: 'I', seq: 19, passes: [19] })).toEqual([live('01:17:37'), live('01:38:44')]);
  expect(parse.ctb(load('ctb-joint_1'), { bound: 'O', seq: 16, passes: [16] })).toEqual([live('00:49:38'), live('01:14:55')]);
});

test('Citybus: a circular route listed under both directions matches either', () => {
  expect(parse.ctb(load('ctb_1'), { bound: 'OI', seq: 19, passes: [19] })).toHaveLength(2);
});

test('minibus: buses that have not left the terminus count as timetable times', () => {
  expect(parse.gmb(load('gmb_2'), { bound: 'I', seq: 5 }).map((e) => e.scheduled)).toEqual([true, true, true]);
  expect(parse.gmb(load('gmb_2'), { bound: 'I', seq: 5 })[0].t).toBeCloseTo(hk('2026-12-23T00:52:28'), -1);
  expect(parse.gmb(load('gmb_2'), { bound: 'O', seq: 5 })).toEqual([]);
});

test('minibus: a stop with tracking switched off is unknown, not empty', () => {
  const off = { data: [{ route_seq: 1, stop_seq: 3, enabled: false, description_tc: '未能提供', eta: [] }] };
  expect(() => parse.gmb(off, { bound: 'O', seq: 3 })).toThrow();
  expect(parse.gmb({ data: [{ route_seq: 1, stop_seq: 3, enabled: true, eta: [] }] }, { bound: 'O', seq: 3 })).toEqual([]);
});

test('New Lantao Bus: reads arrivals', () => {
  expect(parse.nlb(load('nlb_1'))).toEqual([live('00:46:52')]);
  expect(parse.nlb({ estimatedArrivals: [{ estimatedArrivalTime: '2026-12-23 00:46:52', departed: 0, noGPS: 0 }] })).toEqual([planned('00:46:52')]);
  expect(parse.nlb({ estimatedArrivals: [], message: '沒有班次' })).toEqual([]);
});

test('MTR bus: uses the departure time at the terminus, where arrival is a dummy value', () => {
  expect(parse.mtrBus(load('mtrbus'), { stopId: 'K12-U010', now })).toEqual([{ t: now + 240, scheduled: true }, { t: now + 1140, scheduled: true }]);
  expect(parse.mtrBus(load('mtrbus'), { stopId: 'K12-U020', now })).toEqual([{ t: now + 95, scheduled: false }]);
  expect(parse.mtrBus(load('mtrbus_closed'), { stopId: 'K12-U020', now })).toEqual([]);
});

test('MTR: only counts trains going at least as far as the stop needed', () => {
  // Tiu Keng Leng line at Tseung Kwan O: trains alternate between LOHAS Park and Po Lam
  const poLam = parse.mtr(load('mtr_TKO'), { key: 'TKL-TKO', beyond: ['HAH', 'POA'] });
  expect(poLam).toEqual([live('00:44:51'), live('00:56:51')]);
  const lohas = parse.mtr(load('mtr_TKO'), { key: 'TKL-TKO', beyond: ['LHP'] });
  expect(lohas).toEqual([live('00:42:51'), live('00:54:51')]);
});

test('MTR: an empty reply means no trains, not a failure', () => {
  expect(parse.mtr(load('mtr_bad'), { key: 'TKL-HOK', beyond: ['POA'] })).toEqual([]);
});

test('MTR: tells a delay and a special arrangement from a feed that is simply down', () => {
  expect(parse.mtrNotice(load('mtr_TKO'))).toBeNull();
  expect(parse.mtrNotice({ ...load('mtr_TKO'), isdelay: 'Y' })).toBe('delay');
  expect(parse.mtrNotice({ status: 0, message: 'Special train services arrangements are now in place on this line. Please click here for more information.', url: 'https://www.mtr.com.hk/alert/alert_title_wap.html' })).toBe('special');
  expect(parse.mtrNotice(load('mtr_bad'))).toBeNull();
  expect(parse.mtrNotice({ status: 0, message: 'System error' })).toBeNull();
  expect(parse.mtrNotice(null)).toBeNull();
});

test('Light Rail: matches route and direction, and reads waiting times', () => {
  const at0 = hk('2026-12-23T00:39:56');
  expect(parse.lrt(load('lrt_295'), { route: '505', beyond: ['兆康'] })).toEqual([{ t: at0 + 7 * 60, scheduled: false }]);
  expect(parse.lrt(load('lrt_295'), { route: '505', beyond: ['三聖'] })).toEqual([{ t: at0 + 15 * 60, scheduled: false }]);
  expect(parse.lrt(load('lrt_295'), { route: '614', beyond: ['元朗'] })).toEqual([]);
  expect(parse.lrt(load('lrt_430'), { route: '706', beyond: ['天水圍'] })).toHaveLength(2);
});

test('Light Rail: understands arriving, departing and blank waits', () => {
  const row = (time_en: string) => ({ route_no: '505', dest_ch: '兆康', dest_en: 'Siu Hong', time_en, stop: 0 });
  const json = { status: 1, system_time: '2026-12-23 00:40:00', platform_list: [{ route_list: [row('Arriving'), row('Departing'), row('-'), row('3 mins')] }, { end_service_status: 1 }] };
  expect(parse.lrt(json, { route: '505', beyond: ['兆康'] }).map((e) => e.t - now)).toEqual([0, 0, 0, 180]);
});

// --- client ---
const net = () => network([[0, 0], [500, 0], [1000, 0]], [
  pat('kmb', '1', [0, 1, 2], [0, 60, 120], undefined, { bound: 'O', svc: '1' }),
  pat('kmb', '2', [0, 1, 2], [0, 60, 120], undefined, { bound: 'O', svc: '1', joint: { op: 'ctb', bound: 'I', stops: ['X0', 'X1', 'X2'] } }),
  pat('ferry', '渡輪', [0, 2], [0, 600]),
  ...Array.from({ length: 20 }, (_, i) => pat('kmb', `9${i}`, [0, 2], [0, 600], undefined, { bound: 'O', svc: '1' })),
]);
const reply = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const row = (dir: string, seq: number, eta: string) => ({ dir, seq, eta, rmk_tc: '' });

test('asks KMB about the right stop and never accepts a cached answer', async () => {
  const f = vi.fn(async () => reply({ data: [row('O', 2, '2026-12-23T00:50:00+08:00')] }));
  const c = new EtaClient(net(), now, f);
  expect(await c.get(0, 1, 2)).toEqual({ ok: true, times: [live('00:50:00')] });
  expect(f).toHaveBeenCalledWith('https://data.etabus.gov.hk/v1/transport/kmb/eta/S1/1/1', expect.objectContaining({ cache: 'no-store' }));
});

// The East Rail line splits after Sheung Shui, and some Tseung Kwan O trains turn off at Tseung Kwan O.
const rail = () => {
  const codes = ['ADM', 'SHT', 'SHS', 'LOW', 'LMC', 'NOP', 'TIK', 'TKO', 'POA', 'LHP'];
  const n = network(codes.map((_, i) => [i * 3000, 0]), [
    pat('mtr', 'EAL', [0, 1, 2, 3], [0, 1, 2, 3]), pat('mtr', 'EAL', [0, 1, 2, 4], [0, 1, 2, 3]),
    pat('mtr', 'EAL', [3, 2, 1, 0], [0, 1, 2, 3]), pat('mtr', 'EAL', [4, 2, 1, 0], [0, 1, 2, 3]),
    pat('mtr', 'TKL', [5, 6, 7, 8], [0, 1, 2, 3]), pat('mtr', 'TKL', [6, 7, 9], [0, 1, 2]),
  ]);
  n.stops.forEach((s, i) => { s.id = codes[i]; });
  return n;
};
const trains = (key: string, ...dests: string[]) => async () =>
  reply({ status: 1, isdelay: 'N', data: { [key]: { UP: dests.map((dest, i) => ({ dest, valid: 'Y', time: `2026-12-23 00:4${i + 1}:00` })) } } });
const minutesOf = (times: { t: number }[]) => times.map((a) => (a.t - now) / 60);

test('MTR: before the line splits, trains to either end will do', async () => {
  const c = new EtaClient(rail(), now, trains('EAL-ADM', 'LMC', 'LOW', 'SHT', 'LMC'));
  expect(minutesOf((await c.get(0, 0, 1)).times)).toEqual([1, 2, 3, 4]); // to Sha Tin
  expect(minutesOf((await c.get(0, 0, 2)).times)).toEqual([1, 2, 4]); // to Sheung Shui
  expect(minutesOf((await c.get(0, 0, 3)).times)).toEqual([2]); // to Lo Wu
});

test('MTR: counts trains to a branch that our own route list does not reach from here', async () => {
  const c = new EtaClient(rail(), now, trains('TKL-NOP', 'LHP', 'POA', 'TIK'));
  expect(minutesOf((await c.get(4, 0, 2)).times)).toEqual([1, 2]); // to Tseung Kwan O
});

test('MTR: never counts trains going the other way', async () => {
  const c = new EtaClient(rail(), now, trains('EAL-SHT', 'LOW', 'ADM', 'LMC'));
  expect(minutesOf((await c.get(2, 2, 3)).times)).toEqual([2]); // Sha Tin to Admiralty
});

test('MTR: passes on delays and special arrangements by line', async () => {
  const late = async () => reply({ status: 1, isdelay: 'Y', data: { 'EAL-ADM': { UP: [{ dest: 'LOW', valid: 'Y', time: '2026-12-23 00:41:00' }] } } });
  const c = new EtaClient(rail(), now, late);
  expect((await c.get(0, 0, 1)).times).toHaveLength(1);
  expect(c.notices).toEqual(new Map([['EAL', 'delay']]));
  const special = new EtaClient(rail(), now, async () => reply({ status: 0, message: 'Special train services arrangements are now in place', url: 'x' }));
  expect(await special.get(0, 0, 1)).toEqual({ ok: true, times: [] }); // nothing to rely on, so the journey shows as unconfirmed
  expect(special.notices).toEqual(new Map([['EAL', 'special']]));
});

test('merges both companies on a joint route', async () => {
  const f = async (url: string) => reply({ data: url.includes('etabus') ? [row('O', 2, '2026-12-23T00:55:00+08:00')] : [row('I', 2, '2026-12-23T00:45:00+08:00')] });
  expect((await new EtaClient(net(), now, f).get(1, 1, 2)).times).toEqual([live('00:45:00'), live('00:55:00')]);
});

test('keeps one company\'s buses when the other\'s feed is down, but does not claim there are none', async () => {
  const half = (body: unknown) => async (url: string) => (url.includes('etabus') ? reply({ data: body }) : reply('oops', 500));
  expect(await new EtaClient(net(), now, half([row('O', 2, '2026-12-23T00:55:00+08:00')])).get(1, 1, 2)).toEqual({ ok: true, times: [live('00:55:00')] });
  expect(await new EtaClient(net(), now, half([])).get(1, 1, 2)).toEqual({ ok: false, times: [] });
});

test.each([
  ['server error', async () => reply('x', 500)],
  ['broken JSON', async () => reply('<html>')],
  ['unexpected shape', async () => reply({ data: null })],
  ['offline', async () => { throw new TypeError('Failed to fetch'); }],
])('reports failure without throwing: %s', async (_n, f) => {
  expect(await new EtaClient(net(), now, f as never).get(0, 1, 2)).toEqual({ ok: false, times: [] });
});

test('a minibus stop its operator no longer lists has nothing coming, which is not the same as a feed that is down', async () => {
  const n = network([[0, 0], [500, 0]], [pat('gmb', '69X', [0, 1], [0, 60], undefined, { bound: 'O', gid: '2000511' })]);
  expect(await new EtaClient(n, now, async () => reply({ code: 404, message: 'ETA not Found' }, 404)).get(0, 0, 1)).toEqual({ ok: true, times: [] });
  expect(await new EtaClient(n, now, async () => reply('x', 500)).get(0, 0, 1)).toEqual({ ok: false, times: [] });
});

test('gives up on a feed that never answers', async () => {
  const hang = (_u: string, init: RequestInit) => new Promise<Response>((_r, no) => init.signal!.addEventListener('abort', () => no(new Error('aborted'))));
  expect(await new EtaClient(net(), now, hang as never, 30).get(0, 1, 2)).toEqual({ ok: false, times: [] });
});

test('says when a working feed has no buses', async () => {
  expect(await new EtaClient(net(), now, async () => reply({ data: [] })).get(0, 1, 2)).toEqual({ ok: true, times: [] });
});

test('asks once when two journeys share a boarding stop, and at most eight at a time', async () => {
  let active = 0;
  let peak = 0;
  const f = vi.fn(async () => { peak = Math.max(peak, ++active); await new Promise((r) => setTimeout(r, 5)); active--; return reply({ data: [] }); });
  const c = new EtaClient(net(), now, f);
  await Promise.all([c.get(0, 1, 2), c.get(0, 1, 2)]);
  expect(f).toHaveBeenCalledTimes(1);
  await Promise.all(Array.from({ length: 20 }, (_, i) => c.get(3 + i, 0, 1)));
  expect(peak).toBe(8);
});

test('knows which services have no live feed', async () => {
  expect([hasLive('kmb'), hasLive('lrt'), hasLive('ferry'), hasLive('tram')]).toEqual([true, true, false, false]);
  const f = vi.fn();
  expect(await new EtaClient(net(), now, f).get(2, 0, 1)).toEqual({ ok: false, times: [] });
  expect(f).not.toHaveBeenCalled();
});
