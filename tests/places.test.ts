import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { distance, hk80ToWgs84 } from '../src/core/geo.ts';
import { inHongKong, searchLocal, searchPlaces } from '../src/search/places.ts';
import { at, network, pat } from './helpers.ts';

const load = (n: string) => readFileSync(`tests/fixtures/${n}.json`, 'utf8');
const net = network([[0, 0], [2000, 0], [2050, 0], [9000, 0], [60, 0]], [pat('mtr', 'TWL', [0, 1], [0, 300]), pat('kmb', '1', [2, 3, 4], [0, 300, 900])]);
['中環', '金鐘', '中環碼頭', '中環街市', '中環碼頭'].forEach((name, i) => { net.stops[i].name = name; });
const reply = (body: string, status = 200) => async () => new Response(body, { status });

test('lists MTR stations before bus stops', () => {
  const found = searchLocal('中環', net);
  expect(found[0]).toMatchObject({ name: '中環站', detail: '港鐵站', kind: 'station' });
  expect(found.slice(1).every((p) => p.detail === '巴士站' && p.kind === 'stop')).toBe(true);
});

test('finds a station whether or not the word 站 is typed', () => {
  expect(searchLocal('中環站', net)[0].name).toBe('中環站');
  expect(searchLocal(' 金鐘 ', net)[0].name).toBe('金鐘站');
});

test('finds stations by their English names, however they are spaced', () => {
  const rail = network([[0, 0], [2000, 0], [4000, 0]], [pat('mtr', 'EAL', [0, 1, 2], [0, 300, 600])]);
  [['沙田', 'Sha Tin'], ['中環', 'Central'], ['柯士甸', 'Austin']].forEach(([name, en], i) => { Object.assign(rail.stops[i], { name, en }); });
  expect(searchLocal('Central', rail)).toMatchObject([{ name: '中環站', detail: '港鐵站 Central' }]);
  for (const q of ['Sha Tin', 'shatin', 'Shatin Station', 'MTR Sha Tin']) expect(searchLocal(q, rail)[0]?.name, q).toBe('沙田站');
  expect(searchLocal('tin', rail).map((p) => p.name)).toEqual(['沙田站', '柯士甸站']);
  expect(searchLocal('沙田', rail)[0].detail).toBe('港鐵站');
});

test('finds stations written with another form of the same character', () => {
  const rail = network([[0, 0], [2000, 0], [4000, 0], [6000, 0]], [pat('mtr', 'TML', [0, 1, 2, 3], [0, 300, 600, 900])]);
  ['宋皇臺', '杏花邨', '鰂魚涌', '深水埗'].forEach((name, i) => { rail.stops[i].name = name; });
  for (const [typed, name] of [['宋皇台', '宋皇臺'], ['杏花村', '杏花邨'], ['則魚涌', '鰂魚涌'], ['深水步站', '深水埗']])
    expect(searchLocal(typed, rail)[0]?.name, typed).toBe(`${name}站`);
});

test('sees past punctuation in stop names', () => {
  const pier = network([[0, 0], [900, 0]], [pat('ctb', '1', [0, 1], [0, 300])]);
  pier.stops[0].name = '尖沙咀 (天星碼頭)';
  expect(searchLocal('尖沙咀天星碼頭', pier)[0]?.name).toBe('尖沙咀 (天星碼頭)');
});

test('merges stops of the same name that are close together, not ones far apart', () => {
  expect(searchLocal('中環碼頭', net)).toHaveLength(2); // 2 km apart
  net.stops[4] = { ...net.stops[4], ...at(2100, 0) };
  expect(searchLocal('中環碼頭', net)).toHaveLength(1);
});

test('an empty query finds nothing', async () => {
  expect(searchLocal('  ', net)).toEqual([]);
  expect(await searchPlaces('', net, async () => { throw new Error('should not be called'); })).toEqual({ places: [], remoteOk: true });
});

test('turns government search results into places on the map', async () => {
  const { places, remoteOk } = await searchPlaces('時代廣場', net, reply(load('search_times_square')));
  expect(remoteOk).toBe(true);
  expect(places[0]).toMatchObject({ name: '時代廣場', detail: '灣仔區 勿地臣街 1號', kind: 'place' });
  expect(distance(places[0], { lat: 22.2783, lng: 114.1822 })).toBeLessThan(60);
});

test('can look up places before the route data has arrived', async () => {
  expect((await searchPlaces('時代廣場', null, reply(load('search_times_square')))).places[0].name).toBe('時代廣場');
  expect(await searchPlaces('時代廣場', null, reply('', 500))).toEqual({ places: [], remoteOk: false });
});

test('leaves out defibrillators, which the government search mixes in', async () => {
  const { places } = await searchPlaces('中環站', net, reply(load('search_central')));
  expect(places.some((p) => p.name.includes('除顫器'))).toBe(false);
  expect(places[0].name).toBe('中環站');
});

test('drops the labels and repeats that the government search adds', async () => {
  const names = async (q: string, file: string) => (await searchPlaces(q, net, reply(load(file)))).places.map((p) => p.name);
  expect((await names('萬國寶通廣場', 'search_citibank_plaza'))[0]).toBe('萬國寶通廣場'); // listed as (前稱)
  expect((await names('D2 Place', 'search_d2'))[0]).toBe('D2 Place 二期'); // after one whose name is nothing but a label
  expect((await names('沙田宜家', 'search_ikea'))[0]).toBe('宜家家居'); // listed as a recycling point
  const east = network([[0, 0], [2000, 0]], [pat('mtr', 'EAL', [0, 1], [0, 300])]);
  Object.assign(east.stops[0], { name: '旺角東', lat: 22.3222, lng: 114.1724 });
  const { places } = await searchPlaces('旺角東', east, reply(load('search_mong_kok_east')));
  expect(places.map((p) => p.name).slice(0, 2)).toEqual(['旺角東站', '旺角東']);
  expect(places.filter((p) => /東站$/.test(p.name))).toHaveLength(1);
});

test('lists toilets, shops and exits last, unless they were asked for', async () => {
  const pier = network([[0, 0], [900, 0]], [pat('kmb', '1', [0, 1], [0, 300])]);
  pier.stops[0].name = '尖沙咀碼頭,海港城';
  const { places } = await searchPlaces('尖沙咀碼頭', pier, reply(load('search_pier')));
  expect(places[0], 'the service lists only a toilet by that name, so our own stop is the better answer').toMatchObject({ name: '尖沙咀碼頭,海港城', kind: 'stop' });
  const at = (name: string) => places.findIndex((p) => p.name.includes(name));
  expect(at('海運碼頭')).toBeLessThan(at('公廁'));
  expect(at('中港城')).toBeLessThan(at('便利店'));
  expect(at('氣象站')).toBe(-1);
  expect((await searchPlaces('尖沙咀碼頭公廁', pier, reply(load('search_pier')))).places[0].name).toBe('尖沙咀碼頭廣場公廁');
});

test('puts the busiest of several places of the same name first', async () => {
  // The service puts a small pier on Lamma Island above the one at North Point.
  const city = network([[0, 0], [900, 0], [0, 0]], ['1', '2', '3'].map((route) => pat('ctb', route, [0, 1], [0, 300])));
  Object.assign(city.stops[0], { name: '北角碼頭', lat: 22.2933, lng: 114.2015 });
  const { places } = await searchPlaces('北角碼頭', city, reply(load('search_north_point_pier')));
  expect(places[0]).toMatchObject({ name: '北角碼頭', detail: '巴士站' });
  expect(places[1]).toMatchObject({ name: '北角碼頭', detail: '離島區' });
  expect(places.filter((p) => p.kind === 'stop')).toHaveLength(1);
});

test('keeps a place ahead of the bus stop outside it, and of places that only used to have the name', async () => {
  const street = network([[0, 0], [900, 0]], [pat('kmb', '1', [0, 1], [0, 300])]);
  Object.assign(street.stops[0], { name: '時代廣場', lat: 22.2784, lng: 114.1822 });
  const { places } = await searchPlaces('時代廣場', street, reply(load('search_times_square')));
  expect(places[0]).toMatchObject({ kind: 'place', detail: '灣仔區 勿地臣街 1號' });
  const former = [{ nameZH: '大學 (前稱)', addressZH: '甲街', districtZH: '東區', x: 835000, y: 815000 }, { nameZH: '大學', addressZH: '乙街', districtZH: '西貢區', x: 845000, y: 822000 }];
  const busy = network([[0, 0], [900, 0]], [pat('kmb', '1', [0, 1], [0, 300])]);
  Object.assign(busy.stops[0], hk80ToWgs84(835000, 815000));
  expect((await searchPlaces('大學', busy, reply(JSON.stringify(former)))).places[0].detail).toBe('西貢區 乙街');
});

test('asks for M+ in a way the government search understands, as it ignores the plus sign', async () => {
  const asked: string[] = [];
  const service = async (url: string) => { asked.push(new URL(url).searchParams.get('q')!); return new Response('[]'); };
  await searchPlaces('M+', net, service as never);
  await searchPlaces('m＋', net, service as never);
  expect(asked).toEqual(['M+ 博物館', 'M+ 博物館']);
});

test('puts stops that are not stations after places', async () => {
  const renamed = { ...net, stops: net.stops.map((s, i) => (i === 2 ? { ...s, name: '新時代廣場' } : s)) };
  const { places } = await searchPlaces('時代廣場', renamed, reply(load('search_times_square')));
  expect(places[0].name).toBe('時代廣場');
  expect(places.at(-1)).toMatchObject({ name: '新時代廣場', kind: 'stop' });
});

test('treats a refusal as no results, which is how the service says it found nothing', async () => {
  expect(await searchPlaces('zzzz', net, reply('Invalid CORS request', 403))).toEqual({ places: [], remoteOk: true });
});

test.each([
  ['offline', async () => { throw new TypeError('Failed to fetch'); }],
  ['server error', reply('', 500)],
  ['not JSON', reply('<html>')],
])('still finds stations when the place search fails: %s', async (_n, f) => {
  const r = await searchPlaces('中環', net, f as never);
  expect(r.remoteOk).toBe(false);
  expect(r.places[0].name).toBe('中環站');
});

test.each([
  ['Tsim Sha Tsui', 22.2977, 114.1722, true],
  ['Tai O', 22.2536, 113.8622, true],
  ['Lo Wu station', 22.5283, 114.1133, true],
  ['Lok Ma Chau station', 22.5143, 114.0655, true],
  ['the Shenzhen Bay port, on the far shore', 22.5035, 113.9455, true],
  ['Sha Tau Kok pier', 22.5466, 114.2265, true],
  ['Tung Ping Chau', 22.5437, 114.4358, true],
  ['Po Toi', 22.1645, 114.2535, true],
  ['Shenzhen city centre', 22.5431, 114.0579, false],
  ['Futian port, across the river from Lok Ma Chau', 22.5205, 114.0665, false],
  ['Shekou', 22.4826, 113.9156, false],
  ['Luohu, across the river from Lo Wu', 22.5345, 114.1125, false],
  ['Macau', 22.1987, 113.5439, false],
  ['London', 51.5, -0.12, false],
])('knows whether someone is in Hong Kong: %s', (_name, lat, lng, inside) => {
  expect(inHongKong({ lat, lng })).toBe(inside);
});
