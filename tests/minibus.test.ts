import { expect, test } from 'vitest';
import type { HkbusData } from '../scripts/lib/buildNetwork.ts';
import { withCurrentMinibusStops } from '../scripts/lib/minibus.ts';

const at = (lat: number, zh = '站') => ({ location: { lat, lng: 114.14 }, name: { zh, en: 'x' } });
const source = (extra = {}) =>
  ({
    holidays: [], serviceDayMap: {},
    stopList: { 1: at(22.25), 2: at(22.26), 3: at(22.27) },
    routeList: {
      out: { route: '69X', co: ['gmb'], bound: { gmb: 'O' }, stops: { gmb: ['1', '2', '3'] }, gtfsId: '2000511' },
      back: { route: '69X', co: ['gmb'], bound: { gmb: 'I' }, stops: { gmb: ['3', '1'] }, gtfsId: '2000511' },
      bus: { route: '1', co: ['kmb'], bound: { kmb: 'O' }, stops: { kmb: ['1', '2'] }, gtfsId: '1001' },
      ...extra,
    },
  }) as unknown as HkbusData;
const list = (...ids: number[]) => ({ data: { route_stops: ids.map((id, i) => ({ stop_seq: i + 1, stop_id: id, name_tc: `站${id}`, name_en: `Stop ${id}` })) } });
const api = (answers: Record<string, unknown>) => {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    const path = url.replace('https://data.etagmb.gov.hk/', '');
    if (!(path in answers)) throw new Error('no answer');
    return answers[path];
  };
  return { asked, get };
};

test('moves a minibus to the stops its operator lists today', async () => {
  const old = source();
  const { get, asked } = api({
    'route-stop/2000511/1': list(1, 9, 3), 'route-stop/2000511/2': list(3, 1),
    'stop/9': { data: { coordinates: { wgs84: { latitude: 22.3541, longitude: 114.1275 } } } },
  });
  const { hkbus, moved, unchecked } = await withCurrentMinibusStops(old, get);
  expect(hkbus.routeList.out.stops.gmb).toEqual(['1', '9', '3']);
  expect(hkbus.stopList[9]).toEqual({ location: { lat: 22.3541, lng: 114.1275 }, name: { zh: '站9', en: 'Stop 9' } });
  expect(hkbus.routeList.back).toEqual(old.routeList.back);
  expect(hkbus.routeList.bus).toEqual(old.routeList.bus);
  expect({ moved, unchecked }).toEqual({ moved: ['69X'], unchecked: 0 });
  expect(asked).toHaveLength(3);
  expect(old).toEqual(source());
});

test('keeps the stops it has where a new one cannot be placed, or the operator lists none', async () => {
  const { get } = api({ 'route-stop/2000511/1': list(1, 9, 3), 'route-stop/2000511/2': null });
  const { hkbus, moved, unchecked } = await withCurrentMinibusStops(source(), get);
  expect(hkbus).toEqual(source());
  expect({ moved, unchecked }).toEqual({ moved: [], unchecked: 2 });
});

test('gives up soon when the operator does not answer at all', async () => {
  const many = Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`r${i}`, { route: '1', co: ['gmb'], bound: { gmb: 'O' }, stops: { gmb: ['1', '2'] }, gtfsId: String(i) }]));
  const { get, asked } = api({});
  const { hkbus, unchecked } = await withCurrentMinibusStops(source(many), get);
  expect(hkbus).toEqual(source(many));
  expect(unchecked).toBe(902);
  expect(asked.length).toBeLessThan(80);
});
