import { expect, test } from 'vitest';
import { buildNetwork } from '../scripts/lib/buildNetwork.ts';
import { extractGtfs, parseCsv } from '../scripts/lib/gtfs.ts';
import { rideSeconds } from '../scripts/lib/speeds.ts';
import type { Pattern } from '../src/core/types.ts';

const stop = (lat: number, lng = 114.17, zh = '站') => ({ location: { lat, lng }, name: { zh, en: 'x' } });
const base = {
  route: '1', dest: { zh: '終點', en: '' }, orig: { zh: '', en: '' }, serviceType: '1',
  freq: { '287': { '0600': ['0700', '600'] } }, bound: { kmb: 'O' }, co: ['kmb'],
  stops: { kmb: ['A', 'B'] }, gtfsId: null, nlbId: null,
};
const noGtfs = { services: { '287': '01111100' }, holidays: [], stops: [], patterns: [] };
const build = (routes: Record<string, unknown>[], times = {}, gtfs = noGtfs) =>
  buildNetwork({
    hkbus: {
      holidays: ['20260101'],
      serviceDayMap: { '287': ['0', '1', '1', '1', '1', '1', '0'] },
      stopList: { A: stop(22.30, 114.17, '甲站 (YT123)'), B: stop(22.309), C: stop(22.31), D: stop(22.4), ADM: stop(22.27), CEN: stop(22.28), LCK: { location: { lat: 22.33, lng: 114.14 }, name: { zh: '茘枝角', en: 'Lai Chi Kok' } }, LR1: stop(22.41), LR2: stop(22.42) },
      routeList: Object.fromEntries(routes.map((r, i) => [`r${i}`, { ...base, ...r }])),
    },
    times, gtfs,
  } as never);
const one = (r: Record<string, unknown>, times = {}): Pattern => build([r], times).patterns[0];

test('uses the measured time between two stops', () => {
  expect(one({}, { A: { B: 123.4 } }).off).toEqual([0, 123]);
});

test('estimates from distance when no measurement exists', () => {
  // 0.009° latitude is about 1 km, which measured city buses take 3.5 to 4 minutes over
  expect(one({}).off[1]).toBeGreaterThan(200);
  expect(one({}).off[1]).toBeLessThan(240);
});

test('ignores the 12.4 m/s placeholder the travel-time data uses for unmeasured hops', () => {
  expect(one({}, { A: { B: 1000.8 / 12.4 } }).off[1]).toBeGreaterThan(200);
});

test('a long express hop is much faster per kilometre than a city hop', () => {
  const [, secs] = one({ stops: { kmb: ['A', 'D'] } }).off; // 11 km
  expect(secs / 60).toBeGreaterThan(12);
  expect(secs / 60).toBeLessThan(20);
});

test('estimates long MTR hops close to what live trains show', () => {
  // Tung Chung line and Airport Express, minutes read from MTR's own feed on 2026-12-23
  const minutes = (m: number) => rideSeconds('mtr', { lat: 22.3, lng: 114 }, { lat: 22.3 + m / 111195, lng: 114 }) / 60;
  expect(Math.abs(minutes(10300) - 7)).toBeLessThan(1); // Sunny Bay - Tung Chung
  expect(Math.abs(minutes(8600) - 7)).toBeLessThan(1); // Tsing Yi - Sunny Bay
  expect(Math.abs(minutes(2200) - 3)).toBeLessThan(1); // Hong Kong - Kowloon
});

test('ignores a measurement that implies an impossible speed', () => {
  expect(one({}, { A: { B: 5 } }).off[1]).toBeGreaterThan(200);
  expect(one({}, { A: { B: 9000 } }).off[1]).toBeLessThan(240);
});

test('gives rail stations the characters people type, and their English names', () => {
  const { stops } = build([{ co: ['mtr'], bound: { mtr: 'UT' }, stops: { mtr: ['LCK', 'CEN'] }, route: 'TWL' }]);
  expect(stops[0]).toMatchObject({ name: '荔枝角', en: 'Lai Chi Kok' });
  expect(build([{}]).stops[0]).not.toHaveProperty('en'); // bus stops have too many to be worth the download
});

test('strips the internal stop code from stop names', () => {
  expect(build([{}]).stops[0].name).toBe('甲站');
});

test('reads frequency windows, including ones that end at or after midnight', () => {
  expect(one({ freq: { '287': { '2330': ['0000', '600'] } } }).freq).toEqual([['287', 84600, 86400, 600]]);
});

test('reads a single departure after midnight on the previous service day', () => {
  expect(one({ freq: { '287': { '2620': null } } }).freq).toEqual([['287', 94800, 94800, 0]]);
});

test('keeps a bus without a published timetable but marks it as having none', () => {
  expect(one({ freq: null }).freq).toBeNull();
});

test('gives MTR and Light Rail an assumed all-day service because they publish no timetable', () => {
  const mtr = one({ co: ['mtr'], route: 'TWL', bound: { mtr: 'UT' }, stops: { mtr: ['ADM', 'CEN'] }, freq: null });
  expect(mtr.op).toBe('mtr');
  expect(mtr.freq).toEqual([['*', 5 * 3600 + 50 * 60, 24 * 3600 + 50 * 60, 240]]);
  expect(mtr.allStops).toBe(true);
  const lrt = one({ co: ['lightRail'], route: '505', bound: { lightRail: 'O' }, stops: { lightRail: ['LR1', 'LR2'] }, freq: null });
  expect(lrt.freq?.[0][3]).toBe(480);
  expect(lrt.allStops).toBe(true);
  expect(one({}).allStops).toBeUndefined();
});

test.each(['506P*', 'SPR', '720*'])('does not assume all-day service for the special Light Rail route %s', (route) => {
  expect(one({ co: ['lightRail'], route, bound: { lightRail: 'O' }, stops: { lightRail: ['LR1', 'LR2'] }, freq: null }).freq).toBeNull();
});

test('records the partner company on a joint route', () => {
  const p = one({ co: ['kmb', 'ctb'], bound: { kmb: 'O', ctb: 'I' }, stops: { kmb: ['A', 'B'], ctb: ['C', 'D'] } });
  expect(p).toMatchObject({ op: 'kmb', bound: 'O', joint: { op: 'ctb', bound: 'I', stops: ['C', 'D'] } });
});

test('drops the partner when its stop list does not line up', () => {
  expect(one({ co: ['kmb', 'ctb'], bound: { kmb: 'O', ctb: 'I' }, stops: { kmb: ['A', 'B'], ctb: ['C'] } }).joint).toBeUndefined();
});

test('uses the company that actually lists stops when the first one does not', () => {
  const p = one({ co: ['kmb', 'ctb'], bound: { ctb: 'I' }, stops: { ctb: ['C', 'D'] } });
  expect(p).toMatchObject({ op: 'ctb', bound: 'I' });
});

test('keeps the ids that the live arrival feeds need', () => {
  expect(one({ co: ['gmb'], bound: { gmb: 'O' }, stops: { gmb: ['A', 'B'] }, gtfsId: '2006408' }).gid).toBe('2006408');
  expect(one({ co: ['nlb'], bound: { nlb: 'O' }, stops: { nlb: ['A', 'B'] }, nlbId: '1' }).nid).toBe('1');
  expect(one({ serviceType: 2 }).svc).toBe('2');
});

test('leaves ferries to the government timetable so they are not listed twice', () => {
  expect(build([{ co: ['sunferry'], bound: { sunferry: 'O' }, stops: { sunferry: ['A', 'B'] } }]).patterns).toEqual([]);
});

test('skips routes with fewer than two known stops', () => {
  expect(build([{ stops: { kmb: ['A'] } }, { stops: { kmb: ['A', 'missing'] } }]).patterns).toEqual([]);
});

test('parses quoted CSV fields and a byte order mark', () => {
  expect(parseCsv('\uFEFFa,b\r\n1,"x, ""y"""\r\n')).toEqual([{ a: '1', b: 'x, "y"' }]);
});

const files = {
  'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type\n4001,TRAM,,筲箕灣 - 上環,0\n7005,FERRY,,中環 - 長洲,4\n1001,KMB,1,x,3\n9,XB,B1,x,3\n',
  'trips.txt': 'route_id,service_id,trip_id\n4001,287,4001-1-287-0542\n4001,287,4001-1-287-0700\n7005,448,7005-2-448-2620\n1001,287,1001-1-287-0535\n9,511,9-1-511-0600\n',
  'frequencies.txt': 'trip_id,start_time,end_time,headway_secs\n4001-1-287-0542,05:42:00,07:00:00,300\n4001-1-287-0700,07:00:00,09:00:00,200\n',
  'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\n1,[TRAM] 甲,22.30,114.17\n2,[TRAM] 乙|[KMB] 丙,22.301,114.17\n3,丁<BR>戊,22.304,114.17\n',
  'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n4001-1-287-0542,05:42:00,05:42:00,1,1\n4001-1-287-0542,,,2,2\n4001-1-287-0542,05:50:00,05:50:00,3,3\n4001-1-287-0700,07:00:00,07:00:00,1,1\n4001-1-287-0700,,,2,2\n4001-1-287-0700,07:08:00,07:08:00,3,3\n7005-2-448-2620,26:20:00,26:20:00,3,1\n7005-2-448-2620,26:55:00,26:55:00,1,2\n1001-1-287-0535,05:35:00,05:35:00,1,1\n9-1-511-0600,06:00:00,06:00:00,1,1\n',
  'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday\n287,1,1,1,1,1,0,0\n448,0,0,0,0,0,0,1\n511,1,1,1,1,1,1,1\n127,1,1,1,1,1,1,1\n',
  'calendar_dates.txt': 'service_id,date,exception_type\n287,20260101,2\n448,20260101,1\n127,20260101,2\n',
};

test('takes only tram, ferry and residents services from the government data', () => {
  expect(extractGtfs(files).patterns.map((p) => p.op)).toEqual(['tram', 'ferry']);
});

test('spreads blank intermediate times by distance and merges trips on the same stops', () => {
  const [tram] = extractGtfs(files).patterns;
  expect(tram.off).toEqual([0, 120, 480]);
  expect(tram.freq).toEqual([['287', 20520, 25200, 300], ['287', 25200, 32400, 200]]);
});

test('turns a trip without a frequency into a single departure', () => {
  const ferry = extractGtfs(files).patterns[1];
  expect(ferry.freq).toEqual([['448', 94800, 94800, 0]]);
  expect(ferry.off).toEqual([0, 2100]);
});

test('names the destination after the last stop and tidies stop names', () => {
  const g = extractGtfs(files);
  expect(g.patterns[0].dest).toBe('丁 戊');
  expect(g.stops.find((s) => s.id === 'G2')?.name).toBe('乙');
});

test('works out which services run on public holidays', () => {
  expect(extractGtfs(files).services).toEqual({ '287': '01111100', '448': '10000001', '511': '11111111', '127': '11111110' });
  expect(extractGtfs(files).holidays).toEqual(['20260101']);
});

test('times MTR trains from real trains, not from the source, which leaves out time spent at platforms', () => {
  // Tai Wai to Kowloon Tong: live trains take 5 minutes, the source says 228 seconds
  const taiWai = { lat: 22.3728, lng: 114.1786 };
  const kowloonTong = { lat: 22.337, lng: 114.176 };
  const s = rideSeconds('mtr', taiWai, kowloonTong, 228);
  expect(s).toBeGreaterThan(235);
  expect(s).toBeLessThan(320);
  // Tin Hau to Fortress Hill: live trains take 2 minutes, the source says 98 seconds
  expect(rideSeconds('mtr', { lat: 22.2822, lng: 114.1919 }, { lat: 22.288, lng: 114.1936 }, 98)).toBeGreaterThan(105);
});

test('leaves out pet buses and event tours, which nobody can simply board', () => {
  expect(build([{ route: 'PB2', freq: null }, { route: 'PN8', freq: null }, { route: 'P960' }]).patterns.map((p) => p.route)).toEqual(['P960']);
});

test('lets riders of a Light Rail loop carry on past the stop where our list begins', () => {
  const loop = one({ co: ['lightRail'], route: '705', dest: { zh: '天水圍 (循環線)', en: '' }, bound: { lightRail: 'O' }, stops: { lightRail: ['LR1', 'LR2', 'A', 'B'] }, freq: null });
  expect(loop.stops).toEqual([0, 1, 2, 3, 0, 1, 2]);
  expect(loop.off).toHaveLength(7);
  expect(loop.off[4]).toBeGreaterThan(loop.off[3]);
  const there = one({ co: ['lightRail'], route: '505', dest: { zh: '兆康', en: '' }, bound: { lightRail: 'O' }, stops: { lightRail: ['LR1', 'LR2'] }, freq: null });
  expect(there.stops).toEqual([0, 1]);
});

test('adds the rush-hour trains between North Point and LOHAS Park, which only live times can vouch for', () => {
  const tkl = (id: string, stops: string[], zh: string) => ({ co: ['mtr'], route: 'TKL', dest: { zh, en: '' }, bound: { mtr: id }, stops: { mtr: stops }, freq: null });
  const codes = ['NOP', 'TIK', 'TKO', 'POA', 'LHP'];
  const net = buildNetwork({
    hkbus: {
      holidays: [], serviceDayMap: {}, stopList: Object.fromEntries(codes.map((c, i) => [c, stop(22.3 + i / 100, 114.2, c)])),
      routeList: { a: { ...base, ...tkl('UT', ['NOP', 'TIK', 'TKO', 'POA'], '寶琳') }, b: { ...base, ...tkl('DT', ['POA', 'TKO', 'TIK', 'NOP'], '北角') }, c: { ...base, ...tkl('TKS-UT', ['TIK', 'TKO', 'LHP'], '康城') }, d: { ...base, ...tkl('TKS-DT', ['LHP', 'TKO', 'TIK'], '調景嶺') } },
    },
    times: {}, gtfs: noGtfs,
  } as never);
  const names = net.patterns.map((p) => ({ dest: p.dest, way: p.stops.map((s) => net.stops[s].id).join('-'), freq: p.freq && 1 }));
  expect(names).toContainEqual({ dest: '康城', way: 'NOP-TIK-TKO-LHP', freq: null });
  expect(names).toContainEqual({ dest: '北角', way: 'LHP-TKO-TIK-NOP', freq: null });
  const through = net.patterns.find((p) => p.dest === '康城' && !p.freq)!;
  expect(through.off).toEqual([...through.off].sort((a, b) => a - b));
});
